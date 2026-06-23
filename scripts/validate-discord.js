const fs = require('fs');
const path = require('path');
const OUT = path.join(__dirname, '..', 'projeto', 'Supervisor IA - Comunicacao Discord.json');

const fails = [];
function check(desc, cond) {
  if (cond) console.log('  ok  -', desc);
  else { console.log('FAIL  -', desc); fails.push(desc); }
}
function runCode(jsCode, argNames, args) { return new Function(...argNames, jsCode)(...args); }

if (!fs.existsSync(OUT)) { console.log('FAIL  - saída não existe:', OUT); process.exit(1); }
const out = JSON.parse(fs.readFileSync(OUT, 'utf8'));
const byName = {}; for (const n of out.nodes) byName[n.name] = n;

// Task 2
check('JSON com nodes/connections', Array.isArray(out.nodes) && typeof out.connections === 'object');
check('workflow inativo', out.active === false);
check('Start scheduleTrigger 07:00', byName['Start'] && byName['Start'].type === 'n8n-nodes-base.scheduleTrigger' && JSON.stringify(byName['Start'].parameters).includes('7'));

// Compila todos os nós Code
const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
for (const n of out.nodes.filter(x => x.type === 'n8n-nodes-base.code')) {
  let ok = true, msg = '';
  try { new AsyncFunction('items','$','$input','$json','$items','require', n.parameters.jsCode); }
  catch (e) { ok = false; msg = e.message; }
  check('compila: ' + n.name + (ok ? '' : ' :: ' + msg), ok);
}

// Task 3
const cd = byName['carregar dados'];
check('carregar dados existe (Code)', !!cd && cd.type === 'n8n-nodes-base.code');
check('carregar dados lê D-1 + 7 equipes', cd && cd.parameters.jsCode.includes('CURDATE() - INTERVAL 1 DAY') && cd.parameters.jsCode.includes('Receptivo Automatiza'));
check('carregar dados monta hist 7 dias', cd && cd.parameters.jsCode.includes('INTERVAL 7 DAY') && cd.parameters.jsCode.includes('qtd_risco_alto') && cd.parameters.jsCode.includes('qtd_sent_neg'));
check('carregar dados lê colaborador_discord', cd && cd.parameters.jsCode.includes('colaborador_discord'));
check('carregar dados agrupa pela equipe do responsável (equipe_responsavel + fallback)', cd && cd.parameters.jsCode.includes("COALESCE(NULLIF(TRIM(equipe_responsavel), ''), equipe)"));
check('carregar dados traz data_abertura/finalizacao p/ horas úteis', cd && cd.parameters.jsCode.includes('DATE_FORMAT(data_abertura') && cd.parameters.jsCode.includes('DATE_FORMAT(data_finalizacao'));
check('agregar analistas usa horas úteis no tempo médio', byName['agregar analistas'] && byName['agregar analistas'].parameters.jsCode.includes('horasUteis(t.data_abertura'));
check('calcular rankings usa horas úteis no tempo médio', byName['calcular rankings'] && byName['calcular rankings'].parameters.jsCode.includes('horasUteis(t.data_abertura'));
check('carregar dados retorna analises/hist/mapa', cd && cd.parameters.jsCode.includes('analises') && cd.parameters.jsCode.includes('hist') && cd.parameters.jsCode.includes('mapa'));

