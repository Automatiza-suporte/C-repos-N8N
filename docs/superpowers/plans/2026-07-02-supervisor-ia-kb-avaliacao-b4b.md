# Bloco B4b — Avaliação de Conformidade com a KB Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Gerar um workflow n8n importável (`Supervisor IA - KB Avaliacao.json`) que, diariamente, amostra 30% dos tickets finalizados no dia anterior **que têm artigo de KB relacionado** (portão de relevância por cosseno ≥ τ), compara o que o analista informou com o artigo via um juiz IA, grava o veredito em `ticket_kb_avaliacao` e alerta no Discord os casos parciais/divergentes ao analista e supervisor.

**Architecture:** Par gerador+validador em JS puro (padrão B1/B2/B3). RAG feito com embeddings guardados em `kb_artigos` (populados pelo B4a) e cosseno em JS. Chamadas HTTP (OpenAI embeddings, Movidesk mensagens, juiz IA) em nós dedicados; lógica pura (cosineTopK, amostragem, htmlToText/montarFala, parseVeredito, montarAlertas, dedup) em nós Code testados por fixtures. A metade de envio ao Discord reaproveita o padrão do B3 (`build-alertas.js`).

**Tech Stack:** Node.js, n8n (scheduleTrigger, HTTP Request v4.4, Code v2 + `mysql`, langchain agent + lmChatOpenAi), API Movidesk (`/public/v1/tickets` com `$expand=actions`), OpenAI (embeddings + `gpt-4.1-mini`), MySQL (`ticket_analise_ia`, `kb_artigos`, `ticket_kb_avaliacao`, `colaborador_discord`, `discord_envios`).

**Pré-requisito:** o B4a (`kb_artigos` populado) deve ter rodado antes. Sem KB, nenhum ticket qualifica e o run termina vazio (sem erro).

---

## File Structure

- **Create:** `sql/ticket_kb_avaliacao.sql` — DDL da tabela de vereditos.
- **Create:** `scripts/build-kb-avaliacao.js` — gerador.
- **Create:** `scripts/validate-kb-avaliacao.js` — validador.
- **Generate:** `projeto/Supervisor IA - KB Avaliacao.json`.

Nós: `Start` → `carregar pool` (Code+mysql) → `embeddar atendimento` (HTTP OpenAI) → `portao + amostra` (Code+mysql) → `buscar mensagens` (HTTP Movidesk) → `montar fala` (Code) → `juiz IA` (agent, com `OpenAI Chat` via ai_languageModel) → `registrar avaliacao` (Code+mysql) → `preparar envio` (Code+mysql) → `POST Discord` (HTTP) → `registrar envio` (Code+mysql).

Reaproveitar de `scripts/build-alertas.js` (abrir e copiar verbatim, trocando prefixo de id para `kbav-`): `MYSQL`, `add`/`codeNode`/`connect`, o `HELPERS` (`norm`, `num`, `chunk2000`), e os nós/funções de envio: a config do `POST Discord`, `filtrarPendentes`/`keyOf`, `decidirRegistros`, e as funções de destinatário `ativos`/`analistaDe`/`supervisoresDe`.

Constantes: `TAU = 0.35`, `TAXA = 0.3`, `TOPK = 3`; token Movidesk `12ecd294-f299-4e66-8639-21964f47eb68`; credencial OpenAI id `2Vtd23TybQm9YpmU`.

---

### Task 0: Tabela `ticket_kb_avaliacao`

**Files:**
- Create: `sql/ticket_kb_avaliacao.sql`

- [ ] **Step 1: Criar o DDL**

```sql
CREATE TABLE IF NOT EXISTS ticket_kb_avaliacao (
  id INT AUTO_INCREMENT PRIMARY KEY,
  ticket_id VARCHAR(50) UNIQUE,
  analista VARCHAR(150),
  equipe VARCHAR(100),
  data_ref DATE,
  veredito VARCHAR(20),
  artigo_id INT NULL,
  artigo_titulo VARCHAR(300) NULL,
  similaridade DECIMAL(6,4) NULL,
  justificativa TEXT,
  avaliado_em DATETIME
);
```

- [ ] **Step 2: Commit**

```bash
git add sql/ticket_kb_avaliacao.sql
git commit -m "feat(b4b): DDL tabela ticket_kb_avaliacao"
```

---

### Task 1: Scaffold + Start + carregar pool + embeddar atendimento

**Files:**
- Create: `scripts/build-kb-avaliacao.js`
- Create: `scripts/validate-kb-avaliacao.js`

- [ ] **Step 1: Criar `scripts/build-kb-avaliacao.js`**

