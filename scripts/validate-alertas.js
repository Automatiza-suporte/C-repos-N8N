const fs = require('fs');
const path = require('path');
const OUT = path.join(__dirname, '..', 'projeto', 'Supervisor IA - Alertas Criticos.json');

const fails = [];
function check(desc, cond) {
  if (cond) console.log('  ok  -', desc);
  else { console.log('FAIL  -', desc); fails.push(desc); }
}
function runCode(jsCode, argNames, args) { return new Function(...argNames, jsCode)(...args); }

if (!fs.existsSync(OUT)) { console.log('FAIL  - saída não existe:', OUT); process.exit(1); }
const out = JSON.parse(fs.readFileSync(OUT, 'utf8'));
const byName = {}; for (const n of out.nodes) byName[n.name] = n;

// Estrutura base
check('JSON com nodes/connections', Array.isArray(out.nodes) && typeof out.connections === 'object');
check('workflow inativo', out.active === false);
check('Start é scheduleTrigger a cada 30 min', byName['Start']
  && byName['Start'].type === 'n8n-nodes-base.scheduleTrigger'
  && JSON.stringify(byName['Start'].parameters).includes('"minutes"')
  && JSON.stringify(byName['Start'].parameters).includes('"minutesInterval":30'));

// Compila todos os nós Code (pega SyntaxError)
const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
for (const n of out.nodes.filter(x => x.type === 'n8n-nodes-base.code')) {
  let ok = true, msg = '';
  try { new AsyncFunction('items','$','$input','$json','$items','require', n.parameters.jsCode); }
  catch (e) { ok = false; msg = e.message; }
  check('compila: ' + n.name + (ok ? '' : ' :: ' + msg), ok);
}

// Task 2 — carregar candidatos
const cc = byName['carregar candidatos'];
check('carregar candidatos existe (Code)', !!cc && cc.type === 'n8n-nodes-base.code');
check('carregar candidatos usa DATA_CORTE + data_finalizacao >= ?', cc && cc.parameters.jsCode.includes('DATA_CORTE') && cc.parameters.jsCode.includes('DATE(data_finalizacao) >= ?'));
check('carregar candidatos filtra sentimento negativo', cc && cc.parameters.jsCode.includes("LOWER(TRIM(sentimento_cliente)) = 'negativo'"));
check('carregar candidatos filtra risco medio/alto', cc && cc.parameters.jsCode.includes("LOWER(TRIM(risco_cancelamento)) IN ('medio','alto')"));
check('carregar candidatos filtra nota<=6 + qualidade ruim/regular', cc && cc.parameters.jsCode.includes('nota <= 6') && cc.parameters.jsCode.includes("LOWER(TRIM(qualidade_atendimento)) IN ('ruim','regular')"));
check('carregar candidatos resolve equipe do responsável (equipe_responsavel + fallback)', cc && cc.parameters.jsCode.includes("COALESCE(NULLIF(TRIM(equipe_responsavel), ''), equipe)"));
check('carregar candidatos resolve responsavel_ticket (fallback responsavel)', cc && cc.parameters.jsCode.includes("COALESCE(NULLIF(TRIM(responsavel_ticket), ''), responsavel)"));
check('carregar candidatos lê colaborador_discord', cc && cc.parameters.jsCode.includes('colaborador_discord'));
check('carregar candidatos retorna tickets/mapa', cc && cc.parameters.jsCode.includes('tickets') && cc.parameters.jsCode.includes('mapa'));

