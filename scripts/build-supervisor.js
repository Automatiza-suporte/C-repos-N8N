const fs = require('fs');
const path = require('path');

const PROD = path.join(__dirname, '..', 'projeto', 'Felipe Junior-Producao.json');
const OUT = path.join(__dirname, '..', 'projeto', 'Supervisor IA - Auditoria.json');

// Deriva a rubrica do Analista de produção (DRY: nunca diverge)
const prod = JSON.parse(fs.readFileSync(PROD, 'utf8'));
const analystText = prod.nodes.find(n => n.name === 'Felipe Junior').parameters.text;
const rubrica = analystText.split('Dados do ticket:')[0].trim();
if (rubrica.length < 1000) throw new Error('rubrica derivada muito curta — prompt do Analista mudou?');
const rubricaAvaliacao = rubrica.split('A saída deve ser obrigatoriamente')[0].trim();
if (rubricaAvaliacao.length < 800) throw new Error('rubricaAvaliacao curta demais');

const MYSQL = "const mysql = require('mysql');\nconst connection = mysql.createConnection({ host: '127.0.0.1', user: 'n8n', password: 'senha123', database: 'movidesk', port: 3306 });\n\n";

const nodes = [];
const connections = {};
function add(n) { nodes.push(n); return n; }
function codeNode(name, pos, jsCode, extra) {
  return add({ parameters: Object.assign({ jsCode }, extra || {}), type: 'n8n-nodes-base.code', typeVersion: 2, position: pos, id: 'sup-' + name.replace(/\W+/g, '-').toLowerCase(), name });
}
function connect(from, to, opts) {
  opts = opts || {};
  const type = opts.type || 'main';
  const outIdx = opts.outIndex || 0;
  connections[from] = connections[from] || {};
  connections[from][type] = connections[from][type] || [];
  while (connections[from][type].length <= outIdx) connections[from][type].push([]);
  connections[from][type][outIdx].push({ node: to, type, index: opts.inIndex || 0 });
}

// === Nó Start ===
add({
  parameters: { rule: { interval: [{ field: 'days', triggerAtHour: 6 }] } },
  type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.3, position: [-1200, 0],
  id: 'sup-start', name: 'Start'
});

// === Task 3: buscar análises ===
codeNode('buscar análises', [-1020, 0], MYSQL +
`const equipes = [
  'Equipe Vermelha','Equipe Amarela','Banco de Dados','Equipe Verde',
  'Equipe Azul','Fiscal','Receptivo Automatiza'
];

const rows = await new Promise((resolve, reject) => {
  connection.query(
    \`SELECT * FROM ticket_analise_ia
     WHERE DATE(data_finalizacao) = CURDATE() - INTERVAL 1 DAY
       AND LOWER(TRIM(COALESCE(NULLIF(TRIM(equipe_responsavel), ''), equipe))) IN (?)
       AND ticket_id NOT IN (
         SELECT ticket_id FROM ticket_auditoria_ia WHERE DATE(data_auditoria) = CURDATE()
       )\`,
    [equipes.map(e => e.toLowerCase())],
    (err, results) => err ? reject(err) : resolve(results)
  );
});

connection.end();
return rows.map(r => ({ json: r }));`);

