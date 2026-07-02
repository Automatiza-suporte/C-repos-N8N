const fs = require('fs');
const path = require('path');
const OUT = path.join(__dirname, '..', 'projeto', 'Supervisor IA - KB Avaliacao.json');

const MOVIDESK_TOKEN = '12ecd294-f299-4e66-8639-21964f47eb68';
const TAU = 0.35, TAXA = 0.3, TOPK = 3;
const MYSQL = "const mysql = require('mysql');\nconst connection = mysql.createConnection({ host: '127.0.0.1', user: 'n8n', password: 'senha123', database: 'movidesk', port: 3306 });\n\n";

const HELPERS = `
function norm(s){ return String(s == null ? '' : s).trim().toLowerCase().replace(/\\s+/g, ' '); }
function num(x){ const n = Number(x); return Number.isFinite(n) ? n : null; }
function chunk2000(texto){
  const s = String(texto == null ? '' : texto);
  if (s.length <= 2000) return [s];
  const partes = []; let resto = s;
  while (resto.length > 2000) {
    let corte = resto.lastIndexOf('\\n', 2000);
    if (corte < 1000) corte = 2000;
    partes.push(resto.slice(0, corte));
    resto = resto.slice(corte);
  }
  if (resto.length) partes.push(resto);
  return partes;
}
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
  return add({ parameters: Object.assign({ jsCode }, extra || {}), type: 'n8n-nodes-base.code', typeVersion: 2, position: pos, id: 'kbav-' + name.replace(/\W+/g, '-').toLowerCase(), name });
}
function connect(from, to, opts) {
  opts = opts || {}; const type = opts.type || 'main'; const outIdx = opts.outIndex || 0;
  connections[from] = connections[from] || {};
  connections[from][type] = connections[from][type] || [];
  while (connections[from][type].length <= outIdx) connections[from][type].push([]);
  connections[from][type][outIdx].push({ node: to, type, index: opts.inIndex || 0 });
}

// Start — diário 06:30
add({
  parameters: { rule: { interval: [{ field: 'days', triggerAtHour: 6, triggerAtMinute: 30 }] } },
  type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.3, position: [-1600, 0],
  id: 'kbav-start', name: 'Start'
});

// carregar pool — tickets finalizados ontem, 1 item por ticket, com texto barato p/ embedding
codeNode('carregar pool', [-1400, 0], MYSQL +
`function q(sql, params){ return new Promise((resolve, reject) => connection.query(sql, params, (e, r) => e ? reject(e) : resolve(r))); }
const tickets = await q(
  \`SELECT ticket_id,
          COALESCE(NULLIF(TRIM(responsavel_ticket), ''), responsavel) AS analista,
          TRIM(COALESCE(NULLIF(TRIM(equipe_responsavel), ''), equipe)) AS equipe,
          DATE_FORMAT(data_finalizacao, '%Y-%m-%d') AS data_ref,
          resumo, transcricao_audio
   FROM ticket_analise_ia
   WHERE DATE(data_finalizacao) = CURDATE() - INTERVAL 1 DAY\`, []);
connection.end();
if (!tickets.length) return [];
return tickets.map(t => ({ json: {
  ticket_id: String(t.ticket_id), analista: t.analista, equipe: t.equipe, data_ref: t.data_ref,
  transcricao_audio: t.transcricao_audio || '',
  embed_input: (String(t.resumo || '') + '\\n' + String(t.transcricao_audio || '')).slice(0, 8000)
} }));`);

// embeddar atendimento — OpenAI embeddings via HTTP (1 por ticket do pool)
add({
  parameters: {
    method: 'POST', url: 'https://api.openai.com/v1/embeddings',
    authentication: 'predefinedCredentialType', nodeCredentialType: 'openAiApi',
    sendBody: true, specifyBody: 'json',
    jsonBody: '={{ JSON.stringify({ model: "text-embedding-3-small", input: $json.embed_input }) }}',
    options: {}
  },
  type: 'n8n-nodes-base.httpRequest', typeVersion: 4.4, position: [-1200, 0],
  id: 'kbav-embed', name: 'embeddar atendimento', retryOnFail: true, waitBetweenTries: 3000, onError: 'continueRegularOutput',
  credentials: { openAiApi: { id: '2Vtd23TybQm9YpmU', name: 'OpenAI account' } }
});

// (demais nós nas próximas tasks)

// conexões (completadas na Task 6)
connect('Start', 'carregar pool');
connect('carregar pool', 'embeddar atendimento');

const wf = {
  name: 'Supervisor IA - KB Avaliacao',
  nodes, connections, pinData: {}, active: false,
  settings: { executionOrder: 'v1' }, meta: { templateCredsSetupCompleted: true }, tags: []
};
fs.writeFileSync(OUT, JSON.stringify(wf, null, 2), 'utf8');
console.log('gerado:', OUT, '| nós:', nodes.length);
