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
check('carregar pool: resolve analista/equipe do responsável', cp && cp.parameters.jsCode.includes("COALESCE(NULLIF(TRIM(responsavel_ticket), ''), responsavel)") && cp.parameters.jsCode.includes("COALESCE(NULLIF(TRIM(equipe_responsavel), ''), equipe)"));
check('carregar pool: embed_input de resumo+transcricao', cp && cp.parameters.jsCode.includes('embed_input') && cp.parameters.jsCode.includes('transcricao_audio'));
const eb = byName['embeddar atendimento'];
check('embeddar: POST OpenAI embeddings', eb && eb.type === 'n8n-nodes-base.httpRequest' && JSON.stringify(eb.parameters).includes('/v1/embeddings') && JSON.stringify(eb.parameters).includes('text-embedding-3-small'));
check('embeddar: credencial openAiApi', eb && eb.credentials && eb.credentials.openAiApi && eb.credentials.openAiApi.id === '2Vtd23TybQm9YpmU');

if (fails.length) { console.log('\n' + fails.length + ' falha(s)'); process.exit(1); }
console.log('\nTODAS as verificações passaram');