// === Task 4: marcar suspeitos ===
codeNode('marcar suspeitos', [-840, 0],
`const SENT = ['positivo','neutro','negativo'];
const QUAL = ['otima','boa','regular','ruim'];
const RISCO = ['baixo','medio','alto'];
const DEMORA = ['rapida','media','lenta'];

function avaliar(j) {
  const motivos = [];
  const n = Number(j.nota);
  const sent = (j.sentimento_cliente || '').toString().trim().toLowerCase();
  const qual = (j.qualidade_atendimento || '').toString().trim().toLowerCase();
  const risco = (j.risco_cancelamento || '').toString().trim().toLowerCase();
  const demora = (j.demora_atendimento || '').toString().trim().toLowerCase();
  const falhas = (j.falhas || '').toString().trim();
  const tempo = j.tempo_resolucao_horas;

  if (j.nota === null || j.nota === undefined || isNaN(n) || n < 0 || n > 10) motivos.push('nota invalida');
  if (sent && !SENT.includes(sent)) motivos.push('sentimento fora do enum');
  if (qual && !QUAL.includes(qual)) motivos.push('qualidade fora do enum');
  if (risco && !RISCO.includes(risco)) motivos.push('risco fora do enum');
  if (demora && !DEMORA.includes(demora)) motivos.push('demora fora do enum');
  if (tempo !== null && tempo !== undefined && Number(tempo) < 0) motivos.push('tempo negativo');

  // Regras mínimas do prompt do Analista
  if (qual === 'otima' && n < 8) motivos.push('qualidade otima com nota < 8 (regra do prompt)');
  if (sent === 'positivo' && falhas === '' && n < 8) motivos.push('sentimento positivo sem falhas com nota < 8 (regra do prompt)');
  // Contradições entre campos do atendente
  if (qual === 'ruim' && n >= 8) motivos.push('qualidade ruim com nota >= 8 (contradicao)');
  if (qual === 'otima' && n <= 2) motivos.push('qualidade otima com nota <= 2 (contradicao)');

  return motivos;
}

return items.map(item => {
  const j = item.json;
  const motivos = avaliar(j);
  return { json: Object.assign({}, j, {
    suspeito: motivos.length > 0,
    motivo_heuristica: motivos.length ? motivos.join('; ') : 'sem flag'
  }) };
});`);

// === Task 5: Auditor IA ===
add({
  parameters: { model: { __rl: true, value: 'gpt-4.1-mini', mode: 'list', cachedResultName: 'gpt-4.1-mini' }, options: {} },
  type: '@n8n/n8n-nodes-langchain.lmChatOpenAi', typeVersion: 1.3, position: [-660, 220],
  id: 'sup-chat-auditor', name: 'OpenAI Chat Auditor',
  credentials: { openAiApi: { id: '2Vtd23TybQm9YpmU', name: 'OpenAI account' } }
});

const auditorText =
`Você é um AUDITOR de qualidade do suporte da Automatiza Sistemas. Sua tarefa NÃO é reanalisar o ticket do zero, e sim AUDITAR a análise feita por outra IA (o Analista), usando EXATAMENTE a mesma rubrica que o Analista deve seguir.

================ RUBRICA DO ANALISTA (use como referência) ================
${rubricaAvaliacao}
==========================================================================

REGRAS DE AUDITORIA:
- Aplique a MESMA rubrica acima. Em especial: sentimento é apenas CONTEXTO; insatisfação por fatores externos ao atendente (ERP, desenvolvimento, terceiros, SEFAZ, internet/infra do cliente) NÃO reduz a nota. NÃO rebaixe uma nota alta legítima só porque o cliente estava insatisfeito por algo alheio ao atendimento.
- Verifique: a nota é coerente com a evidência e com a rubrica? O sentimento faz sentido? O risco de cancelamento foi superestimado (ex.: reclamar de uma impressora não é risco alto)? A qualidade bate com a conversa?
- FALHAS INVENTADAS: compare as falhas apontadas com a TRANSCRIÇÃO. Se a falha não ocorreu de fato, marque falha_inexistente=true.
- "severidade": "leve" para pequenos ajustes (ex.: nota 1 ponto fora); "grave" para erro estrutural (classificação errada, falha inventada, nota muito divergente, baixa confiança).
- "necessita_reprocessamento": true quando o erro for grave o suficiente para refazer a análise.
- Se a análise estiver correta: analise_correta=true e os campos de correção em null/false.

O campo "confianca" é um inteiro de 0 a 100 (quão confiante você está de que a análise do Analista está correta) — use SEMPRE essa escala de 0 a 100, nunca 0 a 10.
Retorne SOMENTE JSON válido, sem texto extra, no formato:
{
  "analise_correta": true,
  "confianca": 85,
  "necessita_reprocessamento": false,
  "severidade": "leve",
  "motivo": "",
  "nota_corrigida": null,
  "classificacao_corrigida": null,
  "falha_inexistente": false
}

================ ANÁLISE DO ANALISTA A AUDITAR ================
ticket_id: {{ $json.ticket_id }}
equipe: {{ $json.equipe }}
nota: {{ $json.nota }}
sentimento_cliente: {{ $json.sentimento_cliente }}
risco_cancelamento: {{ $json.risco_cancelamento }}
qualidade_atendimento: {{ $json.qualidade_atendimento }}
demora_atendimento: {{ $json.demora_atendimento }}
classificacao_ticket: {{ $json.classificacao_ticket }}
resumo: {{ $json.resumo }}
falhas: {{ $json.falhas }}
sinal_heuristica (dica, pode ser ignorado): {{ $json.motivo_heuristica }}

================ TRANSCRIÇÃO DA LIGAÇÃO ================
{{ $json.transcricao_audio || "Ticket sem áudio/transcrição disponível." }}`;

