# Bloco B4a — Sincronização da KB Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Gerar um workflow n8n importável (`Supervisor IA - KB Sync.json`) que, semanalmente, lê os artigos da base de conhecimento do Movidesk via API, converte o HTML em texto, gera um embedding por artigo (OpenAI) e faz upsert em `kb_artigos` — a tabela que o B4b consome.

**Architecture:** Par gerador+validador em JS puro, mesmo padrão de B1/B2/B3. As chamadas HTTP (Movidesk e OpenAI) ficam em nós HTTP Request; a lógica pura (HTML→texto, montagem da linha) em nós Code testados por fixtures. O throttle de 10 req/min do Movidesk é feito por batching no nó HTTP. Sincronização completa a cada execução (upsert idempotente por `id`).

**Tech Stack:** Node.js (scripts), n8n (scheduleTrigger, HTTP Request v4.4, Code v2 com lib `mysql`), API Movidesk (`/public/v1/kb/article`, `/public/v1/article/{id}/kb`), OpenAI Embeddings (`text-embedding-3-small`), MySQL.

---

## File Structure

- **Create:** `sql/kb_artigos.sql` — DDL da tabela de artigos + embeddings.
- **Create:** `scripts/build-kb-sync.js` — gerador do workflow.
- **Create:** `scripts/validate-kb-sync.js` — validador (estrutura + compilação + fixtures).
- **Generate:** `projeto/Supervisor IA - KB Sync.json`.

Nós do workflow: `Start` → `listar artigos` (HTTP) → `split artigos` (Code) → `buscar conteudo` (HTTP, throttle) → `extrair texto` (Code, `htmlToText`) → `gerar embedding` (HTTP OpenAI) → `upsert kb_artigos` (Code + mysql).

Constantes reaproveitadas de `scripts/build-alertas.js` (abra e copie verbatim): a string `MYSQL`, e as funções infra `add`/`codeNode`/`connect` (troque o prefixo de id de `alerta-` para `kbsync-`).

Segredos herdados (mesmos dos outros fluxos): token Movidesk `12ecd294-f299-4e66-8639-21964f47eb68`; credencial OpenAI id `2Vtd23TybQm9YpmU` nome `OpenAI account`.

---

### Task 0: Tabela `kb_artigos`

**Files:**
- Create: `sql/kb_artigos.sql`

- [ ] **Step 1: Criar o DDL**

```sql
CREATE TABLE IF NOT EXISTS kb_artigos (
  id INT PRIMARY KEY,
  titulo VARCHAR(300),
  categorias VARCHAR(300),
  conteudo_texto MEDIUMTEXT,
  embedding JSON,
  updated_movidesk DATETIME NULL,
  atualizado_em DATETIME
);
```

- [ ] **Step 2: Commit**

```bash
git add sql/kb_artigos.sql
git commit -m "feat(b4a): DDL tabela kb_artigos"
```

---

### Task 1: Scaffold + Start + listagem de artigos

**Files:**
- Create: `scripts/build-kb-sync.js`
- Create: `scripts/validate-kb-sync.js`

- [ ] **Step 1: Criar `scripts/build-kb-sync.js`**

