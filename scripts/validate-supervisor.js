const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, '..', 'projeto', 'Supervisor IA - Auditoria.json');

const fails = [];
function check(desc, cond) {
  if (cond) console.log('  ok  -', desc);
  else { console.log('FAIL  -', desc); fails.push(desc); }
}

if (!fs.existsSync(OUT)) { console.log('FAIL  - saída não existe:', OUT); process.exit(1); }
const out = JSON.parse(fs.readFileSync(OUT, 'utf8'));
const byName = {};
for (const n of out.nodes) byName[n.name] = n;

// Task 2
check('JSON com nodes/connections', Array.isArray(out.nodes) && typeof out.connections === 'object');
check('workflow inativo (active=false)', out.active === false);
check('nó Start (scheduleTrigger) existe', byName['Start'] && byName['Start'].type === 'n8n-nodes-base.scheduleTrigger');

// Task 3
const ba = byName['buscar análises'];
check('buscar análises existe (Code)', !!ba && ba.type === 'n8n-nodes-base.code');
check('buscar análises filtra dia anterior por data_finalizacao (alinha B1/B2)', ba && ba.parameters.jsCode.includes('DATE(data_finalizacao) = CURDATE() - INTERVAL 1 DAY'));
check('buscar análises filtra 7 equipes pelo time do responsável (equipe_responsavel + fallback)', ba && ba.parameters.jsCode.includes("COALESCE(NULLIF(TRIM(equipe_responsavel), ''), equipe)") && ba.parameters.jsCode.includes('Receptivo Automatiza') && !ba.parameters.jsCode.includes('Academia Automatiza') && !ba.parameters.jsCode.includes('CSM Multifarma'));
check('buscar análises idempotente (NOT IN auditoria)', ba && ba.parameters.jsCode.includes('NOT IN') && ba.parameters.jsCode.includes('ticket_auditoria_ia'));
check('buscar análises filtra case-insensitive', ba && ba.parameters.jsCode.includes('LOWER(TRIM(COALESCE(NULLIF(TRIM(equipe_responsavel)') && ba.parameters.jsCode.includes('toLowerCase'));
check('auditoria registra a equipe do responsável (equipe_responsavel)', byName['registrar ok'] && byName['registrar ok'].parameters.jsCode.includes('equipe_responsavel'));

// Task 4 — estrutura
const ms = byName['marcar suspeitos'];
check('marcar suspeitos existe (Code)', !!ms && ms.type === 'n8n-nodes-base.code');

// Task 4 — execução (fixtures)
function runCode(jsCode, argNames, args) { return new Function(...argNames, jsCode)(...args); }
if (ms) {
  const exec = (rows) => runCode(ms.parameters.jsCode, ['items'], [rows.map(j => ({ json: j }))]);

  // nota alta + sentimento negativo => NÃO suspeito (insatisfação externa)
  let r = exec([{ nota: 9, sentimento_cliente: 'negativo', qualidade_atendimento: 'otima', risco_cancelamento: 'baixo', demora_atendimento: 'rapida', falhas: '' }]);
  check('heur: nota9+sent.negativo NÃO suspeito', r[0].json.suspeito === false);

  // qualidade otima com nota 6 => suspeito (viola regra do prompt)
  r = exec([{ nota: 6, sentimento_cliente: 'neutro', qualidade_atendimento: 'otima', risco_cancelamento: 'baixo', demora_atendimento: 'media', falhas: '' }]);
  check('heur: qualidade otima + nota6 suspeito', r[0].json.suspeito === true && /nota < 8/.test(r[0].json.motivo_heuristica));

  // qualidade ruim com nota 9 => suspeito (contradicao)
  r = exec([{ nota: 9, sentimento_cliente: 'neutro', qualidade_atendimento: 'ruim', risco_cancelamento: 'baixo', demora_atendimento: 'media', falhas: '' }]);
  check('heur: qualidade ruim + nota9 suspeito', r[0].json.suspeito === true);

  // nota nula => suspeito
  r = exec([{ nota: null, sentimento_cliente: 'neutro', qualidade_atendimento: 'boa', risco_cancelamento: 'baixo', demora_atendimento: 'media', falhas: '' }]);
  check('heur: nota nula suspeito', r[0].json.suspeito === true);

  // sentimento fora do enum => suspeito
  r = exec([{ nota: 8, sentimento_cliente: 'irritado', qualidade_atendimento: 'boa', risco_cancelamento: 'baixo', demora_atendimento: 'media', falhas: '' }]);
  check('heur: sentimento invalido suspeito', r[0].json.suspeito === true);

  // ticket coerente => NÃO suspeito
  r = exec([{ nota: 8, sentimento_cliente: 'positivo', qualidade_atendimento: 'boa', risco_cancelamento: 'baixo', demora_atendimento: 'rapida', falhas: '' }]);
  check('heur: ticket coerente NÃO suspeito', r[0].json.suspeito === false && r[0].json.motivo_heuristica === 'sem flag');
}