// Task 4
const aa = byName['agregar analistas'];
check('agregar analistas existe', !!aa && aa.type === 'n8n-nodes-base.code');
if (aa) {
  const dados = { analises: [
    { responsavel_ticket: 'João Silva', equipe: 'Fiscal', nota: 9, sentimento_cliente: 'positivo', risco_cancelamento: 'baixo', qualidade_atendimento: 'otima', tempo_resolucao_horas: '2.0', falhas: '' },
    { responsavel_ticket: 'joão silva ', equipe: 'Fiscal', nota: 8, sentimento_cliente: 'neutro', risco_cancelamento: 'baixo', qualidade_atendimento: 'boa', tempo_resolucao_horas: '4.0', falhas: 'demora no retorno' },
    { responsavel_ticket: 'João Silva', equipe: 'Fiscal', nota: 7, sentimento_cliente: 'negativo', risco_cancelamento: 'alto', qualidade_atendimento: 'boa', tempo_resolucao_horas: '6.0', falhas: '' }
  ], hist: [], mapa: [
    { nome_normalizado: 'joão silva', papel: 'analista', equipe: 'Fiscal', webhook_url: 'http://w/joao', ativo: 'S' }
  ] };
  const $mock = () => ({ first: () => ({ json: dados }), all: () => [{ json: dados }] });
  const r = runCode(aa.parameters.jsCode, ['$'], [$mock]);
  check('agg: 1 analista (normaliza nome)', r.length === 1);
  check('agg: qtd=3', r[0].json.qtd === 3);
  check('agg: nota_media=8', Math.abs(r[0].json.nota_media - 8) < 0.01);
  check('agg: sentimentos', r[0].json.sent.positivo === 1 && r[0].json.sent.neutro === 1 && r[0].json.sent.negativo === 1);
  check('agg: risco_alto=1', r[0].json.risco_alto === 1);
  check('agg: equipes inclui Fiscal', r[0].json.equipes.includes('Fiscal'));
  check('agg: coleta falhas não vazias', r[0].json.falhas.length === 1);
}

// Fix B: norm colapsa espaços internos (testa via preparar envio que contém HELPERS)
const peForNorm = byName['preparar envio'];
if (peForNorm) {
  const helperOnly = peForNorm.parameters.jsCode.split('// ---fim helpers---')[0];
  const normTest = new Function(helperOnly + '\n;return norm(arguments[0]);');
  check('norm: colapsa espaços internos', normTest('cleuber pereira de almeida    c') === 'cleuber pereira de almeida c');
  check('norm: espaço duplo vira simples', normTest('wesley  veloso') === 'wesley veloso');
}

// Fix C: agregar analistas descarta analista sem destino
if (aa) {
  const dadosSemDestino = { analises: [
    { responsavel_ticket: 'sem webhook', equipe: 'Fiscal', nota: 9, sentimento_cliente: 'positivo', risco_cancelamento: 'baixo', qualidade_atendimento: 'otima', tempo_resolucao_horas: '2.0', falhas: '' }
  ], hist: [], mapa: [] }; // mapa vazio => sem destino
  const $mockSem = () => ({ first: () => ({ json: dadosSemDestino }), all: () => [{ json: dadosSemDestino }] });
  const rSem = runCode(aa.parameters.jsCode, ['$'], [$mockSem]);
  check('agg: analista sem destino é descartado', rSem.length === 0);
}

