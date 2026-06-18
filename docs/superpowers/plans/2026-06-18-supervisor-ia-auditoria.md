# Supervisor IA — Bloco A (Auditoria + Reprocessamento) — Plano de Implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Gerar `projeto/Supervisor IA - Auditoria.json` (workflow n8n importável) e `sql/ticket_auditoria_ia.sql`, implementando o Supervisor IA que audita 100% das análises do dia anterior das 9 equipes, corrige erros leves, reprocessa erros graves (máx. 1x) e registra tudo — sem tocar no n8n nem na produção.

**Architecture:** Um script gerador determinístico (`scripts/build-supervisor.js`) constrói o JSON do workflow do zero, derivando a rubrica de avaliação do prompt real do Analista de produção (DRY — auditor e reprocessamento nunca divergem da produção). Um validador (`scripts/validate-supervisor.js`) checa a estrutura do JSON E executa os nós Code de lógica pura (heurística, decisão de ação, montagem de prompt) contra fixtures. Os nós MySQL não são executáveis aqui — são validados por inspeção do SQL/params.

**Tech Stack:** Node.js (só `fs`), workflow JSON do n8n, MySQL (`mysql` lib via Code node), LangChain agent + OpenAI (gpt-4.1 auditor, gpt-4.1-mini reprocessamento).

---

## Estrutura de arquivos

- **Criar:** `sql/ticket_auditoria_ia.sql` — DDL da nova tabela.
- **Criar:** `scripts/build-supervisor.js` — gerador do workflow.
- **Criar:** `scripts/validate-supervisor.js` — validador estrutural + execução de fixtures.
- **Gerado:** `projeto/Supervisor IA - Auditoria.json` — saída importável (ignorado no git).
- **Não tocar:** `projeto/Felipe Junior-Producao.json` (fonte da rubrica), produção, n8n.

**Fluxo de nós do workflow gerado:**
```
Start(06:00) → buscar análises → marcar suspeitos → Auditor IA → decidir ação → Switch(acao)
  ├ ok          → registrar ok
  ├ corrigido   → corrigir
  ├ reprocessar → montar prompt corretivo → Analista IA (reproc) → aplicar reprocessamento
  └ erro        → registrar erro
OpenAI Chat (auditor, gpt-4.1)      ─ai_languageModel→ Auditor IA
OpenAI Chat (analista, gpt-4.1-mini)─ai_languageModel→ Analista IA (reproc)
```

**Nota git:** repositório já inicializado. Commits conforme o plano. A saída gerada é adicionada ao `.gitignore`.

---

### Task 1: DDL da tabela `ticket_auditoria_ia`

**Files:**
- Create: `sql/ticket_auditoria_ia.sql`

- [ ] **Step 1: Escrever o DDL**

Create `sql/ticket_auditoria_ia.sql`:

```sql
CREATE TABLE IF NOT EXISTS ticket_auditoria_ia (
  id INT AUTO_INCREMENT PRIMARY KEY,
  ticket_id BIGINT,
  equipe VARCHAR(100),
  responsavel_ticket VARCHAR(150),
  analise_correta CHAR(1),
  confianca INT,
  severidade VARCHAR(10),
  acao VARCHAR(20),
  necessita_reprocessamento CHAR(1),
  falha_inexistente CHAR(1),
  motivo TEXT,
  motivo_heuristica VARCHAR(255),
  nota_original INT,
  nota_corrigida INT,
  classificacao_original VARCHAR(100),
  classificacao_corrigida VARCHAR(100),
  modelo_auditor VARCHAR(50),
  tentativa_reprocessamento INT DEFAULT 0,
  data_analise_original DATETIME,
  data_auditoria DATETIME,
  INDEX idx_ticket (ticket_id),
  INDEX idx_data_auditoria (data_auditoria)
);
```

- [ ] **Step 2: Validar a sintaxe do arquivo (parse leve)**

