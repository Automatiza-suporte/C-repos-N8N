const fs = require('fs');
const path = require('path');
const OUT = path.join(__dirname, '..', 'projeto', 'Supervisor IA - KB Avaliacao.json');

const MOVIDESK_TOKEN = '12ecd294-f299-4e66-8639-21964f47eb68';
const TAU = 0.35, TAXA = 0.3, TOPK = 3;
const MAX_POOL = 150; // teto de tickets/dia processados (limita carga no task runner + custo de embedding)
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
   WHERE DATE(data_finalizacao) = CURDATE() - INTERVAL 1 DAY
   ORDER BY RAND() LIMIT ${MAX_POOL}\`, []);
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

// portao + amostra — cosseno vs kb_artigos, qualifica >= TAU, amostra TAXA por analista (min 1)
codeNode('portao + amostra', [-1000, 0], HELPERS +
`function dot(a,b){ let s=0; const n=Math.min(a.length,b.length); for(let i=0;i<n;i++) s+=a[i]*b[i]; return s; }
function normVec(a){ let s=0; for(let i=0;i<a.length;i++) s+=a[i]*a[i]; return Math.sqrt(s); }
function cosine(a,b){ if(!Array.isArray(a)||!Array.isArray(b)||!a.length||!b.length) return -1; const na=normVec(a), nb=normVec(b); if(na===0||nb===0) return -1; return dot(a,b)/(na*nb); }
function toUnit(a){ if(!Array.isArray(a)||!a.length) return null; let s=0; for(let i=0;i<a.length;i++) s+=a[i]*a[i]; const n=Math.sqrt(s); if(!n) return null; const u=new Array(a.length); for(let i=0;i<a.length;i++) u[i]=a[i]/n; return u; }
function simMax(unit, artUnits){ let best=-1; for(let j=0;j<artUnits.length;j++){ const au=artUnits[j]; if(!au) continue; let s=0; const m=Math.min(unit.length,au.length); for(let i=0;i<m;i++) s+=unit[i]*au[i]; if(s>best) best=s; } return best; }
function cosineTopK(vec, artigos, k){
  const scored = (artigos||[]).map(a => ({ id: a.id, titulo: a.titulo, conteudo_texto: a.conteudo_texto, sim: cosine(vec, a.embedding) })).filter(x => x.sim > -1);
  scored.sort((x,y) => y.sim - x.sim);
  return scored.slice(0, k || 3);
}
function selecionarAmostra(pool, tau, taxa, picker){
  const qualificados = (pool||[]).filter(t => typeof t.simmax === 'number' && t.simmax >= tau);
  const porAnalista = {};
  for (const t of qualificados){ const k = norm(t.analista) || ('#' + t.ticket_id); (porAnalista[k] = porAnalista[k] || []).push(t); }
  const out = [];
  for (const k of Object.keys(porAnalista)){
    const arr = porAnalista[k];
    const n = Math.max(1, Math.ceil(arr.length * taxa));
    const escolhidos = picker ? picker(arr, n) : arr.slice(0, n);
    for (const t of escolhidos) out.push(t);
  }
  return out;
}
// ---fim helpers---
` + MYSQL +
`const TAU = ${TAU}, TAXA = ${TAXA}, TOPK = ${TOPK};
function q(sql, params){ return new Promise((resolve, reject) => connection.query(sql, params, (e, r) => e ? reject(e) : resolve(r))); }
const rows = await q("SELECT id, titulo, conteudo_texto, embedding FROM kb_artigos WHERE embedding IS NOT NULL", []);
connection.end();
const artigos = rows.map(r => { let emb = r.embedding; if (typeof emb === 'string') { try { emb = JSON.parse(emb); } catch(e) { emb = null; } } return { id: r.id, titulo: r.titulo, conteudo_texto: r.conteudo_texto, embedding: emb }; }).filter(a => Array.isArray(a.embedding));
const artUnits = artigos.map(a => toUnit(a.embedding)); // normaliza os artigos UMA vez

