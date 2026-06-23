const fs = require('fs');
const path = require('path');
const OUT = path.join(__dirname, '..', 'projeto', 'Supervisor IA - Comunicacao Discord.json');

const MYSQL = "const mysql = require('mysql');\nconst connection = mysql.createConnection({ host: '127.0.0.1', user: 'n8n', password: 'senha123', database: 'movidesk', port: 3306 });\n\n";

// Helpers compartilhados (injetados nos nós Code)
const HELPERS = `
function norm(s){ return String(s == null ? '' : s).trim().toLowerCase().replace(/\\s+/g, ' '); }
function num(x){ const n = Number(x); return Number.isFinite(n) ? n : null; }
function horasUteis(ini, fim){
  // horas úteis Seg–Sex 08:00–18:00 entre dois timestamps 'YYYY-MM-DD HH:MM:SS'
  // (trata os valores como horário local de parede; sem conversão de fuso)
  function parse(s){
    if (s == null) return null;
    const m = String(s).match(/(\\d{4})-(\\d{2})-(\\d{2})[T ](\\d{2}):(\\d{2}):(\\d{2})/);
    if (!m) return null;
    return new Date(+m[1], +m[2]-1, +m[3], +m[4], +m[5], +m[6]);
  }
  const a = parse(ini), b = parse(fim);
  if (!a || !b || b <= a) return null;
  const H1 = 8, H2 = 18;
  let total = 0, guard = 0;
  let cur = new Date(a.getFullYear(), a.getMonth(), a.getDate());
  const fimMs = b.getTime();
  while (cur.getTime() <= fimMs && guard < 4000) {
    guard++;
    const dow = cur.getDay();
    if (dow >= 1 && dow <= 5) {
      const ws = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate(), H1).getTime();
      const we = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate(), H2).getTime();
      const from = Math.max(a.getTime(), ws);
      const to = Math.min(fimMs, we);
      if (to > from) total += (to - from);
    }
    cur = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() + 1);
  }
  return Math.round((total / 3600000) * 100) / 100;
}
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

// Roteamento: requer 'mapa' (array colaborador_discord) no escopo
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
  return add({ parameters: Object.assign({ jsCode }, extra || {}), type: 'n8n-nodes-base.code', typeVersion: 2, position: pos, id: 'disc-' + name.replace(/\W+/g, '-').toLowerCase(), name });
}
function connect(from, to, opts) {
  opts = opts || {}; const type = opts.type || 'main'; const outIdx = opts.outIndex || 0;
  connections[from] = connections[from] || {};
  connections[from][type] = connections[from][type] || [];
  while (connections[from][type].length <= outIdx) connections[from][type].push([]);
  connections[from][type][outIdx].push({ node: to, type, index: opts.inIndex || 0 });
}

// Start
add({
  parameters: { rule: { interval: [{ field: 'days', triggerAtHour: 7 }] } },
  type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.3, position: [-1400, 0],
  id: 'disc-start', name: 'Start'
});

// Task 3: carregar dados
codeNode('carregar dados', [-1200, 0], MYSQL +
`// Equipes: Equipe Vermelha, Equipe Amarela, Banco de Dados, Equipe Verde, Equipe Azul, Fiscal, Receptivo Automatiza
const equipes = ['equipe vermelha','equipe amarela','banco de dados','equipe verde','equipe azul','fiscal','receptivo automatiza'];

function q(sql, params) {
  return new Promise((resolve, reject) => connection.query(sql, params, (e, r) => e ? reject(e) : resolve(r)));
}

