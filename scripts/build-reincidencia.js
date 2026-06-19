const fs = require('fs');
const path = require('path');
const OUT = path.join(__dirname, '..', 'projeto', 'Supervisor IA - Reincidencia.json');

const MYSQL = "const mysql = require('mysql');\nconst connection = mysql.createConnection({ host: '127.0.0.1', user: 'n8n', password: 'senha123', database: 'movidesk', port: 3306 });\n\n";

const TAXONOMIA = ['relacionamento','comunicacao','rapidez','acompanhamento','proatividade','organizacao','resolucao','tecnica','registro','encerramento','outros'];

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
`;

const ROUTING = `
function ativos(){ return (mapa || []).filter(m => (m.ativo == null || m.ativo === 'S') && m.webhook_url); }
function webhookPessoa(nomeNorm){
  const r = ativos().find(m => (m.papel === 'analista' || m.papel === 'supervisor') && m.nome_normalizado === nomeNorm);
  return r ? { destinatario: r.nome_normalizado, webhook_url: r.webhook_url } : null;
}
function supervisoresEquipe(equipe){
  return ativos().filter(m => m.papel === 'supervisor' && norm(m.equipe) === norm(equipe))
    .map(m => ({ destinatario: m.nome_normalizado, webhook_url: m.webhook_url }));
}
function gerencia(){
  return ativos().filter(m => m.papel === 'gerente')
    .map(m => ({ destinatario: m.nome_normalizado, webhook_url: m.webhook_url }));
}
`;

const nodes = [];
const connections = {};
function add(n) { nodes.push(n); return n; }
function codeNode(name, pos, jsCode, extra) {
  return add({ parameters: Object.assign({ jsCode }, extra || {}), type: 'n8n-nodes-base.code', typeVersion: 2, position: pos, id: 'reinc-' + name.replace(/\W+/g, '-').toLowerCase(), name });
}
function connect(from, to, opts) {
  opts = opts || {}; const type = opts.type || 'main'; const outIdx = opts.outIndex || 0;
  connections[from] = connections[from] || {};
  connections[from][type] = connections[from][type] || [];
  while (connections[from][type].length <= outIdx) connections[from][type].push([]);
  connections[from][type][outIdx].push({ node: to, type, index: opts.inIndex || 0 });
}

// Start — Schedule semanal, segunda (triggerAtDay=[1]) 07:30
add({
  parameters: { rule: { interval: [{ field: 'weeks', triggerAtDay: [1], triggerAtHour: 7, triggerAtMinute: 30 }] } },
  type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.3, position: [-1400, 0],
  id: 'reinc-start', name: 'Start'
});

// (próximas tasks adicionam nós aqui)

connect('Start', 'carregar dados');

const wf = {
  name: 'Supervisor IA - Reincidencia',
  nodes, connections, pinData: {}, active: false,
  settings: { executionOrder: 'v1' }, meta: { templateCredsSetupCompleted: true }, tags: []
};
fs.writeFileSync(OUT, JSON.stringify(wf, null, 2), 'utf8');
console.log('gerado:', OUT, '| nós:', nodes.length);
