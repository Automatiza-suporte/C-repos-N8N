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

// listar artigos — pagina a KB (API limita pageSize a 100) via this.helpers.httpRequest
codeNode('listar artigos', [-1200, 0],
`function normalizarArtigos(resp){
  let arr = resp;
  if (arr && !Array.isArray(arr) && arr.body != null) arr = arr.body;
  if (arr && !Array.isArray(arr) && Array.isArray(arr.items)) arr = arr.items;
  if (!Array.isArray(arr)) return [];
  return arr.filter(a => a && a.id != null).map(a => ({ id: a.id, titulo: String(a.title == null ? '' : a.title) }));
}
// ---fim helpers---
const TOKEN = '` + MOVIDESK_TOKEN + `';
const PAGE_SIZE = 100;
const BASE = 'https://api.movidesk.com/public/v1/kb/article';
let page = 0, todos = [], total = Infinity;
while (todos.length < total) {
  const resp = await this.helpers.httpRequest({ method: 'GET', url: BASE, qs: { token: TOKEN, status: 1, pageSize: PAGE_SIZE, page }, json: true });
  if (resp && typeof resp.totalSize === 'number') total = resp.totalSize;
  const arr = normalizarArtigos(resp);
  if (!arr.length) break;
  todos = todos.concat(arr);
  page++;
  if (page > 200) break; // trava de segurança
}
return todos.map(a => ({ json: a }));`);

// buscar conteudo — busca /article/{id} e extrai texto num loop tolerante a falha (timeout 20s, sem throttle)
codeNode('buscar conteudo', [-800, 0],
`function htmlToText(html){
  let s = String(html == null ? '' : html);
  s = s.replace(/<\\s*(br\\s*\\/?|\\/p|\\/div|\\/li|\\/tr|\\/h[1-6])\\s*>/gi, '\\n');
  s = s.replace(/<[^>]+>/g, ' ');
  s = s.replace(/&nbsp;/gi, ' ').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;/gi, "'").replace(/&amp;/gi, '&');
  s = s.replace(/[ \\t]+/g, ' ').replace(/\\n{3,}/g, '\\n\\n').replace(/^\\s+|\\s+$/g, '');
  return s;
}
function montarArtigo(r0){
  const r = (r0 && r0.body) ? r0.body : r0;
  if (!r || r.id == null) return null;
  const texto = (typeof r.contentText === 'string' && r.contentText.trim()) ? r.contentText : htmlToText(r.contentHtml);
  if (!texto) return null;
  const categorias = Array.isArray(r.categories)
    ? r.categories.map(c => (c && typeof c === 'object') ? String(c.name || c.title || '') : String(c)).filter(Boolean).join(', ')
    : String(r.categories == null ? '' : r.categories);
  return {
    id: r.id,
    titulo: String(r.title == null ? '' : r.title),
    categorias: categorias,
    updated_movidesk: r.updatedDate || r.createdDate || null,
    conteudo_texto: String(texto),
    embed_input: (String(r.title || '') + '\\n' + String(texto)).slice(0, 8000)
  };
}
// ---fim helpers---
const TOKEN = '` + MOVIDESK_TOKEN + `';
const arts = $input.all().map(i => i.json);
const saida = [];
for (const a of arts) {
  let resp = null;
  for (let tent = 0; tent < 2 && !resp; tent++) {
    try {
      resp = await this.helpers.httpRequest({ method: 'GET', url: 'https://api.movidesk.com/public/v1/article/' + a.id, qs: { token: TOKEN }, json: true, timeout: 20000 });
    } catch (e) { resp = null; }
  }
  if (!resp) continue;            // artigo falhou/timeout: pula (não trava o run)
  const obj = montarArtigo(resp);
  if (obj) saida.push({ json: obj });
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
function stripAstral(s){ return String(s == null ? '' : s).replace(/[\\u{10000}-\\u{10FFFF}]/gu, ''); }
function montarLinha(art, vetor){
  return {
    id: art.id,
    titulo: stripAstral(art.titulo).slice(0, 300),
    categorias: stripAstral(art.categorias).slice(0, 300),
    conteudo_texto: stripAstral(art.conteudo_texto),
    embedding: vetor ? JSON.stringify(vetor) : null,
    updated_movidesk: art.updated_movidesk || null
  };
}
// ---fim helpers---
` + MYSQL +
`const arts = $('buscar conteudo').all().map(i => i.json);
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
connect('listar artigos', 'buscar conteudo');
connect('buscar conteudo', 'gerar embedding');
connect('gerar embedding', 'upsert kb_artigos');

const wf = {
  name: 'Supervisor IA - KB Sync',
  nodes, connections, pinData: {}, active: false,
  settings: { executionOrder: 'v1' }, meta: { templateCredsSetupCompleted: true }, tags: []
};
fs.writeFileSync(OUT, JSON.stringify(wf, null, 2), 'utf8');
console.log('gerado:', OUT, '| nós:', nodes.length);
