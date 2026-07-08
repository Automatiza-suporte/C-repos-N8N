const fs = require('fs');
const path = require('path');
const OUT = path.join(__dirname, '..', 'projeto', 'Supervisor IA - KB Avaliacao.json');

const fails = [];
function check(desc, cond) { if (cond) console.log('  ok  -', desc); else { console.log('FAIL  -', desc); fails.push(desc); } }
function runCode(jsCode, argNames, args) { return new Function(...argNames, jsCode)(...args); }

if (!fs.existsSync(OUT)) { console.log('FAIL  - saída não existe:', OUT); process.exit(1); }
const out = JSON.parse(fs.readFileSync(OUT, 'utf8'));
const byName = {}; for (const n of out.nodes) byName[n.name] = n;

check('JSON com nodes/connections', Array.isArray(out.nodes) && typeof out.connections === 'object');
check('workflow inativo', out.active === false);
check('Start é scheduleTrigger diário 06:30', byName['Start']
  && byName['Start'].type === 'n8n-nodes-base.scheduleTrigger'
  && JSON.stringify(byName['Start'].parameters).includes('"days"')
  && JSON.stringify(byName['Start'].parameters).includes('"triggerAtHour":6')
  && JSON.stringify(byName['Start'].parameters).includes('"triggerAtMinute":30'));

const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
for (const n of out.nodes.filter(x => x.type === 'n8n-nodes-base.code')) {
  let ok = true, msg = '';
  try { new AsyncFunction('items','$','$input','$json','$items','require', n.parameters.jsCode); }
  catch (e) { ok = false; msg = e.message; }
  check('compila: ' + n.name + (ok ? '' : ' :: ' + msg), ok);
}

// Task 1 — carregar pool + embeddar
const cp = byName['carregar pool'];
check('carregar pool existe (Code)', !!cp && cp.type === 'n8n-nodes-base.code');
check('carregar pool: finalizados ontem', cp && cp.parameters.jsCode.includes('CURDATE() - INTERVAL 1 DAY'));
check('carregar pool: teto MAX_POOL (ORDER BY RAND LIMIT)', cp && /ORDER BY RAND\(\) LIMIT \d+/.test(cp.parameters.jsCode));
check('carregar pool: resolve analista/equipe do responsável', cp && cp.parameters.jsCode.includes("COALESCE(NULLIF(TRIM(responsavel_ticket), ''), responsavel)") && cp.parameters.jsCode.includes("COALESCE(NULLIF(TRIM(equipe_responsavel), ''), equipe)"));
check('carregar pool: embed_input de resumo+transcricao', cp && cp.parameters.jsCode.includes('embed_input') && cp.parameters.jsCode.includes('transcricao_audio'));
const eb = byName['embeddar atendimento'];
check('embeddar: POST OpenAI embeddings', eb && eb.type === 'n8n-nodes-base.httpRequest' && JSON.stringify(eb.parameters).includes('/v1/embeddings') && JSON.stringify(eb.parameters).includes('text-embedding-3-small'));
check('embeddar: credencial openAiApi', eb && eb.credentials && eb.credentials.openAiApi && eb.credentials.openAiApi.id === '2Vtd23TybQm9YpmU');