const analises = await q(
  \`SELECT ticket_id, TRIM(COALESCE(NULLIF(TRIM(equipe_responsavel), ''), equipe)) AS equipe, responsavel_ticket, nota, sentimento_cliente, risco_cancelamento,
          qualidade_atendimento, classificacao_ticket, falhas,
          DATE_FORMAT(data_abertura, '%Y-%m-%d %H:%i:%s') AS data_abertura,
          DATE_FORMAT(data_finalizacao, '%Y-%m-%d %H:%i:%s') AS data_finalizacao
   FROM ticket_analise_ia
   WHERE DATE(data_finalizacao) = CURDATE() - INTERVAL 1 DAY
     AND LOWER(TRIM(COALESCE(NULLIF(TRIM(equipe_responsavel), ''), equipe))) IN (?)\`,
  [equipes]
);

const hist = await q(
  \`SELECT TRIM(COALESCE(NULLIF(TRIM(equipe_responsavel), ''), equipe)) AS equipe, DATE(data_finalizacao) AS dia,
          COUNT(*) AS volume,
          AVG(nota) AS nota_media,
          SUM(LOWER(TRIM(risco_cancelamento)) = 'alto') AS qtd_risco_alto,
          SUM(LOWER(TRIM(sentimento_cliente)) = 'negativo') AS qtd_sent_neg
   FROM ticket_analise_ia
   WHERE DATE(data_finalizacao) BETWEEN CURDATE() - INTERVAL 7 DAY AND CURDATE() - INTERVAL 1 DAY
     AND LOWER(TRIM(COALESCE(NULLIF(TRIM(equipe_responsavel), ''), equipe))) IN (?)
   GROUP BY TRIM(COALESCE(NULLIF(TRIM(equipe_responsavel), ''), equipe)), DATE(data_finalizacao)\`,
  [equipes]
);

const mapa = await q("SELECT nome_normalizado, nome_exibicao, equipe, papel, webhook_url, ativo FROM colaborador_discord WHERE ativo = 'S'");

connection.end();
return [{ json: { analises, hist, mapa } }];`);

// Task 4: agregar analistas
codeNode('agregar analistas', [-1000, -300], HELPERS + ROUTING +
`const dados = $('carregar dados').first().json;
const mapa = dados.mapa;
const grupos = {};

for (const t of dados.analises) {
  const k = norm(t.responsavel_ticket);
  if (!k) continue;
  if (!grupos[k]) grupos[k] = {
    nome_normalizado: k, nome_exibicao: String(t.responsavel_ticket).trim(),
    equipes: [], qtd: 0, somaNota: 0, nNota: 0,
    sent: { positivo: 0, neutro: 0, negativo: 0 },
    somaTempo: 0, nTempo: 0, risco_alto: 0,
    qualidade: { otima: 0, boa: 0, regular: 0, ruim: 0 }, falhas: []
  };
  const g = grupos[k];
  g.qtd++;
  if (!g.equipes.includes(String(t.equipe).trim())) g.equipes.push(String(t.equipe).trim());
  const nt = num(t.nota); if (nt !== null) { g.somaNota += nt; g.nNota++; }
  const s = norm(t.sentimento_cliente); if (g.sent[s] !== undefined) g.sent[s]++;
  const tempo = horasUteis(t.data_abertura, t.data_finalizacao); if (tempo !== null) { g.somaTempo += tempo; g.nTempo++; }
  if (norm(t.risco_cancelamento) === 'alto') g.risco_alto++;
  const ql = norm(t.qualidade_atendimento); if (g.qualidade[ql] !== undefined) g.qualidade[ql]++;
  const f = String(t.falhas == null ? '' : t.falhas).trim();
  if (f && g.falhas.length < 5) g.falhas.push(f);
}

return Object.values(grupos).filter(g => {
  // descarta analista sem nenhum destino (evita chamada desnecessária de IA)
  if (webhookPessoa(g.nome_normalizado)) return true;
  for (const eq of g.equipes) { if (supervisoresEquipe(eq).length > 0) return true; }
  return false;
}).map(g => ({ json: {
  tipo: 'feedback',
  nome_normalizado: g.nome_normalizado, nome_exibicao: g.nome_exibicao,
  equipes: g.equipes, qtd: g.qtd,
  nota_media: g.nNota ? Number((g.somaNota / g.nNota).toFixed(2)) : null,
  sent: g.sent, tempo_medio: g.nTempo ? Number((g.somaTempo / g.nTempo).toFixed(2)) : null,
  risco_alto: g.risco_alto, qualidade: g.qualidade, falhas: g.falhas
} }));`);