// Task 5 — ranking: supervisor vê só a própria equipe; gerência vê o global
const cr = byName['calcular rankings'];
check('calcular rankings existe', !!cr && cr.type === 'n8n-nodes-base.code');
if (cr) {
  const mkT = (nome, equipe, nota) => ({ responsavel_ticket: nome, equipe, nota, tempo_resolucao_horas: '3.0' });
  const analises = [];
  for (let i = 0; i < 4; i++) analises.push(mkT('Ana', 'Equipe Verde', 10));      // Verde, 4 tickets
  analises.push(mkT('Bob', 'Equipe Verde', 10)); analises.push(mkT('Bob', 'Equipe Verde', 10)); // Verde, 2 (< min 3)
  for (let i = 0; i < 3; i++) analises.push(mkT('Victor', 'Equipe Azul', 8));      // Azul, 3 tickets
  const dados = { analises, hist: [], mapa: [
    { nome_normalizado: 'wesley', papel: 'supervisor', equipe: 'Equipe Verde', webhook_url: 'http://w/wes', ativo: 'S' },
    { nome_normalizado: 'tadeu', papel: 'supervisor', equipe: 'Equipe Azul', webhook_url: 'http://w/tad', ativo: 'S' },
    { nome_normalizado: 'felipe', papel: 'gerente', equipe: '', webhook_url: 'http://w/fel', ativo: 'S' }
  ] };
  const $mock = () => ({ first: () => ({ json: dados }), all: () => [{ json: dados }] });
  const r = runCode(cr.parameters.jsCode, ['$'], [$mock]);
  check('rankings: gera itens de ranking', r.length > 0 && r.every(x => x.json.tipo === 'ranking'));

  const wes = r.find(x => x.json.destinatario.indexOf('wesley') === 0);
  const tad = r.find(x => x.json.destinatario.indexOf('tadeu') === 0);
  const ger = r.find(x => x.json.destinatario.indexOf('felipe') === 0);
  check('rankings: supervisor Verde NÃO vê analista da Azul (isolamento por equipe)', wes && wes.json.content.includes('Ana') && !wes.json.content.includes('Victor'));
  check('rankings: supervisor Azul vê só sua equipe', tad && tad.json.content.includes('Victor') && !tad.json.content.includes('Ana'));
  check('rankings: gerência vê o global (Ana e Victor)', ger && ger.json.content.includes('Ana') && ger.json.content.includes('Victor'));
  check('rankings: gerência usa chave ::geral', ger && /::geral$/.test(ger.json.destinatario));
  const notaSec = wes.json.content.split('__TOP 10 — Produtividade__')[0];
  check('rankings: nota respeita min 3 (Ana sim, Bob não)', notaSec.includes('Ana') && !notaSec.includes('Bob'));
  check('rankings: produtividade não filtra por min (Bob aparece)', wes.json.content.includes('Bob'));

  // felipe acumula supervisor de 2 equipes + gerente => chaves compostas distintas (sem colisão)
  const dadosFelipe = { analises: [
    mkT('Ana', 'Equipe Amarela', 10), mkT('Ana', 'Equipe Amarela', 10), mkT('Ana', 'Equipe Amarela', 10)
  ], hist: [], mapa: [
    { nome_normalizado: 'felipe', papel: 'supervisor', equipe: 'Equipe Amarela', webhook_url: 'http://w/f', ativo: 'S' },
    { nome_normalizado: 'felipe', papel: 'supervisor', equipe: 'Receptivo Automatiza', webhook_url: 'http://w/f', ativo: 'S' },
    { nome_normalizado: 'felipe', papel: 'gerente', equipe: '', webhook_url: 'http://w/f', ativo: 'S' }
  ] };
  const rF = runCode(cr.parameters.jsCode, ['$'], [() => ({ first: () => ({ json: dadosFelipe }), all: () => [{ json: dadosFelipe }] })]);
  const chaves = new Set(rF.map(x => x.json.destinatario));
  check('rankings: chaves compostas únicas (sem colisão de idempotência)', chaves.size === rF.length);
  check('rankings: felipe recebe ::geral + ::equipe amarela (Receptivo sem tickets não gera)', chaves.has('felipe::geral') && chaves.has('felipe::equipe amarela') && chaves.size === 2);
}