// Task 3 — montar alertas
const ma = byName['montar alertas'];
check('montar alertas existe (Code)', !!ma && ma.type === 'n8n-nodes-base.code');
if (ma) {
  const helpers = ma.parameters.jsCode.split('// ---fim helpers---')[0];
  const montar = new Function(helpers + '\n;return montarAlertas(arguments[0], arguments[1]);');
  const mapa = [
    { nome_normalizado: 'ana', papel: 'analista', equipe: 'Fiscal', webhook_url: 'http://w/ana', ativo: 'S' },
    { nome_normalizado: 'sup', papel: 'supervisor', equipe: 'Fiscal', webhook_url: 'http://w/sup', ativo: 'S' }
  ];
  const base = { ticket_id: 100, responsavel: 'ana', equipe: 'Fiscal', cliente_filial: 'Matriz', resumo: 'r', falhas: 'f', data_finalizacao: '2026-07-02 10:00:00' };
  const mk = (o) => Object.assign({}, base, o);

  // sentimento negativo => 1 motivo, 2 destinos (analista + supervisor)
  const r1 = montar([mk({ sentimento_cliente: 'negativo', risco_cancelamento: 'baixo', nota: 9, qualidade_atendimento: 'boa' })], mapa);
  check('negativo: 2 itens (analista+supervisor)', r1.length === 2);
  check('negativo: destinatarios ticket::papel::nome', r1.some(x => x.destinatario === '100::analista::ana') && r1.some(x => x.destinatario === '100::supervisor::sup'));
  check('negativo: motivo "Sentimento negativo"', r1[0].content.includes('Sentimento negativo'));
  check('negativo: data_ref = data da finalizacao', r1[0].data_ref === '2026-07-02');
  check('conteudo tem ticket/responsavel/filial/resumo/falha', r1[0].content.includes('Ticket #100') && r1[0].content.includes('Responsável: ana') && r1[0].content.includes('Filial: Matriz') && r1[0].content.includes('Resumo: r') && r1[0].content.includes('Falha detectada: f'));

  // risco alto (sentimento neutro, nota alta) => alerta por risco
  const r2 = montar([mk({ sentimento_cliente: 'neutro', risco_cancelamento: 'alto', nota: 8, qualidade_atendimento: 'boa' })], mapa);
  check('risco alto: alerta com motivo de risco', r2.length === 2 && r2[0].content.includes('Risco de cancelamento (alto)'));

  // nota 6 + qualidade regular => alerta; nota 6 + qualidade boa => NÃO
  const r3 = montar([mk({ sentimento_cliente: 'positivo', risco_cancelamento: 'baixo', nota: 6, qualidade_atendimento: 'regular' })], mapa);
  check('nota6+regular: alerta', r3.length === 2 && r3[0].content.includes('Nota 6/10 — qualidade regular'));
  const r4 = montar([mk({ sentimento_cliente: 'positivo', risco_cancelamento: 'baixo', nota: 6, qualidade_atendimento: 'boa' })], mapa);
  check('nota6+boa: NÃO alerta', r4.length === 0);

  // nota 4 + ruim => alerta
  const r5 = montar([mk({ sentimento_cliente: 'neutro', risco_cancelamento: 'baixo', nota: 4, qualidade_atendimento: 'ruim' })], mapa);
  check('nota4+ruim: alerta', r5.length === 2);

  // nada bate => sem item
  const r6 = montar([mk({ sentimento_cliente: 'positivo', risco_cancelamento: 'baixo', nota: 10, qualidade_atendimento: 'otima' })], mapa);
  check('sem criterio: nenhum item', r6.length === 0);

  // analista sem cadastro => só supervisor
  const r7 = montar([mk({ responsavel: 'fulano_desconhecido', sentimento_cliente: 'negativo', risco_cancelamento: 'baixo', nota: 9, qualidade_atendimento: 'boa' })], mapa);
  check('analista sem webhook: só supervisor', r7.length === 1 && r7[0].destinatario === '100::supervisor::sup');

  // 2 supervisores na mesma equipe => ambos recebem (regressão do bug de colisão ::supervisor)
  const mapa2sup = [
    { nome_normalizado: 'ana', papel: 'analista', equipe: 'Fiscal', webhook_url: 'http://w/ana', ativo: 'S' },
    { nome_normalizado: 'sup1', papel: 'supervisor', equipe: 'Fiscal', webhook_url: 'http://w/sup1', ativo: 'S' },
    { nome_normalizado: 'sup2', papel: 'supervisor', equipe: 'Fiscal', webhook_url: 'http://w/sup2', ativo: 'S' }
  ];
  const rMulti = montar([mk({ sentimento_cliente: 'negativo' })], mapa2sup);
  check('2 supervisores: ambos recebem (analista + sup1 + sup2)', rMulti.length === 3 && rMulti.some(x => x.destinatario === '100::supervisor::sup1') && rMulti.some(x => x.destinatario === '100::supervisor::sup2'));

  // criterio bate mas mapa vazio => nenhum item (não envia silenciosamente por engano)
  const rSemMapa = montar([mk({ sentimento_cliente: 'negativo' })], []);
  check('criterio bate mas mapa vazio => nenhum item', rSemMapa.length === 0);

  // data_finalizacao inválida => descartado
  const r8 = montar([mk({ sentimento_cliente: 'negativo', data_finalizacao: null })], mapa);
  check('data_finalizacao inválida: descartado', r8.length === 0);

  // ticket_id "constructor" => sem crash
  let semCrash = true; try { montar([mk({ ticket_id: 'constructor', sentimento_cliente: 'negativo' })], mapa); } catch (e) { semCrash = false; }
  check('ticket_id "constructor" não causa crash', semCrash);

  // ordem dos tickets não altera o conjunto de itens
  const tA = mk({ ticket_id: 1, sentimento_cliente: 'negativo' });
  const tB = mk({ ticket_id: 2, risco_cancelamento: 'alto', sentimento_cliente: 'neutro' });
  const ord1 = montar([tA, tB], mapa).map(x => x.destinatario).sort().join(',');
  const ord2 = montar([tB, tA], mapa).map(x => x.destinatario).sort().join(',');
  check('ordem dos tickets não altera resultado', ord1 === ord2);
}