add({
  parameters: { promptType: 'define', text: auditorText, options: {} },
  type: '@n8n/n8n-nodes-langchain.agent', typeVersion: 3.1, position: [-480, 0],
  id: 'sup-auditor', name: 'Auditor IA', retryOnFail: true, onError: 'continueRegularOutput'
});

// === Task 6: decidir ação ===
codeNode('decidir ação', [-300, 0],
`const fontes = $('marcar suspeitos').all();

function parseAuditor(item) {
  const texto = String(item.json.output || item.json.text || item.json.saida || '');
  const s = texto.indexOf('{'), e = texto.lastIndexOf('}');
  if (s === -1 || e === -1 || e < s) return null;
  try { return JSON.parse(texto.slice(s, e + 1)); } catch (err) { return null; }
}

return $input.all().map((item, i) => {
  let base = null;
  try { const m = $('marcar suspeitos').itemMatching(i); if (m && m.json) base = m.json; } catch (e) {}
  if (!base) base = ((fontes[i] || {}).json) || {};

  const a = parseAuditor(item);
  let acao, severidade = null, analise_correta = null, confianca = null,
      necessita = false, motivo = '', nota_corrigida = null,
      classificacao_corrigida = null, falha_inexistente = false;

  if (!a) {
    acao = 'erro';
    motivo = 'JSON do auditor invalido';
  } else {
    analise_correta = a.analise_correta === true;
    confianca = Number.isFinite(Number(a.confianca)) ? Math.max(0, Math.min(100, Math.round(Number(a.confianca)))) : null;
    const sevRaw = (a.severidade || '').toString().toLowerCase().trim(); severidade = (sevRaw === 'leve' || sevRaw === 'grave') ? sevRaw : null;
    necessita = a.necessita_reprocessamento === true;
    motivo = (a.motivo || '').toString();
    nota_corrigida = (a.nota_corrigida === null || a.nota_corrigida === undefined) ? null : Number(a.nota_corrigida);
    classificacao_corrigida = a.classificacao_corrigida || null;
    falha_inexistente = a.falha_inexistente === true;

    if (analise_correta) acao = 'ok';
    else if (necessita || severidade === 'grave' || (confianca !== null && confianca < 60)) acao = 'reprocessar';
    else acao = 'corrigido';
  }

  return { json: Object.assign({}, base, {
    _auditoria: { acao, severidade, analise_correta, confianca,
      necessita_reprocessamento: necessita, motivo, nota_corrigida,
      classificacao_corrigida, falha_inexistente }
  }) };
});`);

// === Task 7: Switch + ramos ===

// Helper puro: converte datetime ISO (ex.: '2026-06-22T14:52:05.000Z', como o driver
// MySQL devolve) para o formato aceito por coluna datetime ('YYYY-MM-DD HH:MM:SS').
// Preserva o valor literal (sem conversão de fuso); retorna null se vazio/inválido.
const TO_MYSQL_DT =
`function toMysqlDateTime(v){
  if (v == null || v === '') return null;
  if (v instanceof Date) { return isNaN(v.getTime()) ? null : v.toISOString().slice(0, 19).replace('T', ' '); }
  const s = String(v);
  const m = s.match(/^(\\d{4}-\\d{2}-\\d{2})[T ](\\d{2}:\\d{2}:\\d{2})/);
  if (m) return m[1] + ' ' + m[2];
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d.toISOString().slice(0, 19).replace('T', ' ');
}
`;