Run:
```bash
cd "C:/repos/N8N" && node -e "const s=require('fs').readFileSync('sql/ticket_auditoria_ia.sql','utf8'); if(!/CREATE TABLE/i.test(s)||!/ticket_auditoria_ia/.test(s)) throw new Error('DDL invalido'); console.log('DDL ok:', s.split(/\n/).length, 'linhas');"
```
Expected: `DDL ok: ...`

- [ ] **Step 3: Commit**

```bash
cd "C:/repos/N8N" && git add sql/ticket_auditoria_ia.sql && git commit -m "feat: DDL ticket_auditoria_ia"
```

---

### Task 2: Esqueleto do gerador + validador (Start + escrita)

**Files:**
- Create: `scripts/build-supervisor.js`
- Create: `scripts/validate-supervisor.js`

- [ ] **Step 1: Escrever o validador (falha esperada — saída não existe)**

Create `scripts/validate-supervisor.js`:

```js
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

if (fails.length) { console.log('\n' + fails.length + ' falha(s)'); process.exit(1); }
console.log('\nTODAS as verificações passaram');
```

- [ ] **Step 2: Rodar validador e confirmar falha**

```bash
cd "C:/repos/N8N" && node scripts/validate-supervisor.js
```
Expected: FAIL — "saída não existe".

- [ ] **Step 3: Escrever o esqueleto do gerador**

Create `scripts/build-supervisor.js`:

```js
const fs = require('fs');
const path = require('path');

const PROD = path.join(__dirname, '..', 'projeto', 'Felipe Junior-Producao.json');
const OUT = path.join(__dirname, '..', 'projeto', 'Supervisor IA - Auditoria.json');

// Deriva a rubrica do Analista de produção (DRY: nunca diverge)
const prod = JSON.parse(fs.readFileSync(PROD, 'utf8'));
const analystText = prod.nodes.find(n => n.name === 'Felipe Junior').parameters.text;
const rubrica = analystText.split('Dados do ticket:')[0].trim();
if (rubrica.length < 1000) throw new Error('rubrica derivada muito curta — prompt do Analista mudou?');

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

// === Nós (adicionados nas próximas tarefas) ===
add({
  parameters: { rule: { interval: [{ field: 'days', triggerAtHour: 6 }] } },
  type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.3, position: [-1200, 0],
  id: 'sup-start', name: 'Start'
});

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
```

- [ ] **Step 4: Atualizar .gitignore e rodar**

```bash
cd "C:/repos/N8N" && printf "projeto/Supervisor IA - Auditoria.json\n" >> .gitignore && node scripts/build-supervisor.js && node scripts/validate-supervisor.js
```
Expected: gerador imprime "nós: 1"; validador imprime "TODAS as verificações passaram".

- [ ] **Step 5: Commit**

```bash
cd "C:/repos/N8N" && git add scripts/build-supervisor.js scripts/validate-supervisor.js .gitignore && git commit -m "feat: esqueleto gerador/validador Supervisor IA"
```

---

### Task 3: Nó `buscar análises` (MySQL)

**Files:**
- Modify: `scripts/build-supervisor.js`
- Modify: `scripts/validate-supervisor.js`

- [ ] **Step 1: Adicionar asserts (falha esperada)**

Em `scripts/validate-supervisor.js`, antes de `if (fails.length)`:

```js
// Task 3
const ba = byName['buscar análises'];
check('buscar análises existe (Code)', !!ba && ba.type === 'n8n-nodes-base.code');
check('buscar análises filtra dia anterior', ba && ba.parameters.jsCode.includes('CURDATE() - INTERVAL 1 DAY'));
check('buscar análises filtra 9 equipes (TRIM IN)', ba && ba.parameters.jsCode.includes('TRIM(equipe) IN') && ba.parameters.jsCode.includes('Academia Automatiza'));
check('buscar análises idempotente (NOT IN auditoria)', ba && ba.parameters.jsCode.includes('NOT IN') && ba.parameters.jsCode.includes('ticket_auditoria_ia'));
```

- [ ] **Step 2: Rodar e confirmar falha**