// Task 2 — portao + amostra
const pa = byName['portao + amostra'];
check('portao + amostra existe (Code)', !!pa && pa.type === 'n8n-nodes-base.code');
check('portao: lê kb_artigos com embedding', pa && pa.parameters.jsCode.includes('kb_artigos') && pa.parameters.jsCode.includes('embedding IS NOT NULL'));
if (pa) {
  const helpers = pa.parameters.jsCode.split('// ---fim helpers---')[0];
  const topk = new Function(helpers + '\n;return cosineTopK(arguments[0], arguments[1], arguments[2]);');
  const arts = [ { id: 1, titulo: 'A', conteudo_texto: 'ca', embedding: [1, 0, 0] }, { id: 2, titulo: 'B', conteudo_texto: 'cb', embedding: [0, 1, 0] }, { id: 3, titulo: 'C', conteudo_texto: 'cc', embedding: [0.9, 0.1, 0] } ];
  const r = topk([1, 0, 0], arts, 2);
  check('cosineTopK: ordena por similaridade desc', r.length === 2 && r[0].id === 1 && r[1].id === 3);
  check('cosineTopK: similaridade do idêntico ~1', Math.abs(r[0].sim - 1) < 1e-9);
  check('portao + amostra: não usa setTimeout (runner do n8n não dispara timers)', !pa.parameters.jsCode.includes('setTimeout('));
  check('cosineTopK: vetor de consulta vazio => nada retorna', topk([], arts, 2).length === 0);
  check('cosineTopK: artigo com embedding vazio é ignorado (sim=-1 filtrado)', topk([1,0,0], [{ id: 9, embedding: [] }], 3).length === 0);

  // portão rápido: toUnit + simMax (vetores normalizados => produto escalar = cosseno)
  const tu = new Function(helpers + '\n;return toUnit(arguments[0]);');
  const sm = new Function(helpers + '\n;return simMax(arguments[0], arguments[1]);');
  const u = tu([3, 4]);
  check('toUnit: normaliza (norma 1)', Math.abs(Math.hypot(u[0], u[1]) - 1) < 1e-9);
  check('toUnit: vazio/zero => null', tu([]) === null && tu([0, 0]) === null);
  const au = [tu([1, 0, 0]), tu([0, 1, 0]), tu([0.9, 0.1, 0])];
  check('simMax: pega maior cosseno (idêntico ~1)', Math.abs(sm(tu([1, 0, 0]), au) - 1) < 1e-9);
  check('simMax: ignora artigo nulo', sm(tu([1, 0, 0]), [null, tu([1, 0, 0])]) > 0.99);

  const sel = new Function(helpers + '\n;return selecionarAmostra(arguments[0], arguments[1], arguments[2], arguments[3]);');
  const slice = (arr, n) => arr.slice(0, n);
  const pool = [
    { ticket_id: '1', analista: 'Ana', simmax: 0.5 }, { ticket_id: '2', analista: 'Ana', simmax: 0.4 },
    { ticket_id: '3', analista: 'Ana', simmax: 0.10 }, // abaixo de TAU
    { ticket_id: '4', analista: 'Bob', simmax: 0.9 }
  ];
  const amostra = sel(pool, 0.35, 0.3, slice);
  const anas = amostra.filter(x => x.analista === 'Ana');
  const bobs = amostra.filter(x => x.analista === 'Bob');
  check('selecionarAmostra: descarta abaixo de TAU', !amostra.some(x => x.ticket_id === '3'));
  check('selecionarAmostra: Ana 2 qualificados => ceil(0.6)=1', anas.length === 1);
  check('selecionarAmostra: Bob 1 qualificado => min 1', bobs.length === 1);
  check('selecionarAmostra: pool vazio => []', sel([], 0.35, 0.3, slice).length === 0);
  check('selecionarAmostra: ninguém qualifica => []', sel([{ ticket_id: '9', analista: 'Z', simmax: 0.01 }], 0.35, 0.3, slice).length === 0);
  const brancos = sel([ { ticket_id: 'a', analista: '', simmax: 0.5 }, { ticket_id: 'b', analista: null, simmax: 0.5 }, { ticket_id: 'c', analista: '   ', simmax: 0.5 } ], 0.35, 0.3, slice);
  check('selecionarAmostra: analista em branco não colapsa (cada ticket seu bucket)', brancos.length === 3);
}

// Task 3 — montar fala (busca ações via Code loop + monta fala)
check('não existe mais o nó HTTP buscar mensagens', !byName['buscar mensagens']);
const mf = byName['montar fala'];
check('montar fala existe (Code)', !!mf && mf.type === 'n8n-nodes-base.code');
check('montar fala: busca /tickets $expand=actions via httpRequest com timeout', mf && mf.parameters.jsCode.includes('this.helpers.httpRequest') && mf.parameters.jsCode.includes('/public/v1/tickets') && mf.parameters.jsCode.includes('actions') && mf.parameters.jsCode.includes('timeout'));
check('montar fala: sem throttle de 6s', mf && !mf.parameters.jsCode.includes('6000'));
if (mf) {
  const helpers = mf.parameters.jsCode.split('// ---fim helpers---')[0];
  const ext = new Function(helpers + '\n;return extrairAcoes(arguments[0]);');
  check('extrairAcoes: pega actions do ticket (array)', ext([{ id: 1, actions: [{ description: 'x' }] }]).length === 1);
  check('extrairAcoes: pega actions via body', ext({ body: { id: 1, actions: [{ description: 'x' }, { description: 'y' }] } }).length === 2);
  check('extrairAcoes: resposta ruim => []', ext({ foo: 1 }).length === 0);
  const fala = new Function(helpers + '\n;return montarFala(arguments[0], arguments[1]);');
  const f = fala('alô cliente', [ { description: '<p>Reinicie o <b>PDV</b></p>', createdBy: { businessName: 'Ana' } }, { description: '   ' } ]);
  check('montarFala: inclui transcrição rotulada', f.indexOf('[Transcrição da ligação]') !== -1 && f.indexOf('alô cliente') !== -1);
  check('montarFala: inclui mensagem do autor sem HTML', f.indexOf('[Ana]: Reinicie o PDV') !== -1);
  check('montarFala: ignora ação vazia', f.split('[Ana]').length === 2);
  check('montarFala: sem nada => ""', fala('', []) === '');
  const h2t = new Function(helpers + '\n;return htmlToText(arguments[0]);');
  check('htmlToText: <br/> e <br /> viram quebra', h2t('a<br/>b<br />c').split('\n').length === 3);
  check('htmlToText: não faz double-decode de entidade pré-codificada', h2t('&amp;lt;') === '&lt;');
}