// Helper: SQL de INSERT na auditoria (DRY)
const INSERT_AUDITORIA =
`  await new Promise((resolve, reject) => {
    connection.query(
      \`INSERT INTO ticket_auditoria_ia
        (ticket_id, equipe, responsavel_ticket, analise_correta, confianca, severidade, acao,
         necessita_reprocessamento, falha_inexistente, motivo, motivo_heuristica,
         nota_original, nota_corrigida, classificacao_original, classificacao_corrigida,
         modelo_auditor, tentativa_reprocessamento, data_analise_original, data_auditoria)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NOW())\`,
      [
        j.ticket_id, (String(j.equipe_responsavel == null ? '' : j.equipe_responsavel).trim() || j.equipe), j.responsavel_ticket || j.responsavel || null,
        a.analise_correta === true ? 'S' : (a.analise_correta === false ? 'N' : null),
        a.confianca, a.severidade, a.acao,
        a.necessita_reprocessamento ? 'S' : 'N',
        a.falha_inexistente ? 'S' : 'N',
        a.motivo || '', j.motivo_heuristica || '',
        ORIG_NOTA, a.nota_corrigida, j.classificacao_ticket || null, a.classificacao_corrigida,
        MODELO, TENTATIVA, toMysqlDateTime(j.data_analise)
      ],
      (err, results) => err ? reject(err) : resolve(results)
    );
  });
`;

// registrar ok
codeNode('registrar ok', [80, -240], TO_MYSQL_DT + '// ---fim helpers---\n' + MYSQL +
`for (const item of items) {
  const j = item.json;
  const a = j._auditoria || {};
  const ORIG_NOTA = j.nota != null ? Number(j.nota) : null;
  const MODELO = 'gpt-4.1-mini';
  const TENTATIVA = 0;
${INSERT_AUDITORIA}}
connection.end();
return items;`);

// corrigir (UPDATE + auditoria)
codeNode('corrigir', [80, 0], TO_MYSQL_DT + '// ---fim helpers---\n' + MYSQL +
`for (const item of items) {
  const j = item.json;
  const a = j._auditoria || {};
  const ORIG_NOTA = j.nota != null ? Number(j.nota) : null;
  const MODELO = 'gpt-4.1-mini';
  const TENTATIVA = 0;

  await new Promise((resolve, reject) => {
    connection.query(
      \`UPDATE ticket_analise_ia
         SET nota = COALESCE(?, nota),
             classificacao_ticket = COALESCE(?, classificacao_ticket)
       WHERE ticket_id = ?\`,
      [a.nota_corrigida, a.classificacao_corrigida, j.ticket_id],
      (err, results) => err ? reject(err) : resolve(results)
    );
  });

${INSERT_AUDITORIA}}
connection.end();
return items;`);

// registrar erro
codeNode('registrar erro', [80, 240], TO_MYSQL_DT + '// ---fim helpers---\n' + MYSQL +
`for (const item of items) {
  const j = item.json;
  if (j._auditoria) j._auditoria.acao = 'erro';
  const a = j._auditoria || {};
  const ORIG_NOTA = j.nota != null ? Number(j.nota) : null;
  const MODELO = 'gpt-4.1-mini';
  const TENTATIVA = 0;
${INSERT_AUDITORIA}}
connection.end();
return items;`);

// Switch
add({
  parameters: {
    rules: { values: [
      { conditions: { options: { caseSensitive: true, typeValidation: 'strict', version: 2 }, conditions: [{ leftValue: '={{ $json._auditoria.acao }}', rightValue: 'ok', operator: { type: 'string', operation: 'equals' } }], combinator: 'and' }, outputKey: 'ok' },
      { conditions: { options: { caseSensitive: true, typeValidation: 'strict', version: 2 }, conditions: [{ leftValue: '={{ $json._auditoria.acao }}', rightValue: 'corrigido', operator: { type: 'string', operation: 'equals' } }], combinator: 'and' }, outputKey: 'corrigido' },
      { conditions: { options: { caseSensitive: true, typeValidation: 'strict', version: 2 }, conditions: [{ leftValue: '={{ $json._auditoria.acao }}', rightValue: 'reprocessar', operator: { type: 'string', operation: 'equals' } }], combinator: 'and' }, outputKey: 'reprocessar' },
      { conditions: { options: { caseSensitive: true, typeValidation: 'strict', version: 2 }, conditions: [{ leftValue: '={{ $json._auditoria.acao }}', rightValue: 'erro', operator: { type: 'string', operation: 'equals' } }], combinator: 'and' }, outputKey: 'erro' }
    ] },
    options: { fallbackOutput: 'extra' }
  },
  type: 'n8n-nodes-base.switch', typeVersion: 3, position: [-100, 0],
  id: 'sup-switch', name: 'Switch'
});

