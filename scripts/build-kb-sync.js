const fs = require('fs');
const path = require('path');
const OUT = path.join(__dirname, '..', 'projeto', 'Supervisor IA - KB Sync.json');

const MOVIDESK_TOKEN = '12ecd294-f299-4e66-8639-21964f47eb68';
const MYSQL = "const mysql = require('mysql');\nconst connection = mysql.createConnection({ host: '127.0.0.1', user: 'n8n', password: 'senha123', database: 'movidesk', port: 3306 });\n\n";

const HELPERS = `
function htmlToText(html){
  let s = String(html == null ? '' : html);
  s = s.replace(/<\\s*(br\\s*\\/?|\\/p|\\/div|\\/li|\\/tr|\\/h[1-6])\\s*>/gi, '\\n');
  s = s.replace(/<[^>]+>/g, ' ');
  s = s.replace(/&nbsp;/gi, ' ').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;/gi, "'").replace(/&amp;/gi, '&');
  s = s.replace(/[ \\t]+/g, ' ').replace(/\\n{3,}/g, '\\n\\n').replace(/^\\s+|\\s+$/g, '');
  return s;
}
`;

const nodes = [];
const connections = {};
function add(n) { nodes.push(n); return n; }
function codeNode(name, pos, jsCode, extra) {
  return add({ parameters: Object.assign({ jsCode }, extra || {}), type: 'n8n-nodes-base.code', typeVersion: 2, position: pos, id: 'kbsync-' + name.replace(/\W+/g, '-').toLowerCase(), name });
}
function connect(from, to, opts) {
  opts = opts || {}; const type = opts.type || 'main'; const outIdx = opts.outIndex || 0;
  connections[from] = connections[from] || {};
  connections[from][type] = connections[from][type] || [];
  while (connections[from][type].length <= outIdx) connections[from][type].push([]);
  connections[from][type][outIdx].push({ node: to, type, index: opts.inIndex || 0 });
}

// Start — semanal, domingo 03:00
add({
  parameters: { rule: { interval: [{ field: 'weeks', triggerAtDay: [0], triggerAtHour: 3 }] } },
  type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.3, position: [-1400, 0],
  id: 'kbsync-start', name: 'Start'
});

// listar artigos — 1 chamada (pageSize alto); se a KB passar de 1000, adicionar paginação
add({
  parameters: {
    method: 'GET', url: 'https://api.movidesk.com/public/v1/kb/article',
    sendQuery: true,
    queryParameters: { parameters: [
      { name: 'token', value: MOVIDESK_TOKEN },
      { name: 'status', value: '1' },
      { name: 'pageSize', value: '1000' },
      { name: 'page', value: '0' }
    ] },
    options: {}
  },
  type: 'n8n-nodes-base.httpRequest', typeVersion: 4.4, position: [-1200, 0],
  id: 'kbsync-listar', name: 'listar artigos', retryOnFail: true, waitBetweenTries: 6000, onError: 'continueRegularOutput'
});

// split artigos — body (array) => 1 item por artigo (id, titulo, categorias, updated)
codeNode('split artigos', [-1000, 0],
`function normalizarArtigos(resp){
  let arr = resp;
  if (arr && !Array.isArray(arr) && arr.body != null) arr = arr.body;              // wrapper eventual do n8n
  if (arr && !Array.isArray(arr) && Array.isArray(arr.items)) arr = arr.items;     // envelope paginado Movidesk {items:[...]}
  if (!Array.isArray(arr)) return [];
  return arr.filter(a => a && a.id != null).map(a => ({
    id: a.id,
    titulo: String(a.title == null ? '' : a.title),
    categorias: Array.isArray(a.categories) ? a.categories.join(', ') : String(a.categories == null ? '' : a.categories),
    updated_movidesk: a.updatedDate || a.createdDate || null
  }));
}
// ---fim helpers---
const entrada = $input.all().map(i => i.json);
const payload = (entrada.length === 1) ? entrada[0] : entrada;
return normalizarArtigos(payload).map(a => ({ json: a }));`);

// buscar conteudo — 1 chamada por artigo, throttle 10/min (batchInterval 6s)
add({
  parameters: {
    method: 'GET', url: '=https://api.movidesk.com/public/v1/article/{{ $json.id }}/kb',
    sendQuery: true,
    queryParameters: { parameters: [ { name: 'token', value: MOVIDESK_TOKEN } ] },
    options: { batching: { batch: { batchSize: 1, batchInterval: 6000 } } }
  },
  type: 'n8n-nodes-base.httpRequest', typeVersion: 4.4, position: [-800, 0],
  id: 'kbsync-conteudo', name: 'buscar conteudo', retryOnFail: true, waitBetweenTries: 6000, onError: 'continueRegularOutput'
});