// Task 6
const dal = byName['detectar alertas'];
check('detectar alertas existe', !!dal && dal.type === 'n8n-nodes-base.code');
if (dal) {
  // hist: 6 dias com volume 10, nota 8, risco 0, neg 0
  const hist = [];
  for (let i = 2; i <= 7; i++) hist.push({ equipe: 'Fiscal', dia: '2026-06-0' + i, volume: 10, nota_media: 8, qtd_risco_alto: 0, qtd_sent_neg: 0 });
  // D-1: volume 25 (>+50% vs média 10), nota 6 (<7), 3 risco alto, 3 sent neg
  const analises = [];
  for (let i = 0; i < 25; i++) analises.push({
    equipe: 'Fiscal', responsavel_ticket: 'x', nota: 6,
    risco_cancelamento: i < 3 ? 'alto' : 'baixo',
    sentimento_cliente: i < 3 ? 'negativo' : 'neutro'
  });
  const mapa = [
    { nome_normalizado: 'sup', papel: 'supervisor', equipe: 'Fiscal', webhook_url: 'http://w/sup', ativo: 'S' },
    { nome_normalizado: 'ger', papel: 'gerente', equipe: '', webhook_url: 'http://w/ger', ativo: 'S' }
  ];
  const dados = { analises, hist, mapa };
  const $mock = () => ({ first: () => ({ json: dados }), all: () => [{ json: dados }] });
  const r = runCode(dal.parameters.jsCode, ['$'], [$mock]);
  check('alertas: gera itens de alerta', r.length > 0 && r.every(x => x.json.tipo === 'alerta'));
  const c = r[0].json.content;
  check('alertas: dispara volume', /volume/i.test(c));
  check('alertas: dispara nota', /nota/i.test(c));
  check('alertas: dispara risco', /risco/i.test(c));
  check('alertas: dispara sentimento', /sentimento/i.test(c));
  check('alertas: destinos sup+gerencia', r.some(x => x.json.destinatario === 'sup') && r.some(x => x.json.destinatario === 'ger'));

  // sem desvio => nenhum alerta (10 tickets Fiscal, nota 9, risco baixo, sentimento positivo)
  const calmoAnalises = [];
  for (let i = 0; i < 10; i++) calmoAnalises.push({ equipe: 'Fiscal', nota: 9, risco_cancelamento: 'baixo', sentimento_cliente: 'positivo' });
  const calmo = { analises: calmoAnalises, hist, mapa };
  const r2 = runCode(dal.parameters.jsCode, ['$'], [() => ({ first: () => ({ json: calmo }), all: () => [{ json: calmo }] })]);
  check('alertas: sem desvio => 0 alertas', r2.length === 0);
}

// Task 7
const ae = byName['agregar equipes'];
check('agregar equipes existe', !!ae && ae.type === 'n8n-nodes-base.code');
if (ae) {
  const dados = { analises: [
    { equipe: 'Fiscal', nota: 9, risco_cancelamento: 'baixo', classificacao_ticket: 'Fiscal / SNGPC', falhas: 'retorno demorado' },
    { equipe: 'Fiscal', nota: 7, risco_cancelamento: 'alto', classificacao_ticket: 'TEF / Pinpad', falhas: '' }
  ], hist: [], mapa: [] };
  const $mock = () => ({ first: () => ({ json: dados }), all: () => [{ json: dados }] });
  const r = runCode(ae.parameters.jsCode, ['$'], [$mock]);
  check('agg equipes: 1 equipe', r.length === 1 && r[0].json.tipo === 'gerencial_agg');
  check('agg equipes: nome equipe', r[0].json.equipe === 'Fiscal');
  check('agg equipes: qtd=2 e nota média', r[0].json.qtd === 2 && Math.abs(r[0].json.nota_media - 8) < 0.01);
  check('agg equipes: principais assuntos', Array.isArray(r[0].json.principais_assuntos) && r[0].json.principais_assuntos.length >= 1);
}

// Task 8
const chat = byName['OpenAI Chat'];
const fbIA = byName['feedback IA'];
const gerIA = byName['gerencial IA'];
check('OpenAI Chat é gpt-4.1-mini', chat && chat.type === '@n8n/n8n-nodes-langchain.lmChatOpenAi' && JSON.stringify(chat.parameters.model).includes('gpt-4.1-mini'));
check('feedback IA é agent', fbIA && fbIA.type === '@n8n/n8n-nodes-langchain.agent');
check('feedback IA instrui não inventar números', fbIA && /não invente|nao invente/i.test(fbIA.parameters.text));
check('feedback IA continua em erro', fbIA && fbIA.onError === 'continueRegularOutput');
check('gerencial IA é agent', gerIA && gerIA.type === '@n8n/n8n-nodes-langchain.agent');
check('gerencial IA gera recomendação', gerIA && /recomenda/i.test(gerIA.parameters.text));

