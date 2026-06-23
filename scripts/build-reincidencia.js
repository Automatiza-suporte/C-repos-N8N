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
  \`SELECT ticket_id, TRIM(COALESCE(NULLIF(TRIM(equipe_responsavel), ''), equipe)) AS equipe, responsavel_ticket, nota, sentimento_cliente, falhas,
          (DATE(data_finalizacao) >= CURDATE() - INTERVAL 7 DAY) AS dentro7d
   FROM ticket_analise_ia
   WHERE DATE(data_finalizacao) BETWEEN CURDATE() - INTERVAL 14 DAY AND CURDATE() - INTERVAL 1 DAY
     AND LOWER(TRIM(COALESCE(NULLIF(TRIM(equipe_responsavel), ''), equipe))) IN (?)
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

// contar reincidencia — parse + contagem determinística + roteamento
codeNode('contar reincidencia', [-600, 0], HELPERS + ROUTING +
`const TAXONOMIA = ${JSON.stringify(TAXONOMIA)};
function parseCategorias(text, taxonomia){
  const s = String(text == null ? '' : text);
  const i = s.indexOf('{'), j = s.lastIndexOf('}');
  if (i < 0 || j <= i) return {};
  let obj; try { obj = JSON.parse(s.slice(i, j + 1)); } catch (e) { return {}; }
  if (!obj || typeof obj !== 'object') return {};
  const set = new Set(taxonomia);
  const out = Object.create(null);
  for (const k of Object.keys(obj)) {
    let cats = obj[k]; if (!Array.isArray(cats)) cats = [cats];
    const limpas = cats.map(c => norm(c)).filter(c => set.has(c));
    out[String(k)] = limpas.length ? Array.from(new Set(limpas)) : ['outros'];
  }
  return out;
}
function analisarReincidencia(candidatos, classes, teamWeek){
  const analistas = [];
  const teamMap = {};
  // mescla todas as classificações num único mapa ticket_id -> categorias (independente da
  // ordem/alinhamento dos itens da IA; ticket_id é único globalmente). proto nulo evita
  // colisão com chaves herdadas (ex.: ticket_id 'constructor').
  const byTicket = Object.assign(Object.create(null), ...(classes || []).filter(Boolean));
  for (let i = 0; i < candidatos.length; i++) {
    const c = candidatos[i];
    const catCount = {}, catEx = {};
    for (const t of (c.tickets || [])) {
      const cats = byTicket[String(t.ticket_id)] || [];
      for (const cat of cats) {
        if (t.dentro7d) {
          if (!catCount[cat]) catCount[cat] = new Set();
          catCount[cat].add(String(t.ticket_id));
          if (!catEx[cat]) catEx[cat] = [];
          if (catEx[cat].length < 3) catEx[cat].push(t.falhas);
        }
        if (teamWeek) {
          const ek = norm(t.equipe);
          if (!teamMap[ek]) teamMap[ek] = { equipe: String(t.equipe == null ? '' : t.equipe).trim(), cats: {} };
          if (!teamMap[ek].cats[cat]) teamMap[ek].cats[cat] = new Set();
          teamMap[ek].cats[cat].add(c.nome_normalizado);
        }
      }
    }
    const recorrentes = Object.keys(catCount).filter(cat => catCount[cat].size >= 2)
      .map(cat => ({ categoria: cat, qtd: catCount[cat].size, exemplos: catEx[cat] || [] }));
    if (recorrentes.length) {
      const eqs = Array.from(new Set((c.tickets || []).filter(t => t.dentro7d).map(t => String(t.equipe == null ? '' : t.equipe).trim()).filter(Boolean)));
      analistas.push({ nome_normalizado: c.nome_normalizado, nome_exibicao: c.nome_exibicao, equipes: eqs, recorrentes });
    }
  }
  const equipes = [];
  if (teamWeek) {
    for (const ek of Object.keys(teamMap)) {
      const tm = teamMap[ek];
      const sis = Object.keys(tm.cats).filter(cat => tm.cats[cat].size >= 2)
        .map(cat => ({ categoria: cat, analistas: Array.from(tm.cats[cat]) }));
      if (sis.length) equipes.push({ equipe: tm.equipe, sistemicas: sis });
    }
  }
  return { analistas, equipes };
}
// ---fim helpers---
const dados = $('carregar dados').first().json;
const mapa = dados.mapa;
const candidatos = $('pré-gate analista').all().map(f => f.json);
const classes = $input.all().map(item => parseCategorias(String(item.json.output || item.json.text || ''), TAXONOMIA));
const res = analisarReincidencia(candidatos, classes, !!dados.rodarEquipe);

