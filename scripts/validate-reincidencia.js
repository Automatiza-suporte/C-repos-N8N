const fs = require('fs');
const path = require('path');
const OUT = path.join(__dirname, '..', 'projeto', 'Supervisor IA - Reincidencia.json');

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
check('Start é scheduleTrigger semanal segunda 07:30', byName['Start']
  && byName['Start'].type === 'n8n-nodes-base.scheduleTrigger'
  && JSON.stringify(byName['Start'].parameters).includes('"weeks"')
  && JSON.stringify(byName['Start'].parameters).includes('"triggerAtDay":[1]')
  && JSON.stringify(byName['Start'].parameters).includes('"triggerAtMinute":30'));

// Compila todos os nós Code (pega SyntaxError)
const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
for (const n of out.nodes.filter(x => x.type === 'n8n-nodes-base.code')) {
  let ok = true, msg = '';
  try { new AsyncFunction('items','$','$input','$json','$items','require', n.parameters.jsCode); }
  catch (e) { ok = false; msg = e.message; }
  check('compila: ' + n.name + (ok ? '' : ' :: ' + msg), ok);
}

// Task 2 — carregar dados
const cd = byName['carregar dados'];
check('carregar dados existe (Code)', !!cd && cd.type === 'n8n-nodes-base.code');
check('carregar dados lê janela 14d', cd && cd.parameters.jsCode.includes('INTERVAL 14 DAY'));
check('carregar dados marca dentro7d (7d)', cd && cd.parameters.jsCode.includes('INTERVAL 7 DAY') && cd.parameters.jsCode.includes('dentro7d'));
check('carregar dados filtra 7 equipes + falhas não vazias', cd && cd.parameters.jsCode.includes('receptivo automatiza') && cd.parameters.jsCode.includes("TRIM(falhas) <> ''"));
check('carregar dados lê colaborador_discord', cd && cd.parameters.jsCode.includes('colaborador_discord'));
check('carregar dados agrupa pela equipe do responsável (equipe_responsavel + fallback)', cd && cd.parameters.jsCode.includes("COALESCE(NULLIF(TRIM(equipe_responsavel), ''), equipe)"));
check('carregar dados retorna tickets/mapa/rodarEquipe', cd && cd.parameters.jsCode.includes('tickets') && cd.parameters.jsCode.includes('mapa') && cd.parameters.jsCode.includes('rodarEquipe'));
if (cd) {
  const helpers = cd.parameters.jsCode.split('// ---fim helpers---')[0];
  const isoTest = new Function(helpers + '\n;return { iso: isoWeekNumber(arguments[0]), roda: rodarEquipeFor(arguments[0]) };');
  // 2026-01-05 é segunda da ISO week 2; 2026-01-12 é ISO week 3
  const w2 = isoTest(new Date(2026, 0, 5));
  const w3 = isoTest(new Date(2026, 0, 12));
  check('isoWeekNumber: 2026-01-05 => semana 2', w2.iso === 2);
  check('isoWeekNumber: 2026-01-12 => semana 3', w3.iso === 3);
  check('rodarEquipe: semana par roda, ímpar não', w2.roda === true && w3.roda === false);
}