```javascript
const fs = require('fs');
const path = require('path');
const OUT = path.join(__dirname, '..', 'projeto', 'Supervisor IA - KB Sync.json');

const MOVIDESK_TOKEN = '12ecd294-f299-4e66-8639-21964f47eb68';
const MYSQL = "const mysql = require('mysql');\nconst connection = mysql.createConnection({ host: '127.0.0.1', user: 'n8n', password: 'senha123', database: 'movidesk', port: 3306 });\n\n";

const HELPERS = `
function htmlToText(html){
  let s = String(html == null ? '' : html);
  s = s.replace(/<\\s*(br|\\/p|\\/div|\\/li|\\/tr|\\/h[1-6])\\s*>/gi, '\\n');
  s = s.replace(/<[^>]+>/g, ' ');
  s = s.replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;/gi, "'");
  s = s.replace(/[ \\t]+/g, ' ').replace(/\\n{3,}/g, '\\n\\n').replace(/^\\s+|\\s+$/g, '');
  return s;
}
`;

const nodes = [];
const connections = {};
function add(n) { nodes.push(n); return n; }
function codeNode(name, pos, jsCode, extra) {
  return add({ parameters: Object.assign({ jsCode }, extra || {}), type: 'n8n-nodes-base.code', typeVersion: 2, position: pos, id: 'kbsync-' + name.replace(/\W+/g, '-').toLowerCase(), name });
}
function connect(from, to, opts) {
  opts = opts || {}; const type = opts.type || 'main'; const outIdx = opts.outIndex || 0;
  connections[from] = connections[from] || {};
  connections[from][type] = connections[from][type] || [];
  while (connections[from][type].length <= outIdx) connections[from][type].push([]);
  connections[from][type][outIdx].push({ node: to, type, index: opts.inIndex || 0 });
}

// Start — semanal, domingo 03:00
add({
  parameters: { rule: { interval: [{ field: 'weeks', triggerAtDay: [0], triggerAtHour: 3 }] } },
  type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.3, position: [-1400, 0],
  id: 'kbsync-start', name: 'Start'
});

// listar artigos — 1 chamada (pageSize alto); se a KB passar de 1000, adicionar paginação
add({
  parameters: {
    method: 'GET', url: 'https://api.movidesk.com/public/v1/kb/article',
    sendQuery: true,
    queryParameters: { parameters: [
      { name: 'token', value: MOVIDESK_TOKEN },
      { name: 'status', value: '1' },
      { name: 'pageSize', value: '1000' },
      { name: 'page', value: '0' }
    ] },
    options: {}
  },
  type: 'n8n-nodes-base.httpRequest', typeVersion: 4.4, position: [-1200, 0],
  id: 'kbsync-listar', name: 'listar artigos', retryOnFail: true, waitBetweenTries: 6000, onError: 'continueRegularOutput'
});

// split artigos — body (array) => 1 item por artigo (id, titulo, categorias, updated)
codeNode('split artigos', [-1000, 0],
`function normalizarArtigos(resp){
  let arr = resp;
  if (arr && !Array.isArray(arr) && Array.isArray(arr.body)) arr = arr.body;
  if (!Array.isArray(arr)) return [];
  return arr.filter(a => a && a.id != null).map(a => ({
    id: a.id,
    titulo: String(a.title == null ? '' : a.title),
    categorias: Array.isArray(a.categories) ? a.categories.join(', ') : String(a.categories == null ? '' : a.categories),
    updated_movidesk: a.updatedDate || a.createdDate || null
  }));
}
// ---fim helpers---
const entrada = $input.all().map(i => i.json);
const arr = (entrada.length === 1 && Array.isArray(entrada[0])) ? entrada[0] : entrada;
return normalizarArtigos(arr).map(a => ({ json: a }));`);

// (demais nós nas próximas tasks)

// conexões (completadas na Task 4)
connect('Start', 'listar artigos');
connect('listar artigos', 'split artigos');

const wf = {
  name: 'Supervisor IA - KB Sync',
  nodes, connections, pinData: {}, active: false,
  settings: { executionOrder: 'v1' }, meta: { templateCredsSetupCompleted: true }, tags: []
};
fs.writeFileSync(OUT, JSON.stringify(wf, null, 2), 'utf8');
console.log('gerado:', OUT, '| nós:', nodes.length);
```

- [ ] **Step 2: Criar `scripts/validate-kb-sync.js`**