// Task 5: calcular rankings
codeNode('calcular rankings', [-1000, -100], HELPERS + ROUTING +
`const dados = $('carregar dados').first().json;
const mapa = dados.mapa;
const MIN_TICKETS = 3;

function novoAgg(nome) { return { nome: nome, qtd: 0, somaNota: 0, nNota: 0, somaTempo: 0, nTempo: 0 }; }
function acumular(g, t) {
  g.qtd++;
  const nt = num(t.nota); if (nt !== null) { g.somaNota += nt; g.nNota++; }
  const tp = horasUteis(t.data_abertura, t.data_finalizacao); if (tp !== null) { g.somaTempo += tp; g.nTempo++; }
}
function finalizar(mapAgg) {
  return Object.values(mapAgg).map(g => ({
    nome: g.nome, qtd: g.qtd,
    nota_media: g.nNota ? g.somaNota / g.nNota : 0,
    tempo_medio: g.nTempo ? g.somaTempo / g.nTempo : null
  }));
}

// agrega global (todas as equipes) e por equipe
const global = {};
const porEquipe = {};
for (const t of dados.analises) {
  const k = norm(t.responsavel_ticket); if (!k) continue;
  if (!global[k]) global[k] = novoAgg(String(t.responsavel_ticket).trim());
  acumular(global[k], t);
  const ek = norm(t.equipe);
  if (!porEquipe[ek]) porEquipe[ek] = { equipe: String(t.equipe == null ? '' : t.equipe).trim(), analistas: {} };
  if (!porEquipe[ek].analistas[k]) porEquipe[ek].analistas[k] = novoAgg(String(t.responsavel_ticket).trim());
  acumular(porEquipe[ek].analistas[k], t);
}

function top(lista, fmt) { return lista.slice(0, 10).map((x, i) => (i + 1) + '. ' + fmt(x)).join('\\n') || '(sem dados)'; }
function montarRanking(titulo, arr) {
  const topNota = arr.filter(x => x.qtd >= MIN_TICKETS).sort((a, b) => b.nota_media - a.nota_media);
  const topProd = arr.slice().sort((a, b) => b.qtd - a.qtd);
  const topTempo = arr.filter(x => x.tempo_medio !== null).sort((a, b) => a.tempo_medio - b.tempo_medio);
  const topGeral = arr.filter(x => x.qtd >= MIN_TICKETS)
    .map(x => ({ nome: x.nome, score: x.nota_media + Math.min(x.qtd, 20) / 20 }))
    .sort((a, b) => b.score - a.score);
  return [
    titulo, '',
    '__TOP 10 — Maiores notas__ (mín. ' + MIN_TICKETS + ' tickets)',
    top(topNota, x => x.nome + ' — ' + x.nota_media.toFixed(2)), '',
    '__TOP 10 — Produtividade__',
    top(topProd, x => x.nome + ' — ' + x.qtd + ' tickets'), '',
    '__TOP 10 — Menor tempo médio__',
    top(topTempo, x => x.nome + ' — ' + x.tempo_medio.toFixed(2) + 'h'), '',
    '__TOP 10 — Melhores atendentes__',
    top(topGeral, x => x.nome)
  ].join('\\n');
}

const saida = [];
// Gerência: ranking GLOBAL das 7 equipes
const contentGlobal = montarRanking('**🏆 Ranking diário — Geral (todas as equipes)**', finalizar(global));
for (const g of gerencia()) {
  saida.push({ json: { tipo: 'ranking', destinatario: g.destinatario + '::geral', webhook_url: g.webhook_url, content: contentGlobal } });
}
// Supervisores: ranking APENAS da própria equipe (não vê analistas de outras equipes)
const vistos = new Set();
for (const ek of Object.keys(porEquipe)) {
  const teamObj = porEquipe[ek];
  const content = montarRanking('**🏆 Ranking diário — ' + teamObj.equipe + '**', finalizar(teamObj.analistas));
  for (const s of supervisoresEquipe(teamObj.equipe)) {
    const chave = s.destinatario + '::' + ek;
    if (vistos.has(chave)) continue; vistos.add(chave);
    saida.push({ json: { tipo: 'ranking', destinatario: chave, webhook_url: s.webhook_url, content } });
  }
}
return saida;`);