const poolBase = $('carregar pool').all().map(i => i.json);
const embs = $input.all().map(i => i.json);
const pool = [];
// portão: só simMax (produto escalar com vetores normalizados) por ticket; ~175ms p/ 608x152,
// loop síncrono e rápido (sem setTimeout — o task runner do n8n não dispara timers).
for (let i = 0; i < poolBase.length; i++) {
  const t = poolBase[i];
  const er = embs[i] || {};
  const d = er.data || (er.body && er.body.data);
  const vec = (Array.isArray(d) && d[0] && Array.isArray(d[0].embedding)) ? d[0].embedding : null;
  const unit = vec ? toUnit(vec) : null;
  if (!unit) continue;
  pool.push(Object.assign({}, t, { simmax: simMax(unit, artUnits), _vec: vec }));
}
function shuffle(arr, n){ const a = arr.slice(); for (let i = a.length - 1; i > 0; i--){ const j = Math.floor(Math.random() * (i + 1)); const tmp = a[i]; a[i] = a[j]; a[j] = tmp; } return a.slice(0, n); }
const amostra = selecionarAmostra(pool, TAU, TAXA, shuffle);
// topk completo só para os amostrados (poucos)
return amostra.map(t => {
  const topk = cosineTopK(t._vec, artigos, TOPK);
  return { json: {
    ticket_id: t.ticket_id, analista: t.analista, equipe: t.equipe, data_ref: t.data_ref,
    transcricao_audio: t.transcricao_audio, simmax: t.simmax,
    topk: topk.map(a => ({ id: a.id, titulo: a.titulo, sim: a.sim, conteudo_texto: String(a.conteudo_texto || '').slice(0, 1500) }))
  } };
});`);

// buscar mensagens + montar fala — busca ações via API num loop tolerante (timeout 20s, sem throttle) e monta a fala
codeNode('montar fala', [-700, 0], HELPERS +
`function extrairAcoes(resp){
  let t = resp;
  if (t && t.body) t = t.body;
  if (Array.isArray(t)) t = t[0];
  return (t && Array.isArray(t.actions)) ? t.actions : [];
}
function montarFala(transcricao, actions){
  const linhas = [];
  const tr = String(transcricao == null ? '' : transcricao).trim();
  if (tr) linhas.push('[Transcrição da ligação]\\n' + tr);
  for (const a of (actions || [])) {
    const txt = htmlToText(a && a.description);
    if (!txt) continue;
    const autor = (a.createdBy && (a.createdBy.businessName || a.createdBy.name)) || 'desconhecido';
    linhas.push('[' + autor + ']: ' + txt);
  }
  return linhas.join('\\n\\n').slice(0, 12000);
}
// ---fim helpers---
const TOKEN = '` + MOVIDESK_TOKEN + `';
const base = $input.all().map(i => i.json);
const saida = [];
for (const t of base) {
  let resp = null;
  for (let tent = 0; tent < 2 && !resp; tent++) {
    try {
      resp = await this.helpers.httpRequest({ method: 'GET', url: 'https://api.movidesk.com/public/v1/tickets', qs: { token: TOKEN, id: t.ticket_id, '$select': 'id,actions', '$expand': 'actions' }, json: true, timeout: 20000 });
    } catch (e) { resp = null; }
  }
  const actions = extrairAcoes(resp);
  const fala = montarFala(t.transcricao_audio, actions);
  if (!fala) continue;
  saida.push({ json: {
    ticket_id: t.ticket_id, analista: t.analista, equipe: t.equipe, data_ref: t.data_ref,
    simmax: t.simmax, topk: t.topk, fala,
    artigos_json: JSON.stringify((t.topk || []).map(a => ({ id: a.id, titulo: a.titulo, conteudo: a.conteudo_texto })))
  } });
}
return saida;`);

// OpenAI Chat (modelo do juiz)
add({
  parameters: { model: { __rl: true, value: 'gpt-4.1-mini', mode: 'list', cachedResultName: 'gpt-4.1-mini' }, options: {} },
  type: '@n8n/n8n-nodes-langchain.lmChatOpenAi', typeVersion: 1.3, position: [-400, 200],
  id: 'kbav-chat', name: 'OpenAI Chat',
  credentials: { openAiApi: { id: '2Vtd23TybQm9YpmU', name: 'OpenAI account' } }
});

// juiz IA — compara a fala do analista com os artigos candidatos
add({
  parameters: { promptType: 'define', text:
`=Você avalia se o ANALISTA (atendente) instruiu o cliente de acordo com a base de conhecimento da empresa. Considere apenas o que o ANALISTA informou (não penalize por falas do cliente).

Compare a conduta/instrução do analista com os artigos candidatos abaixo e classifique:
- "conforme": o analista instruiu de acordo com o artigo aplicável.
- "parcial": instruiu em parte; faltou passo/informação relevante do artigo.
- "divergente": instruiu de forma contrária/incorreta em relação ao artigo.
- "nao_aplicavel": nenhum dos artigos se aplica ao caso.

Responda SOMENTE com um JSON válido, sem texto extra:
{"veredito":"conforme|parcial|divergente|nao_aplicavel","artigo_id":<id do artigo aplicável ou null>,"justificativa":"1-2 frases objetivas"}

ATENDIMENTO (transcrição + mensagens):
{{ $json.fala }}