// Task 9
const mf = byName['montar feedback'];
const mg = byName['montar gerencial'];
check('montar feedback existe', !!mf && mf.type === 'n8n-nodes-base.code');
check('montar feedback usa itemMatching', mf && mf.parameters.jsCode.includes('itemMatching'));
check('montar gerencial existe', !!mg && mg.type === 'n8n-nodes-base.code');
if (mf) {
  const agg = { nome_normalizado: 'ana', nome_exibicao: 'Ana', equipes: ['Fiscal'], qtd: 5, nota_media: 9.1, sent: { positivo: 4, neutro: 1, negativo: 0 }, tempo_medio: 2.3, risco_alto: 0, qualidade: {}, falhas: [] };
  const dados = { mapa: [
    { nome_normalizado: 'ana', papel: 'analista', equipe: 'Fiscal', webhook_url: 'http://w/ana', ativo: 'S' },
    { nome_normalizado: 'sup', papel: 'supervisor', equipe: 'Fiscal', webhook_url: 'http://w/sup', ativo: 'S' }
  ] };
  const $mock = (nm) => {
    if (nm === 'carregar dados') return { first: () => ({ json: dados }) };
    if (nm === 'agregar analistas') return { all: () => [{ json: agg }], itemMatching: () => ({ json: agg }) };
  };
  const $input = { all: () => [{ json: { output: 'Pontos fortes: cordialidade. Oportunidades: tempo.' } }] };
  const r = runCode(mf.parameters.jsCode, ['$', '$input'], [$mock, $input]);
  check('feedback: roteia p/ pessoa + supervisor', r.some(x => x.json.destinatario === 'ana') && r.some(x => x.json.destinatario === 'sup'));
  check('feedback: content tem métricas + texto IA', r[0].json.content.includes('9.1') && r[0].json.content.includes('Pontos fortes'));
  check('feedback: tipo feedback', r.every(x => x.json.tipo === 'feedback'));
}

// Task 10
const pe = byName['preparar envio'];
const post = byName['POST Discord'];
const re = byName['registrar envio'];
check('preparar envio existe', !!pe && pe.type === 'n8n-nodes-base.code');
check('preparar envio consulta discord_envios', pe && pe.parameters.jsCode.includes('discord_envios'));
check('preparar envio trunca 2000 (chunk2000)', pe && pe.parameters.jsCode.includes('chunk2000'));
check('POST Discord é httpRequest p/ webhook_url', post && post.type === 'n8n-nodes-base.httpRequest' && JSON.stringify(post.parameters).includes('webhook_url'));
check('POST Discord continua em erro + retry', post && post.onError === 'continueRegularOutput' && post.retryOnFail === true);
check('POST Discord fullResponse habilitado', post && JSON.stringify(post.parameters.options).includes('fullResponse'));
check('registrar envio INSERT IGNORE', re && re.parameters.jsCode.includes('INSERT IGNORE') && re.parameters.jsCode.includes('discord_envios'));
// fixture do chunk (função pura dentro do nó): extrai e testa chunk2000 via Function
if (pe) {
  const helperOnly = pe.parameters.jsCode.split('// ---fim helpers---')[0];
  const chunkTest = new Function(helperOnly + '\n;return chunk2000(arguments[0]);');
  check('chunk2000: <=2000 → 1 parte', chunkTest('a'.repeat(1500)).length === 1);
  check('chunk2000: >2000 → >=2 partes', chunkTest('a'.repeat(4500)).length >= 2);
  // horas úteis (Seg–Sex 08–18)
  const hu = new Function(helperOnly + '\n;return horasUteis(arguments[0], arguments[1]);');
  check('horasUteis: mesmo dia 09→12 = 3h', hu('2026-06-22 09:00:00', '2026-06-22 12:00:00') === 3);
  check('horasUteis: pula fim de semana (sex 15:40 → seg 08:21 ≈ 2.69h)', Math.abs(hu('2026-06-19 15:40:11', '2026-06-22 08:21:23') - 2.69) < 0.05);
  check('horasUteis: sábado inteiro = 0h', hu('2026-06-20 09:00:00', '2026-06-20 17:00:00') === 0);
  check('horasUteis: fora da janela (06→07) = 0h', hu('2026-06-22 06:00:00', '2026-06-22 07:00:00') === 0);
  check('horasUteis: nulo/invertido → null', hu(null, '2026-06-22 12:00:00') === null && hu('2026-06-22 12:00:00', '2026-06-22 09:00:00') === null);
}
// Fix A: testa decidirRegistros via split do marcador
if (re) {
  const regHelpers = re.parameters.jsCode.split('// ---fim helpers---')[0];
  const decidir = new Function(regHelpers + '\n;return decidirRegistros(arguments[0], arguments[1]);');
  const fontes = [
    { json: { tipo: 'gerencial', destinatario: 'felipe' } },
    { json: { tipo: 'gerencial', destinatario: 'felipe' } },
    { json: { tipo: 'feedback', destinatario: 'ana' } }
  ];
  let r = decidir([{ json: { statusCode: 500 } }, { json: { statusCode: 204 } }, { json: { statusCode: 204 } }], fontes);
  check('registrar: grupo com parte falha NÃO registra', !r.some(x => x.destinatario === 'felipe'));
  check('registrar: grupo todo ok registra', r.some(x => x.destinatario === 'ana'));
  r = decidir([{ json: { statusCode: 204 } }, { json: { statusCode: 204 } }, { json: { statusCode: 204 } }], fontes);
  check('registrar: felipe (2 partes ok) registra 1x', r.filter(x => x.destinatario === 'felipe').length === 1);
}