```bash
cd "C:/repos/N8N" && node scripts/build-supervisor.js && node scripts/validate-supervisor.js
```
Expected: FAIL nos 4 asserts da Task 3.

- [ ] **Step 3: Adicionar o nó no gerador**

Em `scripts/build-supervisor.js`, após o nó Start (e antes do bloco de escrita):

```js
codeNode('buscar análises', [-1020, 0], MYSQL +
`const equipes = [
  'Equipe Vermelha','Equipe Amarela','Banco de Dados','Equipe Verde',
  'Equipe Azul','Fiscal','Receptivo Automatiza','CSM Multifarma','Academia Automatiza'
];

const rows = await new Promise((resolve, reject) => {
  connection.query(
    \`SELECT * FROM ticket_analise_ia
     WHERE DATE(data_analise) = CURDATE() - INTERVAL 1 DAY
       AND TRIM(equipe) IN (?)
       AND ticket_id NOT IN (
         SELECT ticket_id FROM ticket_auditoria_ia WHERE DATE(data_auditoria) = CURDATE()
       )\`,
    [equipes],
    (err, results) => err ? reject(err) : resolve(results)
  );
});

connection.end();
return rows.map(r => ({ json: r }));`);
```

- [ ] **Step 4: Rodar e confirmar**

```bash
cd "C:/repos/N8N" && node scripts/build-supervisor.js && node scripts/validate-supervisor.js
```
Expected: asserts da Task 3 passam.

- [ ] **Step 5: Commit**

```bash
cd "C:/repos/N8N" && git add scripts/ && git commit -m "feat: no buscar analises (filtro equipes + idempotencia)"
```

---

### Task 4: Nó `marcar suspeitos` (heurística) + testes de execução

**Files:**
- Modify: `scripts/build-supervisor.js`
- Modify: `scripts/validate-supervisor.js`

- [ ] **Step 1: Adicionar asserts + fixtures (falha esperada)**

Em `scripts/validate-supervisor.js`, antes de `if (fails.length)`:

```js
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
```

- [ ] **Step 2: Rodar e confirmar falha**

```bash
cd "C:/repos/N8N" && node scripts/build-supervisor.js && node scripts/validate-supervisor.js
```
Expected: FAIL — "marcar suspeitos existe" e as execuções (nó ausente).

- [ ] **Step 3: Adicionar o nó no gerador**

Em `scripts/build-supervisor.js`, após o nó `buscar análises`:

```js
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
```

- [ ] **Step 4: Rodar e confirmar**

```bash
cd "C:/repos/N8N" && node scripts/build-supervisor.js && node scripts/validate-supervisor.js
```
Expected: todos os asserts da Task 4 passam (inclusive os 6 de execução).

- [ ] **Step 5: Commit**

```bash
cd "C:/repos/N8N" && git add scripts/ && git commit -m "feat: heuristica marcar suspeitos alinhada a rubrica do Analista"
```

---

### Task 5: Auditor IA (OpenAI Chat gpt-4.1 + agent)

**Files:**
- Modify: `scripts/build-supervisor.js`
- Modify: `scripts/validate-supervisor.js`

- [ ] **Step 1: Adicionar asserts (falha esperada)**

Em `scripts/validate-supervisor.js`, antes de `if (fails.length)`:

```js
// Task 5
const chatAud = byName['OpenAI Chat Auditor'];
const aud = byName['Auditor IA'];
check('OpenAI Chat Auditor é gpt-4.1', chatAud && chatAud.type === '@n8n/n8n-nodes-langchain.lmChatOpenAi' && JSON.stringify(chatAud.parameters.model).includes('gpt-4.1') && !JSON.stringify(chatAud.parameters.model).includes('mini'));
check('Auditor IA é agent', aud && aud.type === '@n8n/n8n-nodes-langchain.agent');
check('Auditor IA carrega a rubrica do Analista', aud && aud.parameters.text.includes('analista especialista em qualidade'));
check('Auditor IA tem meta-tarefa de auditoria', aud && /AUDITOR/.test(aud.parameters.text));
check('Auditor IA pede JSON com falha_inexistente', aud && aud.parameters.text.includes('falha_inexistente'));
check('Auditor IA continua em erro (não derruba o lote)', aud && aud.onError === 'continueRegularOutput');
```

- [ ] **Step 2: Rodar e confirmar falha**

```bash
cd "C:/repos/N8N" && node scripts/build-supervisor.js && node scripts/validate-supervisor.js
```
Expected: FAIL nos asserts de Auditor.

- [ ] **Step 3: Adicionar os nós no gerador**

Em `scripts/build-supervisor.js`, após `marcar suspeitos`:

```js
add({
  parameters: { model: { __rl: true, value: 'gpt-4.1', mode: 'list', cachedResultName: 'gpt-4.1' }, options: {} },
  type: '@n8n/n8n-nodes-langchain.lmChatOpenAi', typeVersion: 1.3, position: [-660, 220],
  id: 'sup-chat-auditor', name: 'OpenAI Chat Auditor',
  credentials: { openAiApi: { id: '2Vtd23TybQm9YpmU', name: 'OpenAI account' } }
});

const auditorText =
`Você é um AUDITOR de qualidade do suporte da Automatiza Sistemas. Sua tarefa NÃO é reanalisar o ticket do zero, e sim AUDITAR a análise feita por outra IA (o Analista), usando EXATAMENTE a mesma rubrica que o Analista deve seguir.

================ RUBRICA DO ANALISTA (use como referência) ================
${rubrica}
==========================================================================

REGRAS DE AUDITORIA:
- Aplique a MESMA rubrica acima. Em especial: sentimento é apenas CONTEXTO; insatisfação por fatores externos ao atendente (ERP, desenvolvimento, terceiros, SEFAZ, internet/infra do cliente) NÃO reduz a nota. NÃO rebaixe uma nota alta legítima só porque o cliente estava insatisfeito por algo alheio ao atendimento.
- Verifique: a nota é coerente com a evidência e com a rubrica? O sentimento faz sentido? O risco de cancelamento foi superestimado (ex.: reclamar de uma impressora não é risco alto)? A qualidade bate com a conversa?
- FALHAS INVENTADAS: compare as falhas apontadas com a TRANSCRIÇÃO. Se a falha não ocorreu de fato, marque falha_inexistente=true.
- "severidade": "leve" para pequenos ajustes (ex.: nota 1 ponto fora); "grave" para erro estrutural (classificação errada, falha inventada, nota muito divergente, baixa confiança).
- "necessita_reprocessamento": true quando o erro for grave o suficiente para refazer a análise.
- Se a análise estiver correta: analise_correta=true e os campos de correção em null/false.

Retorne SOMENTE JSON válido, sem texto extra, no formato:
{
  "analise_correta": true,
  "confianca": 0,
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
```

- [ ] **Step 4: Rodar e confirmar**

```bash
cd "C:/repos/N8N" && node scripts/build-supervisor.js && node scripts/validate-supervisor.js
```
Expected: asserts da Task 5 passam.

- [ ] **Step 5: Commit**

```bash
cd "C:/repos/N8N" && git add scripts/ && git commit -m "feat: Auditor IA (gpt-4.1) com rubrica derivada do Analista"
```

---

### Task 6: Nó `decidir ação` + testes de execução

**Files:**
- Modify: `scripts/build-supervisor.js`
- Modify: `scripts/validate-supervisor.js`

- [ ] **Step 1: Adicionar asserts + fixtures (falha esperada)**

Em `scripts/validate-supervisor.js`, antes de `if (fails.length)`:

```js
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
}
```

- [ ] **Step 2: Rodar e confirmar falha**

```bash
cd "C:/repos/N8N" && node scripts/build-supervisor.js && node scripts/validate-supervisor.js
```
Expected: FAIL nos asserts da Task 6.

- [ ] **Step 3: Adicionar o nó no gerador**

Em `scripts/build-supervisor.js`, após `Auditor IA`:

```js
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
    confianca = Number.isFinite(Number(a.confianca)) ? Number(a.confianca) : null;
    severidade = (a.severidade || '').toString().toLowerCase() || null;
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
```

> Robustez: `parseAuditor` extrai o objeto JSON entre o primeiro `{` e o último `}` do texto do agente — funciona mesmo se o modelo embrulhar a resposta em ```` ```json ```` ou em prosa, e sem depender de escape de crase no gerador.

- [ ] **Step 4: Rodar e confirmar**

```bash
cd "C:/repos/N8N" && node scripts/build-supervisor.js && node scripts/validate-supervisor.js
```
Expected: todos os asserts da Task 6 passam.

- [ ] **Step 5: Commit**

```bash
cd "C:/repos/N8N" && git add scripts/ && git commit -m "feat: decidir acao (ok/corrigido/reprocessar/erro) com pareamento robusto"
```

---

### Task 7: Switch + ramos `registrar ok`, `corrigir`, `registrar erro`

**Files:**
- Modify: `scripts/build-supervisor.js`
- Modify: `scripts/validate-supervisor.js`

- [ ] **Step 1: Adicionar asserts (falha esperada)**

Em `scripts/validate-supervisor.js`, antes de `if (fails.length)`:

```js
// Task 7
const sw = byName['Switch'];
check('Switch existe', !!sw && sw.type === 'n8n-nodes-base.switch');
check('Switch roteia por _auditoria.acao', sw && JSON.stringify(sw.parameters).includes('_auditoria') && JSON.stringify(sw.parameters).includes('acao'));
check('Switch cobre 4 ações', sw && ['ok','corrigido','reprocessar','erro'].every(a => JSON.stringify(sw.parameters).includes(a)));
const rok = byName['registrar ok'];
const cor = byName['corrigir'];
const rerr = byName['registrar erro'];
check('registrar ok insere auditoria', rok && rok.parameters.jsCode.includes('INSERT INTO ticket_auditoria_ia'));
check('corrigir faz UPDATE ticket_analise_ia', cor && cor.parameters.jsCode.includes('UPDATE ticket_analise_ia') && cor.parameters.jsCode.includes('INSERT INTO ticket_auditoria_ia'));
check('corrigir usa COALESCE (não apaga campo não corrigido)', cor && cor.parameters.jsCode.includes('COALESCE'));
check('registrar erro grava acao=erro', rerr && rerr.parameters.jsCode.includes("'erro'") && rerr.parameters.jsCode.includes('INSERT INTO ticket_auditoria_ia'));
```

- [ ] **Step 2: Rodar e confirmar falha**

```bash
cd "C:/repos/N8N" && node scripts/build-supervisor.js && node scripts/validate-supervisor.js
```
Expected: FAIL nos asserts da Task 7.

- [ ] **Step 3: Adicionar Switch e ramos no gerador**

Em `scripts/build-supervisor.js`, após `decidir ação`. Primeiro um helper de INSERT na auditoria (DRY) e os nós:

```js
// Helper: SQL de INSERT na auditoria (reutilizado pelos ramos)
const INSERT_AUDITORIA =
`  const a = j._auditoria || {};
  await new Promise((resolve, reject) => {
    connection.query(
      \`INSERT INTO ticket_auditoria_ia
        (ticket_id, equipe, responsavel_ticket, analise_correta, confianca, severidade, acao,
         necessita_reprocessamento, falha_inexistente, motivo, motivo_heuristica,
         nota_original, nota_corrigida, classificacao_original, classificacao_corrigida,
         modelo_auditor, tentativa_reprocessamento, data_analise_original, data_auditoria)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NOW())\`,
      [
        j.ticket_id, j.equipe, j.responsavel_ticket || j.responsavel || null,
        a.analise_correta === true ? 'S' : (a.analise_correta === false ? 'N' : null),
        a.confianca, a.severidade, a.acao,
        a.necessita_reprocessamento ? 'S' : 'N',
        a.falha_inexistente ? 'S' : 'N',
        a.motivo || '', j.motivo_heuristica || '',
        ORIG_NOTA, a.nota_corrigida, j.classificacao_ticket || null, a.classificacao_corrigida,
        MODELO, TENTATIVA, j.data_analise || null
      ],
      (err, results) => err ? reject(err) : resolve(results)
    );
  });
`;

// registrar ok
codeNode('registrar ok', [80, -240], MYSQL +
`for (const item of items) {
  const j = item.json;
  const ORIG_NOTA = j.nota != null ? Number(j.nota) : null;
  const MODELO = 'gpt-4.1';
  const TENTATIVA = 0;
${INSERT_AUDITORIA}}
connection.end();
return items;`);

// corrigir (UPDATE + auditoria)
codeNode('corrigir', [80, 0], MYSQL +
`for (const item of items) {
  const j = item.json;
  const a = j._auditoria || {};
  const ORIG_NOTA = j.nota != null ? Number(j.nota) : null;
  const MODELO = 'gpt-4.1';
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
codeNode('registrar erro', [80, 240], MYSQL +
`for (const item of items) {
  const j = item.json;
  if (j._auditoria) j._auditoria.acao = 'erro';
  const a = j._auditoria || {};
  const ORIG_NOTA = j.nota != null ? Number(j.nota) : null;
  const MODELO = 'gpt-4.1';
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
    options: {}
  },
  type: 'n8n-nodes-base.switch', typeVersion: 3, position: [-100, 0],
  id: 'sup-switch', name: 'Switch'
});
```

- [ ] **Step 4: Rodar e confirmar**

```bash
cd "C:/repos/N8N" && node scripts/build-supervisor.js && node scripts/validate-supervisor.js
```
Expected: asserts da Task 7 passam.

- [ ] **Step 5: Commit**

```bash
cd "C:/repos/N8N" && git add scripts/ && git commit -m "feat: Switch + ramos registrar ok/corrigir/registrar erro"
```

---

### Task 8: Ramo de reprocessamento (prompt corretivo + Analista + aplicar)

**Files:**
- Modify: `scripts/build-supervisor.js`
- Modify: `scripts/validate-supervisor.js`

- [ ] **Step 1: Adicionar asserts + fixture (falha esperada)**

Em `scripts/validate-supervisor.js`, antes de `if (fails.length)`:

```js
// Task 8
const mp = byName['montar prompt corretivo'];
const chatAna = byName['OpenAI Chat Analista'];
const ana = byName['Analista IA'];
const ap = byName['aplicar reprocessamento'];
check('montar prompt corretivo existe (Code)', !!mp && mp.type === 'n8n-nodes-base.code');
check('OpenAI Chat Analista é gpt-4.1-mini', chatAna && JSON.stringify(chatAna.parameters.model).includes('gpt-4.1-mini'));
check('Analista IA (reproc) é agent', ana && ana.type === '@n8n/n8n-nodes-langchain.agent');
check('Analista IA reusa rubrica', ana && ana.parameters.text.includes('analista especialista em qualidade'));
check('aplicar reprocessamento faz UPDATE + auditoria reprocessado', ap && ap.parameters.jsCode.includes('UPDATE ticket_analise_ia') && ap.parameters.jsCode.includes("'reprocessado'"));
check('aplicar reprocessamento registra tentativa=1', ap && ap.parameters.jsCode.includes('tentativa_reprocessamento'));
if (mp) {
  const r = runCode(mp.parameters.jsCode, ['items'], [[{ json: { ticket_id: 5, transcricao_audio: 'cliente elogiou o atendimento', _auditoria: { motivo: 'nota subestimada' }, assunto: 'TEF' } }]]);
  check('exec montar prompt: inclui motivo do supervisor', r[0].json.prompt_corretivo.includes('nota subestimada'));
  check('exec montar prompt: inclui transcrição', r[0].json.prompt_corretivo.includes('cliente elogiou o atendimento'));
}
```

- [ ] **Step 2: Rodar e confirmar falha**

```bash
cd "C:/repos/N8N" && node scripts/build-supervisor.js && node scripts/validate-supervisor.js
```
Expected: FAIL nos asserts da Task 8.

- [ ] **Step 3: Adicionar os nós no gerador**

Em `scripts/build-supervisor.js`, após os ramos da Task 7:

```js
// montar prompt corretivo (texto base derivado da rubrica de produção)
const reprocInstr =
`\\n\\nVocê está REPROCESSANDO uma análise que o Supervisor considerou incorreta. Refaça a análise seguindo a rubrica acima e CORRIGINDO o problema apontado.\\nMOTIVO DA CORREÇÃO (Supervisor): \` + (j._auditoria && j._auditoria.motivo ? j._auditoria.motivo : '') + \`\\n\\nDados do ticket (campos disponíveis):\\nassunto: \` + (j.assunto || '') + \`\\nequipe: \` + (j.equipe || '') + \`\\ndata_abertura: \` + (j.data_abertura || '') + \`\\ndata_finalizacao: \` + (j.data_finalizacao || '') + \`\\n\\nTRANSCRIÇÃO DA LIGAÇÃO:\\n\` + (j.transcricao_audio || 'Ticket sem áudio/transcrição disponível.')`;

codeNode('montar prompt corretivo', [80, 480],
`const RUBRICA = ${JSON.stringify(rubrica)};
return items.map(item => {
  const j = item.json;
  const prompt_corretivo = RUBRICA + ${'`' + reprocInstr + '`'};
  return { json: Object.assign({}, j, { prompt_corretivo }) };
});`);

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
codeNode('aplicar reprocessamento', [560, 480], MYSQL +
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
  const MODELO = 'gpt-4.1';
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
      [ jx.ticket_id, jx.equipe, jx.responsavel_ticket || jx.responsavel || null,
        a.analise_correta === true ? 'S' : 'N', a.confianca, a.severidade, a.acao,
        a.necessita_reprocessamento ? 'S' : 'N', a.falha_inexistente ? 'S' : 'N',
        a.motivo || '', jx.motivo_heuristica || '',
        ORIG_NOTA2, a.nota_corrigida, jx.classificacao_ticket || null, a.classificacao_corrigida,
        MODELO, TENTATIVA, jx.data_analise || null ],
      (err, results) => err ? reject(err) : resolve(results)
    );
  });
}
connection.end();
return items;`);
```

