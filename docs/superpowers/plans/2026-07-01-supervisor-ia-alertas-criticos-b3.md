# Bloco B3 — Alertas Críticos (Discord) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Gerar um workflow n8n importável (`Supervisor IA - Alertas Criticos.json`) que, a cada 30 min, lê `ticket_analise_ia`, seleciona tickets críticos resolvidos após uma data de corte, e alerta no Discord o responsável e o supervisor — com dedup por ticket/canal.

**Architecture:** Par gerador+validador em JS puro, no mesmo padrão do B1/B2. `build-alertas.js` emite o JSON deterministicamente; `validate-alertas.js` compila todos os Code nodes via AsyncFunction (pega SyntaxError) e executa as funções puras (`montarAlertas`, `decidirRegistros`, `keyOf`, `chunk2000`) contra fixtures. Toda a lógica de decisão é determinística; não há nó de IA.

**Tech Stack:** Node.js (scripts), n8n (scheduleTrigger, Code nodes com lib `mysql`, HTTP Request), MySQL (`ticket_analise_ia`, `colaborador_discord`, `discord_envios`), Discord webhooks.

---

## File Structure

- **Create:** `scripts/build-alertas.js` — gerador do workflow (todos os nós).
- **Create:** `scripts/validate-alertas.js` — validador (estrutura + compilação + fixtures).
- **Generate:** `projeto/Supervisor IA - Alertas Criticos.json` — saída do build (não editar à mão).

Nós do workflow (esquerda→direita):
`Start` → `carregar candidatos` → `montar alertas` → `preparar envio` → `POST Discord` → `registrar envio`.

Convenções herdadas do B2 (reusar VERBATIM):
- `MYSQL` — string que cria a conexão mysql.
- `HELPERS` — `norm`, `num`, `chunk2000`.
- Marcador `// ---fim helpers---` separa funções puras (testáveis) do código que usa `$`/`connection`.
- `add`/`codeNode`/`connect` — infra de montagem.

---

### Task 1: Scaffold do gerador e validador (Start + infra)

**Files:**
- Create: `scripts/build-alertas.js`
- Create: `scripts/validate-alertas.js`

- [ ] **Step 1: Criar `scripts/build-alertas.js` com infra, HELPERS, Start e escrita do arquivo**

```javascript
const fs = require('fs');
const path = require('path');
const OUT = path.join(__dirname, '..', 'projeto', 'Supervisor IA - Alertas Criticos.json');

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
`;

const nodes = [];
const connections = {};
function add(n) { nodes.push(n); return n; }
function codeNode(name, pos, jsCode, extra) {
  return add({ parameters: Object.assign({ jsCode }, extra || {}), type: 'n8n-nodes-base.code', typeVersion: 2, position: pos, id: 'alerta-' + name.replace(/\W+/g, '-').toLowerCase(), name });
}
function connect(from, to, opts) {
  opts = opts || {}; const type = opts.type || 'main'; const outIdx = opts.outIndex || 0;
  connections[from] = connections[from] || {};
  connections[from][type] = connections[from][type] || [];
  while (connections[from][type].length <= outIdx) connections[from][type].push([]);
  connections[from][type][outIdx].push({ node: to, type, index: opts.inIndex || 0 });
}

// Start — Schedule a cada 30 minutos
add({
  parameters: { rule: { interval: [{ field: 'minutes', minutesInterval: 30 }] } },
  type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.3, position: [-1400, 0],
  id: 'alerta-start', name: 'Start'
});

// (demais nós entram nas próximas tasks)

// conexões (completadas na Task 6)
connect('Start', 'carregar candidatos');

const wf = {
  name: 'Supervisor IA - Alertas Criticos',
  nodes, connections, pinData: {}, active: false,
  settings: { executionOrder: 'v1' }, meta: { templateCredsSetupCompleted: true }, tags: []
};
fs.writeFileSync(OUT, JSON.stringify(wf, null, 2), 'utf8');
console.log('gerado:', OUT, '| nós:', nodes.length);
```

- [ ] **Step 2: Criar `scripts/validate-alertas.js` com checagens de estrutura + compilação**

```javascript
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

