const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, '..', 'projeto', 'Felipe Junior-Producao-ajustado.json');
const SRC = path.join(__dirname, '..', 'projeto', 'Felipe Junior-Producao.json');

const fails = [];
function check(desc, cond) {
  if (cond) { console.log('  ok  -', desc); }
  else { console.log('FAIL  -', desc); fails.push(desc); }
}

if (!fs.existsSync(OUT)) {
  console.log('FAIL  - arquivo de saída não existe:', OUT);
  process.exit(1);
}

const out = JSON.parse(fs.readFileSync(OUT, 'utf8'));
const src = JSON.parse(fs.readFileSync(SRC, 'utf8'));
const byName = {};
for (const n of out.nodes) byName[n.name] = n;

// Task 1
check('saída é JSON com nodes/connections', Array.isArray(out.nodes) && typeof out.connections === 'object');
check('tem 2 nós a mais que a fonte (separar audio + agrupar transcricoes)', out.nodes.length === src.nodes.length + 2);

// Task 2 — localizar audio multi-áudio
const la = byName['localizar audio'];
check('localizar audio existe e é Code', !!la && la.type === 'n8n-nodes-base.code');
check('localizar audio usa matchAll', la && la.parameters.jsCode.includes('matchAll'));
check('localizar audio NÃO usa break', la && !la.parameters.jsCode.includes('break'));
check('localizar audio produz possui_audio', la && la.parameters.jsCode.includes('possui_audio'));
check('localizar audio produz array audios', la && /audios\s*:\s*audios/.test(la.parameters.jsCode));

// Task 3 — If sobre possui_audio
const ifNode = byName['If'];
check('If existe', !!ifNode && ifNode.type === 'n8n-nodes-base.if');
const cond = ifNode && ifNode.parameters.conditions.conditions[0];
check('If lê possui_audio', cond && String(cond.leftValue).includes('possui_audio'));
check('If usa operador boolean', cond && cond.operator.type === 'boolean');

if (fails.length) { console.log('\n' + fails.length + ' falha(s)'); process.exit(1); }
console.log('\nTODAS as verificações passaram');
