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

if (fails.length) { console.log('\n' + fails.length + ' falha(s)'); process.exit(1); }
console.log('\nTODAS as verificações passaram');