> Nota: `montar prompt corretivo` injeta `RUBRICA` como literal via `JSON.stringify(rubrica)` (string segura, sem problemas de escape). A fixture do Step 1 confirma que motivo e transcrição entram no `prompt_corretivo`.

- [ ] **Step 4: Rodar e confirmar**

```bash
cd "C:/repos/N8N" && node scripts/build-supervisor.js && node scripts/validate-supervisor.js
```
Expected: asserts da Task 8 passam (incl. as 2 fixtures de montar prompt).

- [ ] **Step 5: Commit**

```bash
cd "C:/repos/N8N" && git add scripts/ && git commit -m "feat: ramo de reprocessamento (prompt corretivo + Analista + aplicar)"
```

---

### Task 9: Conexões + validação final + import

**Files:**
- Modify: `scripts/build-supervisor.js`
- Modify: `scripts/validate-supervisor.js`

- [ ] **Step 1: Adicionar asserts de conexão (falha esperada)**

Em `scripts/validate-supervisor.js`, antes de `if (fails.length)`:

```js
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
check('montar prompt corretivo -> Analista IA', liga('montar prompt corretivo', 'Analista IA'));
check('Analista IA -> aplicar reprocessamento', liga('Analista IA', 'aplicar reprocessamento'));
check('OpenAI Chat Auditor -> Auditor IA (ai)', ligaAI('OpenAI Chat Auditor', 'Auditor IA'));
check('OpenAI Chat Analista -> Analista IA (ai)', ligaAI('OpenAI Chat Analista', 'Analista IA'));
check('todos destinos de conexão existem', (() => {
  const nomes = new Set(out.nodes.map(n => n.name));
  for (const de of Object.keys(C)) for (const t of Object.keys(C[de])) for (const g of C[de][t]) for (const c of (g||[])) if (!nomes.has(c.node)) return false;
  return true;
})());
```