```javascript
const fs = require('fs');
const path = require('path');
const OUT = path.join(__dirname, '..', 'projeto', 'Supervisor IA - KB Avaliacao.json');

const MOVIDESK_TOKEN = '12ecd294-f299-4e66-8639-21964f47eb68';
const TAU = 0.35, TAXA = 0.3, TOPK = 3;
const MYSQL = "const mysql = require('mysql');\nconst connection = mysql.createConnection({ host: '127.0.0.1', user: 'n8n', password: 'senha123', database: 'movidesk', port: 3306 });\n\n";

const HELPERS = `
function norm(s){ return String(s == null ? '' : s).trim().toLowerCase().replace(/\\s+/g, ' '); }
function num(x){ const n = Number(x); return Number.isFinite(n) ? n : null; }
function chunk2000(texto){
  const s = String(texto == null ? '' : texto);
  if (s.length <= 2000) return [s];
  const partes = []; let resto = s;
  while (resto.length > 2000) {
    let corte = resto.lastIndexOf('\\n', 2000);
    if (corte < 1000) corte = 2000;
    partes.push(resto.slice(0, corte));
    resto = resto.slice(corte);
  }
  if (resto.length) partes.push(resto);
  return partes;
}
function htmlToText(html){
  let s = String(html == null ? '' : html);
  s = s.replace(/<\\s*(br\\s*\\/?|\\/p|\\/div|\\/li|\\/tr|\\/h[1-6])\\s*>/gi, '\\n');
  s = s.replace(/<[^>]+>/g, ' ');
  s = s.replace(/&nbsp;/gi, ' ').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;/gi, "'").replace(/&amp;/gi, '&');
  s = s.replace(/[ \\t]+/g, ' ').replace(/\\n{3,}/g, '\\n\\n').replace(/^\\s+|\\s+$/g, '');
  return s;
}
`;

const nodes = [];
const connections = {};
function add(n) { nodes.push(n); return n; }
function codeNode(name, pos, jsCode, extra) {
  return add({ parameters: Object.assign({ jsCode }, extra || {}), type: 'n8n-nodes-base.code', typeVersion: 2, position: pos, id: 'kbav-' + name.replace(/\W+/g, '-').toLowerCase(), name });
}
function connect(from, to, opts) {
  opts = opts || {}; const type = opts.type || 'main'; const outIdx = opts.outIndex || 0;
  connections[from] = connections[from] || {};
  connections[from][type] = connections[from][type] || [];
  while (connections[from][type].length <= outIdx) connections[from][type].push([]);
  connections[from][type][outIdx].push({ node: to, type, index: opts.inIndex || 0 });
}

// Start — diário 06:30
add({
  parameters: { rule: { interval: [{ field: 'days', triggerAtHour: 6, triggerAtMinute: 30 }] } },
  type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.3, position: [-1600, 0],
  id: 'kbav-start', name: 'Start'
});

// carregar pool — tickets finalizados ontem, 1 item por ticket, com texto barato p/ embedding
codeNode('carregar pool', [-1400, 0], MYSQL +
`function q(sql, params){ return new Promise((resolve, reject) => connection.query(sql, params, (e, r) => e ? reject(e) : resolve(r))); }
const tickets = await q(
  \`SELECT ticket_id,
          COALESCE(NULLIF(TRIM(responsavel_ticket), ''), responsavel) AS analista,
          TRIM(COALESCE(NULLIF(TRIM(equipe_responsavel), ''), equipe)) AS equipe,
          DATE_FORMAT(data_finalizacao, '%Y-%m-%d') AS data_ref,
          resumo, transcricao_audio
   FROM ticket_analise_ia
   WHERE DATE(data_finalizacao) = CURDATE() - INTERVAL 1 DAY\`, []);
connection.end();
if (!tickets.length) return [];
return tickets.map(t => ({ json: {
  ticket_id: String(t.ticket_id), analista: t.analista, equipe: t.equipe, data_ref: t.data_ref,
  transcricao_audio: t.transcricao_audio || '',
  embed_input: (String(t.resumo || '') + '\\n' + String(t.transcricao_audio || '')).slice(0, 8000)
} }));`);

// embeddar atendimento — OpenAI embeddings via HTTP (1 por ticket do pool)
add({
  parameters: {
    method: 'POST', url: 'https://api.openai.com/v1/embeddings',
    authentication: 'predefinedCredentialType', nodeCredentialType: 'openAiApi',
    sendBody: true, specifyBody: 'json',
    jsonBody: '={{ JSON.stringify({ model: "text-embedding-3-small", input: $json.embed_input }) }}',
    options: {}
  },
  type: 'n8n-nodes-base.httpRequest', typeVersion: 4.4, position: [-1200, 0],
  id: 'kbav-embed', name: 'embeddar atendimento', retryOnFail: true, waitBetweenTries: 3000, onError: 'continueRegularOutput',
  credentials: { openAiApi: { id: '2Vtd23TybQm9YpmU', name: 'OpenAI account' } }
});

// (demais nós nas próximas tasks)

// conexões (completadas na Task 6)
connect('Start', 'carregar pool');
connect('carregar pool', 'embeddar atendimento');

