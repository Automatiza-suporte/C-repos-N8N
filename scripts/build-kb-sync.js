const fs = require('fs');
const path = require('path');
const OUT = path.join(__dirname, '..', 'projeto', 'Supervisor IA - KB Sync.json');

const MOVIDESK_TOKEN = '12ecd294-f299-4e66-8639-21964f47eb68';
const MYSQL = "const mysql = require('mysql');\nconst connection = mysql.createConnection({ host: '127.0.0.1', user: 'n8n', password: 'senha123', database: 'movidesk', port: 3306 });\n\n";

const HELPERS = `
function htmlToText(html){
  let s = String(html == null ? '' : html);
  s = s.replace(/<\\s*(br|\\/p|\\/div|\\/li|\\/tr|\\/h[1-6])\\s*>/gi, '\\n');
  s = s.replace(/<[^>]+>/g, ' ');
  s = s.replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;/gi, "'");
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
  if (arr && !Array.isArray(arr) && Array.isArray(arr.body)) arr = arr.body;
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
const arr = (entrada.length === 1 && Array.isArray(entrada[0])) ? entrada[0] : entrada;
return normalizarArtigos(arr).map(a => ({ json: a }));`);

// (demais nós nas próximas tasks)

// conexões (completadas na Task 4)
connect('Start', 'listar artigos');
connect('listar artigos', 'split artigos');

const wf = {
  name: 'Supervisor IA - KB Sync',
  nodes, connections, pinData: {}, active: false,
  settings: { executionOrder: 'v1' }, meta: { templateCredsSetupCompleted: true }, tags: []
};
fs.writeFileSync(OUT, JSON.stringify(wf, null, 2), 'utf8');
console.log('gerado:', OUT, '| nós:', nodes.length);