const saida = [];
for (const a of res.analistas) {
  const linhas = a.recorrentes.map(r => '• ' + r.categoria + ' (' + r.qtd + 'x) — ex.: ' + (r.exemplos || []).join(' | '));
  const content = ['**🔁 Reincidência semanal — ' + a.nome_exibicao + '**', 'Equipe(s): ' + a.equipes.join(', '),
    'Categorias recorrentes (≥2 tickets nos últimos 7 dias):', '', ...linhas].join('\\n');
  const destinos = [];
  for (const eq of a.equipes) for (const s of supervisoresEquipe(eq)) destinos.push(s);
  const vistos = new Set();
  for (const d of destinos) {
    if (vistos.has(d.destinatario)) continue; vistos.add(d.destinatario);
    saida.push({ json: { tipo: 'reincidencia_analista', destinatario: d.destinatario + '|' + a.nome_normalizado, webhook_url: d.webhook_url, content } });
  }
}
for (const e of res.equipes) {
  const linhas = e.sistemicas.map(s => '• ' + s.categoria + ' — ' + s.analistas.length + ' analistas');
  const content = ['**🏢 Reincidência sistêmica (quinzenal) — ' + e.equipe + '**',
    'Categorias afetando 2+ analistas (últimos 14 dias):', '', ...linhas].join('\\n');
  for (const g of gerencia()) {
    saida.push({ json: { tipo: 'reincidencia_equipe', destinatario: g.destinatario + '|' + norm(e.equipe), webhook_url: g.webhook_url, content } });
  }
}
return saida;`);

// preparar envio — idempotência (CURDATE) + chunk 2000
codeNode('preparar envio', [-380, 0], HELPERS + '// ---fim helpers---\n' + MYSQL +
`const entrada = $input.all().map(i => i.json).filter(x => x && x.webhook_url && x.tipo && x.destinatario);
if (!entrada.length) { connection.end(); return []; }

const jaEnviados = await new Promise((resolve, reject) => {
  connection.query("SELECT tipo, destinatario FROM discord_envios WHERE data_ref = CURDATE()", (e, r) => e ? reject(e) : resolve(r));
});
connection.end();
const visto = new Set(jaEnviados.map(r => r.tipo + '|' + r.destinatario));

const saida = [];
for (const m of entrada) {
  if (visto.has(m.tipo + '|' + m.destinatario)) continue; // idempotência
  const partes = chunk2000(m.content);
  partes.forEach((p, idx) => {
    saida.push({ json: { tipo: m.tipo, destinatario: m.destinatario, webhook_url: m.webhook_url, content: p, parte: idx + 1, total_partes: partes.length } });
  });
}
return saida;`);

add({
  parameters: {
    method: 'POST', url: '={{ $json.webhook_url }}',
    sendBody: true, specifyBody: 'json',
    jsonBody: '={{ JSON.stringify({ content: $json.content }) }}',
    options: { batching: { batch: { batchSize: 1, batchInterval: 1200 } }, response: { response: { fullResponse: true } } }
  },
  type: 'n8n-nodes-base.httpRequest', typeVersion: 4.4, position: [-160, 0],
  id: 'reinc-post', name: 'POST Discord', retryOnFail: true, waitBetweenTries: 3000, onError: 'continueRegularOutput'
});

codeNode('registrar envio', [60, 0],
`function decidirRegistros(posts, fontesAll){
  const grupos = {};
  for (let i = 0; i < posts.length; i++) {
    const resp = (posts[i] && posts[i].json) || {};
    const sc = resp.statusCode;
    const ok = (typeof sc === 'number') ? (sc >= 200 && sc < 300) : false;
    const src = ((fontesAll[i] || {}).json) || {};
    if (!src.tipo || !src.destinatario) continue;
    const k = src.tipo + '|' + src.destinatario;
    if (!grupos[k]) grupos[k] = { tipo: src.tipo, destinatario: src.destinatario, todasOk: true };
    if (!ok) grupos[k].todasOk = false;
  }
  return Object.values(grupos).filter(g => g.todasOk).map(g => ({ tipo: g.tipo, destinatario: g.destinatario }));
}
// ---fim helpers---
` + MYSQL +
`const posts = $input.all();
const fontesAll = $('preparar envio').all();
const registros = decidirRegistros(posts, fontesAll);
for (const r of registros) {
  await new Promise((resolve, reject) => connection.query(
    "INSERT IGNORE INTO discord_envios (data_ref, tipo, destinatario, enviado_em) VALUES (CURDATE(), ?, ?, NOW())",
    [r.tipo, r.destinatario], (e, x) => e ? reject(e) : resolve(x)));
}
connection.end();
return $input.all();`);

// conexões
connect('Start', 'carregar dados');
connect('carregar dados', 'pré-gate analista');
connect('pré-gate analista', 'classificar falhas');
connect('OpenAI Chat', 'classificar falhas', { type: 'ai_languageModel' });
connect('classificar falhas', 'contar reincidencia');
connect('contar reincidencia', 'preparar envio');
connect('preparar envio', 'POST Discord');
connect('POST Discord', 'registrar envio');

const wf = {
  name: 'Supervisor IA - Reincidencia',
  nodes, connections, pinData: {}, active: false,
  settings: { executionOrder: 'v1' }, meta: { templateCredsSetupCompleted: true }, tags: []
};
fs.writeFileSync(OUT, JSON.stringify(wf, null, 2), 'utf8');
console.log('gerado:', OUT, '| nós:', nodes.length);