// extrair texto — htmlToText + monta o texto para embedding, carregando os metadados do artigo
codeNode('extrair texto', [-600, 0], HELPERS +
`// ---fim helpers---
const arts = $('split artigos').all().map(i => i.json);
const respostas = $input.all().map(i => i.json);
const saida = [];
for (let i = 0; i < respostas.length; i++) {
  const art = arts[i] || {};
  const r = respostas[i] || {};
  const html = (r && (r.contentHtml != null ? r.contentHtml : (r.body && r.body.contentHtml))) || '';
  const texto = htmlToText(html);
  if (!texto) continue; // artigo sem conteúdo utilizável
  saida.push({ json: {
    id: art.id, titulo: art.titulo, categorias: art.categorias, updated_movidesk: art.updated_movidesk,
    conteudo_texto: texto,
    embed_input: (String(art.titulo || '') + '\\n' + texto).slice(0, 8000)
  } });
}
return saida;`);

// gerar embedding — OpenAI embeddings via HTTP (credencial predefinida openAiApi)
add({
  parameters: {
    method: 'POST', url: 'https://api.openai.com/v1/embeddings',
    authentication: 'predefinedCredentialType', nodeCredentialType: 'openAiApi',
    sendBody: true, specifyBody: 'json',
    jsonBody: '={{ JSON.stringify({ model: "text-embedding-3-small", input: $json.embed_input }) }}',
    options: {}
  },
  type: 'n8n-nodes-base.httpRequest', typeVersion: 4.4, position: [-400, 0],
  id: 'kbsync-embedding', name: 'gerar embedding', retryOnFail: true, waitBetweenTries: 3000, onError: 'continueRegularOutput',
  credentials: { openAiApi: { id: '2Vtd23TybQm9YpmU', name: 'OpenAI account' } }
});

// upsert kb_artigos — monta linha (artigo + vetor) e faz INSERT ... ON DUPLICATE KEY UPDATE
codeNode('upsert kb_artigos', [-200, 0],
`function extrairVetor(resp){
  const d = resp && (resp.data || (resp.body && resp.body.data));
  if (Array.isArray(d) && d[0] && Array.isArray(d[0].embedding)) return d[0].embedding;
  return null;
}
function montarLinha(art, vetor){
  return {
    id: art.id,
    titulo: String(art.titulo == null ? '' : art.titulo).slice(0, 300),
    categorias: String(art.categorias == null ? '' : art.categorias).slice(0, 300),
    conteudo_texto: String(art.conteudo_texto == null ? '' : art.conteudo_texto),
    embedding: vetor ? JSON.stringify(vetor) : null,
    updated_movidesk: art.updated_movidesk || null
  };
}
// ---fim helpers---
` + MYSQL +
`const arts = $('extrair texto').all().map(i => i.json);
const embs = $input.all().map(i => i.json);
function toMysqlDt(v){ if (!v) return null; const s = String(v).replace('T', ' ').replace(/\\.\\d+Z?$/, '').replace('Z', ''); return s.slice(0, 19); }
function q(sql, params){ return new Promise((resolve, reject) => connection.query(sql, params, (e, r) => e ? reject(e) : resolve(r))); }
let gravados = 0;
for (let i = 0; i < arts.length; i++) {
  const vetor = extrairVetor(embs[i]);
  if (!vetor) continue; // sem embedding => não grava
  const art = arts[i] || {};
  if (art.id == null) continue;
  const l = montarLinha(art, vetor);
  await q(
    \`INSERT INTO kb_artigos (id, titulo, categorias, conteudo_texto, embedding, updated_movidesk, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, NOW())
     ON DUPLICATE KEY UPDATE titulo=VALUES(titulo), categorias=VALUES(categorias), conteudo_texto=VALUES(conteudo_texto), embedding=VALUES(embedding), updated_movidesk=VALUES(updated_movidesk), atualizado_em=NOW()\`,
    [l.id, l.titulo, l.categorias, l.conteudo_texto, l.embedding, toMysqlDt(l.updated_movidesk)]
  );
  gravados++;
}
connection.end();
return [{ json: { gravados } }];`);

// conexões
connect('Start', 'listar artigos');
connect('listar artigos', 'split artigos');
connect('split artigos', 'buscar conteudo');
connect('buscar conteudo', 'extrair texto');
connect('extrair texto', 'gerar embedding');
connect('gerar embedding', 'upsert kb_artigos');

const wf = {
  name: 'Supervisor IA - KB Sync',
  nodes, connections, pinData: {}, active: false,
  settings: { executionOrder: 'v1' }, meta: { templateCredsSetupCompleted: true }, tags: []
};
fs.writeFileSync(OUT, JSON.stringify(wf, null, 2), 'utf8');
console.log('gerado:', OUT, '| nós:', nodes.length);