// Task 6: detectar alertas
codeNode('detectar alertas', [-1000, 100], HELPERS + ROUTING +
`const dados = $('carregar dados').first().json;
const mapa = dados.mapa;

// média 7d por equipe
const histPorEquipe = {};
for (const h of dados.hist) {
  const k = norm(h.equipe);
  if (!histPorEquipe[k]) histPorEquipe[k] = { vol: [], risco: [], neg: [] };
  histPorEquipe[k].vol.push(num(h.volume) || 0);
  histPorEquipe[k].risco.push(num(h.qtd_risco_alto) || 0);
  histPorEquipe[k].neg.push(num(h.qtd_sent_neg) || 0);
}
function media(a){ return a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0; }

// agregado D-1 por equipe
const d1 = {};
for (const t of dados.analises) {
  const k = norm(t.equipe);
  if (!d1[k]) d1[k] = { equipe: String(t.equipe).trim(), volume: 0, somaNota: 0, nNota: 0, risco: 0, neg: 0 };
  const g = d1[k]; g.volume++;
  const nt = num(t.nota); if (nt !== null) { g.somaNota += nt; g.nNota++; }
  if (norm(t.risco_cancelamento) === 'alto') g.risco++;
  if (norm(t.sentimento_cliente) === 'negativo') g.neg++;
}

const itens = [];
for (const k of Object.keys(d1)) {
  const g = d1[k];
  const base = histPorEquipe[k] || { vol: [], risco: [], neg: [] };
  const mVol = media(base.vol), mRisco = media(base.risco), mNeg = media(base.neg);
  const notaMedia = g.nNota ? g.somaNota / g.nNota : null;
  const sinais = [];

  if (mVol > 0 && Math.abs(g.volume - mVol) / mVol > 0.5)
    sinais.push('Volume: ' + g.volume + ' vs média ' + mVol.toFixed(1) + ' (' + (g.volume >= mVol ? '+' : '') + (((g.volume - mVol) / mVol) * 100).toFixed(0) + '%)');
  if (notaMedia !== null && notaMedia < 7)
    sinais.push('Nota média do dia: ' + notaMedia.toFixed(2) + ' (< 7)');
  if (g.risco >= Math.max(2, mRisco * 1.5))
    sinais.push('Pico de risco alto: ' + g.risco + ' (média ' + mRisco.toFixed(1) + ')');
  if (g.neg >= Math.max(2, mNeg * 1.5))
    sinais.push('Pico de sentimento negativo: ' + g.neg + ' (média ' + mNeg.toFixed(1) + ')');

  if (!sinais.length) continue;

  const content = ['**⚠️ Alerta operacional — ' + g.equipe + '**', '', ...sinais.map(s => '• ' + s), '', 'Investigar causa.'].join('\\n');
  function dedupDest(arr){ const v=new Set(); const o=[]; for(const d of arr){ if(v.has(d.destinatario)) continue; v.add(d.destinatario); o.push(d);} return o; }
  const destinos = dedupDest([].concat(supervisoresEquipe(g.equipe), gerencia()));
  for (const d of destinos) itens.push({ json: { tipo: 'alerta', destinatario: d.destinatario, webhook_url: d.webhook_url, content } });
}
return itens;`);

// Task 7: agregar equipes
codeNode('agregar equipes', [-1000, 320], HELPERS +
`const dados = $('carregar dados').first().json;
const grupos = {};

for (const t of dados.analises) {
  const k = norm(t.equipe); if (!k) continue;
  if (!grupos[k]) grupos[k] = {
    equipe: String(t.equipe).trim(), qtd: 0, somaNota: 0, nNota: 0,
    risco: { baixo: 0, medio: 0, alto: 0 }, assuntos: {}, falhas: []
  };
  const g = grupos[k]; g.qtd++;
  const nt = num(t.nota); if (nt !== null) { g.somaNota += nt; g.nNota++; }
  const rc = norm(t.risco_cancelamento); if (g.risco[rc] !== undefined) g.risco[rc]++;
  const cls = String(t.classificacao_ticket == null ? '' : t.classificacao_ticket).trim();
  if (cls) g.assuntos[cls] = (g.assuntos[cls] || 0) + 1;
  const f = String(t.falhas == null ? '' : t.falhas).trim();
  if (f && g.falhas.length < 5) g.falhas.push(f);
}

return Object.values(grupos).map(g => ({ json: {
  tipo: 'gerencial_agg', equipe: g.equipe, qtd: g.qtd,
  nota_media: g.nNota ? Number((g.somaNota / g.nNota).toFixed(2)) : null,
  risco: g.risco,
  principais_assuntos: Object.entries(g.assuntos).sort((a, b) => b[1] - a[1]).slice(0, 5).map(e => e[0] + ' (' + e[1] + ')'),
  falhas: g.falhas
} }));`);

// Task 8: IA nodes
add({
  parameters: { model: { __rl: true, value: 'gpt-4.1-mini', mode: 'list', cachedResultName: 'gpt-4.1-mini' }, options: {} },
  type: '@n8n/n8n-nodes-langchain.lmChatOpenAi', typeVersion: 1.3, position: [-820, 500],
  id: 'disc-chat', name: 'OpenAI Chat',
  credentials: { openAiApi: { id: '2Vtd23TybQm9YpmU', name: 'OpenAI account' } }
});