// Task 3 — pré-gate analista
const pg = byName['pré-gate analista'];
check('pré-gate analista existe', !!pg && pg.type === 'n8n-nodes-base.code');
if (pg) {
  const helpers = pg.parameters.jsCode.split('// ---fim helpers---')[0];
  const sel = new Function(helpers + '\n;return selecionarCandidatos(arguments[0], arguments[1]);');
  const mk = (id, nome, eq, dentro7d) => ({ ticket_id: id, responsavel_ticket: nome, equipe: eq, falhas: 'falha ' + id, dentro7d });
  // semana normal: Ana 2 em 7d (entra); Bob 1 em 7d (não); Cau 3 mas só 1 em 7d (não)
  const tk = [ mk(1,'Ana','Fiscal',1), mk(2,'Ana','Fiscal',1), mk(3,'Bob','Fiscal',1),
               mk(4,'Cau','Fiscal',1), mk(5,'Cau','Fiscal',0), mk(6,'Cau','Fiscal',0) ];
  const normal = sel(tk, false);
  check('pré-gate normal: só Ana (≥2 em 7d)', normal.length === 1 && normal[0].nome_normalizado === 'ana');
  check('pré-gate normal: Ana carrega só tickets 7d', normal[0].tickets.length === 2);
  // semana de equipe: todos com ≥1 falha em 14d entram, com tickets de 14d
  const equipe = sel(tk, true);
  const nomes = equipe.map(c => c.nome_normalizado).sort();
  check('pré-gate equipe: Ana+Bob+Cau (≥1 em 14d)', nomes.join(',') === 'ana,bob,cau');
  const cau = equipe.find(c => c.nome_normalizado === 'cau');
  check('pré-gate equipe: Cau carrega 3 tickets (14d)', cau.tickets.length === 3);
  check('pré-gate: ticket carrega equipe e dentro7d', typeof cau.tickets[0].equipe === 'string' && 'dentro7d' in cau.tickets[0]);
}

// Task 4 — IA classificadora
const chat = byName['OpenAI Chat'];
const clf = byName['classificar falhas'];
check('OpenAI Chat é gpt-4.1-mini', chat && chat.type === '@n8n/n8n-nodes-langchain.lmChatOpenAi' && JSON.stringify(chat.parameters.model).includes('gpt-4.1-mini'));
check('classificar falhas é agent', clf && clf.type === '@n8n/n8n-nodes-langchain.agent');
check('classificar falhas lista a taxonomia fixa', clf && clf.parameters.text.includes('relacionamento') && clf.parameters.text.includes('encerramento') && clf.parameters.text.includes('outros'));
check('classificar falhas pede SOMENTE JSON', clf && /SOMENTE.*JSON|JSON.*SOMENTE/is.test(clf.parameters.text));
check('classificar falhas continua em erro', clf && clf.onError === 'continueRegularOutput');