// (checagens por nó entram nas próximas tasks)

if (fails.length) { console.log('\n' + fails.length + ' falha(s)'); process.exit(1); }
console.log('\nTODAS as verificações passaram');
```

- [ ] **Step 3: Rodar build + validate**

Run: `node scripts/build-alertas.js && node scripts/validate-alertas.js`
Expected: `gerado: ...Supervisor IA - Alertas Criticos.json | nós: 1` seguido de `TODAS as verificações passaram`.

- [ ] **Step 4: Commit**

```bash
git add scripts/build-alertas.js scripts/validate-alertas.js "projeto/Supervisor IA - Alertas Criticos.json"
git commit -m "feat(b3): scaffold gerador/validador Alertas Criticos + Start 30min"
```

---

### Task 2: Nó `carregar candidatos`

Lê os tickets críticos resolvidos a partir de `DATA_CORTE`, resolvendo pessoa e equipe pelo responsável; carrega também o mapa de colaboradores.

**Files:**
- Modify: `scripts/build-alertas.js` (inserir o nó antes do bloco de conexões)
- Modify: `scripts/validate-alertas.js` (inserir checagens antes do bloco final)

- [ ] **Step 1: Inserir o nó no build (logo após o Start, antes do comentário `// conexões`)**

```javascript
// carregar candidatos — tickets críticos resolvidos a partir de DATA_CORTE + mapa
codeNode('carregar candidatos', [-1200, 0], MYSQL +
`const DATA_CORTE = '2026-07-01'; // AJUSTE para o dia em que ativar o fluxo (só alerta resolvidos >= esta data)
function q(sql, params){ return new Promise((resolve, reject) => connection.query(sql, params, (e, r) => e ? reject(e) : resolve(r))); }

