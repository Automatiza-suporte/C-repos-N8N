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

// montar alertas — motivos + destinatários + mensagem (100% determinístico)
codeNode('montar alertas', [-1000, 0], HELPERS +
`function motivosDe(t){
  const motivos = [];
  if (norm(t.sentimento_cliente) === 'negativo') motivos.push('Sentimento negativo');
  const risco = norm(t.risco_cancelamento);
  if (risco === 'medio' || risco === 'alto') motivos.push('Risco de cancelamento (' + risco + ')');
  const nota = num(t.nota); const qual = norm(t.qualidade_atendimento);
  if (nota != null && nota <= 6 && (qual === 'ruim' || qual === 'regular')) motivos.push('Nota ' + nota + '/10 — qualidade ' + qual);
  return motivos;
}
function ativos(mapa){ return (mapa || []).filter(m => (m.ativo == null || m.ativo === 'S') && m.webhook_url); }
function analistaDe(mapa, nome){
  const r = ativos(mapa).find(m => m.papel === 'analista' && norm(m.nome_normalizado) === norm(nome));
  return r ? { papel: 'analista', destinatarioNome: r.nome_normalizado, webhook_url: r.webhook_url } : null;
}
function supervisoresDe(mapa, equipe){
  return ativos(mapa).filter(m => m.papel === 'supervisor' && norm(m.equipe) === norm(equipe))
    .map(m => ({ papel: 'supervisor', destinatarioNome: m.nome_normalizado, webhook_url: m.webhook_url }));
}
function montarAlertas(tickets, mapa){
  const saida = [];
  for (const t of (tickets || [])) {
    const motivos = motivosDe(t);
    if (!motivos.length) continue;
    const dataRef = String(t.data_finalizacao == null ? '' : t.data_finalizacao).slice(0, 10);
    if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(dataRef)) continue;
    const responsavel = String(t.responsavel == null ? '' : t.responsavel).trim();
    const filial = String(t.cliente_filial == null ? '' : t.cliente_filial).trim() || 'não informada';
    const resumo = String(t.resumo == null ? '' : t.resumo).trim() || 'não informado';
    const falha = String(t.falhas == null ? '' : t.falhas).trim() || 'não informada';
    const content = [
      '🚨 Alerta de atendimento — Ticket #' + t.ticket_id,
      '👤 Responsável: ' + (responsavel || 'não informado'),
      '🏢 Filial: ' + filial,
      '⚠️ Motivo: ' + motivos.join('; '),
      '📝 Resumo: ' + resumo,
      '❌ Falha detectada: ' + falha
    ].join('\\n');
    const destinos = [];
    const ana = analistaDe(mapa, responsavel);
    if (ana) destinos.push(ana);
    for (const s of supervisoresDe(mapa, t.equipe)) destinos.push(s);
    const vistosWebhook = new Set();
    for (const d of destinos) {
      if (vistosWebhook.has(d.webhook_url)) continue; // um alerta por canal por ticket
      vistosWebhook.add(d.webhook_url);
      const destinatario = String(t.ticket_id) + '::' + d.papel + '::' + d.destinatarioNome;
      saida.push({ tipo: 'alerta_critico', destinatario, data_ref: dataRef, webhook_url: d.webhook_url, content });
    }
  }
  return saida;
}
// ---fim helpers---
const dados = $('carregar candidatos').first().json;
return montarAlertas(dados.tickets || [], dados.mapa || []).map(j => ({ json: j }));`);