// Task 5 — contar reincidencia
const cr = byName['contar reincidencia'];
check('contar reincidencia existe', !!cr && cr.type === 'n8n-nodes-base.code');
if (cr) {
  const helpers = cr.parameters.jsCode.split('// ---fim helpers---')[0];
  const TAX = ['relacionamento','comunicacao','rapidez','acompanhamento','proatividade','organizacao','resolucao','tecnica','registro','encerramento','outros'];
  // parseCategorias: robusto a cercas/texto extra; filtra fora da taxonomia; default 'outros'
  const parse = new Function(helpers + '\n;return parseCategorias(arguments[0], arguments[1]);');
  const p1 = parse('```json\n{"10": ["rapidez","XPTO"], "11": ["registro"]}\n``` fim', TAX);
  check('parse: extrai apesar de cercas/texto', JSON.stringify(p1['10']) === JSON.stringify(['rapidez']) && JSON.stringify(p1['11']) === JSON.stringify(['registro']));
  check('parse: categoria inválida vira outros', JSON.stringify(parse('{"9": ["NAOEXISTE"]}', TAX)['9']) === JSON.stringify(['outros']));
  check('parse: lixo total => {}', JSON.stringify(parse('sem json aqui', TAX)) === '{}');

  // analisarReincidencia
  const ana = new Function(helpers + '\n;return analisarReincidencia(arguments[0], arguments[1], arguments[2]);');
  // analista Ana: rapidez em 2 tickets 7d => reincidente; Bob: rapidez em 1 => não
  const candidatos = [
    { nome_normalizado: 'ana', nome_exibicao: 'Ana', tickets: [
      { ticket_id: 1, falhas: 'demorou', dentro7d: true, equipe: 'Fiscal' },
      { ticket_id: 2, falhas: 'lento', dentro7d: true, equipe: 'Fiscal' } ] },
    { nome_normalizado: 'bob', nome_exibicao: 'Bob', tickets: [
      { ticket_id: 3, falhas: 'demorou', dentro7d: true, equipe: 'Fiscal' } ] }
  ];
  const classes = [ { '1': ['rapidez'], '2': ['rapidez'] }, { '3': ['rapidez'] } ];
  const rNormal = ana(candidatos, classes, false);
  check('analista: Ana reincidente (rapidez 2x)', rNormal.analistas.length === 1 && rNormal.analistas[0].nome_normalizado === 'ana');
  check('analista: recorrente tem qtd>=2', rNormal.analistas[0].recorrentes[0].qtd === 2);
  check('analista: sem equipes na semana normal', rNormal.equipes.length === 0);
  // semana de equipe: rapidez em 2 analistas distintos (Ana, Bob) => sistêmica
  const rEquipe = ana(candidatos, classes, true);
  check('equipe: rapidez sistêmica (2 analistas)', rEquipe.equipes.length === 1 && rEquipe.equipes[0].sistemicas[0].categoria === 'rapidez' && rEquipe.equipes[0].sistemicas[0].analistas.length === 2);
  // 1 analista só => não sistêmica
  const rUm = ana([candidatos[1]], [classes[1]], true);
  check('equipe: 1 analista não é sistêmica', rUm.equipes.length === 0);
  // robustez #1: alinhamento não-posicional (classes em ordem trocada => mesmo resultado)
  const rTrocado = ana(candidatos, [classes[1], classes[0]], false);
  check('analista: lookup por ticket_id (ordem das classes não importa)', rTrocado.analistas.length === 1 && rTrocado.analistas[0].nome_normalizado === 'ana' && rTrocado.analistas[0].recorrentes[0].qtd === 2);
  // robustez #2: ticket_id com nome de chave herdada não derruba o nó
  const candProto = [ { nome_normalizado: 'eve', nome_exibicao: 'Eve', tickets: [ { ticket_id: 'constructor', falhas: 'x', dentro7d: true, equipe: 'Fiscal' } ] } ];
  let semCrash = true; try { ana(candProto, [{}], false); } catch (e) { semCrash = false; }
  check('analista: ticket_id "constructor" não causa crash', semCrash);

  // roteamento via execução do nó completo
  const mapa = [
    { nome_normalizado: 'sup', papel: 'supervisor', equipe: 'Fiscal', webhook_url: 'http://w/sup', ativo: 'S' },
    { nome_normalizado: 'ger', papel: 'gerente', equipe: '', webhook_url: 'http://w/ger', ativo: 'S' }
  ];
  const dados = { mapa, rodarEquipe: true };
  const $mock = (nm) => {
    if (nm === 'carregar dados') return { first: () => ({ json: dados }) };
    if (nm === 'pré-gate analista') return { all: () => candidatos.map(c => ({ json: c })) };
  };
  const $input = { all: () => classes.map(c => ({ json: { output: JSON.stringify(c) } })) };
  const itens = runCode(cr.parameters.jsCode, ['$', '$input'], [$mock, $input]);
  check('roteia analista => supervisor (composto)', itens.some(x => x.json.tipo === 'reincidencia_analista' && x.json.destinatario === 'sup|ana'));
  check('roteia equipe => gerencia (composto)', itens.some(x => x.json.tipo === 'reincidencia_equipe' && x.json.destinatario === 'ger|fiscal'));
  check('itens têm webhook_url e content', itens.every(x => x.json.webhook_url && x.json.content));
}