const wf = {
  name: 'Supervisor IA - KB Avaliacao',
  nodes, connections, pinData: {}, active: false,
  settings: { executionOrder: 'v1' }, meta: { templateCredsSetupCompleted: true }, tags: []
};
fs.writeFileSync(OUT, JSON.stringify(wf, null, 2), 'utf8');
console.log('gerado:', OUT, '| nós:', nodes.length);
```

- [ ] **Step 2: Criar `scripts/validate-kb-avaliacao.js`**

```javascript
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
```

- [ ] **Step 3: Rodar build + validate**

Run: `node scripts/build-kb-avaliacao.js && node scripts/validate-kb-avaliacao.js`
Expected: `nós: 3` e `TODAS as verificações passaram`.

- [ ] **Step 4: Commit**

```bash
git add scripts/build-kb-avaliacao.js scripts/validate-kb-avaliacao.js "projeto/Supervisor IA - KB Avaliacao.json"
git commit -m "feat(b4b): scaffold KB Avaliacao + Start diario + carregar pool + embeddar"
```

---

### Task 2: Portão de relevância + amostragem (cosineTopK, selecionarAmostra)

**Files:**
- Modify: `scripts/build-kb-avaliacao.js`
- Modify: `scripts/validate-kb-avaliacao.js`

- [ ] **Step 1: Inserir o nó no build (após `embeddar atendimento`)**

```javascript
// portao + amostra — cosseno vs kb_artigos, qualifica >= TAU, amostra TAXA por analista (min 1)
codeNode('portao + amostra', [-1000, 0], HELPERS +
`function dot(a,b){ let s=0; const n=Math.min(a.length,b.length); for(let i=0;i<n;i++) s+=a[i]*b[i]; return s; }
function normVec(a){ let s=0; for(let i=0;i<a.length;i++) s+=a[i]*a[i]; return Math.sqrt(s); }
function cosine(a,b){ if(!Array.isArray(a)||!Array.isArray(b)||!a.length||!b.length) return -1; const na=normVec(a), nb=normVec(b); if(na===0||nb===0) return -1; return dot(a,b)/(na*nb); }
function cosineTopK(vec, artigos, k){
  const scored = (artigos||[]).map(a => ({ id: a.id, titulo: a.titulo, conteudo_texto: a.conteudo_texto, sim: cosine(vec, a.embedding) })).filter(x => x.sim > -1);
  scored.sort((x,y) => y.sim - x.sim);
  return scored.slice(0, k || 3);
}
function selecionarAmostra(pool, tau, taxa, picker){
  const qualificados = (pool||[]).filter(t => typeof t.simmax === 'number' && t.simmax >= tau);
  const porAnalista = {};
  for (const t of qualificados){ const k = norm(t.analista); (porAnalista[k] = porAnalista[k] || []).push(t); }
  const out = [];
  for (const k of Object.keys(porAnalista)){
    const arr = porAnalista[k];
    const n = Math.max(1, Math.ceil(arr.length * taxa));
    const escolhidos = picker ? picker(arr, n) : arr.slice(0, n);
    for (const t of escolhidos) out.push(t);
  }
  return out;
}
// ---fim helpers---
` + MYSQL +
`const TAU = ${TAU}, TAXA = ${TAXA}, TOPK = ${TOPK};
function q(sql, params){ return new Promise((resolve, reject) => connection.query(sql, params, (e, r) => e ? reject(e) : resolve(r))); }
const rows = await q("SELECT id, titulo, conteudo_texto, embedding FROM kb_artigos WHERE embedding IS NOT NULL", []);
connection.end();
const artigos = rows.map(r => { let emb = r.embedding; if (typeof emb === 'string') { try { emb = JSON.parse(emb); } catch(e) { emb = null; } } return { id: r.id, titulo: r.titulo, conteudo_texto: r.conteudo_texto, embedding: emb }; }).filter(a => Array.isArray(a.embedding));

const poolBase = $('carregar pool').all().map(i => i.json);
const embs = $input.all().map(i => i.json);
const pool = [];
for (let i = 0; i < poolBase.length; i++) {
  const t = poolBase[i];
  const er = embs[i] || {};
  const d = er.data || (er.body && er.body.data);
  const vec = (Array.isArray(d) && d[0] && Array.isArray(d[0].embedding)) ? d[0].embedding : null;
  if (!vec) continue;
  const topk = cosineTopK(vec, artigos, TOPK);
  const simmax = topk.length ? topk[0].sim : -1;
  pool.push(Object.assign({}, t, { simmax, topk }));
}
function shuffle(arr, n){ const a = arr.slice(); for (let i = a.length - 1; i > 0; i--){ const j = Math.floor(Math.random() * (i + 1)); const tmp = a[i]; a[i] = a[j]; a[j] = tmp; } return a.slice(0, n); }
const amostra = selecionarAmostra(pool, TAU, TAXA, shuffle);
return amostra.map(t => ({ json: {
  ticket_id: t.ticket_id, analista: t.analista, equipe: t.equipe, data_ref: t.data_ref,
  transcricao_audio: t.transcricao_audio, simmax: t.simmax,
  topk: t.topk.map(a => ({ id: a.id, titulo: a.titulo, sim: a.sim, conteudo_texto: String(a.conteudo_texto || '').slice(0, 1500) }))
} }));`);
```

- [ ] **Step 2: Inserir checagens no validador**

```javascript
// Task 2 — portao + amostra
const pa = byName['portao + amostra'];
check('portao + amostra existe (Code)', !!pa && pa.type === 'n8n-nodes-base.code');
check('portao: lê kb_artigos com embedding', pa && pa.parameters.jsCode.includes('kb_artigos') && pa.parameters.jsCode.includes('embedding IS NOT NULL'));
if (pa) {
  const helpers = pa.parameters.jsCode.split('// ---fim helpers---')[0];
  const topk = new Function(helpers + '\n;return cosineTopK(arguments[0], arguments[1], arguments[2]);');
  const arts = [ { id: 1, titulo: 'A', conteudo_texto: 'ca', embedding: [1, 0, 0] }, { id: 2, titulo: 'B', conteudo_texto: 'cb', embedding: [0, 1, 0] }, { id: 3, titulo: 'C', conteudo_texto: 'cc', embedding: [0.9, 0.1, 0] } ];
  const r = topk([1, 0, 0], arts, 2);
  check('cosineTopK: ordena por similaridade desc', r.length === 2 && r[0].id === 1 && r[1].id === 3);
  check('cosineTopK: similaridade do idêntico ~1', Math.abs(r[0].sim - 1) < 1e-9);
  check('cosineTopK: vetor de consulta vazio => nada retorna', topk([], arts, 2).length === 0);
  check('cosineTopK: artigo com embedding vazio é ignorado (sim=-1 filtrado)', topk([1,0,0], [{ id: 9, embedding: [] }], 3).length === 0);

  const sel = new Function(helpers + '\n;return selecionarAmostra(arguments[0], arguments[1], arguments[2], arguments[3]);');
  const slice = (arr, n) => arr.slice(0, n);
  const pool = [
    { ticket_id: '1', analista: 'Ana', simmax: 0.5 }, { ticket_id: '2', analista: 'Ana', simmax: 0.4 },
    { ticket_id: '3', analista: 'Ana', simmax: 0.10 }, // abaixo de TAU
    { ticket_id: '4', analista: 'Bob', simmax: 0.9 }
  ];
  const amostra = sel(pool, 0.35, 0.3, slice);
  const anas = amostra.filter(x => x.analista === 'Ana');
  const bobs = amostra.filter(x => x.analista === 'Bob');
  check('selecionarAmostra: descarta abaixo de TAU', !amostra.some(x => x.ticket_id === '3'));
  check('selecionarAmostra: Ana 2 qualificados => ceil(0.6)=1', anas.length === 1);
  check('selecionarAmostra: Bob 1 qualificado => min 1', bobs.length === 1);
  check('selecionarAmostra: pool vazio => []', sel([], 0.35, 0.3, slice).length === 0);
  check('selecionarAmostra: ninguém qualifica => []', sel([{ ticket_id: '9', analista: 'Z', simmax: 0.01 }], 0.35, 0.3, slice).length === 0);
}
```

- [ ] **Step 3: Rodar build + validate**

Run: `node scripts/build-kb-avaliacao.js && node scripts/validate-kb-avaliacao.js`
Expected: `nós: 4` e `TODAS as verificações passaram`.

- [ ] **Step 4: Commit**

```bash
git add scripts/build-kb-avaliacao.js scripts/validate-kb-avaliacao.js "projeto/Supervisor IA - KB Avaliacao.json"
git commit -m "feat(b4b): portao de relevancia (cosineTopK) + amostragem 30% por analista"
```

---

### Task 3: Buscar mensagens + montar fala

**Files:**
- Modify: `scripts/build-kb-avaliacao.js`
- Modify: `scripts/validate-kb-avaliacao.js`

- [ ] **Step 1: Inserir os nós no build (após `portao + amostra`)**

```javascript
// buscar mensagens — ações do ticket via API (throttle 10/min = 6s)
add({
  parameters: {
    method: 'GET', url: 'https://api.movidesk.com/public/v1/tickets',
    sendQuery: true,
    queryParameters: { parameters: [
      { name: 'token', value: MOVIDESK_TOKEN },
      { name: 'id', value: '={{ $json.ticket_id }}' },
      { name: '$select', value: 'id' },
      { name: '$expand', value: 'actions' }
    ] },
    options: { batching: { batch: { batchSize: 1, batchInterval: 6000 } } }
  },
  type: 'n8n-nodes-base.httpRequest', typeVersion: 4.4, position: [-800, 0],
  id: 'kbav-mensagens', name: 'buscar mensagens', retryOnFail: true, waitBetweenTries: 6000, onError: 'continueRegularOutput'
});

