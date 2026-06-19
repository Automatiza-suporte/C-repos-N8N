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

if (fails.length) { console.log('\n' + fails.length + ' falha(s)'); process.exit(1); }
console.log('\nTODAS as verificações passaram');