// Task 6 — preparar envio + POST + registrar
const pe = byName['preparar envio'];
const post = byName['POST Discord'];
const re = byName['registrar envio'];
check('preparar envio existe', !!pe && pe.type === 'n8n-nodes-base.code');
check('preparar envio consulta discord_envios em CURDATE()', pe && pe.parameters.jsCode.includes('discord_envios') && pe.parameters.jsCode.includes('data_ref = CURDATE()'));
check('preparar envio trunca 2000 (chunk2000)', pe && pe.parameters.jsCode.includes('chunk2000'));
check('POST Discord é httpRequest p/ webhook_url', post && post.type === 'n8n-nodes-base.httpRequest' && JSON.stringify(post.parameters).includes('webhook_url'));
check('POST Discord continua em erro + retry', post && post.onError === 'continueRegularOutput' && post.retryOnFail === true);
check('POST Discord fullResponse habilitado', post && JSON.stringify(post.parameters.options).includes('fullResponse'));
check('registrar envio INSERT IGNORE em CURDATE()', re && re.parameters.jsCode.includes('INSERT IGNORE') && re.parameters.jsCode.includes('discord_envios') && re.parameters.jsCode.includes('CURDATE()'));
if (pe) {
  const helperOnly = pe.parameters.jsCode.split('// ---fim helpers---')[0];
  const chunkTest = new Function(helperOnly + '\n;return chunk2000(arguments[0]);');
  check('chunk2000: <=2000 → 1 parte', chunkTest('a'.repeat(1500)).length === 1);
  check('chunk2000: >2000 → >=2 partes', chunkTest('a'.repeat(4500)).length >= 2);
}
if (re) {
  const regHelpers = re.parameters.jsCode.split('// ---fim helpers---')[0];
  const decidir = new Function(regHelpers + '\n;return decidirRegistros(arguments[0], arguments[1]);');
  const fontes = [
    { json: { tipo: 'reincidencia_analista', destinatario: 'sup|ana' } },
    { json: { tipo: 'reincidencia_analista', destinatario: 'sup|ana' } },
    { json: { tipo: 'reincidencia_equipe', destinatario: 'ger|fiscal' } }
  ];
  let r = decidir([{ json: { statusCode: 500 } }, { json: { statusCode: 204 } }, { json: { statusCode: 204 } }], fontes);
  check('registrar: grupo com parte falha NÃO registra', !r.some(x => x.destinatario === 'sup|ana'));
  check('registrar: grupo todo ok registra', r.some(x => x.destinatario === 'ger|fiscal'));
  r = decidir([{ json: { statusCode: 204 } }, { json: { statusCode: 204 } }, { json: { statusCode: 204 } }], fontes);
  check('registrar: sup|ana (2 partes ok) registra 1x', r.filter(x => x.destinatario === 'sup|ana').length === 1);
}

// Task 7 — conexões
const C = out.connections;
function liga(de, para, idx) { const s = C[de] && C[de].main && C[de].main[idx || 0]; return Array.isArray(s) && s.some(x => x.node === para); }
function ligaAI(de, para) { const s = C[de] && C[de].ai_languageModel && C[de].ai_languageModel[0]; return Array.isArray(s) && s.some(x => x.node === para); }
check('Start -> carregar dados', liga('Start', 'carregar dados'));
check('carregar dados -> pré-gate analista', liga('carregar dados', 'pré-gate analista'));
check('pré-gate analista -> classificar falhas', liga('pré-gate analista', 'classificar falhas'));
check('OpenAI Chat -> classificar falhas (ai)', ligaAI('OpenAI Chat', 'classificar falhas'));
check('classificar falhas -> contar reincidencia', liga('classificar falhas', 'contar reincidencia'));
check('contar reincidencia -> preparar envio', liga('contar reincidencia', 'preparar envio'));
check('preparar envio -> POST Discord', liga('preparar envio', 'POST Discord'));
check('POST Discord -> registrar envio', liga('POST Discord', 'registrar envio'));
check('todos destinos existem', (() => { const nomes = new Set(out.nodes.map(n => n.name)); for (const de of Object.keys(C)) for (const t of Object.keys(C[de])) for (const g of C[de][t]) for (const c of (g||[])) if (!nomes.has(c.node)) return false; return true; })());

if (fails.length) { console.log('\n' + fails.length + ' falha(s)'); process.exit(1); }
console.log('\nTODAS as verificações passaram');