// preparar envio — idempotência (por ticket/canal, estável) + chunk 2000
codeNode('preparar envio', [-780, 0], HELPERS +
`function keyOf(data_ref, tipo, destinatario){ return String(data_ref == null ? '' : data_ref).slice(0,10) + '|' + tipo + '|' + destinatario; }
function filtrarPendentes(entrada, jaEnviados){
  const visto = new Set((jaEnviados || []).map(r => keyOf(r.data_ref, r.tipo, r.destinatario)));
  return (entrada || []).filter(m => !visto.has(keyOf(m.data_ref, m.tipo, m.destinatario)));
}
// ---fim helpers---
` + MYSQL +
`const entrada = $input.all().map(i => i.json).filter(x => x && x.webhook_url && x.tipo && x.destinatario && x.data_ref);
if (!entrada.length) { connection.end(); return []; }

const jaEnviados = await new Promise((resolve, reject) => {
  connection.query("SELECT DATE_FORMAT(data_ref, '%Y-%m-%d') AS data_ref, tipo, destinatario FROM discord_envios WHERE tipo = 'alerta_critico'", (e, r) => e ? reject(e) : resolve(r));
});
connection.end();

const pendentes = filtrarPendentes(entrada, jaEnviados);
const saida = [];
for (const m of pendentes) {
  const partes = chunk2000(m.content);
  partes.forEach((p, idx) => {
    saida.push({ json: { tipo: m.tipo, destinatario: m.destinatario, data_ref: m.data_ref, webhook_url: m.webhook_url, content: p, parte: idx + 1, total_partes: partes.length } });
  });
}
return saida;`);

// POST Discord
add({
  parameters: {
    method: 'POST', url: '={{ $json.webhook_url }}',
    sendBody: true, specifyBody: 'json',
    jsonBody: '={{ JSON.stringify({ content: $json.content }) }}',
    options: { batching: { batch: { batchSize: 1, batchInterval: 1200 } }, response: { response: { fullResponse: true } } }
  },
  type: 'n8n-nodes-base.httpRequest', typeVersion: 4.4, position: [-560, 0],
  id: 'alerta-post', name: 'POST Discord', retryOnFail: true, waitBetweenTries: 3000, onError: 'continueRegularOutput'
});

// registrar envio — INSERT IGNORE só dos grupos 100% ok
codeNode('registrar envio', [-340, 0],
`function decidirRegistros(posts, fontesAll){
  const grupos = {};
  for (let i = 0; i < posts.length; i++) {
    const resp = (posts[i] && posts[i].json) || {};
    const sc = resp.statusCode;
    const ok = (typeof sc === 'number') ? (sc >= 200 && sc < 300) : false;
    const src = ((fontesAll[i] || {}).json) || {};
    if (!src.tipo || !src.destinatario || !src.data_ref) continue;
    const k = src.data_ref + '|' + src.tipo + '|' + src.destinatario;
    if (!grupos[k]) grupos[k] = { data_ref: src.data_ref, tipo: src.tipo, destinatario: src.destinatario, todasOk: true };
    if (!ok) grupos[k].todasOk = false;
  }
  return Object.values(grupos).filter(g => g.todasOk).map(g => ({ data_ref: g.data_ref, tipo: g.tipo, destinatario: g.destinatario }));
}
// ---fim helpers---
` + MYSQL +
`const posts = $input.all();
const fontesAll = $('preparar envio').all();
const registros = decidirRegistros(posts, fontesAll);
for (const r of registros) {
  await new Promise((resolve, reject) => connection.query(
    "INSERT IGNORE INTO discord_envios (data_ref, tipo, destinatario, enviado_em) VALUES (?, ?, ?, NOW())",
    [r.data_ref, r.tipo, r.destinatario], (e, x) => e ? reject(e) : resolve(x)));
}
connection.end();
return $input.all();`);

// conexões
connect('Start', 'carregar candidatos');
connect('carregar candidatos', 'montar alertas');
connect('montar alertas', 'preparar envio');
connect('preparar envio', 'POST Discord');
connect('POST Discord', 'registrar envio');

const wf = {
  name: 'Supervisor IA - Alertas Criticos',
  nodes, connections, pinData: {}, active: false,
  settings: { executionOrder: 'v1' }, meta: { templateCredsSetupCompleted: true }, tags: []
};
fs.writeFileSync(OUT, JSON.stringify(wf, null, 2), 'utf8');
console.log('gerado:', OUT, '| nós:', nodes.length);