// Task 4 — juiz IA + registrar avaliacao
const chat = byName['OpenAI Chat'];
const juiz = byName['juiz IA'];
check('OpenAI Chat é gpt-4.1-mini', chat && chat.type === '@n8n/n8n-nodes-langchain.lmChatOpenAi' && JSON.stringify(chat.parameters.model).includes('gpt-4.1-mini'));
check('juiz IA é agent', juiz && juiz.type === '@n8n/n8n-nodes-langchain.agent');
check('juiz IA pede SOMENTE JSON e as 4 categorias', juiz && /SOMENTE.*JSON/is.test(juiz.parameters.text) && juiz.parameters.text.includes('conforme') && juiz.parameters.text.includes('nao_aplicavel'));
check('juiz IA continua em erro', juiz && juiz.onError === 'continueRegularOutput');
const ra = byName['registrar avaliacao'];
check('registrar avaliacao existe (Code)', !!ra && ra.type === 'n8n-nodes-base.code');
check('registrar avaliacao: upsert ticket_kb_avaliacao', ra && ra.parameters.jsCode.includes('ticket_kb_avaliacao') && ra.parameters.jsCode.includes('ON DUPLICATE KEY UPDATE'));
if (ra) {
  const helpers = ra.parameters.jsCode.split('// ---fim helpers---')[0];
  const pv = new Function(helpers + '\n;return parseVeredito(arguments[0]);');
  check('parseVeredito: extrai apesar de cercas', pv('```json\n{"veredito":"divergente","artigo_id":5,"justificativa":"errou"}\n```').veredito === 'divergente');
  check('parseVeredito: artigo_id numérico', pv('{"veredito":"parcial","artigo_id":5}').artigo_id === 5);
  check('parseVeredito: categoria inválida => nao_aplicavel', pv('{"veredito":"talvez"}').veredito === 'nao_aplicavel');
  check('parseVeredito: lixo => nao_aplicavel', pv('sem json').veredito === 'nao_aplicavel');
  const da = new Function(helpers + '\n;return dadosArtigo(arguments[0], arguments[1], arguments[2]);');
  const topk = [ { id: 5, titulo: 'T5', sim: 0.8 }, { id: 6, titulo: 'T6', sim: 0.6 } ];
  check('dadosArtigo: casa pelo artigo_id', da(topk, 6).artigo_titulo === 'T6' && da(topk, 6).artigo_id === 6);
  check('dadosArtigo: sem match usa top1', da(topk, 999).artigo_id === 5);
  check('dadosArtigo: topk vazio => nulos', da([], 5).artigo_id === null);
  check('dadosArtigo: nao_aplicavel => sem artigo/similaridade', (function(){ const r = da([{ id: 5, titulo: 'T5', sim: 0.8 }], null, 'nao_aplicavel'); return r.artigo_id === null && r.artigo_titulo === null && r.similaridade === null; })());
  check('dadosArtigo: divergente ainda casa artigo', da([{ id: 5, titulo: 'T5', sim: 0.8 }], 5, 'divergente').artigo_id === 5);
  const sa = new Function(helpers + '\n;return stripAstral(arguments[0]);');
  check('stripAstral: remove emoji 4-byte (utf8mb3-safe), preserva acento/null', sa('a🔹b') === 'ab' && sa('Implementação') === 'Implementação' && sa(null) === null);
}