add({
  parameters: { promptType: 'define', text:
`=Você é um líder de qualidade dando feedback diário a um atendente de suporte. Escreva em português, tom respeitoso e motivador, curto (máx. 6 linhas). Use SOMENTE os dados abaixo; NÃO invente números nem fatos. Liste "Pontos fortes" e "Oportunidades" com base nas métricas e nas falhas.

Atendente: {{ $json.nome_exibicao }}
Tickets resolvidos: {{ $json.qtd }}
Nota média: {{ $json.nota_media }}
Sentimentos (pos/neu/neg): {{ $json.sent.positivo }}/{{ $json.sent.neutro }}/{{ $json.sent.negativo }}
Tempo médio (h): {{ $json.tempo_medio }}
Casos de risco alto: {{ $json.risco_alto }}
Falhas registradas: {{ JSON.stringify($json.falhas) }}`,
    options: {} },
  type: '@n8n/n8n-nodes-langchain.agent', typeVersion: 3.1, position: [-820, 300],
  id: 'disc-fb-ia', name: 'feedback IA', retryOnFail: true, onError: 'continueRegularOutput'
});

add({
  parameters: { promptType: 'define', text:
`=Você é um analista de gestão. Com base SOMENTE nos dados da equipe abaixo, escreva uma recomendação curta (máx. 4 linhas) para o supervisor. NÃO invente números.

Equipe: {{ $json.equipe }}
Tickets: {{ $json.qtd }}
Nota média: {{ $json.nota_media }}
Risco (baixo/medio/alto): {{ $json.risco.baixo }}/{{ $json.risco.medio }}/{{ $json.risco.alto }}
Principais assuntos: {{ JSON.stringify($json.principais_assuntos) }}
Falhas recorrentes: {{ JSON.stringify($json.falhas) }}`,
    options: {} },
  type: '@n8n/n8n-nodes-langchain.agent', typeVersion: 3.1, position: [-820, 100],
  id: 'disc-ger-ia', name: 'gerencial IA', retryOnFail: true, onError: 'continueRegularOutput'
});

// Task 9: montar feedback + montar gerencial
codeNode('montar feedback', [-600, 300], HELPERS + ROUTING +
`const dados = $('carregar dados').first().json;
const mapa = dados.mapa;
const fontes = $('agregar analistas').all();
const saida = [];

$input.all().forEach((item, i) => {
  let agg = null;
  try { const m = $('agregar analistas').itemMatching(i); if (m && m.json) agg = m.json; } catch (e) {}
  if (!agg) agg = ((fontes[i] || {}).json) || {};
  if (!agg.nome_normalizado) return;

  const textoIA = String(item.json.output || item.json.text || '').trim();
  const content = [
    '**📊 Feedback diário — ' + (agg.nome_exibicao || '') + '**',
    'Equipe(s): ' + (agg.equipes || []).join(', '),
    'Tickets resolvidos: ' + agg.qtd,
    'Nota média: ' + (agg.nota_media == null ? 'n/d' : agg.nota_media),
    'Sentimentos (pos/neu/neg): ' + agg.sent.positivo + '/' + agg.sent.neutro + '/' + agg.sent.negativo,
    'Tempo médio: ' + (agg.tempo_medio == null ? 'n/d' : agg.tempo_medio + 'h'),
    'Casos de risco alto: ' + agg.risco_alto,
    '',
    textoIA || '(sem comentário da IA)'
  ].join('\\n');

  const destinos = [];
  const pessoa = webhookPessoa(agg.nome_normalizado);
  if (pessoa) destinos.push(pessoa);
  for (const eq of (agg.equipes || [])) for (const s of supervisoresEquipe(eq)) destinos.push(s);

  const vistos = new Set();
  for (const d of destinos) {
    if (vistos.has(d.destinatario)) continue;
    vistos.add(d.destinatario);
    saida.push({ json: { tipo: 'feedback', destinatario: d.destinatario, webhook_url: d.webhook_url, content } });
  }
});
return saida;`);

