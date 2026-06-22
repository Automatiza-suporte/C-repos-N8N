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

// Task 4 — novos nós
const sep = byName['separar audio'];
const agr = byName['agrupar transcricoes'];
check('separar audio existe e é Code', !!sep && sep.type === 'n8n-nodes-base.code');
check('separar audio faz fan-out (forEach)', sep && sep.parameters.jsCode.includes('forEach'));
check('separar audio define audio_index', sep && sep.parameters.jsCode.includes('audio_index'));
check('agrupar transcricoes existe e é Code', !!agr && agr.type === 'n8n-nodes-base.code');
check('agrupar transcricoes NÃO referencia $(\'áudio\') (bug do teste)', agr && !agr.parameters.jsCode.includes("$('áudio')"));
check('agrupar transcricoes referencia separar audio', agr && agr.parameters.jsCode.includes("$('separar audio')"));
check('agrupar transcricoes concatena por Áudio N', agr && agr.parameters.jsCode.includes('Áudio'));

// Task 8 — sanidade final
check('settings preservado', JSON.stringify(out.settings) === JSON.stringify(src.settings));
check('workflow inativo (active=false) para revisão manual', out.active === false);
check('todos os destinos de conexão existem como nós', (() => {
  const nomes = new Set(out.nodes.map(n => n.name));
  for (const de of Object.keys(out.connections)) {
    for (const grupo of (out.connections[de].main || [])) {
      for (const c of (grupo || [])) if (!nomes.has(c.node)) return false;
    }
  }
  return true;
})());

// Task 7 — nós de produção preservados byte-a-byte
const srcByName = {};
for (const n of src.nodes) srcByName[n.name] = n;
function preservado(nome) {
  return JSON.stringify(byName[nome].parameters) === JSON.stringify(srcByName[nome].parameters);
}
check('ultimo id preservado', preservado('ultimo id'));
check('buscar ticket preservado', preservado('buscar ticket'));
check('Code in JavaScript (dedup) preservado', preservado('Code in JavaScript'));
check('insercao data base preservado', preservado('insercao data base'));
check('Felipe Junior (prompt) preservado', preservado('Felipe Junior'));
check('baixar audio preservado', preservado('baixar audio'));
check('HTTP Request (Deepgram) preservado', preservado('HTTP Request'));
check('Buscar Detalhe Ticket preservado', preservado('Buscar Detalhe Ticket'));
check('credenciais OpenAI preservadas', JSON.stringify(byName['OpenAI Chat Model'].credentials) === JSON.stringify(srcByName['OpenAI Chat Model'].credentials));

// Resiliência: áudio que falha no download/transcrição não derruba o ticket
function resiliente(nome) {
  const n = byName[nome];
  return n && n.onError === 'continueRegularOutput' && n.retryOnFail === true;
}
check('baixar audio é resiliente (onError continue + retry)', resiliente('baixar audio'));
check('HTTP Request (Deepgram) é resiliente (onError continue + retry)', resiliente('HTTP Request'));

// Task 6 — conexões
const C = out.connections;
function liga(de, para, idx) {
  const saidas = C[de] && C[de].main && C[de].main[idx || 0];
  return Array.isArray(saidas) && saidas.some(s => s.node === para);
}
check('Buscar Detalhe Ticket -> localizar audio', liga('Buscar Detalhe Ticket', 'localizar audio'));
check('localizar audio -> If', liga('localizar audio', 'If'));
check('If(true) -> separar audio', liga('If', 'separar audio', 0));
check('If(false) -> Felipe Junior', liga('If', 'Felipe Junior', 1));
check('separar audio -> baixar audio', liga('separar audio', 'baixar audio'));
check('baixar audio -> HTTP Request', liga('baixar audio', 'HTTP Request'));
check('HTTP Request -> agrupar transcricoes', liga('HTTP Request', 'agrupar transcricoes'));
check('agrupar transcricoes -> Preparar dados para IA', liga('agrupar transcricoes', 'Preparar dados para IA'));
check('Preparar dados para IA -> Felipe Junior', liga('Preparar dados para IA', 'Felipe Junior'));
check('Felipe Junior -> insercao data base', liga('Felipe Junior', 'insercao data base'));
// preservadas
check('Code in JavaScript -> Buscar Detalhe Ticket', liga('Code in JavaScript', 'Buscar Detalhe Ticket'));
check('buscar ticket -> Code in JavaScript', liga('buscar ticket', 'Code in JavaScript'));