- [ ] **Step 2: Rodar e confirmar falha**

```bash
cd "C:/repos/N8N" && node scripts/build-supervisor.js && node scripts/validate-supervisor.js
```
Expected: FAIL nas conexões.

- [ ] **Step 3: Adicionar as conexões no gerador**

Em `scripts/build-supervisor.js`, imediatamente antes do bloco `const wf = {...}`:

```js
connect('Start', 'buscar análises');
connect('buscar análises', 'marcar suspeitos');
connect('marcar suspeitos', 'Auditor IA');
connect('Auditor IA', 'decidir ação');
connect('decidir ação', 'Switch');
connect('Switch', 'registrar ok', { outIndex: 0 });
connect('Switch', 'corrigir', { outIndex: 1 });
connect('Switch', 'montar prompt corretivo', { outIndex: 2 });
connect('Switch', 'registrar erro', { outIndex: 3 });
connect('montar prompt corretivo', 'Analista IA');
connect('Analista IA', 'aplicar reprocessamento');
connect('OpenAI Chat Auditor', 'Auditor IA', { type: 'ai_languageModel' });
connect('OpenAI Chat Analista', 'Analista IA', { type: 'ai_languageModel' });
```

- [ ] **Step 4: Rodar suíte completa + confirmar JSON importável**