ARTIGOS CANDIDATOS (JSON):
{{ $json.artigos_json }}`,
    options: {} },
  type: '@n8n/n8n-nodes-langchain.agent', typeVersion: 3.1, position: [-400, 0],
  id: 'kbav-juiz', name: 'juiz IA', retryOnFail: true, onError: 'continueRegularOutput'
});

// registrar avaliacao — parse do veredito, grava em ticket_kb_avaliacao, repassa p/ alerta
codeNode('registrar avaliacao', [-150, 0], HELPERS +
`function parseVeredito(text){
  const s = String(text == null ? '' : text); const i = s.indexOf('{'), j = s.lastIndexOf('}');
  let obj = null; if (i >= 0 && j > i) { try { obj = JSON.parse(s.slice(i, j + 1)); } catch (e) {} }
  const enums = ['conforme','parcial','divergente','nao_aplicavel'];
  const v = (obj && typeof obj.veredito === 'string') ? obj.veredito.trim().toLowerCase() : '';
  const veredito = enums.indexOf(v) >= 0 ? v : 'nao_aplicavel';
  const artigo_id = (obj && typeof obj.artigo_id === 'number') ? obj.artigo_id : null;
  const justificativa = (obj && obj.justificativa != null) ? String(obj.justificativa) : '';
  return { veredito, artigo_id, justificativa };
}
function dadosArtigo(topk, artigo_id, veredito){
  if (veredito === 'nao_aplicavel') return { artigo_id: null, artigo_titulo: null, similaridade: null };
  const a = (topk || []).find(x => x.id === artigo_id) || (topk && topk[0]) || null;
  return a ? { artigo_id: a.id, artigo_titulo: a.titulo || null, similaridade: (typeof a.sim === 'number' ? a.sim : null) } : { artigo_id: null, artigo_titulo: null, similaridade: null };
}
function stripAstral(s){ return s == null ? s : String(s).replace(/[\\u{10000}-\\u{10FFFF}]/gu, ''); }
// ---fim helpers---
` + MYSQL +
`const fontes = $('montar fala').all().map(i => i.json);
const juizo = $input.all().map(i => i.json);
function q(sql, params){ return new Promise((resolve, reject) => connection.query(sql, params, (e, r) => e ? reject(e) : resolve(r))); }
const saida = [];
for (let i = 0; i < fontes.length; i++) {
  const t = fontes[i];
  const out = juizo[i] || {};
  const pv = parseVeredito(String(out.output || out.text || ''));
  const da = dadosArtigo(t.topk, pv.artigo_id, pv.veredito);
  await q(
    \`INSERT INTO ticket_kb_avaliacao (ticket_id, analista, equipe, data_ref, veredito, artigo_id, artigo_titulo, similaridade, justificativa, avaliado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())
     ON DUPLICATE KEY UPDATE veredito=VALUES(veredito), artigo_id=VALUES(artigo_id), artigo_titulo=VALUES(artigo_titulo), similaridade=VALUES(similaridade), justificativa=VALUES(justificativa), avaliado_em=NOW()\`,
    [t.ticket_id, stripAstral(t.analista), stripAstral(t.equipe), t.data_ref, pv.veredito, da.artigo_id, stripAstral(da.artigo_titulo), da.similaridade, stripAstral(pv.justificativa)]
  );
  saida.push({ json: { ticket_id: t.ticket_id, analista: t.analista, equipe: t.equipe, data_ref: t.data_ref, veredito: pv.veredito, artigo_id: da.artigo_id, artigo_titulo: da.artigo_titulo, justificativa: pv.justificativa } });
}
connection.end();
return saida;`);

// preparar envio — monta alertas (só parcial/divergente), dedup, chunk
codeNode('preparar envio', [50, 0], HELPERS +
`function ativos(mapa){ return (mapa || []).filter(m => (m.ativo == null || m.ativo === 'S') && m.webhook_url); }
function analistaDe(mapa, nome){
  const r = ativos(mapa).find(m => m.papel === 'analista' && norm(m.nome_normalizado) === norm(nome));
  return r ? { papel: 'analista', destinatarioNome: r.nome_normalizado, webhook_url: r.webhook_url } : null;
}
function supervisoresDe(mapa, equipe){
  return ativos(mapa).filter(m => m.papel === 'supervisor' && norm(m.equipe) === norm(equipe))
    .map(m => ({ papel: 'supervisor', destinatarioNome: m.nome_normalizado, webhook_url: m.webhook_url }));
}
function montarAlertas(avaliacoes, mapa){
  const saida = [];
  for (const t of (avaliacoes || [])) {
    const v = norm(t.veredito);
    if (v !== 'parcial' && v !== 'divergente') continue;
    const dataRef = String(t.data_ref || '').slice(0, 10);
    if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(dataRef)) continue;
    const analista = String(t.analista == null ? '' : t.analista).trim();
    const content = [
      '📚 Conformidade com a KB — Ticket #' + t.ticket_id,
      '👤 Responsável: ' + (analista || 'não informado') + '   🏢 Equipe: ' + String(t.equipe == null ? '' : t.equipe).trim(),
      '🔎 Veredito: ' + v.toUpperCase(),
      '📄 Artigo de referência: ' + (t.artigo_titulo || 'n/d') + (t.artigo_id ? ' (#' + t.artigo_id + ')' : ''),
      '📝 O que divergiu: ' + (String(t.justificativa || '').trim() || 'não informado')
    ].join('\\n');
    const destinos = [];
    const ana = analistaDe(mapa, analista);
    if (ana) destinos.push(ana);
    for (const s of supervisoresDe(mapa, t.equipe)) destinos.push(s);
    const vistosWebhook = new Set();
    for (const d of destinos) {
      if (vistosWebhook.has(d.webhook_url)) continue; vistosWebhook.add(d.webhook_url);
      const destinatario = String(t.ticket_id) + '::' + d.papel + '::' + d.destinatarioNome;
      saida.push({ tipo: 'kb_divergencia', destinatario, data_ref: dataRef, webhook_url: d.webhook_url, content });
    }
  }
  return saida;
}
function keyOf(data_ref, tipo, destinatario){ return String(data_ref == null ? '' : data_ref).slice(0,10) + '|' + tipo + '|' + destinatario; }
function filtrarPendentes(entrada, jaEnviados){
  const visto = new Set((jaEnviados || []).map(r => keyOf(r.data_ref, r.tipo, r.destinatario)));
  return (entrada || []).filter(m => !visto.has(keyOf(m.data_ref, m.tipo, m.destinatario)));
}
// ---fim helpers---
` + MYSQL +
`function q(sql, params){ return new Promise((resolve, reject) => connection.query(sql, params, (e, r) => e ? reject(e) : resolve(r))); }
const avaliacoes = $('registrar avaliacao').all().map(i => i.json);
const mapa = await q("SELECT nome_normalizado, equipe, papel, webhook_url, ativo FROM colaborador_discord WHERE ativo = 'S'", []);
const alertas = montarAlertas(avaliacoes, mapa);
if (!alertas.length) { connection.end(); return []; }
const jaEnviados = await q("SELECT DATE_FORMAT(data_ref, '%Y-%m-%d') AS data_ref, tipo, destinatario FROM discord_envios WHERE tipo = 'kb_divergencia'", []);
connection.end();
const pendentes = filtrarPendentes(alertas, jaEnviados);
const saida = [];
for (const m of pendentes) {
  const partes = chunk2000(m.content);
  partes.forEach((p, idx) => saida.push({ json: { tipo: m.tipo, destinatario: m.destinatario, data_ref: m.data_ref, webhook_url: m.webhook_url, content: p, parte: idx + 1, total_partes: partes.length } }));
}
return saida;`);

// POST Discord (idêntico ao B3)
add({
  parameters: {
    method: 'POST', url: '={{ $json.webhook_url }}',
    sendBody: true, specifyBody: 'json',
    jsonBody: '={{ JSON.stringify({ content: $json.content }) }}',
    options: { batching: { batch: { batchSize: 1, batchInterval: 1200 } }, response: { response: { fullResponse: true } } }
  },
  type: 'n8n-nodes-base.httpRequest', typeVersion: 4.4, position: [270, 0],
  id: 'kbav-post', name: 'POST Discord', retryOnFail: true, waitBetweenTries: 3000, onError: 'continueRegularOutput'
});

// registrar envio — INSERT IGNORE só dos grupos 2xx (idêntico ao B3)
codeNode('registrar envio', [490, 0],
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

// (demais nós nas próximas tasks)

// conexões
connect('Start', 'carregar pool');
connect('carregar pool', 'embeddar atendimento');
connect('embeddar atendimento', 'portao + amostra');
connect('portao + amostra', 'montar fala');
connect('montar fala', 'juiz IA');
connect('OpenAI Chat', 'juiz IA', { type: 'ai_languageModel' });
connect('juiz IA', 'registrar avaliacao');
connect('registrar avaliacao', 'preparar envio');
connect('preparar envio', 'POST Discord');
connect('POST Discord', 'registrar envio');

const wf = {
  name: 'Supervisor IA - KB Avaliacao',
  nodes, connections, pinData: {}, active: false,
  settings: { executionOrder: 'v1' }, meta: { templateCredsSetupCompleted: true }, tags: []
};
fs.writeFileSync(OUT, JSON.stringify(wf, null, 2), 'utf8');
console.log('gerado:', OUT, '| nós:', nodes.length);