codeNode('montar gerencial', [-600, 100], HELPERS + ROUTING +
`const dados = $('carregar dados').first().json;
const mapa = dados.mapa;
const fontes = $('agregar equipes').all();
const saida = [];

$input.all().forEach((item, i) => {
  let agg = null;
  try { const m = $('agregar equipes').itemMatching(i); if (m && m.json) agg = m.json; } catch (e) {}
  if (!agg) agg = ((fontes[i] || {}).json) || {};
  if (!agg.equipe) return;

  const textoIA = String(item.json.output || item.json.text || '').trim();
  const content = [
    '**📋 Relatório — ' + agg.equipe + '**',
    'Tickets: ' + agg.qtd,
    'Nota média: ' + (agg.nota_media == null ? 'n/d' : agg.nota_media),
    'Risco (baixo/medio/alto): ' + agg.risco.baixo + '/' + agg.risco.medio + '/' + agg.risco.alto,
    'Principais assuntos: ' + (agg.principais_assuntos || []).join('; '),
    'Falhas recorrentes: ' + (agg.falhas || []).join('; '),
    '',
    'Recomendação: ' + (textoIA || '(sem recomendação da IA)')
  ].join('\\n');

  const destinos = [].concat(supervisoresEquipe(agg.equipe), gerencia());
  const vistos = new Set();
  for (const d of destinos) {
    if (vistos.has(d.destinatario)) continue;
    vistos.add(d.destinatario);
    saida.push({ json: { tipo: 'gerencial', destinatario: d.destinatario, webhook_url: d.webhook_url, content } });
  }
});
return saida;`);

// Task 10: preparar envio + POST Discord + registrar envio
codeNode('preparar envio', [-380, 200], HELPERS + '// ---fim helpers---\n' + MYSQL +
`const entrada = $input.all().map(i => i.json).filter(x => x && x.webhook_url && x.tipo && x.destinatario);
if (!entrada.length) { connection.end(); return []; }

const jaEnviados = await new Promise((resolve, reject) => {
  connection.query(
    "SELECT tipo, destinatario FROM discord_envios WHERE data_ref = CURDATE() - INTERVAL 1 DAY",
    (e, r) => e ? reject(e) : resolve(r)
  );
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
  type: 'n8n-nodes-base.httpRequest', typeVersion: 4.4, position: [-160, 200],
  id: 'disc-post', name: 'POST Discord', retryOnFail: true, waitBetweenTries: 3000, onError: 'continueRegularOutput'
});

codeNode('registrar envio', [60, 200],
`function decidirRegistros(posts, fontesAll){
  const grupos = {};
  for (let i = 0; i < posts.length; i++) {
    const resp = (posts[i] && posts[i].json) || {};
    const sc = resp.statusCode;
    const ok = (typeof sc === 'number') ? (sc >= 200 && sc < 300) : false; // sucesso POSITIVO
    const src = ((fontesAll[i] || {}).json) || {};
    if (!src.tipo || !src.destinatario) continue;
    const k = src.tipo + '|' + src.destinatario;
    if (!grupos[k]) grupos[k] = { tipo: src.tipo, destinatario: src.destinatario, todasOk: true };
    if (!ok) grupos[k].todasOk = false; // se QUALQUER parte falhou, não registra o grupo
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
    "INSERT IGNORE INTO discord_envios (data_ref, tipo, destinatario, enviado_em) VALUES (CURDATE() - INTERVAL 1 DAY, ?, ?, NOW())",
    [r.tipo, r.destinatario], (e, x) => e ? reject(e) : resolve(x)));
}
connection.end();
return $input.all();`);

// Task 11: conexões
connect('Start', 'carregar dados');
connect('carregar dados', 'agregar analistas');
connect('carregar dados', 'calcular rankings');
connect('carregar dados', 'detectar alertas');
connect('carregar dados', 'agregar equipes');
connect('agregar analistas', 'feedback IA');
connect('feedback IA', 'montar feedback');
connect('agregar equipes', 'gerencial IA');
connect('gerencial IA', 'montar gerencial');
connect('OpenAI Chat', 'feedback IA', { type: 'ai_languageModel' });
connect('OpenAI Chat', 'gerencial IA', { type: 'ai_languageModel' });
connect('montar feedback', 'preparar envio');
connect('calcular rankings', 'preparar envio');
connect('detectar alertas', 'preparar envio');
connect('montar gerencial', 'preparar envio');
connect('preparar envio', 'POST Discord');
connect('POST Discord', 'registrar envio');

const wf = {
  name: 'Supervisor IA - Comunicacao Discord',
  nodes, connections, pinData: {}, active: false,
  settings: { executionOrder: 'v1' }, meta: { templateCredsSetupCompleted: true }, tags: []
};
fs.writeFileSync(OUT, JSON.stringify(wf, null, 2), 'utf8');
console.log('gerado:', OUT, '| nós:', nodes.length);
