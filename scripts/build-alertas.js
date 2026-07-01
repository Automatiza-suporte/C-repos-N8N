const fs = require('fs');
const path = require('path');
const OUT = path.join(__dirname, '..', 'projeto', 'Supervisor IA - Alertas Criticos.json');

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
`;

const nodes = [];
const connections = {};
function add(n) { nodes.push(n); return n; }
function codeNode(name, pos, jsCode, extra) {
  return add({ parameters: Object.assign({ jsCode }, extra || {}), type: 'n8n-nodes-base.code', typeVersion: 2, position: pos, id: 'alerta-' + name.replace(/\W+/g, '-').toLowerCase(), name });
}
function connect(from, to, opts) {
  opts = opts || {}; const type = opts.type || 'main'; const outIdx = opts.outIndex || 0;
  connections[from] = connections[from] || {};
  connections[from][type] = connections[from][type] || [];
  while (connections[from][type].length <= outIdx) connections[from][type].push([]);
  connections[from][type][outIdx].push({ node: to, type, index: opts.inIndex || 0 });
}

// Start — Schedule a cada 30 minutos
add({
  parameters: { rule: { interval: [{ field: 'minutes', minutesInterval: 30 }] } },
  type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.3, position: [-1400, 0],
  id: 'alerta-start', name: 'Start'
});

// carregar candidatos — tickets críticos resolvidos a partir de DATA_CORTE + mapa
codeNode('carregar candidatos', [-1200, 0], MYSQL +
`const DATA_CORTE = '2026-07-01'; // AJUSTE para o dia em que ativar o fluxo (só alerta resolvidos >= esta data)
function q(sql, params){ return new Promise((resolve, reject) => connection.query(sql, params, (e, r) => e ? reject(e) : resolve(r))); }

const tickets = await q(
  \`SELECT ticket_id,
          COALESCE(NULLIF(TRIM(responsavel_ticket), ''), responsavel) AS responsavel,
          TRIM(COALESCE(NULLIF(TRIM(equipe_responsavel), ''), equipe)) AS equipe,
          cliente_filial, sentimento_cliente, risco_cancelamento, nota, qualidade_atendimento,
          resumo, falhas,
          DATE_FORMAT(data_finalizacao, '%Y-%m-%d %H:%i:%s') AS data_finalizacao
   FROM ticket_analise_ia
   WHERE DATE(data_finalizacao) >= ?
     AND ( LOWER(TRIM(sentimento_cliente)) = 'negativo'
        OR LOWER(TRIM(risco_cancelamento)) IN ('medio','alto')
        OR ( nota <= 6 AND LOWER(TRIM(qualidade_atendimento)) IN ('ruim','regular') ) )\`,
  [DATA_CORTE]
);

const mapa = await q("SELECT nome_normalizado, equipe, papel, webhook_url, ativo FROM colaborador_discord WHERE ativo = 'S'");
connection.end();
return [{ json: { tickets, mapa } }];`);

// (demais nós entram nas próximas tasks)

// conexões (completadas na Task 6)
connect('Start', 'carregar candidatos');

const wf = {
  name: 'Supervisor IA - Alertas Criticos',
  nodes, connections, pinData: {}, active: false,
  settings: { executionOrder: 'v1' }, meta: { templateCredsSetupCompleted: true }, tags: []
};
fs.writeFileSync(OUT, JSON.stringify(wf, null, 2), 'utf8');
console.log('gerado:', OUT, '| nós:', nodes.length);