// Task 4 — preparar envio
const pe = byName['preparar envio'];
check('preparar envio existe (Code)', !!pe && pe.type === 'n8n-nodes-base.code');
check('preparar envio consulta discord_envios (alerta_critico)', pe && pe.parameters.jsCode.includes('discord_envios') && pe.parameters.jsCode.includes("tipo = 'alerta_critico'"));
check('preparar envio normaliza data_ref (DATE_FORMAT)', pe && pe.parameters.jsCode.includes("DATE_FORMAT(data_ref, '%Y-%m-%d')"));
check('preparar envio trunca 2000 (chunk2000)', pe && pe.parameters.jsCode.includes('chunk2000'));
if (pe) {
  const helperOnly = pe.parameters.jsCode.split('// ---fim helpers---')[0];
  const chunkTest = new Function(helperOnly + '\n;return chunk2000(arguments[0]);');
  check('chunk2000: <=2000 → 1 parte', chunkTest('a'.repeat(1500)).length === 1);
  check('chunk2000: >2000 → >=2 partes', chunkTest('a'.repeat(4500)).length >= 2);
  const keyTest = new Function(helperOnly + '\n;return keyOf(arguments[0], arguments[1], arguments[2]);');
  check('keyOf: monta data_ref|tipo|destinatario', keyTest('2026-07-02', 'alerta_critico', '100::analista') === '2026-07-02|alerta_critico|100::analista');
  check('keyOf: aceita Date-string longa (corta em 10)', keyTest('2026-07-02 00:00:00', 'alerta_critico', '100::analista') === '2026-07-02|alerta_critico|100::analista');
  const filtrar = new Function(helperOnly + '\n;return filtrarPendentes(arguments[0], arguments[1]);');
  const ent = [
    { data_ref: '2026-07-02', tipo: 'alerta_critico', destinatario: '100::analista', webhook_url: 'x', content: 'c' },
    { data_ref: '2026-07-02', tipo: 'alerta_critico', destinatario: '100::supervisor', webhook_url: 'x', content: 'c' }
  ];
  check('dedup: nada enviado => todos pendentes', filtrar(ent, []).length === 2);
  const todos = [ { data_ref: '2026-07-02', tipo: 'alerta_critico', destinatario: '100::analista' }, { data_ref: '2026-07-02', tipo: 'alerta_critico', destinatario: '100::supervisor' } ];
  check('dedup: já enviado => pulado', filtrar(ent, todos).length === 0);
  const soAna = [ { data_ref: '2026-07-02', tipo: 'alerta_critico', destinatario: '100::analista' } ];
  const pend = filtrar(ent, soAna);
  check('dedup: analista enviado, supervisor pendente => só supervisor', pend.length === 1 && pend[0].destinatario === '100::supervisor');
}