```bash
cd "C:/repos/N8N" && node scripts/build-supervisor.js && node scripts/validate-supervisor.js && node -e "JSON.parse(require('fs').readFileSync('./projeto/Supervisor IA - Auditoria.json','utf8')); console.log('JSON válido para import no n8n');"
```
Expected: "TODAS as verificações passaram" e "JSON válido para import no n8n".

- [ ] **Step 5: Commit**

```bash
cd "C:/repos/N8N" && git add scripts/ && git commit -m "feat: conexoes do workflow Supervisor IA + validacao final"
```

- [ ] **Step 6: Validação manual (responsabilidade do usuário)**

1. Executar `sql/ticket_auditoria_ia.sql` no MySQL `movidesk`.
2. No n8n: **Import from File** → `projeto/Supervisor IA - Auditoria.json`.
3. Conferir credenciais OpenAI nos dois nós Chat; confirmar que o modelo `gpt-4.1` existe na conta.
4. Teste manual: desabilitar temporariamente o Schedule e executar com dados de um dia que tenha análises das 9 equipes; conferir registros em `ticket_auditoria_ia` e que correções/reprocessamentos atualizaram `ticket_analise_ia`.
5. Conferir idempotência: rodar 2x e confirmar que não duplica auditoria.
6. Ativar o Schedule (06:00) só após validar.

---

## Critérios de aceite (mapeados do spec)

1. Auditar 100% das análises do dia anterior das 9 equipes → Tasks 3, 5 + filtro SQL.
2. Erros leves corrigidos direto + registrados → Tasks 6, 7 (`corrigir`).
3. Erros graves reprocessados (máx. 1x) + registrados → Tasks 6, 8 (`tentativa=1`).
4. Falhas inventadas detectadas (`falha_inexistente='S'`) → Task 5 (prompt) + Tasks 7/8 (gravação).
5. Idempotente → Task 3 (`NOT IN`) + validação manual Step 5.
6. Nenhum dado bom corrompido em erro de LLM/JSON → Task 6 (`erro`) + Task 8 (fallback).
7. Entregue como arquivo importável + SQL, sem tocar no n8n/produção → Tasks 1–9.
8. Auditor/reprocessamento usam a rubrica real do Analista (DRY) → Tasks 5, 8 (derivação de `rubrica`).
```