```javascript
const fs = require('fs');
const path = require('path');
const OUT = path.join(__dirname, '..', 'projeto', 'Supervisor IA - KB Sync.json');

const fails = [];
function check(desc, cond) { if (cond) console.log('  ok  -', desc); else { console.log('FAIL  -', desc); fails.push(desc); } }

if (!fs.existsSync(OUT)) { console.log('FAIL  - saída não existe:', OUT); process.exit(1); }
const out = JSON.parse(fs.readFileSync(OUT, 'utf8'));
const byName = {}; for (const n of out.nodes) byName[n.name] = n;

check('JSON com nodes/connections', Array.isArray(out.nodes) && typeof out.connections === 'object');
check('workflow inativo', out.active === false);
check('Start é scheduleTrigger semanal domingo 03:00', byName['Start']
  && byName['Start'].type === 'n8n-nodes-base.scheduleTrigger'
  && JSON.stringify(byName['Start'].parameters).includes('"weeks"')
  && JSON.stringify(byName['Start'].parameters).includes('"triggerAtDay":[0]')
  && JSON.stringify(byName['Start'].parameters).includes('"triggerAtHour":3'));

const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
for (const n of out.nodes.filter(x => x.type === 'n8n-nodes-base.code')) {
  let ok = true, msg = '';
  try { new AsyncFunction('items','$','$input','$json','$items','require', n.parameters.jsCode); }
  catch (e) { ok = false; msg = e.message; }
  check('compila: ' + n.name + (ok ? '' : ' :: ' + msg), ok);
}

// Task 1 — listar + split
const lst = byName['listar artigos'];
check('listar artigos: HTTP GET /public/v1/kb/article', lst && lst.type === 'n8n-nodes-base.httpRequest' && JSON.stringify(lst.parameters).includes('/public/v1/kb/article'));
check('listar artigos: token + status=1', lst && JSON.stringify(lst.parameters).includes('12ecd294-f299-4e66-8639-21964f47eb68') && JSON.stringify(lst.parameters).includes('"status"'));
const sp = byName['split artigos'];
check('split artigos existe (Code)', !!sp && sp.type === 'n8n-nodes-base.code');
if (sp) {
  const helpers = sp.parameters.jsCode.split('// ---fim helpers---')[0];
  const norm = new Function(helpers + '\n;return normalizarArtigos(arguments[0]);');
  const r = norm([ { id: 5, title: 'Config TEF', categories: ['Suporte','TEF'], updatedDate: '2026-06-01T10:00:00Z' }, { id: null, title: 'x' }, { foo: 1 } ]);
  check('normalizarArtigos: descarta sem id', r.length === 1 && r[0].id === 5);
  check('normalizarArtigos: junta categorias', r[0].categorias === 'Suporte, TEF');
  check('normalizarArtigos: mapeia titulo/updated', r[0].titulo === 'Config TEF' && r[0].updated_movidesk === '2026-06-01T10:00:00Z');
  check('normalizarArtigos: resp não-array => []', norm({ foo: 1 }).length === 0);
}

if (fails.length) { console.log('\n' + fails.length + ' falha(s)'); process.exit(1); }
console.log('\nTODAS as verificações passaram');
```

- [ ] **Step 3: Rodar build + validate**

Run: `node scripts/build-kb-sync.js && node scripts/validate-kb-sync.js`
Expected: `nós: 3` e `TODAS as verificações passaram`.

- [ ] **Step 4: Commit**

```bash
git add scripts/build-kb-sync.js scripts/validate-kb-sync.js "projeto/Supervisor IA - KB Sync.json"
git commit -m "feat(b4a): scaffold KB Sync + Start semanal + listagem/split de artigos"
```

---

### Task 2: Buscar conteúdo + extrair texto (HTML→texto)

**Files:**
- Modify: `scripts/build-kb-sync.js`
- Modify: `scripts/validate-kb-sync.js`

- [ ] **Step 1: Inserir os nós no build (após `split artigos`, antes do bloco de conexões)**