// montar fala — transcrição + mensagens do ticket, montando o texto a ser julgado
codeNode('montar fala', [-600, 0], HELPERS +
`function extrairAcoes(resp){
  let t = resp;
  if (t && t.body) t = t.body;
  if (Array.isArray(t)) t = t[0];
  return (t && Array.isArray(t.actions)) ? t.actions : [];
}
function montarFala(transcricao, actions){
  const linhas = [];
  const tr = String(transcricao == null ? '' : transcricao).trim();
  if (tr) linhas.push('[Transcrição da ligação]\\n' + tr);
  for (const a of (actions || [])) {
    const txt = htmlToText(a && a.description);
    if (!txt) continue;
    const autor = (a.createdBy && (a.createdBy.businessName || a.createdBy.name)) || 'desconhecido';
    linhas.push('[' + autor + ']: ' + txt);
  }
  return linhas.join('\\n\\n').slice(0, 12000);
}
// ---fim helpers---
const base = $('portao + amostra').all().map(i => i.json);
const resp = $input.all().map(i => i.json);
const saida = [];
for (let i = 0; i < base.length; i++) {
  const t = base[i];
  const actions = extrairAcoes(resp[i]);
  const fala = montarFala(t.transcricao_audio, actions);
  if (!fala) continue;
  saida.push({ json: {
    ticket_id: t.ticket_id, analista: t.analista, equipe: t.equipe, data_ref: t.data_ref,
    simmax: t.simmax, topk: t.topk, fala,
    artigos_json: JSON.stringify((t.topk || []).map(a => ({ id: a.id, titulo: a.titulo, conteudo: a.conteudo_texto })))
  } });
}
return saida;`);
```

- [ ] **Step 2: Inserir checagens no validador**

```javascript
// Task 3 — buscar mensagens + montar fala
const bm = byName['buscar mensagens'];
check('buscar mensagens: HTTP GET /tickets com $expand=actions', bm && bm.type === 'n8n-nodes-base.httpRequest' && JSON.stringify(bm.parameters).includes('/public/v1/tickets') && JSON.stringify(bm.parameters).includes('actions'));
check('buscar mensagens: throttle 6s', bm && JSON.stringify(bm.parameters).includes('"batchInterval":6000'));
const mf = byName['montar fala'];
check('montar fala existe (Code)', !!mf && mf.type === 'n8n-nodes-base.code');
if (mf) {
  const helpers = mf.parameters.jsCode.split('// ---fim helpers---')[0];
  const ext = new Function(helpers + '\n;return extrairAcoes(arguments[0]);');
  check('extrairAcoes: pega actions do ticket (array)', ext([{ id: 1, actions: [{ description: 'x' }] }]).length === 1);
  check('extrairAcoes: pega actions via body', ext({ body: { id: 1, actions: [{ description: 'x' }, { description: 'y' }] } }).length === 2);
  check('extrairAcoes: resposta ruim => []', ext({ foo: 1 }).length === 0);
  const fala = new Function(helpers + '\n;return montarFala(arguments[0], arguments[1]);');
  const f = fala('alô cliente', [ { description: '<p>Reinicie o <b>PDV</b></p>', createdBy: { businessName: 'Ana' } }, { description: '   ' } ]);
  check('montarFala: inclui transcrição rotulada', f.indexOf('[Transcrição da ligação]') !== -1 && f.indexOf('alô cliente') !== -1);
  check('montarFala: inclui mensagem do autor sem HTML', f.indexOf('[Ana]: Reinicie o PDV') !== -1);
  check('montarFala: ignora ação vazia', f.split('[Ana]').length === 2);
  check('montarFala: sem nada => ""', fala('', []) === '');
  const h2t = new Function(helpers + '\n;return htmlToText(arguments[0]);');
  check('htmlToText: <br/> e <br /> viram quebra', h2t('a<br/>b<br />c').split('\n').length === 3);
  check('htmlToText: não faz double-decode de entidade pré-codificada', h2t('&amp;lt;') === '&lt;');
}
```

- [ ] **Step 3: Rodar build + validate**

Run: `node scripts/build-kb-avaliacao.js && node scripts/validate-kb-avaliacao.js`
Expected: `nós: 6` e `TODAS as verificações passaram`.

- [ ] **Step 4: Commit**

```bash
git add scripts/build-kb-avaliacao.js scripts/validate-kb-avaliacao.js "projeto/Supervisor IA - KB Avaliacao.json"
git commit -m "feat(b4b): buscar mensagens (throttle) + montar fala (transcricao + acoes)"
```

---

### Task 4: Juiz IA + registrar avaliação

**Files:**
- Modify: `scripts/build-kb-avaliacao.js`
- Modify: `scripts/validate-kb-avaliacao.js`

- [ ] **Step 1: Inserir os nós no build (após `montar fala`)**

```javascript
// OpenAI Chat (modelo do juiz)
add({
  parameters: { model: { __rl: true, value: 'gpt-4.1-mini', mode: 'list', cachedResultName: 'gpt-4.1-mini' }, options: {} },
  type: '@n8n/n8n-nodes-langchain.lmChatOpenAi', typeVersion: 1.3, position: [-400, 200],
  id: 'kbav-chat', name: 'OpenAI Chat',
  credentials: { openAiApi: { id: '2Vtd23TybQm9YpmU', name: 'OpenAI account' } }
});