const tickets = await q(
  \`SELECT ticket_id,
          COALESCE(NULLIF(TRIM(responsavel_ticket), ''), responsavel) AS responsavel,
          TRIM(COALESCE(NULLIF(TRIM(equipe_responsavel), ''), equipe)) AS equipe,
          cliente_filial, sentimento_cliente, risco_cancelamento, nota, qualidade_atendimento,
          resumo, falhas,
          DATE_FORMAT(data_finalizacao, '%Y-%m-%d %H:%i:%s') AS data_finalizacao
   FROM ticket_analise_ia
   WHERE DATE(data_finalizacao) >= ?
     AND ( LOWER(TRIM(sentimento_cliente)) = 'negativo'
        OR LOWER(TRIM(risco_cancelamento)) IN ('medio','alto')
        OR ( nota <= 6 AND LOWER(TRIM(qualidade_atendimento)) IN ('ruim','regular') ) )\`,
  [DATA_CORTE]
);

const mapa = await q("SELECT nome_normalizado, equipe, papel, webhook_url, ativo FROM colaborador_discord WHERE ativo = 'S'");
connection.end();
return [{ json: { tickets, mapa } }];`);
```

- [ ] **Step 2: Inserir checagens no validador (antes do bloco final `if (fails.length)`)**

```javascript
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
```

- [ ] **Step 3: Rodar build + validate**

Run: `node scripts/build-alertas.js && node scripts/validate-alertas.js`
Expected: `nós: 2` e `TODAS as verificações passaram`.

- [ ] **Step 4: Commit**

```bash
git add scripts/build-alertas.js scripts/validate-alertas.js "projeto/Supervisor IA - Alertas Criticos.json"
git commit -m "feat(b3): no carregar candidatos (criterio critico + corte data_finalizacao)"
```

---

### Task 3: Nó `montar alertas` (lógica determinística)

Calcula os motivos que dispararam, resolve destinatários (analista + supervisor) e monta a mensagem. Emite 1 item por destinatário, com chave `ticket_id::papel` e `data_ref = DATE(data_finalizacao)`.

**Files:**
- Modify: `scripts/build-alertas.js`
- Modify: `scripts/validate-alertas.js`

- [ ] **Step 1: Inserir o nó no build (após `carregar candidatos`)**

```javascript
// montar alertas — motivos + destinatários + mensagem (100% determinístico)
codeNode('montar alertas', [-1000, 0], HELPERS +
`function motivosDe(t){
  const motivos = [];
  if (norm(t.sentimento_cliente) === 'negativo') motivos.push('Sentimento negativo');
  const risco = norm(t.risco_cancelamento);
  if (risco === 'medio' || risco === 'alto') motivos.push('Risco de cancelamento (' + risco + ')');
  const nota = num(t.nota); const qual = norm(t.qualidade_atendimento);
  if (nota != null && nota <= 6 && (qual === 'ruim' || qual === 'regular')) motivos.push('Nota ' + nota + '/10 — qualidade ' + qual);
  return motivos;
}
function ativos(mapa){ return (mapa || []).filter(m => (m.ativo == null || m.ativo === 'S') && m.webhook_url); }
function analistaDe(mapa, nome){
  const r = ativos(mapa).find(m => m.papel === 'analista' && norm(m.nome_normalizado) === norm(nome));
  return r ? { papel: 'analista', webhook_url: r.webhook_url } : null;
}
function supervisoresDe(mapa, equipe){
  return ativos(mapa).filter(m => m.papel === 'supervisor' && norm(m.equipe) === norm(equipe))
    .map(m => ({ papel: 'supervisor', webhook_url: m.webhook_url }));
}
function montarAlertas(tickets, mapa){
  const saida = [];
  for (const t of (tickets || [])) {
    const motivos = motivosDe(t);
    if (!motivos.length) continue;
    const dataRef = String(t.data_finalizacao == null ? '' : t.data_finalizacao).slice(0, 10);
    if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(dataRef)) continue;
    const responsavel = String(t.responsavel == null ? '' : t.responsavel).trim();
    const filial = String(t.cliente_filial == null ? '' : t.cliente_filial).trim() || 'não informada';
    const resumo = String(t.resumo == null ? '' : t.resumo).trim() || 'não informado';
    const falha = String(t.falhas == null ? '' : t.falhas).trim() || 'não informada';
    const content = [
      '🚨 Alerta de atendimento — Ticket #' + t.ticket_id,
      '👤 Responsável: ' + (responsavel || 'não informado'),
      '🏢 Filial: ' + filial,
      '⚠️ Motivo: ' + motivos.join('; '),
      '📝 Resumo: ' + resumo,
      '❌ Falha detectada: ' + falha
    ].join('\\n');
    const destinos = [];
    const ana = analistaDe(mapa, responsavel);
    if (ana) destinos.push(ana);
    for (const s of supervisoresDe(mapa, t.equipe)) destinos.push(s);
    const vistos = new Set();
    for (const d of destinos) {
      const destinatario = String(t.ticket_id) + '::' + d.papel;
      if (vistos.has(destinatario)) continue; vistos.add(destinatario);
      saida.push({ tipo: 'alerta_critico', destinatario, data_ref: dataRef, webhook_url: d.webhook_url, content });
    }
  }
  return saida;
}
// ---fim helpers---
const dados = $('carregar candidatos').first().json;
return montarAlertas(dados.tickets || [], dados.mapa || []).map(j => ({ json: j }));`);
```

- [ ] **Step 2: Inserir checagens no validador**

```javascript
// Task 3 — montar alertas
const ma = byName['montar alertas'];
check('montar alertas existe (Code)', !!ma && ma.type === 'n8n-nodes-base.code');
if (ma) {
  const helpers = ma.parameters.jsCode.split('// ---fim helpers---')[0];
  const montar = new Function(helpers + '\\n;return montarAlertas(arguments[0], arguments[1]);');
  const mapa = [
    { nome_normalizado: 'ana', papel: 'analista', equipe: 'Fiscal', webhook_url: 'http://w/ana', ativo: 'S' },
    { nome_normalizado: 'sup', papel: 'supervisor', equipe: 'Fiscal', webhook_url: 'http://w/sup', ativo: 'S' }
  ];
  const base = { ticket_id: 100, responsavel: 'ana', equipe: 'Fiscal', cliente_filial: 'Matriz', resumo: 'r', falhas: 'f', data_finalizacao: '2026-07-02 10:00:00' };
  const mk = (o) => Object.assign({}, base, o);

  // sentimento negativo => 1 motivo, 2 destinos (analista + supervisor)
  const r1 = montar([mk({ sentimento_cliente: 'negativo', risco_cancelamento: 'baixo', nota: 9, qualidade_atendimento: 'boa' })], mapa);
  check('negativo: 2 itens (analista+supervisor)', r1.length === 2);
  check('negativo: destinatarios ticket::papel', r1.some(x => x.destinatario === '100::analista') && r1.some(x => x.destinatario === '100::supervisor'));
  check('negativo: motivo "Sentimento negativo"', r1[0].content.includes('Sentimento negativo'));
  check('negativo: data_ref = data da finalizacao', r1[0].data_ref === '2026-07-02');
  check('conteudo tem ticket/responsavel/filial/resumo/falha', r1[0].content.includes('Ticket #100') && r1[0].content.includes('Responsável: ana') && r1[0].content.includes('Filial: Matriz') && r1[0].content.includes('Resumo: r') && r1[0].content.includes('Falha detectada: f'));

  // risco alto (sentimento neutro, nota alta) => alerta por risco
  const r2 = montar([mk({ sentimento_cliente: 'neutro', risco_cancelamento: 'alto', nota: 8, qualidade_atendimento: 'boa' })], mapa);
  check('risco alto: alerta com motivo de risco', r2.length === 2 && r2[0].content.includes('Risco de cancelamento (alto)'));

  // nota 6 + qualidade regular => alerta; nota 6 + qualidade boa => NÃO
  const r3 = montar([mk({ sentimento_cliente: 'positivo', risco_cancelamento: 'baixo', nota: 6, qualidade_atendimento: 'regular' })], mapa);
  check('nota6+regular: alerta', r3.length === 2 && r3[0].content.includes('Nota 6/10 — qualidade regular'));
  const r4 = montar([mk({ sentimento_cliente: 'positivo', risco_cancelamento: 'baixo', nota: 6, qualidade_atendimento: 'boa' })], mapa);
  check('nota6+boa: NÃO alerta', r4.length === 0);

  // nota 4 + ruim => alerta
  const r5 = montar([mk({ sentimento_cliente: 'neutro', risco_cancelamento: 'baixo', nota: 4, qualidade_atendimento: 'ruim' })], mapa);
  check('nota4+ruim: alerta', r5.length === 2);

  // nada bate => sem item
  const r6 = montar([mk({ sentimento_cliente: 'positivo', risco_cancelamento: 'baixo', nota: 10, qualidade_atendimento: 'otima' })], mapa);
  check('sem criterio: nenhum item', r6.length === 0);

  // analista sem cadastro => só supervisor
  const r7 = montar([mk({ responsavel: 'fulano_desconhecido', sentimento_cliente: 'negativo', risco_cancelamento: 'baixo', nota: 9, qualidade_atendimento: 'boa' })], mapa);
  check('analista sem webhook: só supervisor', r7.length === 1 && r7[0].destinatario === '100::supervisor');

  // data_finalizacao inválida => descartado
  const r8 = montar([mk({ sentimento_cliente: 'negativo', data_finalizacao: null })], mapa);
  check('data_finalizacao inválida: descartado', r8.length === 0);

  // ticket_id "constructor" => sem crash
  let semCrash = true; try { montar([mk({ ticket_id: 'constructor', sentimento_cliente: 'negativo' })], mapa); } catch (e) { semCrash = false; }
  check('ticket_id "constructor" não causa crash', semCrash);

  // ordem dos tickets não altera o conjunto de itens
  const tA = mk({ ticket_id: 1, sentimento_cliente: 'negativo' });
  const tB = mk({ ticket_id: 2, risco_cancelamento: 'alto', sentimento_cliente: 'neutro' });
  const ord1 = montar([tA, tB], mapa).map(x => x.destinatario).sort().join(',');
  const ord2 = montar([tB, tA], mapa).map(x => x.destinatario).sort().join(',');
  check('ordem dos tickets não altera resultado', ord1 === ord2);
}
```

- [ ] **Step 3: Rodar build + validate**

Run: `node scripts/build-alertas.js && node scripts/validate-alertas.js`
Expected: `nós: 3` e `TODAS as verificações passaram`.

- [ ] **Step 4: Commit**

```bash
git add scripts/build-alertas.js scripts/validate-alertas.js "projeto/Supervisor IA - Alertas Criticos.json"
git commit -m "feat(b3): no montar alertas (motivos, destinatarios, mensagem)"
```

---

### Task 4: Nó `preparar envio` (dedup + chunk 2000)

Lê `discord_envios` (chaves de `alerta_critico`), descarta o que já foi enviado (chave `data_ref|tipo|destinatario`) e quebra a mensagem em ≤2000 chars.

**Files:**
- Modify: `scripts/build-alertas.js`
- Modify: `scripts/validate-alertas.js`

- [ ] **Step 1: Inserir o nó no build (após `montar alertas`)**

```javascript
// preparar envio — idempotência (por ticket/canal, estável) + chunk 2000
codeNode('preparar envio', [-780, 0], HELPERS +
`function keyOf(data_ref, tipo, destinatario){ return String(data_ref == null ? '' : data_ref).slice(0,10) + '|' + tipo + '|' + destinatario; }
// ---fim helpers---
` + MYSQL +
`const entrada = $input.all().map(i => i.json).filter(x => x && x.webhook_url && x.tipo && x.destinatario && x.data_ref);
if (!entrada.length) { connection.end(); return []; }

const jaEnviados = await new Promise((resolve, reject) => {
  connection.query("SELECT DATE_FORMAT(data_ref, '%Y-%m-%d') AS data_ref, tipo, destinatario FROM discord_envios WHERE tipo = 'alerta_critico'", (e, r) => e ? reject(e) : resolve(r));
});
connection.end();
const visto = new Set(jaEnviados.map(r => keyOf(r.data_ref, r.tipo, r.destinatario)));

const saida = [];
for (const m of entrada) {
  if (visto.has(keyOf(m.data_ref, m.tipo, m.destinatario))) continue; // idempotência: 1 alerta por ticket/canal
  const partes = chunk2000(m.content);
  partes.forEach((p, idx) => {
    saida.push({ json: { tipo: m.tipo, destinatario: m.destinatario, data_ref: m.data_ref, webhook_url: m.webhook_url, content: p, parte: idx + 1, total_partes: partes.length } });
  });
}
return saida;`);
```

- [ ] **Step 2: Inserir checagens no validador**

```javascript
// Task 4 — preparar envio
const pe = byName['preparar envio'];
check('preparar envio existe (Code)', !!pe && pe.type === 'n8n-nodes-base.code');
check('preparar envio consulta discord_envios (alerta_critico)', pe && pe.parameters.jsCode.includes('discord_envios') && pe.parameters.jsCode.includes("tipo = 'alerta_critico'"));
check('preparar envio normaliza data_ref (DATE_FORMAT)', pe && pe.parameters.jsCode.includes("DATE_FORMAT(data_ref, '%Y-%m-%d')"));
check('preparar envio trunca 2000 (chunk2000)', pe && pe.parameters.jsCode.includes('chunk2000'));
if (pe) {
  const helperOnly = pe.parameters.jsCode.split('// ---fim helpers---')[0];
  const chunkTest = new Function(helperOnly + '\\n;return chunk2000(arguments[0]);');
  check('chunk2000: <=2000 → 1 parte', chunkTest('a'.repeat(1500)).length === 1);
  check('chunk2000: >2000 → >=2 partes', chunkTest('a'.repeat(4500)).length >= 2);
  const keyTest = new Function(helperOnly + '\\n;return keyOf(arguments[0], arguments[1], arguments[2]);');
  check('keyOf: monta data_ref|tipo|destinatario', keyTest('2026-07-02', 'alerta_critico', '100::analista') === '2026-07-02|alerta_critico|100::analista');
  check('keyOf: aceita Date-string longa (corta em 10)', keyTest('2026-07-02 00:00:00', 'alerta_critico', '100::analista') === '2026-07-02|alerta_critico|100::analista');
}
```

- [ ] **Step 3: Rodar build + validate**

Run: `node scripts/build-alertas.js && node scripts/validate-alertas.js`
Expected: `nós: 4` e `TODAS as verificações passaram`.

- [ ] **Step 4: Commit**

```bash
git add scripts/build-alertas.js scripts/validate-alertas.js "projeto/Supervisor IA - Alertas Criticos.json"
git commit -m "feat(b3): no preparar envio (dedup por ticket/canal + chunk 2000)"
```

---

### Task 5: Nós `POST Discord` e `registrar envio`

Envia ao webhook e grava em `discord_envios` apenas os grupos cujas partes retornaram 2xx.

**Files:**
- Modify: `scripts/build-alertas.js`
- Modify: `scripts/validate-alertas.js`

- [ ] **Step 1: Inserir os dois nós no build (após `preparar envio`)**

```javascript
// POST Discord
add({
  parameters: {
    method: 'POST', url: '={{ $json.webhook_url }}',
    sendBody: true, specifyBody: 'json',
    jsonBody: '={{ JSON.stringify({ content: $json.content }) }}',
    options: { batching: { batch: { batchSize: 1, batchInterval: 1200 } }, response: { response: { fullResponse: true } } }
  },
  type: 'n8n-nodes-base.httpRequest', typeVersion: 4.4, position: [-560, 0],
  id: 'alerta-post', name: 'POST Discord', retryOnFail: true, waitBetweenTries: 3000, onError: 'continueRegularOutput'
});