```javascript
// buscar conteudo — 1 chamada por artigo, throttle 10/min (batchInterval 6s)
add({
  parameters: {
    method: 'GET', url: '=https://api.movidesk.com/public/v1/article/{{ $json.id }}/kb',
    sendQuery: true,
    queryParameters: { parameters: [ { name: 'token', value: MOVIDESK_TOKEN } ] },
    options: { batching: { batch: { batchSize: 1, batchInterval: 6000 } } }
  },
  type: 'n8n-nodes-base.httpRequest', typeVersion: 4.4, position: [-800, 0],
  id: 'kbsync-conteudo', name: 'buscar conteudo', retryOnFail: true, waitBetweenTries: 6000, onError: 'continueRegularOutput'
});

// extrair texto — htmlToText + monta o texto para embedding, carregando os metadados do artigo
codeNode('extrair texto', [-600, 0], HELPERS +
`// ---fim helpers---
const arts = $('split artigos').all().map(i => i.json);
const respostas = $input.all().map(i => i.json);
const saida = [];
for (let i = 0; i < respostas.length; i++) {
  const art = arts[i] || {};
  const r = respostas[i] || {};
  const html = (r && (r.contentHtml != null ? r.contentHtml : (r.body && r.body.contentHtml))) || '';
  const texto = htmlToText(html);
  if (!texto) continue; // artigo sem conteúdo utilizável
  saida.push({ json: {
    id: art.id, titulo: art.titulo, categorias: art.categorias, updated_movidesk: art.updated_movidesk,
    conteudo_texto: texto,
    embed_input: (String(art.titulo || '') + '\\n' + texto).slice(0, 8000)
  } });
}
return saida;`);
```

- [ ] **Step 2: Inserir checagens no validador (antes do bloco final)**

```javascript
// Task 2 — buscar conteudo + extrair texto
const cont = byName['buscar conteudo'];
check('buscar conteudo: HTTP GET /article/{id}/kb', cont && cont.type === 'n8n-nodes-base.httpRequest' && JSON.stringify(cont.parameters).includes('/public/v1/article/') && JSON.stringify(cont.parameters).includes('/kb'));
check('buscar conteudo: throttle 6s (10/min)', cont && JSON.stringify(cont.parameters).includes('"batchInterval":6000'));
const ext = byName['extrair texto'];
check('extrair texto existe (Code)', !!ext && ext.type === 'n8n-nodes-base.code');
if (ext) {
  const helpers = ext.parameters.jsCode.split('// ---fim helpers---')[0];
  const h2t = new Function(helpers + '\n;return htmlToText(arguments[0]);');
  check('htmlToText: remove tags', h2t('<p>Olá <b>mundo</b></p>').indexOf('<') === -1);
  check('htmlToText: <br> e </p> viram quebra de linha', h2t('a<br>b</p>c').indexOf('\n') !== -1);
  check('htmlToText: decodifica entidades', h2t('a&nbsp;&amp;&lt;b&gt;') === 'a &<b>');
  check('htmlToText: colapsa espaços e apara', h2t('  <div>x    y</div>  ') === 'x y');
  check('htmlToText: null => ""', h2t(null) === '');
}
```

- [ ] **Step 3: Rodar build + validate**

Run: `node scripts/build-kb-sync.js && node scripts/validate-kb-sync.js`
Expected: `nós: 5` e `TODAS as verificações passaram`.

- [ ] **Step 4: Commit**

```bash
git add scripts/build-kb-sync.js scripts/validate-kb-sync.js "projeto/Supervisor IA - KB Sync.json"
git commit -m "feat(b4a): buscar conteudo (throttle) + extrair texto (htmlToText)"
```

---

### Task 3: Gerar embedding + upsert `kb_artigos`

**Files:**
- Modify: `scripts/build-kb-sync.js`
- Modify: `scripts/validate-kb-sync.js`

- [ ] **Step 1: Inserir os nós no build (após `extrair texto`)**