// juiz IA — compara a fala do analista com os artigos candidatos
add({
  parameters: { promptType: 'define', text:
`=Você avalia se o ANALISTA (atendente) instruiu o cliente de acordo com a base de conhecimento da empresa. Considere apenas o que o ANALISTA informou (não penalize por falas do cliente).

Compare a conduta/instrução do analista com os artigos candidatos abaixo e classifique:
- "conforme": o analista instruiu de acordo com o artigo aplicável.
- "parcial": instruiu em parte; faltou passo/informação relevante do artigo.
- "divergente": instruiu de forma contrária/incorreta em relação ao artigo.
- "nao_aplicavel": nenhum dos artigos se aplica ao caso.

Responda SOMENTE com um JSON válido, sem texto extra:
{"veredito":"conforme|parcial|divergente|nao_aplicavel","artigo_id":<id do artigo aplicável ou null>,"justificativa":"1-2 frases objetivas"}

ATENDIMENTO (transcrição + mensagens):
{{ $json.fala }}

ARTIGOS CANDIDATOS (JSON):
{{ $json.artigos_json }}`,
    options: {} },
  type: '@n8n/n8n-nodes-langchain.agent', typeVersion: 3.1, position: [-400, 0],
  id: 'kbav-juiz', name: 'juiz IA', retryOnFail: true, onError: 'continueRegularOutput'
});