// === Task 8: ramo de reprocessamento ===

// montar prompt corretivo (injeta rubrica via JSON.stringify — seguro, sem escape de crase)
const reprocInstrParts = [
  '\n\nVocê está REPROCESSANDO uma análise que o Supervisor considerou incorreta. Refaça a análise seguindo a rubrica acima e CORRIGINDO o problema apontado.\nMOTIVO DA CORREÇÃO (Supervisor): ',
  '\n\nDados do ticket (campos disponíveis):\nassunto: ',
  '\nequipe: ',
  '\ndata_abertura: ',
  '\ndata_finalizacao: ',
  '\n\nTRANSCRIÇÃO DA LIGAÇÃO:\n',
];

const reprocInstrCode =
  'reprocInstrParts[0] + (j._auditoria && j._auditoria.motivo ? j._auditoria.motivo : \'\') +\n' +
  'reprocInstrParts[1] + (j.assunto || \'\') +\n' +
  'reprocInstrParts[2] + (j.equipe || \'\') +\n' +
  'reprocInstrParts[3] + (j.data_abertura || \'\') +\n' +
  'reprocInstrParts[4] + (j.data_finalizacao || \'\') +\n' +
  'reprocInstrParts[5] + (j.transcricao_audio || \'Ticket sem áudio/transcrição disponível.\')';

const montarPromptCode =
`const RUBRICA = ${JSON.stringify(rubrica)};
const reprocInstrParts = ${JSON.stringify(reprocInstrParts)};
return items.map(item => {
  const j = item.json;
  const prompt_corretivo = RUBRICA + ${reprocInstrCode};
  return { json: Object.assign({}, j, { prompt_corretivo }) };
});`;

codeNode('montar prompt corretivo', [80, 480], montarPromptCode);

add({
  parameters: { model: { __rl: true, value: 'gpt-4.1-mini', mode: 'list', cachedResultName: 'gpt-4.1-mini' }, options: {} },
  type: '@n8n/n8n-nodes-langchain.lmChatOpenAi', typeVersion: 1.3, position: [320, 660],
  id: 'sup-chat-analista', name: 'OpenAI Chat Analista',
  credentials: { openAiApi: { id: '2Vtd23TybQm9YpmU', name: 'OpenAI account' } }
});

add({
  parameters: { promptType: 'define', text: '={{ $json.prompt_corretivo }}', options: {} },
  type: '@n8n/n8n-nodes-langchain.agent', typeVersion: 3.1, position: [320, 480],
  id: 'sup-analista-reproc', name: 'Analista IA', retryOnFail: true, onError: 'continueRegularOutput'
});