// Task 11 — conexões
const C = out.connections;
function liga(de, para, idx) { const s = C[de] && C[de].main && C[de].main[idx || 0]; return Array.isArray(s) && s.some(x => x.node === para); }
function ligaAI(de, para) { const s = C[de] && C[de].ai_languageModel && C[de].ai_languageModel[0]; return Array.isArray(s) && s.some(x => x.node === para); }
check('Start -> carregar dados', liga('Start', 'carregar dados'));
check('carregar dados -> agregar analistas', liga('carregar dados', 'agregar analistas'));
check('carregar dados -> calcular rankings', liga('carregar dados', 'calcular rankings'));
check('carregar dados -> detectar alertas', liga('carregar dados', 'detectar alertas'));
check('carregar dados -> agregar equipes', liga('carregar dados', 'agregar equipes'));
check('agregar analistas -> feedback IA', liga('agregar analistas', 'feedback IA'));
check('feedback IA -> montar feedback', liga('feedback IA', 'montar feedback'));
check('agregar equipes -> gerencial IA', liga('agregar equipes', 'gerencial IA'));
check('gerencial IA -> montar gerencial', liga('gerencial IA', 'montar gerencial'));
check('OpenAI Chat -> feedback IA (ai)', ligaAI('OpenAI Chat', 'feedback IA'));
check('OpenAI Chat -> gerencial IA (ai)', ligaAI('OpenAI Chat', 'gerencial IA'));
['montar feedback','calcular rankings','detectar alertas','montar gerencial'].forEach(n =>
  check(n + ' -> preparar envio', liga(n, 'preparar envio')));
check('preparar envio -> POST Discord', liga('preparar envio', 'POST Discord'));
check('POST Discord -> registrar envio', liga('POST Discord', 'registrar envio'));
check('todos destinos existem', (() => { const nomes = new Set(out.nodes.map(n => n.name)); for (const de of Object.keys(C)) for (const t of Object.keys(C[de])) for (const g of C[de][t]) for (const c of (g||[])) if (!nomes.has(c.node)) return false; return true; })());

if (fails.length) { console.log('\n' + fails.length + ' falha(s)'); process.exit(1); }
console.log('\nTODAS as verificações passaram');