// registrar avaliacao — parse do veredito, grava em ticket_kb_avaliacao, repassa p/ alerta
codeNode('registrar avaliacao', [-150, 0], HELPERS +
`function parseVeredito(text){
  const s = String(text == null ? '' : text); const i = s.indexOf('{'), j = s.lastIndexOf('}');
  let obj = null; if (i >= 0 && j > i) { try { obj = JSON.parse(s.slice(i, j + 1)); } catch (e) {} }
  const enums = ['conforme','parcial','divergente','nao_aplicavel'];
  const v = (obj && typeof obj.veredito === 'string') ? obj.veredito.trim().toLowerCase() : '';
  const veredito = enums.indexOf(v) >= 0 ? v : 'nao_aplicavel';
  const artigo_id = (obj && typeof obj.artigo_id === 'number') ? obj.artigo_id : null;
  const justificativa = (obj && obj.justificativa != null) ? String(obj.justificativa) : '';
  return { veredito, artigo_id, justificativa };
}
function dadosArtigo(topk, artigo_id){
  const a = (topk || []).find(x => x.id === artigo_id) || (topk && topk[0]) || null;
  return a ? { artigo_id: a.id, artigo_titulo: a.titulo || null, similaridade: (typeof a.sim === 'number' ? a.sim : null) } : { artigo_id: null, artigo_titulo: null, similaridade: null };
}
// ---fim helpers---
` + MYSQL +
`const fontes = $('montar fala').all().map(i => i.json);
const juizo = $input.all().map(i => i.json);
function q(sql, params){ return new Promise((resolve, reject) => connection.query(sql, params, (e, r) => e ? reject(e) : resolve(r))); }
const saida = [];
for (let i = 0; i < fontes.length; i++) {
  const t = fontes[i];
  const out = juizo[i] || {};
  const pv = parseVeredito(String(out.output || out.text || ''));
  const da = dadosArtigo(t.topk, pv.artigo_id);
  await q(
    \`INSERT INTO ticket_kb_avaliacao (ticket_id, analista, equipe, data_ref, veredito, artigo_id, artigo_titulo, similaridade, justificativa, avaliado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())
     ON DUPLICATE KEY UPDATE veredito=VALUES(veredito), artigo_id=VALUES(artigo_id), artigo_titulo=VALUES(artigo_titulo), similaridade=VALUES(similaridade), justificativa=VALUES(justificativa), avaliado_em=NOW()\`,
    [t.ticket_id, t.analista, t.equipe, t.data_ref, pv.veredito, da.artigo_id, da.artigo_titulo, da.similaridade, pv.justificativa]
  );
  saida.push({ json: { ticket_id: t.ticket_id, analista: t.analista, equipe: t.equipe, data_ref: t.data_ref, veredito: pv.veredito, artigo_id: da.artigo_id, artigo_titulo: da.artigo_titulo, justificativa: pv.justificativa } });
}
connection.end();
return saida;`);
```

- [ ] **Step 2: Inserir checagens no validador**

```javascript
// Task 4 — juiz IA + registrar avaliacao
const chat = byName['OpenAI Chat'];
const juiz = byName['juiz IA'];
check('OpenAI Chat é gpt-4.1-mini', chat && chat.type === '@n8n/n8n-nodes-langchain.lmChatOpenAi' && JSON.stringify(chat.parameters.model).includes('gpt-4.1-mini'));
check('juiz IA é agent', juiz && juiz.type === '@n8n/n8n-nodes-langchain.agent');
check('juiz IA pede SOMENTE JSON e as 4 categorias', juiz && /SOMENTE.*JSON/is.test(juiz.parameters.text) && juiz.parameters.text.includes('conforme') && juiz.parameters.text.includes('nao_aplicavel'));
check('juiz IA continua em erro', juiz && juiz.onError === 'continueRegularOutput');
const ra = byName['registrar avaliacao'];
check('registrar avaliacao existe (Code)', !!ra && ra.type === 'n8n-nodes-base.code');
check('registrar avaliacao: upsert ticket_kb_avaliacao', ra && ra.parameters.jsCode.includes('ticket_kb_avaliacao') && ra.parameters.jsCode.includes('ON DUPLICATE KEY UPDATE'));
if (ra) {
  const helpers = ra.parameters.jsCode.split('// ---fim helpers---')[0];
  const pv = new Function(helpers + '\n;return parseVeredito(arguments[0]);');
  check('parseVeredito: extrai apesar de cercas', pv('```json\n{"veredito":"divergente","artigo_id":5,"justificativa":"errou"}\n```').veredito === 'divergente');
  check('parseVeredito: artigo_id numérico', pv('{"veredito":"parcial","artigo_id":5}').artigo_id === 5);
  check('parseVeredito: categoria inválida => nao_aplicavel', pv('{"veredito":"talvez"}').veredito === 'nao_aplicavel');
  check('parseVeredito: lixo => nao_aplicavel', pv('sem json').veredito === 'nao_aplicavel');
  const da = new Function(helpers + '\n;return dadosArtigo(arguments[0], arguments[1]);');
  const topk = [ { id: 5, titulo: 'T5', sim: 0.8 }, { id: 6, titulo: 'T6', sim: 0.6 } ];
  check('dadosArtigo: casa pelo artigo_id', da(topk, 6).artigo_titulo === 'T6' && da(topk, 6).artigo_id === 6);
  check('dadosArtigo: sem match usa top1', da(topk, 999).artigo_id === 5);
  check('dadosArtigo: topk vazio => nulos', da([], 5).artigo_id === null);
}
```

- [ ] **Step 3: Rodar build + validate**

Run: `node scripts/build-kb-avaliacao.js && node scripts/validate-kb-avaliacao.js`
Expected: `nós: 8` e `TODAS as verificações passaram`.

- [ ] **Step 4: Commit**

```bash
git add scripts/build-kb-avaliacao.js scripts/validate-kb-avaliacao.js "projeto/Supervisor IA - KB Avaliacao.json"
git commit -m "feat(b4b): juiz IA (gpt-4.1-mini) + registrar avaliacao (ticket_kb_avaliacao)"
```

---

### Task 5: Alerta de divergência (preparar envio + POST + registrar envio)

Reaproveita o padrão do B3. A diferença: só **parcial/divergente** viram alerta, `tipo='kb_divergencia'`, e o conteúdo é o card de conformidade.

**Files:**
- Modify: `scripts/build-kb-avaliacao.js`
- Modify: `scripts/validate-kb-avaliacao.js`

- [ ] **Step 1: Inserir os nós no build (após `registrar avaliacao`)**

```javascript
// preparar envio — monta alertas (só parcial/divergente), dedup, chunk
codeNode('preparar envio', [50, 0], HELPERS +
`function ativos(mapa){ return (mapa || []).filter(m => (m.ativo == null || m.ativo === 'S') && m.webhook_url); }
function analistaDe(mapa, nome){
  const r = ativos(mapa).find(m => m.papel === 'analista' && norm(m.nome_normalizado) === norm(nome));
  return r ? { papel: 'analista', destinatarioNome: r.nome_normalizado, webhook_url: r.webhook_url } : null;
}
function supervisoresDe(mapa, equipe){
  return ativos(mapa).filter(m => m.papel === 'supervisor' && norm(m.equipe) === norm(equipe))
    .map(m => ({ papel: 'supervisor', destinatarioNome: m.nome_normalizado, webhook_url: m.webhook_url }));
}
function montarAlertas(avaliacoes, mapa){
  const saida = [];
  for (const t of (avaliacoes || [])) {
    const v = norm(t.veredito);
    if (v !== 'parcial' && v !== 'divergente') continue;
    const dataRef = String(t.data_ref || '').slice(0, 10);
    if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(dataRef)) continue;
    const analista = String(t.analista == null ? '' : t.analista).trim();
    const content = [
      '📚 Conformidade com a KB — Ticket #' + t.ticket_id,
      '👤 Responsável: ' + (analista || 'não informado') + '   🏢 Equipe: ' + String(t.equipe == null ? '' : t.equipe).trim(),
      '🔎 Veredito: ' + v.toUpperCase(),
      '📄 Artigo de referência: ' + (t.artigo_titulo || 'n/d') + (t.artigo_id ? ' (#' + t.artigo_id + ')' : ''),
      '📝 O que divergiu: ' + (String(t.justificativa || '').trim() || 'não informado')
    ].join('\\n');
    const destinos = [];
    const ana = analistaDe(mapa, analista);
    if (ana) destinos.push(ana);
    for (const s of supervisoresDe(mapa, t.equipe)) destinos.push(s);
    const vistosWebhook = new Set();
    for (const d of destinos) {
      if (vistosWebhook.has(d.webhook_url)) continue; vistosWebhook.add(d.webhook_url);
      const destinatario = String(t.ticket_id) + '::' + d.papel + '::' + d.destinatarioNome;
      saida.push({ tipo: 'kb_divergencia', destinatario, data_ref: dataRef, webhook_url: d.webhook_url, content });
    }
  }
  return saida;
}
function keyOf(data_ref, tipo, destinatario){ return String(data_ref == null ? '' : data_ref).slice(0,10) + '|' + tipo + '|' + destinatario; }
function filtrarPendentes(entrada, jaEnviados){
  const visto = new Set((jaEnviados || []).map(r => keyOf(r.data_ref, r.tipo, r.destinatario)));
  return (entrada || []).filter(m => !visto.has(keyOf(m.data_ref, m.tipo, m.destinatario)));
}
// ---fim helpers---
` + MYSQL +
`function q(sql, params){ return new Promise((resolve, reject) => connection.query(sql, params, (e, r) => e ? reject(e) : resolve(r))); }
const avaliacoes = $('registrar avaliacao').all().map(i => i.json);
const mapa = await q("SELECT nome_normalizado, equipe, papel, webhook_url, ativo FROM colaborador_discord WHERE ativo = 'S'", []);
const alertas = montarAlertas(avaliacoes, mapa);
if (!alertas.length) { connection.end(); return []; }
const jaEnviados = await q("SELECT DATE_FORMAT(data_ref, '%Y-%m-%d') AS data_ref, tipo, destinatario FROM discord_envios WHERE tipo = 'kb_divergencia'", []);
connection.end();
const pendentes = filtrarPendentes(alertas, jaEnviados);
const saida = [];
for (const m of pendentes) {
  const partes = chunk2000(m.content);
  partes.forEach((p, idx) => saida.push({ json: { tipo: m.tipo, destinatario: m.destinatario, data_ref: m.data_ref, webhook_url: m.webhook_url, content: p, parte: idx + 1, total_partes: partes.length } }));
}
return saida;`);