// Task 5 — POST Discord + registrar envio
const post = byName['POST Discord'];
const re = byName['registrar envio'];
check('POST Discord é httpRequest p/ webhook_url', post && post.type === 'n8n-nodes-base.httpRequest' && JSON.stringify(post.parameters).includes('webhook_url'));
check('POST Discord continua em erro + retry', post && post.onError === 'continueRegularOutput' && post.retryOnFail === true);
check('POST Discord fullResponse habilitado', post && JSON.stringify(post.parameters.options).includes('fullResponse'));
check('registrar envio INSERT IGNORE com data_ref por parâmetro', re && re.parameters.jsCode.includes('INSERT IGNORE') && re.parameters.jsCode.includes('discord_envios') && re.parameters.jsCode.includes('VALUES (?, ?, ?, NOW())'));
if (re) {
  const regHelpers = re.parameters.jsCode.split('// ---fim helpers---')[0];
  const decidir = new Function(regHelpers + '\n;return decidirRegistros(arguments[0], arguments[1]);');
  const fontes = [
    { json: { tipo: 'alerta_critico', destinatario: '100::analista', data_ref: '2026-07-02' } },
    { json: { tipo: 'alerta_critico', destinatario: '100::analista', data_ref: '2026-07-02' } },
    { json: { tipo: 'alerta_critico', destinatario: '100::supervisor', data_ref: '2026-07-02' } }
  ];
  let r = decidir([{ json: { statusCode: 500 } }, { json: { statusCode: 204 } }, { json: { statusCode: 204 } }], fontes);
  check('registrar: grupo com parte falha NÃO registra', !r.some(x => x.destinatario === '100::analista'));
  check('registrar: grupo todo ok registra (supervisor)', r.some(x => x.destinatario === '100::supervisor'));
  check('registrar: carrega data_ref no registro', r.every(x => x.data_ref === '2026-07-02'));
  r = decidir([{ json: { statusCode: 204 } }, { json: { statusCode: 204 } }, { json: { statusCode: 204 } }], fontes);
  check('registrar: analista (2 partes ok) registra 1x', r.filter(x => x.destinatario === '100::analista').length === 1);
}

// Task 6 — conexões
const C = out.connections;
function liga(de, para, idx) { const s = C[de] && C[de].main && C[de].main[idx || 0]; return Array.isArray(s) && s.some(x => x.node === para); }
check('Start -> carregar candidatos', liga('Start', 'carregar candidatos'));
check('carregar candidatos -> montar alertas', liga('carregar candidatos', 'montar alertas'));
check('montar alertas -> preparar envio', liga('montar alertas', 'preparar envio'));
check('preparar envio -> POST Discord', liga('preparar envio', 'POST Discord'));
check('POST Discord -> registrar envio', liga('POST Discord', 'registrar envio'));
check('todos destinos existem', (() => { const nomes = new Set(out.nodes.map(n => n.name)); for (const de of Object.keys(C)) for (const t of Object.keys(C[de])) for (const g of C[de][t]) for (const c of (g||[])) if (!nomes.has(c.node)) return false; return true; })());

if (fails.length) { console.log('\n' + fails.length + ' falha(s)'); process.exit(1); }
console.log('\nTODAS as verificações passaram');