// Task 5
const chatAud = byName['OpenAI Chat Auditor'];
const aud = byName['Auditor IA'];
check('OpenAI Chat Auditor é gpt-4.1-mini', chatAud && chatAud.type === '@n8n/n8n-nodes-langchain.lmChatOpenAi' && JSON.stringify(chatAud.parameters.model).includes('gpt-4.1-mini'));
check('prompt do Auditor fixa escala de confianca 0 a 100', byName['Auditor IA'] && byName['Auditor IA'].parameters.text.includes('0 a 100'));
check('Auditor IA é agent', aud && aud.type === '@n8n/n8n-nodes-langchain.agent');
check('Auditor IA carrega a rubrica do Analista', aud && aud.parameters.text.includes('analista especialista em qualidade'));
check('Auditor IA tem meta-tarefa de auditoria', aud && /AUDITOR/.test(aud.parameters.text));
check('Auditor IA pede JSON com falha_inexistente', aud && aud.parameters.text.includes('falha_inexistente'));
check('Auditor IA continua em erro (não derruba o lote)', aud && aud.onError === 'continueRegularOutput');
check('Auditor não herda schema do Analista', aud && !aud.parameters.text.includes('"nivel_insatisfacao": "baixo|medio|alto"'));

// Task 6
const da = byName['decidir ação'];
check('decidir ação existe (Code)', !!da && da.type === 'n8n-nodes-base.code');
check('decidir ação usa itemMatching (pareamento robusto)', da && da.parameters.jsCode.includes('itemMatching'));
if (da) {
  const code = da.parameters.jsCode;
  const fontes = [{ json: { ticket_id: 1, nota: 9, classificacao_ticket: 'Fiscal' } }];
  const $mock = () => ({ all: () => fontes, itemMatching: (i) => fontes[i] });
  const mkOut = (txt) => ({ all: () => [{ json: { output: txt } }] });
  const run = (txt) => runCode(code, ['$', '$input'], [$mock, mkOut(txt)]);

  let r = run('{"analise_correta":true,"confianca":95}');
  check('decidir: correta => ok', r[0].json._auditoria.acao === 'ok');

  r = run('{"analise_correta":false,"necessita_reprocessamento":true,"severidade":"grave","motivo":"classificacao errada"}');
  check('decidir: grave/reproc => reprocessar', r[0].json._auditoria.acao === 'reprocessar');

  r = run('{"analise_correta":false,"necessita_reprocessamento":false,"severidade":"leve","confianca":90,"nota_corrigida":8}');
  check('decidir: leve => corrigido', r[0].json._auditoria.acao === 'corrigido' && r[0].json._auditoria.nota_corrigida === 8);

  r = run('{"analise_correta":false,"severidade":"leve","confianca":40}');
  check('decidir: confianca<60 => reprocessar', r[0].json._auditoria.acao === 'reprocessar');

  r = run('isso não é json');
  check('decidir: JSON invalido => erro', r[0].json._auditoria.acao === 'erro');

  r = run('```json\n{"analise_correta":true,"confianca":88}\n```');
  check('decidir: JSON cercado em fence => ok (extração robusta)', r[0].json._auditoria.acao === 'ok');

  r = run('{"analise_correta":true}');
  check('decidir: preserva campos originais', r[0].json.ticket_id === 1 && r[0].json.nota === 9);

  r = run('{"analise_correta":false,"necessita_reprocessamento":true,"severidade":"gravissimo","confianca":150}');
  check('decidir: confianca clampada em 100', r[0].json._auditoria.confianca === 100);
  check('decidir: severidade invalida vira null', r[0].json._auditoria.severidade === null);
  check('decidir: necessita_reprocessamento continua reprocessar', r[0].json._auditoria.acao === 'reprocessar');
}