// POST Discord (idêntico ao B3)
add({
  parameters: {
    method: 'POST', url: '={{ $json.webhook_url }}',
    sendBody: true, specifyBody: 'json',
    jsonBody: '={{ JSON.stringify({ content: $json.content }) }}',
    options: { batching: { batch: { batchSize: 1, batchInterval: 1200 } }, response: { response: { fullResponse: true } } }
  },
  type: 'n8n-nodes-base.httpRequest', typeVersion: 4.4, position: [270, 0],
  id: 'kbav-post', name: 'POST Discord', retryOnFail: true, waitBetweenTries: 3000, onError: 'continueRegularOutput'
});

// registrar envio — INSERT IGNORE só dos grupos 2xx (idêntico ao B3)
codeNode('registrar envio', [490, 0],
`function decidirRegistros(posts, fontesAll){
  const grupos = {};
  for (let i = 0; i < posts.length; i++) {
    const resp = (posts[i] && posts[i].json) || {};
    const sc = resp.statusCode;
    const ok = (typeof sc === 'number') ? (sc >= 200 && sc < 300) : false;
    const src = ((fontesAll[i] || {}).json) || {};
    if (!src.tipo || !src.destinatario || !src.data_ref) continue;
    const k = src.data_ref + '|' + src.tipo + '|' + src.destinatario;
    if (!grupos[k]) grupos[k] = { data_ref: src.data_ref, tipo: src.tipo, destinatario: src.destinatario, todasOk: true };
    if (!ok) grupos[k].todasOk = false;
  }
  return Object.values(grupos).filter(g => g.todasOk).map(g => ({ data_ref: g.data_ref, tipo: g.tipo, destinatario: g.destinatario }));
}
// ---fim helpers---
` + MYSQL +
`const posts = $input.all();
const fontesAll = $('preparar envio').all();
const registros = decidirRegistros(posts, fontesAll);
for (const r of registros) {
  await new Promise((resolve, reject) => connection.query(
    "INSERT IGNORE INTO discord_envios (data_ref, tipo, destinatario, enviado_em) VALUES (?, ?, ?, NOW())",
    [r.data_ref, r.tipo, r.destinatario], (e, x) => e ? reject(e) : resolve(x)));
}
connection.end();
return $input.all();`);
```

- [ ] **Step 2: Inserir checagens no validador**

```javascript
// Task 5 — preparar envio + POST + registrar envio
const pe = byName['preparar envio'];
const post = byName['POST Discord'];
const re = byName['registrar envio'];
check('preparar envio existe (Code)', !!pe && pe.type === 'n8n-nodes-base.code');
check('preparar envio consulta discord_envios (kb_divergencia)', pe && pe.parameters.jsCode.includes('discord_envios') && pe.parameters.jsCode.includes("tipo = 'kb_divergencia'"));
check('preparar envio trunca 2000 (chunk2000)', pe && pe.parameters.jsCode.includes('chunk2000'));
check('POST Discord é httpRequest p/ webhook_url', post && post.type === 'n8n-nodes-base.httpRequest' && JSON.stringify(post.parameters).includes('webhook_url'));
check('POST Discord continua em erro + retry + fullResponse', post && post.onError === 'continueRegularOutput' && post.retryOnFail === true && JSON.stringify(post.parameters.options).includes('fullResponse'));
check('registrar envio INSERT IGNORE em discord_envios', re && re.parameters.jsCode.includes('INSERT IGNORE') && re.parameters.jsCode.includes('discord_envios'));
if (pe) {
  const helpers = pe.parameters.jsCode.split('// ---fim helpers---')[0];
  const montar = new Function(helpers + '\n;return montarAlertas(arguments[0], arguments[1]);');
  const mapa = [
    { nome_normalizado: 'ana', papel: 'analista', equipe: 'Fiscal', webhook_url: 'http://w/ana', ativo: 'S' },
    { nome_normalizado: 'sup', papel: 'supervisor', equipe: 'Fiscal', webhook_url: 'http://w/sup', ativo: 'S' }
  ];
  const base = { ticket_id: 100, analista: 'ana', equipe: 'Fiscal', data_ref: '2026-07-01', artigo_id: 5, artigo_titulo: 'T5', justificativa: 'faltou passo' };
  const rConf = montar([Object.assign({}, base, { veredito: 'conforme' })], mapa);
  check('montarAlertas: conforme NÃO alerta', rConf.length === 0);
  const rDiv = montar([Object.assign({}, base, { veredito: 'divergente' })], mapa);
  check('montarAlertas: divergente alerta analista+supervisor', rDiv.length === 2 && rDiv.some(x => x.destinatario === '100::analista::ana') && rDiv.some(x => x.destinatario === '100::supervisor::sup'));
  check('montarAlertas: tipo kb_divergencia + conteúdo', rDiv[0].tipo === 'kb_divergencia' && rDiv[0].content.includes('Ticket #100') && rDiv[0].content.includes('DIVERGENTE') && rDiv[0].content.includes('T5'));
  const rPar = montar([Object.assign({}, base, { veredito: 'parcial' })], mapa);
  check('montarAlertas: parcial também alerta', rPar.length === 2);
  const filtrar = new Function(helpers + '\n;return filtrarPendentes(arguments[0], arguments[1]);');
  const ent = [ { data_ref: '2026-07-01', tipo: 'kb_divergencia', destinatario: '100::analista::ana' } ];
  check('filtrarPendentes: já enviado => pulado', filtrar(ent, [{ data_ref: '2026-07-01', tipo: 'kb_divergencia', destinatario: '100::analista::ana' }]).length === 0);
  check('filtrarPendentes: novo => mantém', filtrar(ent, []).length === 1);
}
if (re) {
  const regHelpers = re.parameters.jsCode.split('// ---fim helpers---')[0];
  const decidir = new Function(regHelpers + '\n;return decidirRegistros(arguments[0], arguments[1]);');
  const fontes = [ { json: { tipo: 'kb_divergencia', destinatario: '100::analista::ana', data_ref: '2026-07-01' } } ];
  check('decidirRegistros: 2xx registra', decidir([{ json: { statusCode: 204 } }], fontes).length === 1);
  check('decidirRegistros: 5xx não registra', decidir([{ json: { statusCode: 500 } }], fontes).length === 0);
}
```

- [ ] **Step 3: Rodar build + validate**

Run: `node scripts/build-kb-avaliacao.js && node scripts/validate-kb-avaliacao.js`
Expected: `nós: 11` e `TODAS as verificações passaram`.

- [ ] **Step 4: Commit**

```bash
git add scripts/build-kb-avaliacao.js scripts/validate-kb-avaliacao.js "projeto/Supervisor IA - KB Avaliacao.json"
git commit -m "feat(b4b): alerta de divergencia KB (preparar envio + POST + registrar)"
```

---

### Task 6: Conexões e validação final

**Files:**
- Modify: `scripts/build-kb-avaliacao.js`
- Modify: `scripts/validate-kb-avaliacao.js`

- [ ] **Step 1: Substituir o bloco de conexões parcial da Task 1 pelo completo**

```javascript
// conexões
connect('Start', 'carregar pool');
connect('carregar pool', 'embeddar atendimento');
connect('embeddar atendimento', 'portao + amostra');
connect('portao + amostra', 'buscar mensagens');
connect('buscar mensagens', 'montar fala');
connect('montar fala', 'juiz IA');
connect('OpenAI Chat', 'juiz IA', { type: 'ai_languageModel' });
connect('juiz IA', 'registrar avaliacao');
connect('registrar avaliacao', 'preparar envio');
connect('preparar envio', 'POST Discord');
connect('POST Discord', 'registrar envio');
```

- [ ] **Step 2: Inserir checagens de conexão no validador**

```javascript
// Task 6 — conexões
const C = out.connections;
function liga(de, para, idx) { const s = C[de] && C[de].main && C[de].main[idx || 0]; return Array.isArray(s) && s.some(x => x.node === para); }
function ligaAI(de, para) { const s = C[de] && C[de].ai_languageModel && C[de].ai_languageModel[0]; return Array.isArray(s) && s.some(x => x.node === para); }
check('Start -> carregar pool', liga('Start', 'carregar pool'));
check('carregar pool -> embeddar atendimento', liga('carregar pool', 'embeddar atendimento'));
check('embeddar atendimento -> portao + amostra', liga('embeddar atendimento', 'portao + amostra'));
check('portao + amostra -> buscar mensagens', liga('portao + amostra', 'buscar mensagens'));
check('buscar mensagens -> montar fala', liga('buscar mensagens', 'montar fala'));
check('montar fala -> juiz IA', liga('montar fala', 'juiz IA'));
check('OpenAI Chat -> juiz IA (ai)', ligaAI('OpenAI Chat', 'juiz IA'));
check('juiz IA -> registrar avaliacao', liga('juiz IA', 'registrar avaliacao'));
check('registrar avaliacao -> preparar envio', liga('registrar avaliacao', 'preparar envio'));
check('preparar envio -> POST Discord', liga('preparar envio', 'POST Discord'));
check('POST Discord -> registrar envio', liga('POST Discord', 'registrar envio'));
check('todos destinos existem', (() => { const nomes = new Set(out.nodes.map(n => n.name)); for (const de of Object.keys(C)) for (const t of Object.keys(C[de])) for (const g of C[de][t]) for (const c of (g||[])) if (!nomes.has(c.node)) return false; return true; })());
```

- [ ] **Step 3: Rodar build + validate**

Run: `node scripts/build-kb-avaliacao.js && node scripts/validate-kb-avaliacao.js`
Expected: `nós: 11`, `TODAS as verificações passaram`, zero `FAIL`.

- [ ] **Step 4: Commit**

```bash
git add scripts/build-kb-avaliacao.js scripts/validate-kb-avaliacao.js "projeto/Supervisor IA - KB Avaliacao.json"
git commit -m "feat(b4b): conexoes do fluxo KB Avaliacao + validacao final verde"
```

---

## Notas de teste manual (usuário)

- Criar a tabela: rodar `sql/ticket_kb_avaliacao.sql`. Garantir que o **B4a já populou `kb_artigos`**.
- Importar `projeto/Supervisor IA - KB Avaliacao.json`; conferir credencial OpenAI, token Movidesk e conexão MySQL.
- Calibrar `TAU` (default 0.35) no nó `portao + amostra` observando os primeiros vereditos (`SELECT * FROM ticket_kb_avaliacao ORDER BY avaliado_em DESC`).
- Rodar **Execute Workflow**; conferir gravações e, para parcial/divergente, os cards no Discord ao analista + supervisor. Reexecutar não duplica (dedup em `discord_envios`; upsert por `ticket_id`).