// Task 5 — Preparar dados para IA como pass-through
const prep = byName['Preparar dados para IA'];
check('Preparar dados existe', !!prep && prep.type === 'n8n-nodes-base.code');
check('Preparar dados NÃO usa runOnceForEachItem', prep && prep.parameters.mode !== 'runOnceForEachItem');
check('Preparar dados repassa transcricao_audio', prep && prep.parameters.jsCode.includes('transcricao_audio'));
check('Preparar dados NÃO referencia localizar audio', prep && !prep.parameters.jsCode.includes("$('localizar audio')"));

// Task 3 — If sobre possui_audio
const ifNode = byName['If'];
check('If existe', !!ifNode && ifNode.type === 'n8n-nodes-base.if');
const cond = ifNode && ifNode.parameters.conditions.conditions[0];
check('If lê possui_audio', cond && String(cond.leftValue).includes('possui_audio'));
check('If usa operador boolean', cond && cond.operator.type === 'boolean');

// Pareamento robusto em agrupar transcricoes
check('agrupar transcricoes usa itemMatching', agr && agr.parameters.jsCode.includes('itemMatching'));
check('agrupar transcricoes trata pairedItem em array (Array.isArray(pi))', agr && agr.parameters.jsCode.includes('Array.isArray(pi)'));

// Testes de execução dos jsCode embutidos (fixtures determinísticos)
function runCode(jsCode, argNames, args) {
  return new Function(...argNames, jsCode)(...args);
}

const ticketFixture = {
  id: 264258,
  subject: 'Ticket teste',
  actions: [
    { id: 1, htmlDescription: 'ligacao <a href="x/records?id=AAA&foo=1">audio</a>' },
    { id: 2, htmlDescription: 'retorno <a href="y/records?id=BBB">audio</a>' }
  ]
};

const laOut = runCode(byName['localizar audio'].parameters.jsCode, ['items'], [[{ json: ticketFixture }]]);
check('exec localizar audio: 1 ticket de saída', laOut.length === 1);
check('exec localizar audio: possui_audio true', laOut[0].json.possui_audio === true);
check('exec localizar audio: total_audios 2', laOut[0].json.total_audios === 2);
check('exec localizar audio: ids AAA,BBB (regex corta &)', laOut[0].json.audios.map(a => a.audio_id).join(',') === 'AAA,BBB');

const saOut = runCode(byName['separar audio'].parameters.jsCode, ['items'], [laOut]);
check('exec separar audio: 2 itens (fan-out)', saOut.length === 2);
check('exec separar audio: audio_index 1,2', saOut.map(i => i.json.audio_index).join(',') === '1,2');

const $mock = () => ({ all: () => saOut, itemMatching: (i) => saOut[i] });
const deepgramOk = [
  { json: { results: { channels: [{ alternatives: [{ transcript: 'primeira ligacao' }] }] } } },
  { json: { results: { channels: [{ alternatives: [{ transcript: 'segunda ligacao' }] }] } } }
];
const agOut = runCode(byName['agrupar transcricoes'].parameters.jsCode, ['$', '$input'], [$mock, { all: () => deepgramOk }]);
check('exec agrupar: 1 ticket', agOut.length === 1);
check('exec agrupar: ticket_id 264258', String(agOut[0].json.ticket_id) === '264258');
check('exec agrupar: Áudio 1 e 2 na ordem certa', /Áudio 1:[\s\S]*primeira[\s\S]*Áudio 2:[\s\S]*segunda/.test(agOut[0].json.transcricao_audio));
check('exec agrupar: total_audios 2', agOut[0].json.total_audios === 2);

const deepgramFalha = [
  { json: { results: { channels: [{ alternatives: [{ transcript: 'ok' }] }] } } },
  { json: {} }
];
const agFalha = runCode(byName['agrupar transcricoes'].parameters.jsCode, ['$', '$input'], [$mock, { all: () => deepgramFalha }]);
check('exec agrupar: áudio sem transcrição vira placeholder', agFalha[0].json.transcricao_audio.includes('(transcrição indisponível)'));
check('exec agrupar: placeholder não some (total_audios 2)', agFalha[0].json.total_audios === 2);

if (fails.length) { console.log('\n' + fails.length + ' falha(s)'); process.exit(1); }
console.log('\nTODAS as verificações passaram');
