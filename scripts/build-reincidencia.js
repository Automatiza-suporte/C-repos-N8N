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

// carregar dados — 14d de tickets com falhas, flag dentro7d, mapa, paridade ISO week
codeNode('carregar dados', [-1200, 0],
`function isoWeekNumber(d){
  const date = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNum = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - dayNum + 3);
  const firstThursday = new Date(Date.UTC(date.getUTCFullYear(), 0, 4));
  const fDay = (firstThursday.getUTCDay() + 6) % 7;
  firstThursday.setUTCDate(firstThursday.getUTCDate() - fDay + 3);
  return 1 + Math.round((date - firstThursday) / 604800000);
}
function rodarEquipeFor(d){ return isoWeekNumber(d) % 2 === 0; }
// ---fim helpers---
` + MYSQL +
`const equipes = ['equipe vermelha','equipe amarela','banco de dados','equipe verde','equipe azul','fiscal','receptivo automatiza'];
function q(sql, params){ return new Promise((resolve, reject) => connection.query(sql, params, (e, r) => e ? reject(e) : resolve(r))); }

const tickets = await q(
  \`SELECT ticket_id, TRIM(equipe) AS equipe, responsavel_ticket, nota, sentimento_cliente, falhas,
          (DATE(data_finalizacao) >= CURDATE() - INTERVAL 7 DAY) AS dentro7d
   FROM ticket_analise_ia
   WHERE DATE(data_finalizacao) BETWEEN CURDATE() - INTERVAL 14 DAY AND CURDATE() - INTERVAL 1 DAY
     AND LOWER(TRIM(equipe)) IN (?)
     AND falhas IS NOT NULL AND TRIM(falhas) <> ''\`,
  [equipes]
);

const mapa = await q("SELECT nome_normalizado, nome_exibicao, equipe, papel, webhook_url, ativo FROM colaborador_discord WHERE ativo = 'S'");
connection.end();

const rodarEquipe = rodarEquipeFor(new Date());
return [{ json: { tickets, mapa, rodarEquipe } }];`);

// pré-gate analista — seleciona candidatos p/ classificação (controle de custo)
codeNode('pré-gate analista', [-1000, 0], HELPERS +
`function selecionarCandidatos(tickets, teamWeek){
  const por = {};
  for (const t of (tickets || [])) {
    const k = norm(t.responsavel_ticket); if (!k) continue;
    const falha = String(t.falhas == null ? '' : t.falhas).trim(); if (!falha) continue;
    const dentro7d = (t.dentro7d === 1 || t.dentro7d === true || t.dentro7d === '1');
    if (!por[k]) por[k] = { nome_normalizado: k, nome_exibicao: String(t.responsavel_ticket).trim(), tickets: [] };
    por[k].tickets.push({ ticket_id: t.ticket_id, falhas: falha, dentro7d, equipe: String(t.equipe == null ? '' : t.equipe).trim() });
  }
  const out = [];
  for (const k of Object.keys(por)) {
    const c = por[k];
    if (teamWeek) {
      if (c.tickets.length >= 1) out.push(c);
    } else {
      const t7 = c.tickets.filter(x => x.dentro7d);
      if (t7.length >= 2) out.push({ nome_normalizado: c.nome_normalizado, nome_exibicao: c.nome_exibicao, tickets: t7 });
    }
  }
  return out;
}
// ---fim helpers---
const dados = $('carregar dados').first().json;
const cands = selecionarCandidatos(dados.tickets || [], !!dados.rodarEquipe);
return cands.map(c => ({ json: c }));`);

// OpenAI Chat (modelo) + classificar falhas (agent)
add({
  parameters: { model: { __rl: true, value: 'gpt-4.1-mini', mode: 'list', cachedResultName: 'gpt-4.1-mini' }, options: {} },
  type: '@n8n/n8n-nodes-langchain.lmChatOpenAi', typeVersion: 1.3, position: [-820, 200],
  id: 'reinc-chat', name: 'OpenAI Chat',
  credentials: { openAiApi: { id: '2Vtd23TybQm9YpmU', name: 'OpenAI account' } }
});

add({
  parameters: { promptType: 'define', text:
`=Você classifica falhas de atendimento ao cliente em categorias FIXAS. Para cada ticket abaixo, atribua uma ou mais categorias, usando SOMENTE esta lista (exatamente estes rótulos):
relacionamento, comunicacao, rapidez, acompanhamento, proatividade, organizacao, resolucao, tecnica, registro, encerramento, outros.

Definições:
- relacionamento: falta de cordialidade/educação/empatia/profissionalismo
- comunicacao: falta de clareza/comunicação com o cliente
- rapidez: demora/lentidão imputável ao atendente
- acompanhamento: não retornou / sem follow-up
- proatividade: passivo, não antecipou
- organizacao: desorganização / condução confusa
- resolucao: não tentou resolver / resolução incompleta
- tecnica: erro técnico do próprio atendente
- registro: não registrou contato/tentativa (telefonia/documentação)
- encerramento: encerrou sem aguardar prazo / sem justificativa
- outros: não se encaixa nas categorias acima

Responda SOMENTE com um JSON válido, sem texto extra nem comentários, no formato:
{"<ticket_id>": ["categoria", ...], ...}

Tickets (ticket_id e texto da falha):
{{ JSON.stringify(($json.tickets || []).map(t => ({ ticket_id: t.ticket_id, falha: t.falhas }))) }}`,
    options: {} },
  type: '@n8n/n8n-nodes-langchain.agent', typeVersion: 3.1, position: [-820, 0],
  id: 'reinc-classificar', name: 'classificar falhas', retryOnFail: true, onError: 'continueRegularOutput'
});

connect('Start', 'carregar dados');
connect('carregar dados', 'pré-gate analista');

const wf = {
  name: 'Supervisor IA - Reincidencia',
  nodes, connections, pinData: {}, active: false,
  settings: { executionOrder: 'v1' }, meta: { templateCredsSetupCompleted: true }, tags: []
};
fs.writeFileSync(OUT, JSON.stringify(wf, null, 2), 'utf8');
console.log('gerado:', OUT, '| nós:', nodes.length);