```javascript
// gerar embedding — OpenAI embeddings via HTTP (credencial predefinida openAiApi)
add({
  parameters: {
    method: 'POST', url: 'https://api.openai.com/v1/embeddings',
    authentication: 'predefinedCredentialType', nodeCredentialType: 'openAiApi',
    sendBody: true, specifyBody: 'json',
    jsonBody: '={{ JSON.stringify({ model: "text-embedding-3-small", input: $json.embed_input }) }}',
    options: {}
  },
  type: 'n8n-nodes-base.httpRequest', typeVersion: 4.4, position: [-400, 0],
  id: 'kbsync-embedding', name: 'gerar embedding', retryOnFail: true, waitBetweenTries: 3000, onError: 'continueRegularOutput',
  credentials: { openAiApi: { id: '2Vtd23TybQm9YpmU', name: 'OpenAI account' } }
});

// upsert kb_artigos — monta linha (artigo + vetor) e faz INSERT ... ON DUPLICATE KEY UPDATE
codeNode('upsert kb_artigos', [-200, 0],
`function extrairVetor(resp){
  const d = resp && (resp.data || (resp.body && resp.body.data));
  if (Array.isArray(d) && d[0] && Array.isArray(d[0].embedding)) return d[0].embedding;
  return null;
}
function montarLinha(art, vetor){
  return {
    id: art.id,
    titulo: String(art.titulo == null ? '' : art.titulo).slice(0, 300),
    categorias: String(art.categorias == null ? '' : art.categorias).slice(0, 300),
    conteudo_texto: String(art.conteudo_texto == null ? '' : art.conteudo_texto),
    embedding: vetor ? JSON.stringify(vetor) : null,
    updated_movidesk: art.updated_movidesk || null
  };
}
// ---fim helpers---
` + MYSQL +
`const arts = $('extrair texto').all().map(i => i.json);
const embs = $input.all().map(i => i.json);
function toMysqlDt(v){ if (!v) return null; const s = String(v).replace('T', ' ').replace(/\\.\\d+Z?$/, '').replace('Z', ''); return s.slice(0, 19); }
function q(sql, params){ return new Promise((resolve, reject) => connection.query(sql, params, (e, r) => e ? reject(e) : resolve(r))); }
let gravados = 0;
for (let i = 0; i < arts.length; i++) {
  const vetor = extrairVetor(embs[i]);
  if (!vetor) continue; // sem embedding => não grava
  const l = montarLinha(arts[i], vetor);
  await q(
    \`INSERT INTO kb_artigos (id, titulo, categorias, conteudo_texto, embedding, updated_movidesk, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?, NOW())
     ON DUPLICATE KEY UPDATE titulo=VALUES(titulo), categorias=VALUES(categorias), conteudo_texto=VALUES(conteudo_texto), embedding=VALUES(embedding), updated_movidesk=VALUES(updated_movidesk), atualizado_em=NOW()\`,
    [l.id, l.titulo, l.categorias, l.conteudo_texto, l.embedding, toMysqlDt(l.updated_movidesk)]
  );
  gravados++;
}
connection.end();
return [{ json: { gravados } }];`);
```

- [ ] **Step 2: Inserir checagens no validador**

```javascript
// Task 3 — embedding + upsert
const emb = byName['gerar embedding'];
check('gerar embedding: POST OpenAI embeddings', emb && emb.type === 'n8n-nodes-base.httpRequest' && JSON.stringify(emb.parameters).includes('/v1/embeddings') && JSON.stringify(emb.parameters).includes('text-embedding-3-small'));
check('gerar embedding: usa credencial openAiApi', emb && emb.credentials && emb.credentials.openAiApi && emb.credentials.openAiApi.id === '2Vtd23TybQm9YpmU');
const up = byName['upsert kb_artigos'];
check('upsert kb_artigos existe (Code)', !!up && up.type === 'n8n-nodes-base.code');
check('upsert usa INSERT ... ON DUPLICATE KEY UPDATE', up && up.parameters.jsCode.includes('ON DUPLICATE KEY UPDATE') && up.parameters.jsCode.includes('kb_artigos'));
if (up) {
  const helpers = up.parameters.jsCode.split('// ---fim helpers---')[0];
  const vec = new Function(helpers + '\n;return extrairVetor(arguments[0]);');
  check('extrairVetor: pega data[0].embedding', JSON.stringify(vec({ data: [{ embedding: [0.1, 0.2] }] })) === JSON.stringify([0.1, 0.2]));
  check('extrairVetor: resposta ruim => null', vec({ foo: 1 }) === null);
  const linha = new Function(helpers + '\n;return montarLinha(arguments[0], arguments[1]);');
  const l = linha({ id: 7, titulo: 'T', categorias: 'C', conteudo_texto: 'texto', updated_movidesk: '2026-06-01T10:00:00Z' }, [0.1, 0.2]);
  check('montarLinha: serializa embedding em JSON', l.embedding === JSON.stringify([0.1, 0.2]));
  check('montarLinha: campos do artigo preservados', l.id === 7 && l.titulo === 'T' && l.conteudo_texto === 'texto');
  check('montarLinha: sem vetor => embedding null', linha({ id: 7 }, null).embedding === null);
}
```

- [ ] **Step 3: Rodar build + validate**

Run: `node scripts/build-kb-sync.js && node scripts/validate-kb-sync.js`
Expected: `nós: 7` e `TODAS as verificações passaram`.

- [ ] **Step 4: Commit**

```bash
git add scripts/build-kb-sync.js scripts/validate-kb-sync.js "projeto/Supervisor IA - KB Sync.json"
git commit -m "feat(b4a): gerar embedding (OpenAI) + upsert kb_artigos"
```

---

### Task 4: Conexões e validação final

**Files:**
- Modify: `scripts/build-kb-sync.js`
- Modify: `scripts/validate-kb-sync.js`

- [ ] **Step 1: Substituir o bloco de conexões parcial da Task 1 pelo completo**

```javascript
// conexões
connect('Start', 'listar artigos');
connect('listar artigos', 'split artigos');
connect('split artigos', 'buscar conteudo');
connect('buscar conteudo', 'extrair texto');
connect('extrair texto', 'gerar embedding');
connect('gerar embedding', 'upsert kb_artigos');
```

- [ ] **Step 2: Inserir checagens de conexão no validador**

```javascript
// Task 4 — conexões
const C = out.connections;
function liga(de, para, idx) { const s = C[de] && C[de].main && C[de].main[idx || 0]; return Array.isArray(s) && s.some(x => x.node === para); }
check('Start -> listar artigos', liga('Start', 'listar artigos'));
check('listar artigos -> split artigos', liga('listar artigos', 'split artigos'));
check('split artigos -> buscar conteudo', liga('split artigos', 'buscar conteudo'));
check('buscar conteudo -> extrair texto', liga('buscar conteudo', 'extrair texto'));
check('extrair texto -> gerar embedding', liga('extrair texto', 'gerar embedding'));
check('gerar embedding -> upsert kb_artigos', liga('gerar embedding', 'upsert kb_artigos'));
check('todos destinos existem', (() => { const nomes = new Set(out.nodes.map(n => n.name)); for (const de of Object.keys(C)) for (const t of Object.keys(C[de])) for (const g of C[de][t]) for (const c of (g||[])) if (!nomes.has(c.node)) return false; return true; })());
```

- [ ] **Step 3: Rodar build + validate**

Run: `node scripts/build-kb-sync.js && node scripts/validate-kb-sync.js`
Expected: `nós: 7`, `TODAS as verificações passaram`, zero `FAIL`.

- [ ] **Step 4: Commit**

```bash
git add scripts/build-kb-sync.js scripts/validate-kb-sync.js "projeto/Supervisor IA - KB Sync.json"
git commit -m "feat(b4a): conexoes do fluxo KB Sync + validacao final verde"
```

---

## Notas de teste manual (usuário)

- Criar a tabela: rodar `sql/kb_artigos.sql`.
- Importar `projeto/Supervisor IA - KB Sync.json`; conferir credencial OpenAI e conexão MySQL.
- Rodar **Execute Workflow**; o nó `upsert kb_artigos` retorna `{ gravados: N }`.
- Conferir `SELECT COUNT(*) FROM kb_artigos` e amostrar uma linha (embedding é um array JSON).
- Se a KB tiver mais de 1000 artigos, adicionar paginação no nó `listar artigos` (incrementar `page`).
- Reexecução não duplica (upsert por `id`).