// Task 5 — preparar envio + POST + registrar envio
const pe = byName['preparar envio'];
const post = byName['POST Discord'];
const re = byName['registrar envio'];
check('preparar envio existe (Code)', !!pe && pe.type === 'n8n-nodes-base.code');
check('preparar envio consulta discord_envios (kb_divergencia)', pe && pe.parameters.jsCode.includes('discord_envios') && pe.parameters.jsCode.includes("tipo = 'kb_divergencia'"));
check('preparar envio trunca 2000 (chunk2000)', pe && pe.parameters.jsCode.includes('chunk2000'));
check('POST Discord é httpRequest p/ webhook_url', post && post.type === 'n8n-nodes-base.httpRequest' && JSON.stringify(post.parameters).includes('webhook_url'));
check('POST Discord continua em erro + retry + fullResponse', post && post.onError === 'continueRegularOutput' && post.retryOnFail === true && JSON.stringify(post.parameters.options).includes('fullResponse'));
check('registrar envio INSERT IGNORE em discord_envios', re && re.parameters.jsCode.includes('INSERT IGNORE') && re.parameters.jsCode.includes('discord_envios'));
if (pe) {
  const helpers = pe.parameters.jsCode.split('// ---fim helpers---')[0];
  const montar = new Function(helpers + '\n;return montarAlertas(arguments[0], arguments[1]);');
  const mapa = [
    { nome_normalizado: 'ana', papel: 'analista', equipe: 'Fiscal', webhook_url: 'http://w/ana', ativo: 'S' },
    { nome_normalizado: 'sup', papel: 'supervisor', equipe: 'Fiscal', webhook_url: 'http://w/sup', ativo: 'S' }
  ];
  const base = { ticket_id: 100, analista: 'ana', equipe: 'Fiscal', data_ref: '2026-07-01', artigo_id: 5, artigo_titulo: 'T5', justificativa: 'faltou passo' };
  const rConf = montar([Object.assign({}, base, { veredito: 'conforme' })], mapa);
  check('montarAlertas: conforme NÃO alerta', rConf.length === 0);
  const rDiv = montar([Object.assign({}, base, { veredito: 'divergente' })], mapa);
  check('montarAlertas: divergente alerta analista+supervisor', rDiv.length === 2 && rDiv.some(x => x.destinatario === '100::analista::ana') && rDiv.some(x => x.destinatario === '100::supervisor::sup'));
  check('montarAlertas: tipo kb_divergencia + conteúdo', rDiv[0].tipo === 'kb_divergencia' && rDiv[0].content.includes('Ticket #100') && rDiv[0].content.includes('DIVERGENTE') && rDiv[0].content.includes('T5'));
  const rPar = montar([Object.assign({}, base, { veredito: 'parcial' })], mapa);
  check('montarAlertas: parcial também alerta', rPar.length === 2);
  const filtrar = new Function(helpers + '\n;return filtrarPendentes(arguments[0], arguments[1]);');
  const ent = [ { data_ref: '2026-07-01', tipo: 'kb_divergencia', destinatario: '100::analista::ana' } ];
  check('filtrarPendentes: já enviado => pulado', filtrar(ent, [{ data_ref: '2026-07-01', tipo: 'kb_divergencia', destinatario: '100::analista::ana' }]).length === 0);
  check('filtrarPendentes: novo => mantém', filtrar(ent, []).length === 1);
}
if (re) {
  const regHelpers = re.parameters.jsCode.split('// ---fim helpers---')[0];
  const decidir = new Function(regHelpers + '\n;return decidirRegistros(arguments[0], arguments[1]);');
  const fontes = [ { json: { tipo: 'kb_divergencia', destinatario: '100::analista::ana', data_ref: '2026-07-01' } } ];
  check('decidirRegistros: 2xx registra', decidir([{ json: { statusCode: 204 } }], fontes).length === 1);
  check('decidirRegistros: 5xx não registra', decidir([{ json: { statusCode: 500 } }], fontes).length === 0);
}

// Task 6 — conexões
const C = out.connections;
function liga(de, para, idx) { const s = C[de] && C[de].main && C[de].main[idx || 0]; return Array.isArray(s) && s.some(x => x.node === para); }
function ligaAI(de, para) { const s = C[de] && C[de].ai_languageModel && C[de].ai_languageModel[0]; return Array.isArray(s) && s.some(x => x.node === para); }
check('Start -> carregar pool', liga('Start', 'carregar pool'));
check('carregar pool -> embeddar atendimento', liga('carregar pool', 'embeddar atendimento'));
check('embeddar atendimento -> portao + amostra', liga('embeddar atendimento', 'portao + amostra'));
check('portao + amostra -> montar fala', liga('portao + amostra', 'montar fala'));
check('montar fala -> juiz IA', liga('montar fala', 'juiz IA'));
check('OpenAI Chat -> juiz IA (ai)', ligaAI('OpenAI Chat', 'juiz IA'));
check('juiz IA -> registrar avaliacao', liga('juiz IA', 'registrar avaliacao'));
check('registrar avaliacao -> preparar envio', liga('registrar avaliacao', 'preparar envio'));
check('preparar envio -> POST Discord', liga('preparar envio', 'POST Discord'));
check('POST Discord -> registrar envio', liga('POST Discord', 'registrar envio'));
check('todos destinos existem', (() => { const nomes = new Set(out.nodes.map(n => n.name)); for (const de of Object.keys(C)) for (const t of Object.keys(C[de])) for (const g of C[de][t]) for (const c of (g||[])) if (!nomes.has(c.node)) return false; return true; })());

if (fails.length) { console.log('\n' + fails.length + ' falha(s)'); process.exit(1); }
console.log('\nTODAS as verificações passaram');