// registrar envio — INSERT IGNORE só dos grupos 100% ok
codeNode('registrar envio', [-340, 0],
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
// Task 5 — POST Discord + registrar envio
const post = byName['POST Discord'];
const re = byName['registrar envio'];
check('POST Discord é httpRequest p/ webhook_url', post && post.type === 'n8n-nodes-base.httpRequest' && JSON.stringify(post.parameters).includes('webhook_url'));
check('POST Discord continua em erro + retry', post && post.onError === 'continueRegularOutput' && post.retryOnFail === true);
check('POST Discord fullResponse habilitado', post && JSON.stringify(post.parameters.options).includes('fullResponse'));
check('registrar envio INSERT IGNORE com data_ref por parâmetro', re && re.parameters.jsCode.includes('INSERT IGNORE') && re.parameters.jsCode.includes('discord_envios') && re.parameters.jsCode.includes('VALUES (?, ?, ?, NOW())'));
if (re) {
  const regHelpers = re.parameters.jsCode.split('// ---fim helpers---')[0];
  const decidir = new Function(regHelpers + '\\n;return decidirRegistros(arguments[0], arguments[1]);');
  const fontes = [
    { json: { tipo: 'alerta_critico', destinatario: '100::analista', data_ref: '2026-07-02' } },
    { json: { tipo: 'alerta_critico', destinatario: '100::analista', data_ref: '2026-07-02' } },
    { json: { tipo: 'alerta_critico', destinatario: '100::supervisor', data_ref: '2026-07-02' } }
  ];
  let r = decidir([{ json: { statusCode: 500 } }, { json: { statusCode: 204 } }, { json: { statusCode: 204 } }], fontes);
  check('registrar: grupo com parte falha NÃO registra', !r.some(x => x.destinatario === '100::analista'));
  check('registrar: grupo todo ok registra (supervisor)', r.some(x => x.destinatario === '100::supervisor'));
  check('registrar: carrega data_ref no registro', r.every(x => x.data_ref === '2026-07-02'));
  r = decidir([{ json: { statusCode: 204 } }, { json: { statusCode: 204 } }, { json: { statusCode: 204 } }], fontes);
  check('registrar: analista (2 partes ok) registra 1x', r.filter(x => x.destinatario === '100::analista').length === 1);
}
```

- [ ] **Step 3: Rodar build + validate**

Run: `node scripts/build-alertas.js && node scripts/validate-alertas.js`
Expected: `nós: 6` e `TODAS as verificações passaram`.

- [ ] **Step 4: Commit**

```bash
git add scripts/build-alertas.js scripts/validate-alertas.js "projeto/Supervisor IA - Alertas Criticos.json"
git commit -m "feat(b3): nos POST Discord + registrar envio (INSERT IGNORE por statusCode 2xx)"
```

---

### Task 6: Conexões e validação final

**Files:**
- Modify: `scripts/build-alertas.js`
- Modify: `scripts/validate-alertas.js`

- [ ] **Step 1: Completar o bloco de conexões no build (substituir o `connect('Start', 'carregar candidatos');` da Task 1)**

```javascript
// conexões
connect('Start', 'carregar candidatos');
connect('carregar candidatos', 'montar alertas');
connect('montar alertas', 'preparar envio');
connect('preparar envio', 'POST Discord');
connect('POST Discord', 'registrar envio');
```

- [ ] **Step 2: Inserir checagens de conexão no validador**

```javascript
// Task 6 — conexões
const C = out.connections;
function liga(de, para, idx) { const s = C[de] && C[de].main && C[de].main[idx || 0]; return Array.isArray(s) && s.some(x => x.node === para); }
check('Start -> carregar candidatos', liga('Start', 'carregar candidatos'));
check('carregar candidatos -> montar alertas', liga('carregar candidatos', 'montar alertas'));
check('montar alertas -> preparar envio', liga('montar alertas', 'preparar envio'));
check('preparar envio -> POST Discord', liga('preparar envio', 'POST Discord'));
check('POST Discord -> registrar envio', liga('POST Discord', 'registrar envio'));
check('todos destinos existem', (() => { const nomes = new Set(out.nodes.map(n => n.name)); for (const de of Object.keys(C)) for (const t of Object.keys(C[de])) for (const g of C[de][t]) for (const c of (g||[])) if (!nomes.has(c.node)) return false; return true; })());
```

- [ ] **Step 3: Rodar build + validate**

Run: `node scripts/build-alertas.js && node scripts/validate-alertas.js`
Expected: `nós: 6` e `TODAS as verificações passaram`, sem nenhuma linha `FAIL`.

- [ ] **Step 4: Commit**

```bash
git add scripts/build-alertas.js scripts/validate-alertas.js "projeto/Supervisor IA - Alertas Criticos.json"
git commit -m "feat(b3): conexoes do fluxo Alertas Criticos + validacao final verde"
```

---

## Notas de teste manual (após implementação, feito pelo usuário)

- Importar `projeto/Supervisor IA - Alertas Criticos.json` no n8n (`active:false`).
- Conferir a credencial da conexão MySQL (herdada do padrão dos outros blocos).
- Ajustar `DATA_CORTE` no nó `carregar candidatos` para o dia da ativação.
- Preencher os `webhook_url` dos analistas/supervisores em `colaborador_discord` (o alerta só sai para quem tem webhook).
- Rodar **Execute Workflow** e conferir os cards; reexecutar deve **não** duplicar (dedup em `discord_envios`).
```