// aplicar reprocessamento (UPDATE com nova análise + auditoria)
codeNode('aplicar reprocessamento', [560, 480], TO_MYSQL_DT + '// ---fim helpers---\n' + MYSQL +
`function parseIA(texto) {
  const s = String(texto);
  const i = s.indexOf('{'), e = s.lastIndexOf('}');
  if (i === -1 || e === -1 || e < i) return null;
  try { return JSON.parse(s.slice(i, e + 1)); } catch (err) { return null; }
}

const fontes = $('montar prompt corretivo').all();
const entrada = items;
for (let k = 0; k < entrada.length; k++) {
  const item = entrada[k];
  const j = item.json;
  const novo = parseIA(item.json.output || item.json.text || '');
  let base = null;
  try { const m = $('montar prompt corretivo').itemMatching(k); if (m && m.json) base = m.json; } catch (e) {}
  if (!base) base = ((fontes[k] || {}).json) || j;
  const a = base._auditoria || {};
  const ORIG_NOTA = base.nota != null ? Number(base.nota) : null;
  const MODELO = 'gpt-4.1-mini';
  const TENTATIVA = 1;

  if (novo) {
    await new Promise((resolve, reject) => {
      connection.query(
        \`UPDATE ticket_analise_ia SET
            nota = ?, classificacao_ticket = ?, sub_classificacao_ticket = ?, resumo = ?, falhas = ?,
            nivel_insatisfacao = ?, risco_cancelamento = ?, qualidade_atendimento = ?,
            sentimento_cliente = ?, demora_atendimento = ?, analise_completa = ?
          WHERE ticket_id = ?\`,
        [ novo.nota ?? base.nota, novo.classificacao_ticket || base.classificacao_ticket,
          novo.sub_classificacao_ticket || base.sub_classificacao_ticket || '', novo.resumo || base.resumo || '',
          novo.falhas || '', novo.nivel_insatisfacao || '', novo.risco_cancelamento || '',
          novo.qualidade_atendimento || '', novo.sentimento_cliente || '', novo.demora_atendimento || '',
          JSON.stringify(novo), base.ticket_id ],
        (err, results) => err ? reject(err) : resolve(results)
      );
    });
    a.acao = 'reprocessado';
    a.nota_corrigida = novo.nota ?? null;
    a.classificacao_corrigida = novo.classificacao_ticket || null;
  } else {
    a.acao = 'erro';
    a.motivo = (a.motivo || '') + ' | reprocessamento: JSON invalido';
  }
  base._auditoria = a;
  const jx = base;
  const ORIG_NOTA2 = ORIG_NOTA;
  await new Promise((resolve, reject) => {
    connection.query(
      \`INSERT INTO ticket_auditoria_ia
        (ticket_id, equipe, responsavel_ticket, analise_correta, confianca, severidade, acao,
         necessita_reprocessamento, falha_inexistente, motivo, motivo_heuristica,
         nota_original, nota_corrigida, classificacao_original, classificacao_corrigida,
         modelo_auditor, tentativa_reprocessamento, data_analise_original, data_auditoria)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NOW())\`,
      [ jx.ticket_id, (String(jx.equipe_responsavel == null ? '' : jx.equipe_responsavel).trim() || jx.equipe), jx.responsavel_ticket || jx.responsavel || null,
        a.analise_correta === true ? 'S' : (a.analise_correta === false ? 'N' : null), a.confianca, a.severidade, a.acao,
        a.necessita_reprocessamento ? 'S' : 'N', a.falha_inexistente ? 'S' : 'N',
        a.motivo || '', jx.motivo_heuristica || '',
        ORIG_NOTA2, a.nota_corrigida, jx.classificacao_ticket || null, a.classificacao_corrigida,
        MODELO, TENTATIVA, toMysqlDateTime(jx.data_analise) ],
      (err, results) => err ? reject(err) : resolve(results)
    );
  });
}
connection.end();
return items;`);

// === Task 9: Conexões ===
connect('Start', 'buscar análises');
connect('buscar análises', 'marcar suspeitos');
connect('marcar suspeitos', 'Auditor IA');
connect('Auditor IA', 'decidir ação');
connect('decidir ação', 'Switch');
connect('Switch', 'registrar ok', { outIndex: 0 });
connect('Switch', 'corrigir', { outIndex: 1 });
connect('Switch', 'montar prompt corretivo', { outIndex: 2 });
connect('Switch', 'registrar erro', { outIndex: 3 });
connect('Switch', 'registrar erro', { outIndex: 4 });
connect('montar prompt corretivo', 'Analista IA');
connect('Analista IA', 'aplicar reprocessamento');
connect('OpenAI Chat Auditor', 'Auditor IA', { type: 'ai_languageModel' });
connect('OpenAI Chat Analista', 'Analista IA', { type: 'ai_languageModel' });

// === Escrita ===
const wf = {
  name: 'Supervisor IA - Auditoria',
  nodes, connections, pinData: {},
  active: false,
  settings: { executionOrder: 'v1' },
  meta: { templateCredsSetupCompleted: true },
  tags: []
};
fs.writeFileSync(OUT, JSON.stringify(wf, null, 2), 'utf8');
console.log('gerado:', OUT, '| nós:', nodes.length);