// Task 7
const sw = byName['Switch'];
check('Switch existe', !!sw && sw.type === 'n8n-nodes-base.switch');
check('Switch roteia por _auditoria.acao', sw && JSON.stringify(sw.parameters).includes('_auditoria') && JSON.stringify(sw.parameters).includes('acao'));
check('Switch cobre 4 ações', sw && ['ok','corrigido','reprocessar','erro'].every(a => JSON.stringify(sw.parameters).includes(a)));
check('Switch tem fallbackOutput', sw && JSON.stringify(sw.parameters).includes('fallbackOutput'));
const rok = byName['registrar ok'];
const cor = byName['corrigir'];
const rerr = byName['registrar erro'];
check('registrar ok insere auditoria', rok && rok.parameters.jsCode.includes('INSERT INTO ticket_auditoria_ia'));
check('corrigir faz UPDATE ticket_analise_ia', cor && cor.parameters.jsCode.includes('UPDATE ticket_analise_ia') && cor.parameters.jsCode.includes('INSERT INTO ticket_auditoria_ia'));
check('corrigir usa COALESCE (não apaga campo não corrigido)', cor && cor.parameters.jsCode.includes('COALESCE'));
check('registrar erro grava acao=erro', rerr && rerr.parameters.jsCode.includes("'erro'") && rerr.parameters.jsCode.includes('INSERT INTO ticket_auditoria_ia'));

// Task 8
const mp = byName['montar prompt corretivo'];
const chatAna = byName['OpenAI Chat Analista'];
const ana = byName['Analista IA'];
const ap = byName['aplicar reprocessamento'];
check('montar prompt corretivo existe (Code)', !!mp && mp.type === 'n8n-nodes-base.code');
check('OpenAI Chat Analista é gpt-4.1-mini', chatAna && JSON.stringify(chatAna.parameters.model).includes('gpt-4.1-mini'));
check('Analista IA (reproc) é agent', ana && ana.type === '@n8n/n8n-nodes-langchain.agent');
check('montar prompt corretivo embute a rubrica', mp && mp.parameters.jsCode.includes('analista especialista em qualidade'));
check('Analista IA consome prompt_corretivo', ana && ana.parameters.text.includes('prompt_corretivo'));
check('aplicar reprocessamento faz UPDATE + auditoria reprocessado', ap && ap.parameters.jsCode.includes('UPDATE ticket_analise_ia') && ap.parameters.jsCode.includes("'reprocessado'"));
check('aplicar reprocessamento registra tentativa=1', ap && ap.parameters.jsCode.includes('tentativa_reprocessamento'));
check('aplicar reprocessamento usa tri-estado analise_correta', ap && ap.parameters.jsCode.includes("analise_correta === true ? 'S' : (a.analise_correta === false ? 'N' : null)"));
if (mp) {
  const r = runCode(mp.parameters.jsCode, ['items'], [[{ json: { ticket_id: 5, transcricao_audio: 'cliente elogiou o atendimento', _auditoria: { motivo: 'nota subestimada' }, assunto: 'TEF' } }]]);
  check('exec montar prompt: inclui motivo do supervisor', r[0].json.prompt_corretivo.includes('nota subestimada'));
  check('exec montar prompt: inclui transcrição', r[0].json.prompt_corretivo.includes('cliente elogiou o atendimento'));
}

// Task 9 — conexões
const C = out.connections;
function liga(de, para, idx) {
  const s = C[de] && C[de].main && C[de].main[idx || 0];
  return Array.isArray(s) && s.some(x => x.node === para);
}
function ligaAI(de, para) {
  const s = C[de] && C[de].ai_languageModel && C[de].ai_languageModel[0];
  return Array.isArray(s) && s.some(x => x.node === para);
}
check('Start -> buscar análises', liga('Start', 'buscar análises'));
check('buscar análises -> marcar suspeitos', liga('buscar análises', 'marcar suspeitos'));
check('marcar suspeitos -> Auditor IA', liga('marcar suspeitos', 'Auditor IA'));
check('Auditor IA -> decidir ação', liga('Auditor IA', 'decidir ação'));
check('decidir ação -> Switch', liga('decidir ação', 'Switch'));
check('Switch[0] -> registrar ok', liga('Switch', 'registrar ok', 0));
check('Switch[1] -> corrigir', liga('Switch', 'corrigir', 1));
check('Switch[2] -> montar prompt corretivo', liga('Switch', 'montar prompt corretivo', 2));
check('Switch[3] -> registrar erro', liga('Switch', 'registrar erro', 3));
check('Switch[4] -> registrar erro (fallback)', liga('Switch', 'registrar erro', 4));
check('montar prompt corretivo -> Analista IA', liga('montar prompt corretivo', 'Analista IA'));
check('Analista IA -> aplicar reprocessamento', liga('Analista IA', 'aplicar reprocessamento'));
check('OpenAI Chat Auditor -> Auditor IA (ai)', ligaAI('OpenAI Chat Auditor', 'Auditor IA'));
check('OpenAI Chat Analista -> Analista IA (ai)', ligaAI('OpenAI Chat Analista', 'Analista IA'));
check('todos destinos de conexão existem', (() => {
  const nomes = new Set(out.nodes.map(n => n.name));
  for (const de of Object.keys(C)) for (const t of Object.keys(C[de])) for (const g of C[de][t]) for (const c of (g||[])) if (!nomes.has(c.node)) return false;
  return true;
})());

// Compila todos os nós Code (pega SyntaxError como const duplicado)
const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
for (const n of out.nodes.filter(x => x.type === 'n8n-nodes-base.code')) {
  let ok = true, msg = '';
  try { new AsyncFunction('items', '$', '$input', '$json', '$items', 'require', n.parameters.jsCode); }
  catch (e) { ok = false; msg = e.message; }
  check('compila sem erro de sintaxe: ' + n.name + (ok ? '' : ' :: ' + msg), ok);
}

// data_analise_original: converte datetime ISO -> formato MySQL (evita ER_TRUNCATED_WRONG_VALUE)
const nosInsert = ['registrar ok', 'corrigir', 'registrar erro', 'aplicar reprocessamento'];
for (const nm of nosInsert) {
  const n = byName[nm];
  check(nm + ': usa toMysqlDateTime no data_analise_original', n && n.parameters.jsCode.includes('toMysqlDateTime('));
  check(nm + ': não insere data_analise cru', n && !/data_analise\s*\|\|\s*null/.test(n.parameters.jsCode));
}
// fixture da conversão (extrai a função pura antes do marcador)
const ro = byName['registrar ok'];
if (ro) {
  const helpers = ro.parameters.jsCode.split('// ---fim helpers---')[0];
  const conv = new Function(helpers + '\n;return toMysqlDateTime(arguments[0]);');
  check('toMysqlDateTime: ISO Z -> YYYY-MM-DD HH:MM:SS', conv('2026-06-22T14:52:05.000Z') === '2026-06-22 14:52:05');
  check('toMysqlDateTime: já no formato MySQL é preservado', conv('2026-06-21 11:04:52') === '2026-06-21 11:04:52');
  check('toMysqlDateTime: vazio/nulo -> null', conv(null) === null && conv('') === null);
  check('toMysqlDateTime: lixo -> null', conv('sem data') === null);
}

if (fails.length) { console.log('\n' + fails.length + ' falha(s)'); process.exit(1); }
console.log('\nTODAS as verificações passaram');
