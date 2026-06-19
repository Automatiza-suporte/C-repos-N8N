# Supervisor IA — Bloco B2 (Reincidência) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Gerar (sem tocar no n8n) um workflow importável `Supervisor IA - Reincidencia.json` que, toda segunda 07:30, detecta recorrência de falhas: analista reincidente (mesma categoria ≥2 tickets em 7d → supervisor) e, em semanas alternadas, equipe com falha sistêmica (mesma categoria em 2+ analistas em 14d → gerência).

**Architecture:** Mesmo padrão **gerador + validador** dos blocos anteriores. `scripts/build-reincidencia.js` constrói o JSON de forma determinística; `scripts/validate-reincidencia.js` checa estrutura, **compila** todos os nós Code via `AsyncFunction` e **executa** a lógica pura contra fixtures. A IA (gpt-4.1-mini) é só classificadora (texto de `falhas` → taxonomia fixa); toda contagem de recorrência é JS determinístico. Idempotência reusa `discord_envios` (chave composta por card). Sem SQL novo.

**Tech Stack:** Node.js (gerador/validador), n8n (scheduleTrigger, Code nodes com lib `mysql`, langchain agent + lmChatOpenAi), MySQL, Discord webhooks.

**Spec:** `docs/superpowers/specs/2026-06-19-supervisor-ia-reincidencia-b2-design.md`

---

## Estrutura de arquivos

- Create: `scripts/build-reincidencia.js` — gerador do workflow (todos os nós + conexões).
- Create: `scripts/validate-reincidencia.js` — validador (estrutura + compile + fixtures de lógica pura).
- Generated: `projeto/Supervisor IA - Reincidencia.json` — saída do gerador (`active:false`).
- Reusa (sem alterar): `sql/discord_envios.sql`, `sql/colaborador_discord.sql`.

Convenções herdadas do B1 (copiar verbatim para o novo build):
- `MYSQL` (string de conexão), `HELPERS` (`norm`/`num`/`chunk2000`), `ROUTING` (`ativos`/`webhookPessoa`/`supervisoresEquipe`/`gerencia`).
- `codeNode(name,pos,jsCode,extra)`, `add(n)`, `connect(from,to,opts)`.
- Prefixo de id dos nós: `reinc-`.
- Marcador `// ---fim helpers---` separa funções puras (testáveis) do corpo que usa `connection`/`$`.

Pipeline de nós (linear, com a IA no meio):
`Start → carregar dados → pré-gate analista → classificar falhas (agent) → contar reincidencia → preparar envio → POST Discord → registrar envio`, e `OpenAI Chat → classificar falhas (ai_languageModel)`.

---

### Task 1: Scaffolding do gerador + validador (Start + compile loop)

**Files:**
- Create: `scripts/build-reincidencia.js`
- Create: `scripts/validate-reincidencia.js`

- [ ] **Step 1: Escrever `scripts/build-reincidencia.js` com o esqueleto e o nó Start**

```js
const fs = require('fs');
const path = require('path');
const OUT = path.join(__dirname, '..', 'projeto', 'Supervisor IA - Reincidencia.json');

const MYSQL = "const mysql = require('mysql');\nconst connection = mysql.createConnection({ host: '127.0.0.1', user: 'n8n', password: 'senha123', database: 'movidesk', port: 3306 });\n\n";

const TAXONOMIA = ['relacionamento','comunicacao','rapidez','acompanhamento','proatividade','organizacao','resolucao','tecnica','registro','encerramento','outros'];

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

const ROUTING = `
function ativos(){ return (mapa || []).filter(m => (m.ativo == null || m.ativo === 'S') && m.webhook_url); }
function webhookPessoa(nomeNorm){
  const r = ativos().find(m => (m.papel === 'analista' || m.papel === 'supervisor') && m.nome_normalizado === nomeNorm);
  return r ? { destinatario: r.nome_normalizado, webhook_url: r.webhook_url } : null;
}
function supervisoresEquipe(equipe){
  return ativos().filter(m => m.papel === 'supervisor' && norm(m.equipe) === norm(equipe))
    .map(m => ({ destinatario: m.nome_normalizado, webhook_url: m.webhook_url }));
}
function gerencia(){
  return ativos().filter(m => m.papel === 'gerente')
    .map(m => ({ destinatario: m.nome_normalizado, webhook_url: m.webhook_url }));
}
`;

const nodes = [];
const connections = {};
function add(n) { nodes.push(n); return n; }
function codeNode(name, pos, jsCode, extra) {
  return add({ parameters: Object.assign({ jsCode }, extra || {}), type: 'n8n-nodes-base.code', typeVersion: 2, position: pos, id: 'reinc-' + name.replace(/\W+/g, '-').toLowerCase(), name });
}
function connect(from, to, opts) {
  opts = opts || {}; const type = opts.type || 'main'; const outIdx = opts.outIndex || 0;
  connections[from] = connections[from] || {};
  connections[from][type] = connections[from][type] || [];
  while (connections[from][type].length <= outIdx) connections[from][type].push([]);
  connections[from][type][outIdx].push({ node: to, type, index: opts.inIndex || 0 });
}

// Start — Schedule semanal, segunda (triggerAtDay=[1]) 07:30
add({
  parameters: { rule: { interval: [{ field: 'weeks', triggerAtDay: [1], triggerAtHour: 7, triggerAtMinute: 30 }] } },
  type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.3, position: [-1400, 0],
  id: 'reinc-start', name: 'Start'
});

// (próximas tasks adicionam nós aqui)

connect('Start', 'carregar dados');

const wf = {
  name: 'Supervisor IA - Reincidencia',
  nodes, connections, pinData: {}, active: false,
  settings: { executionOrder: 'v1' }, meta: { templateCredsSetupCompleted: true }, tags: []
};
fs.writeFileSync(OUT, JSON.stringify(wf, null, 2), 'utf8');
console.log('gerado:', OUT, '| nós:', nodes.length);
```

> Nota: `connect('Start','carregar dados')` referencia um nó que só existe na Task 2. Tudo bem — `connect` só registra a aresta; o validador de "destinos existem" só roda na Task 7, depois que `carregar dados` existir.

- [ ] **Step 2: Escrever `scripts/validate-reincidencia.js` com checagens base + loop de compile**

```js
const fs = require('fs');
const path = require('path');
const OUT = path.join(__dirname, '..', 'projeto', 'Supervisor IA - Reincidencia.json');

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
check('Start é scheduleTrigger semanal segunda 07:30', byName['Start']
  && byName['Start'].type === 'n8n-nodes-base.scheduleTrigger'
  && JSON.stringify(byName['Start'].parameters).includes('"weeks"')
  && JSON.stringify(byName['Start'].parameters).includes('"triggerAtDay":[1]')
  && JSON.stringify(byName['Start'].parameters).includes('"triggerAtMinute":30'));

// Compila todos os nós Code (pega SyntaxError)
const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
for (const n of out.nodes.filter(x => x.type === 'n8n-nodes-base.code')) {
  let ok = true, msg = '';
  try { new AsyncFunction('items','$','$input','$json','$items','require', n.parameters.jsCode); }
  catch (e) { ok = false; msg = e.message; }
  check('compila: ' + n.name + (ok ? '' : ' :: ' + msg), ok);
}

if (fails.length) { console.log('\n' + fails.length + ' falha(s)'); process.exit(1); }
console.log('\nTODAS as verificações passaram');
```

- [ ] **Step 3: Rodar o gerador e o validador**

Run: `node scripts/build-reincidencia.js && node scripts/validate-reincidencia.js`
Expected: gera o JSON; validador imprime "TODAS as verificações passaram" (Start ok, sem nós Code ainda → loop de compile vazio).

- [ ] **Step 4: Commit**

```bash
git add scripts/build-reincidencia.js scripts/validate-reincidencia.js "projeto/Supervisor IA - Reincidencia.json"
git commit -m "feat: esqueleto gerador/validador Reincidencia B2 + Start semanal"
```

---

### Task 2: `carregar dados` (14d tickets + dentro7d + mapa + paridade ISO week)

**Files:**
- Modify: `scripts/build-reincidencia.js` (adicionar nó antes do bloco final `const wf = {`)
- Modify: `scripts/validate-reincidencia.js`

- [ ] **Step 1: Adicionar as checagens (falham primeiro) no validador**

Inserir antes do bloco `if (fails.length)`:

```js
// Task 2 — carregar dados
const cd = byName['carregar dados'];
check('carregar dados existe (Code)', !!cd && cd.type === 'n8n-nodes-base.code');
check('carregar dados lê janela 14d', cd && cd.parameters.jsCode.includes('INTERVAL 14 DAY'));
check('carregar dados marca dentro7d (7d)', cd && cd.parameters.jsCode.includes('INTERVAL 7 DAY') && cd.parameters.jsCode.includes('dentro7d'));
check('carregar dados filtra 7 equipes + falhas não vazias', cd && cd.parameters.jsCode.includes('Receptivo Automatiza') && cd.parameters.jsCode.includes("TRIM(falhas) <> ''"));
check('carregar dados lê colaborador_discord', cd && cd.parameters.jsCode.includes('colaborador_discord'));
check('carregar dados retorna tickets/mapa/rodarEquipe', cd && cd.parameters.jsCode.includes('tickets') && cd.parameters.jsCode.includes('mapa') && cd.parameters.jsCode.includes('rodarEquipe'));
if (cd) {
  const helpers = cd.parameters.jsCode.split('// ---fim helpers---')[0];
  const isoTest = new Function(helpers + '\n;return { iso: isoWeekNumber(arguments[0]), roda: rodarEquipeFor(arguments[0]) };');
  // 2026-01-05 é segunda da ISO week 2; 2026-01-12 é ISO week 3
  const w2 = isoTest(new Date(2026, 0, 5));
  const w3 = isoTest(new Date(2026, 0, 12));
  check('isoWeekNumber: 2026-01-05 => semana 2', w2.iso === 2);
  check('isoWeekNumber: 2026-01-12 => semana 3', w3.iso === 3);
  check('rodarEquipe: semana par roda, ímpar não', w2.roda === true && w3.roda === false);
}
```

- [ ] **Step 2: Rodar o validador para ver falhar**

Run: `node scripts/validate-reincidencia.js`
Expected: FAIL em "carregar dados existe" (nó ainda não existe).

- [ ] **Step 3: Adicionar o nó `carregar dados` no gerador**

Inserir no `build-reincidencia.js` no ponto `// (próximas tasks adicionam nós aqui)`:

```js
// carregar dados — 14d de tickets com falhas, flag dentro7d, mapa, paridade ISO week
codeNode('carregar dados', [-1200, 0],
`function isoWeekNumber(d){
  const date = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNum = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - dayNum + 3);
  const firstThursday = new Date(Date.UTC(date.getUTCFullYear(), 0, 4));
  const fDay = (firstThursday.getUTCDay() + 6) % 7;
  firstThursday.setUTCDate(firstThursday.getUTCDate() - fDay + 3);
  return 1 + Math.round((date - firstThursday) / 604800000);
}
function rodarEquipeFor(d){ return isoWeekNumber(d) % 2 === 0; }
// ---fim helpers---
` + MYSQL +
`const equipes = ['equipe vermelha','equipe amarela','banco de dados','equipe verde','equipe azul','fiscal','receptivo automatiza'];
function q(sql, params){ return new Promise((resolve, reject) => connection.query(sql, params, (e, r) => e ? reject(e) : resolve(r))); }

const tickets = await q(
  \`SELECT ticket_id, TRIM(equipe) AS equipe, responsavel_ticket, nota, sentimento_cliente, falhas,
          (DATE(data_finalizacao) >= CURDATE() - INTERVAL 7 DAY) AS dentro7d
   FROM ticket_analise_ia
   WHERE DATE(data_finalizacao) BETWEEN CURDATE() - INTERVAL 14 DAY AND CURDATE() - INTERVAL 1 DAY
     AND LOWER(TRIM(equipe)) IN (?)
     AND falhas IS NOT NULL AND TRIM(falhas) <> ''\`,
  [equipes]
);

const mapa = await q("SELECT nome_normalizado, nome_exibicao, equipe, papel, webhook_url, ativo FROM colaborador_discord WHERE ativo = 'S'");
connection.end();

const rodarEquipe = rodarEquipeFor(new Date());
return [{ json: { tickets, mapa, rodarEquipe } }];`);
```

- [ ] **Step 4: Rodar gerador + validador**

Run: `node scripts/build-reincidencia.js && node scripts/validate-reincidencia.js`
Expected: PASS (todas, incluindo paridade ISO week).

- [ ] **Step 5: Commit**

```bash
git add scripts/build-reincidencia.js scripts/validate-reincidencia.js "projeto/Supervisor IA - Reincidencia.json"
git commit -m "feat: carregar dados B2 (14d, dentro7d, paridade ISO week)"
```

---

### Task 3: `pré-gate analista` (seleção de candidatos para classificação)

Seleciona quem vai para a IA. Semana normal: analistas com **≥2 tickets** de falha **em 7d** (analista-level). Semana de equipe (`rodarEquipe`): analistas com **≥1 falha em 14d** (cobre o team-level sistêmico e, por subconjunto 7d, o analista-level). Cada item carrega `tickets:[{ticket_id, falhas, dentro7d, equipe}]`.

**Files:**
- Modify: `scripts/build-reincidencia.js`
- Modify: `scripts/validate-reincidencia.js`

- [ ] **Step 1: Adicionar checagens no validador**

```js
// Task 3 — pré-gate analista
const pg = byName['pré-gate analista'];
check('pré-gate analista existe', !!pg && pg.type === 'n8n-nodes-base.code');
if (pg) {
  const helpers = pg.parameters.jsCode.split('// ---fim helpers---')[0];
  const sel = new Function(helpers + '\n;return selecionarCandidatos(arguments[0], arguments[1]);');
  const mk = (id, nome, eq, dentro7d) => ({ ticket_id: id, responsavel_ticket: nome, equipe: eq, falhas: 'falha ' + id, dentro7d });
  // semana normal: Ana 2 em 7d (entra); Bob 1 em 7d (não); Cau 3 mas só 1 em 7d (não)
  const tk = [ mk(1,'Ana','Fiscal',1), mk(2,'Ana','Fiscal',1), mk(3,'Bob','Fiscal',1),
               mk(4,'Cau','Fiscal',1), mk(5,'Cau','Fiscal',0), mk(6,'Cau','Fiscal',0) ];
  const normal = sel(tk, false);
  check('pré-gate normal: só Ana (≥2 em 7d)', normal.length === 1 && normal[0].nome_normalizado === 'ana');
  check('pré-gate normal: Ana carrega só tickets 7d', normal[0].tickets.length === 2);
  // semana de equipe: todos com ≥1 falha em 14d entram, com tickets de 14d
  const equipe = sel(tk, true);
  const nomes = equipe.map(c => c.nome_normalizado).sort();
  check('pré-gate equipe: Ana+Bob+Cau (≥1 em 14d)', nomes.join(',') === 'ana,bob,cau');
  const cau = equipe.find(c => c.nome_normalizado === 'cau');
  check('pré-gate equipe: Cau carrega 3 tickets (14d)', cau.tickets.length === 3);
  check('pré-gate: ticket carrega equipe e dentro7d', typeof cau.tickets[0].equipe === 'string' && 'dentro7d' in cau.tickets[0]);
}
```

- [ ] **Step 2: Rodar validador para ver falhar**

Run: `node scripts/validate-reincidencia.js`
Expected: FAIL em "pré-gate analista existe".

- [ ] **Step 3: Adicionar o nó no gerador**

```js
// pré-gate analista — seleciona candidatos p/ classificação (controle de custo)
codeNode('pré-gate analista', [-1000, 0], HELPERS +
`function selecionarCandidatos(tickets, teamWeek){
  const por = {};
  for (const t of (tickets || [])) {
    const k = norm(t.responsavel_ticket); if (!k) continue;
    const falha = String(t.falhas == null ? '' : t.falhas).trim(); if (!falha) continue;
    const dentro7d = (t.dentro7d === 1 || t.dentro7d === true || t.dentro7d === '1');
    if (!por[k]) por[k] = { nome_normalizado: k, nome_exibicao: String(t.responsavel_ticket).trim(), tickets: [] };
    por[k].tickets.push({ ticket_id: t.ticket_id, falhas: falha, dentro7d, equipe: String(t.equipe == null ? '' : t.equipe).trim() });
  }
  const out = [];
  for (const k of Object.keys(por)) {
    const c = por[k];
    if (teamWeek) {
      if (c.tickets.length >= 1) out.push(c);
    } else {
      const t7 = c.tickets.filter(x => x.dentro7d);
      if (t7.length >= 2) out.push({ nome_normalizado: c.nome_normalizado, nome_exibicao: c.nome_exibicao, tickets: t7 });
    }
  }
  return out;
}
// ---fim helpers---
const dados = $('carregar dados').first().json;
const cands = selecionarCandidatos(dados.tickets || [], !!dados.rodarEquipe);
return cands.map(c => ({ json: c }));`);
```

- [ ] **Step 4: Rodar gerador + validador**

Run: `node scripts/build-reincidencia.js && node scripts/validate-reincidencia.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts/build-reincidencia.js scripts/validate-reincidencia.js "projeto/Supervisor IA - Reincidencia.json"
git commit -m "feat: pre-gate analista B2 (selecao de candidatos por janela)"
```

---

### Task 4: `classificar falhas` (agent) + `OpenAI Chat` (lmChatOpenAi)

IA classificadora: uma chamada por candidato (item), recebe os tickets do analista e devolve JSON `{"<ticket_id>": ["categoria", ...]}` usando só a taxonomia fixa.

**Files:**
- Modify: `scripts/build-reincidencia.js`
- Modify: `scripts/validate-reincidencia.js`

- [ ] **Step 1: Adicionar checagens no validador**

```js
// Task 4 — IA classificadora
const chat = byName['OpenAI Chat'];
const clf = byName['classificar falhas'];
check('OpenAI Chat é gpt-4.1-mini', chat && chat.type === '@n8n/n8n-nodes-langchain.lmChatOpenAi' && JSON.stringify(chat.parameters.model).includes('gpt-4.1-mini'));
check('classificar falhas é agent', clf && clf.type === '@n8n/n8n-nodes-langchain.agent');
check('classificar falhas lista a taxonomia fixa', clf && clf.parameters.text.includes('relacionamento') && clf.parameters.text.includes('encerramento') && clf.parameters.text.includes('outros'));
check('classificar falhas pede SOMENTE JSON', clf && /SOMENTE.*JSON|JSON.*SOMENTE/is.test(clf.parameters.text));
check('classificar falhas continua em erro', clf && clf.onError === 'continueRegularOutput');
```

- [ ] **Step 2: Rodar validador para ver falhar**

Run: `node scripts/validate-reincidencia.js`
Expected: FAIL em "OpenAI Chat é gpt-4.1-mini".

- [ ] **Step 3: Adicionar os nós no gerador**

```js
// OpenAI Chat (modelo) + classificar falhas (agent)
add({
  parameters: { model: { __rl: true, value: 'gpt-4.1-mini', mode: 'list', cachedResultName: 'gpt-4.1-mini' }, options: {} },
  type: '@n8n/n8n-nodes-langchain.lmChatOpenAi', typeVersion: 1.3, position: [-820, 200],
  id: 'reinc-chat', name: 'OpenAI Chat',
  credentials: { openAiApi: { id: '2Vtd23TybQm9YpmU', name: 'OpenAI account' } }
});

add({
  parameters: { promptType: 'define', text:
`=Você classifica falhas de atendimento ao cliente em categorias FIXAS. Para cada ticket abaixo, atribua uma ou mais categorias, usando SOMENTE esta lista (exatamente estes rótulos):
relacionamento, comunicacao, rapidez, acompanhamento, proatividade, organizacao, resolucao, tecnica, registro, encerramento, outros.

Definições:
- relacionamento: falta de cordialidade/educação/empatia/profissionalismo
- comunicacao: falta de clareza/comunicação com o cliente
- rapidez: demora/lentidão imputável ao atendente
- acompanhamento: não retornou / sem follow-up
- proatividade: passivo, não antecipou
- organizacao: desorganização / condução confusa
- resolucao: não tentou resolver / resolução incompleta
- tecnica: erro técnico do próprio atendente
- registro: não registrou contato/tentativa (telefonia/documentação)
- encerramento: encerrou sem aguardar prazo / sem justificativa
- outros: não se encaixa nas categorias acima

Responda SOMENTE com um JSON válido, sem texto extra nem comentários, no formato:
{"<ticket_id>": ["categoria", ...], ...}

Tickets (ticket_id e texto da falha):
{{ JSON.stringify(($json.tickets || []).map(t => ({ ticket_id: t.ticket_id, falha: t.falhas }))) }}`,
    options: {} },
  type: '@n8n/n8n-nodes-langchain.agent', typeVersion: 3.1, position: [-820, 0],
  id: 'reinc-classificar', name: 'classificar falhas', retryOnFail: true, onError: 'continueRegularOutput'
});
```

- [ ] **Step 4: Rodar gerador + validador**

Run: `node scripts/build-reincidencia.js && node scripts/validate-reincidencia.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts/build-reincidencia.js scripts/validate-reincidencia.js "projeto/Supervisor IA - Reincidencia.json"
git commit -m "feat: IA classificadora de falhas B2 (taxonomia fixa)"
```

---

### Task 5: `contar reincidencia` (parse + contagem determinística + roteamento)

Lê as classificações da IA (parse robusto por brace-extraction), conta recorrência determinística e monta os cards roteados. Analista-level: categoria em ≥2 tickets **dentro7d** → card ao(s) supervisor(es). Equipe-level (só se `rodarEquipe`): categoria em ≥2 analistas distintos (14d) → card à gerência. `destinatario` é composto (`supervisor|analista`, `gerente|equipe`).

**Files:**
- Modify: `scripts/build-reincidencia.js`
- Modify: `scripts/validate-reincidencia.js`

- [ ] **Step 1: Adicionar checagens no validador**

```js
// Task 5 — contar reincidencia
const cr = byName['contar reincidencia'];
check('contar reincidencia existe', !!cr && cr.type === 'n8n-nodes-base.code');
if (cr) {
  const helpers = cr.parameters.jsCode.split('// ---fim helpers---')[0];
  const TAX = ['relacionamento','comunicacao','rapidez','acompanhamento','proatividade','organizacao','resolucao','tecnica','registro','encerramento','outros'];
  // parseCategorias: robusto a cercas/texto extra; filtra fora da taxonomia; default 'outros'
  const parse = new Function(helpers + '\n;return parseCategorias(arguments[0], arguments[1]);');
  const p1 = parse('```json\n{"10": ["rapidez","XPTO"], "11": ["registro"]}\n``` fim', TAX);
  check('parse: extrai apesar de cercas/texto', JSON.stringify(p1['10']) === JSON.stringify(['rapidez']) && JSON.stringify(p1['11']) === JSON.stringify(['registro']));
  check('parse: categoria inválida vira outros', JSON.stringify(parse('{"9": ["NAOEXISTE"]}', TAX)['9']) === JSON.stringify(['outros']));
  check('parse: lixo total => {}', JSON.stringify(parse('sem json aqui', TAX)) === '{}');

  // analisarReincidencia
  const ana = new Function(helpers + '\n;return analisarReincidencia(arguments[0], arguments[1], arguments[2]);');
  // analista Ana: rapidez em 2 tickets 7d => reincidente; Bob: rapidez em 1 => não
  const candidatos = [
    { nome_normalizado: 'ana', nome_exibicao: 'Ana', tickets: [
      { ticket_id: 1, falhas: 'demorou', dentro7d: true, equipe: 'Fiscal' },
      { ticket_id: 2, falhas: 'lento', dentro7d: true, equipe: 'Fiscal' } ] },
    { nome_normalizado: 'bob', nome_exibicao: 'Bob', tickets: [
      { ticket_id: 3, falhas: 'demorou', dentro7d: true, equipe: 'Fiscal' } ] }
  ];
  const classes = [ { '1': ['rapidez'], '2': ['rapidez'] }, { '3': ['rapidez'] } ];
  const rNormal = ana(candidatos, classes, false);
  check('analista: Ana reincidente (rapidez 2x)', rNormal.analistas.length === 1 && rNormal.analistas[0].nome_normalizado === 'ana');
  check('analista: recorrente tem qtd>=2', rNormal.analistas[0].recorrentes[0].qtd === 2);
  check('analista: sem equipes na semana normal', rNormal.equipes.length === 0);
  // semana de equipe: rapidez em 2 analistas distintos (Ana, Bob) => sistêmica
  const rEquipe = ana(candidatos, classes, true);
  check('equipe: rapidez sistêmica (2 analistas)', rEquipe.equipes.length === 1 && rEquipe.equipes[0].sistemicas[0].categoria === 'rapidez' && rEquipe.equipes[0].sistemicas[0].analistas.length === 2);
  // 1 analista só => não sistêmica
  const rUm = ana([candidatos[1]], [classes[1]], true);
  check('equipe: 1 analista não é sistêmica', rUm.equipes.length === 0);

  // roteamento via execução do nó completo
  const mapa = [
    { nome_normalizado: 'sup', papel: 'supervisor', equipe: 'Fiscal', webhook_url: 'http://w/sup', ativo: 'S' },
    { nome_normalizado: 'ger', papel: 'gerente', equipe: '', webhook_url: 'http://w/ger', ativo: 'S' }
  ];
  const dados = { mapa, rodarEquipe: true };
  const $mock = (nm) => {
    if (nm === 'carregar dados') return { first: () => ({ json: dados }) };
    if (nm === 'pré-gate analista') return { all: () => candidatos.map(c => ({ json: c })) };
  };
  const $input = { all: () => classes.map(c => ({ json: { output: JSON.stringify(c) } })) };
  const itens = runCode(cr.parameters.jsCode, ['$', '$input'], [$mock, $input]);
  check('roteia analista => supervisor (composto)', itens.some(x => x.json.tipo === 'reincidencia_analista' && x.json.destinatario === 'sup|ana'));
  check('roteia equipe => gerencia (composto)', itens.some(x => x.json.tipo === 'reincidencia_equipe' && x.json.destinatario === 'ger|fiscal'));
  check('itens têm webhook_url e content', itens.every(x => x.json.webhook_url && x.json.content));
}
```

- [ ] **Step 2: Rodar validador para ver falhar**

Run: `node scripts/validate-reincidencia.js`
Expected: FAIL em "contar reincidencia existe".

- [ ] **Step 3: Adicionar o nó no gerador**

```js
// contar reincidencia — parse + contagem determinística + roteamento
codeNode('contar reincidencia', [-600, 0], HELPERS + ROUTING +
`const TAXONOMIA = ${JSON.stringify(TAXONOMIA)};
function parseCategorias(text, taxonomia){
  const s = String(text == null ? '' : text);
  const i = s.indexOf('{'), j = s.lastIndexOf('}');
  if (i < 0 || j <= i) return {};
  let obj; try { obj = JSON.parse(s.slice(i, j + 1)); } catch (e) { return {}; }
  if (!obj || typeof obj !== 'object') return {};
  const set = new Set(taxonomia);
  const out = {};
  for (const k of Object.keys(obj)) {
    let cats = obj[k]; if (!Array.isArray(cats)) cats = [cats];
    const limpas = cats.map(c => norm(c)).filter(c => set.has(c));
    out[String(k)] = limpas.length ? Array.from(new Set(limpas)) : ['outros'];
  }
  return out;
}
function analisarReincidencia(candidatos, classes, teamWeek){
  const analistas = [];
  const teamMap = {};
  for (let i = 0; i < candidatos.length; i++) {
    const c = candidatos[i]; const cls = classes[i] || {};
    const catCount = {}, catEx = {};
    for (const t of (c.tickets || [])) {
      const cats = cls[String(t.ticket_id)] || [];
      for (const cat of cats) {
        if (t.dentro7d) {
          if (!catCount[cat]) catCount[cat] = new Set();
          catCount[cat].add(String(t.ticket_id));
          if (!catEx[cat]) catEx[cat] = [];
          if (catEx[cat].length < 3) catEx[cat].push(t.falhas);
        }
        if (teamWeek) {
          const ek = norm(t.equipe);
          if (!teamMap[ek]) teamMap[ek] = { equipe: String(t.equipe == null ? '' : t.equipe).trim(), cats: {} };
          if (!teamMap[ek].cats[cat]) teamMap[ek].cats[cat] = new Set();
          teamMap[ek].cats[cat].add(c.nome_normalizado);
        }
      }
    }
    const recorrentes = Object.keys(catCount).filter(cat => catCount[cat].size >= 2)
      .map(cat => ({ categoria: cat, qtd: catCount[cat].size, exemplos: catEx[cat] || [] }));
    if (recorrentes.length) {
      const eqs = Array.from(new Set((c.tickets || []).filter(t => t.dentro7d).map(t => String(t.equipe == null ? '' : t.equipe).trim()).filter(Boolean)));
      analistas.push({ nome_normalizado: c.nome_normalizado, nome_exibicao: c.nome_exibicao, equipes: eqs, recorrentes });
    }
  }
  const equipes = [];
  if (teamWeek) {
    for (const ek of Object.keys(teamMap)) {
      const tm = teamMap[ek];
      const sis = Object.keys(tm.cats).filter(cat => tm.cats[cat].size >= 2)
        .map(cat => ({ categoria: cat, analistas: Array.from(tm.cats[cat]) }));
      if (sis.length) equipes.push({ equipe: tm.equipe, sistemicas: sis });
    }
  }
  return { analistas, equipes };
}
// ---fim helpers---
const dados = $('carregar dados').first().json;
const mapa = dados.mapa;
const candidatos = $('pré-gate analista').all().map(f => f.json);
const classes = $input.all().map(item => parseCategorias(String(item.json.output || item.json.text || ''), TAXONOMIA));
const res = analisarReincidencia(candidatos, classes, !!dados.rodarEquipe);

const saida = [];
for (const a of res.analistas) {
  const linhas = a.recorrentes.map(r => '• ' + r.categoria + ' (' + r.qtd + 'x) — ex.: ' + (r.exemplos || []).join(' | '));
  const content = ['**🔁 Reincidência semanal — ' + a.nome_exibicao + '**', 'Equipe(s): ' + a.equipes.join(', '),
    'Categorias recorrentes (≥2 tickets nos últimos 7 dias):', '', ...linhas].join('\\n');
  const destinos = [];
  for (const eq of a.equipes) for (const s of supervisoresEquipe(eq)) destinos.push(s);
  const vistos = new Set();
  for (const d of destinos) {
    if (vistos.has(d.destinatario)) continue; vistos.add(d.destinatario);
    saida.push({ json: { tipo: 'reincidencia_analista', destinatario: d.destinatario + '|' + a.nome_normalizado, webhook_url: d.webhook_url, content } });
  }
}
for (const e of res.equipes) {
  const linhas = e.sistemicas.map(s => '• ' + s.categoria + ' — ' + s.analistas.length + ' analistas');
  const content = ['**🏢 Reincidência sistêmica (quinzenal) — ' + e.equipe + '**',
    'Categorias afetando 2+ analistas (últimos 14 dias):', '', ...linhas].join('\\n');
  for (const g of gerencia()) {
    saida.push({ json: { tipo: 'reincidencia_equipe', destinatario: g.destinatario + '|' + norm(e.equipe), webhook_url: g.webhook_url, content } });
  }
}
return saida;`);
```

- [ ] **Step 4: Rodar gerador + validador**

Run: `node scripts/build-reincidencia.js && node scripts/validate-reincidencia.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts/build-reincidencia.js scripts/validate-reincidencia.js "projeto/Supervisor IA - Reincidencia.json"
git commit -m "feat: contar reincidencia B2 (parse robusto + contagem + roteamento)"
```

---

### Task 6: `preparar envio` + `POST Discord` + `registrar envio`

Idempotência via `discord_envios` com `data_ref = CURDATE()` (a segunda da execução) e chave `tipo|destinatario` (já composta). Chunk 2000. POST com `fullResponse`/retry/429. Registro atômico (só grava se todas as partes deram 2xx).

**Files:**
- Modify: `scripts/build-reincidencia.js`
- Modify: `scripts/validate-reincidencia.js`

- [ ] **Step 1: Adicionar checagens no validador**

```js
// Task 6 — preparar envio + POST + registrar
const pe = byName['preparar envio'];
const post = byName['POST Discord'];
const re = byName['registrar envio'];
check('preparar envio existe', !!pe && pe.type === 'n8n-nodes-base.code');
check('preparar envio consulta discord_envios em CURDATE()', pe && pe.parameters.jsCode.includes('discord_envios') && pe.parameters.jsCode.includes('data_ref = CURDATE()'));
check('preparar envio trunca 2000 (chunk2000)', pe && pe.parameters.jsCode.includes('chunk2000'));
check('POST Discord é httpRequest p/ webhook_url', post && post.type === 'n8n-nodes-base.httpRequest' && JSON.stringify(post.parameters).includes('webhook_url'));
check('POST Discord continua em erro + retry', post && post.onError === 'continueRegularOutput' && post.retryOnFail === true);
check('POST Discord fullResponse habilitado', post && JSON.stringify(post.parameters.options).includes('fullResponse'));
check('registrar envio INSERT IGNORE em CURDATE()', re && re.parameters.jsCode.includes('INSERT IGNORE') && re.parameters.jsCode.includes('discord_envios') && re.parameters.jsCode.includes('CURDATE()'));
if (pe) {
  const helperOnly = pe.parameters.jsCode.split('// ---fim helpers---')[0];
  const chunkTest = new Function(helperOnly + '\n;return chunk2000(arguments[0]);');
  check('chunk2000: <=2000 → 1 parte', chunkTest('a'.repeat(1500)).length === 1);
  check('chunk2000: >2000 → >=2 partes', chunkTest('a'.repeat(4500)).length >= 2);
}
if (re) {
  const regHelpers = re.parameters.jsCode.split('// ---fim helpers---')[0];
  const decidir = new Function(regHelpers + '\n;return decidirRegistros(arguments[0], arguments[1]);');
  const fontes = [
    { json: { tipo: 'reincidencia_analista', destinatario: 'sup|ana' } },
    { json: { tipo: 'reincidencia_analista', destinatario: 'sup|ana' } },
    { json: { tipo: 'reincidencia_equipe', destinatario: 'ger|fiscal' } }
  ];
  let r = decidir([{ json: { statusCode: 500 } }, { json: { statusCode: 204 } }, { json: { statusCode: 204 } }], fontes);
  check('registrar: grupo com parte falha NÃO registra', !r.some(x => x.destinatario === 'sup|ana'));
  check('registrar: grupo todo ok registra', r.some(x => x.destinatario === 'ger|fiscal'));
  r = decidir([{ json: { statusCode: 204 } }, { json: { statusCode: 204 } }, { json: { statusCode: 204 } }], fontes);
  check('registrar: sup|ana (2 partes ok) registra 1x', r.filter(x => x.destinatario === 'sup|ana').length === 1);
}
```

- [ ] **Step 2: Rodar validador para ver falhar**

Run: `node scripts/validate-reincidencia.js`
Expected: FAIL em "preparar envio existe".

- [ ] **Step 3: Adicionar os três nós no gerador**

```js
// preparar envio — idempotência (CURDATE) + chunk 2000
codeNode('preparar envio', [-380, 0], HELPERS + '// ---fim helpers---\n' + MYSQL +
`const entrada = $input.all().map(i => i.json).filter(x => x && x.webhook_url && x.tipo && x.destinatario);
if (!entrada.length) { connection.end(); return []; }

const jaEnviados = await new Promise((resolve, reject) => {
  connection.query("SELECT tipo, destinatario FROM discord_envios WHERE data_ref = CURDATE()", (e, r) => e ? reject(e) : resolve(r));
});
connection.end();
const visto = new Set(jaEnviados.map(r => r.tipo + '|' + r.destinatario));

const saida = [];
for (const m of entrada) {
  if (visto.has(m.tipo + '|' + m.destinatario)) continue; // idempotência
  const partes = chunk2000(m.content);
  partes.forEach((p, idx) => {
    saida.push({ json: { tipo: m.tipo, destinatario: m.destinatario, webhook_url: m.webhook_url, content: p, parte: idx + 1, total_partes: partes.length } });
  });
}
return saida;`);

add({
  parameters: {
    method: 'POST', url: '={{ $json.webhook_url }}',
    sendBody: true, specifyBody: 'json',
    jsonBody: '={{ JSON.stringify({ content: $json.content }) }}',
    options: { batching: { batch: { batchSize: 1, batchInterval: 1200 } }, response: { response: { fullResponse: true } } }
  },
  type: 'n8n-nodes-base.httpRequest', typeVersion: 4.4, position: [-160, 0],
  id: 'reinc-post', name: 'POST Discord', retryOnFail: true, waitBetweenTries: 3000, onError: 'continueRegularOutput'
});

codeNode('registrar envio', [60, 0],
`function decidirRegistros(posts, fontesAll){
  const grupos = {};
  for (let i = 0; i < posts.length; i++) {
    const resp = (posts[i] && posts[i].json) || {};
    const sc = resp.statusCode;
    const ok = (typeof sc === 'number') ? (sc >= 200 && sc < 300) : false;
    const src = ((fontesAll[i] || {}).json) || {};
    if (!src.tipo || !src.destinatario) continue;
    const k = src.tipo + '|' + src.destinatario;
    if (!grupos[k]) grupos[k] = { tipo: src.tipo, destinatario: src.destinatario, todasOk: true };
    if (!ok) grupos[k].todasOk = false;
  }
  return Object.values(grupos).filter(g => g.todasOk).map(g => ({ tipo: g.tipo, destinatario: g.destinatario }));
}
// ---fim helpers---
` + MYSQL +
`const posts = $input.all();
const fontesAll = $('preparar envio').all();
const registros = decidirRegistros(posts, fontesAll);
for (const r of registros) {
  await new Promise((resolve, reject) => connection.query(
    "INSERT IGNORE INTO discord_envios (data_ref, tipo, destinatario, enviado_em) VALUES (CURDATE(), ?, ?, NOW())",
    [r.tipo, r.destinatario], (e, x) => e ? reject(e) : resolve(x)));
}
connection.end();
return $input.all();`);
```

- [ ] **Step 4: Rodar gerador + validador**

Run: `node scripts/build-reincidencia.js && node scripts/validate-reincidencia.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts/build-reincidencia.js scripts/validate-reincidencia.js "projeto/Supervisor IA - Reincidencia.json"
git commit -m "feat: envio Discord B2 (idempotencia CURDATE + registro atomico)"
```

---

### Task 7: Conexões + verificação final

**Files:**
- Modify: `scripts/build-reincidencia.js`
- Modify: `scripts/validate-reincidencia.js`

- [ ] **Step 1: Substituir o trecho de conexões do gerador**

Trocar a linha solitária `connect('Start', 'carregar dados');` pelo bloco completo (antes de `const wf = {`):

```js
// conexões
connect('Start', 'carregar dados');
connect('carregar dados', 'pré-gate analista');
connect('pré-gate analista', 'classificar falhas');
connect('OpenAI Chat', 'classificar falhas', { type: 'ai_languageModel' });
connect('classificar falhas', 'contar reincidencia');
connect('contar reincidencia', 'preparar envio');
connect('preparar envio', 'POST Discord');
connect('POST Discord', 'registrar envio');
```

- [ ] **Step 2: Adicionar checagens de conexão no validador**

```js
// Task 7 — conexões
const C = out.connections;
function liga(de, para, idx) { const s = C[de] && C[de].main && C[de].main[idx || 0]; return Array.isArray(s) && s.some(x => x.node === para); }
function ligaAI(de, para) { const s = C[de] && C[de].ai_languageModel && C[de].ai_languageModel[0]; return Array.isArray(s) && s.some(x => x.node === para); }
check('Start -> carregar dados', liga('Start', 'carregar dados'));
check('carregar dados -> pré-gate analista', liga('carregar dados', 'pré-gate analista'));
check('pré-gate analista -> classificar falhas', liga('pré-gate analista', 'classificar falhas'));
check('OpenAI Chat -> classificar falhas (ai)', ligaAI('OpenAI Chat', 'classificar falhas'));
check('classificar falhas -> contar reincidencia', liga('classificar falhas', 'contar reincidencia'));
check('contar reincidencia -> preparar envio', liga('contar reincidencia', 'preparar envio'));
check('preparar envio -> POST Discord', liga('preparar envio', 'POST Discord'));
check('POST Discord -> registrar envio', liga('POST Discord', 'registrar envio'));
check('todos destinos existem', (() => { const nomes = new Set(out.nodes.map(n => n.name)); for (const de of Object.keys(C)) for (const t of Object.keys(C[de])) for (const g of C[de][t]) for (const c of (g||[])) if (!nomes.has(c.node)) return false; return true; })());
```

- [ ] **Step 3: Rodar gerador + validador (verificação final)**

Run: `node scripts/build-reincidencia.js && node scripts/validate-reincidencia.js`
Expected: PASS em todas. São 9 nós (Start, carregar dados, pré-gate analista, OpenAI Chat, classificar falhas, contar reincidencia, preparar envio, POST Discord, registrar envio) — confirmar no log "nós: 9".

- [ ] **Step 4: Conferir o JSON é parseável e inativo**

Run: `node -e "const w=require('./projeto/Supervisor IA - Reincidencia.json'); console.log('nós', w.nodes.length, 'active', w.active);"`
Expected: `nós 9 active false`.

- [ ] **Step 5: Commit**

```bash
git add scripts/build-reincidencia.js scripts/validate-reincidencia.js "projeto/Supervisor IA - Reincidencia.json"
git commit -m "feat: conexoes B2 + verificacao final do workflow Reincidencia"
```

---

## Notas para o implementador

- **Não toque no n8n nem na produção.** A entrega é o JSON importável + os dois scripts. Os SQLs do B1 (`discord_envios`, `colaborador_discord`) já cobrem o B2 — não criar tabela nova.
- **`new Date()` argless** só aparece no corpo pós-marcador de `carregar dados` (roda dentro do n8n). As funções puras testadas pelo validador (`isoWeekNumber`/`rodarEquipeFor`) recebem a data por argumento — nunca chame `new Date()` dentro delas.
- **Acentos nos nomes de nós**: o nó `pré-gate analista` é referenciado por `$('pré-gate analista')` no nó `contar reincidencia`. Manter o nome idêntico (com acento e hífen) nos dois lugares.
- **Ordem dos itens IA**: o agent preserva a ordem dos itens de entrada, então `classes[i]` alinha com `candidatos[i]` por índice. Não depender de `itemMatching` aqui (o agent pode não expô-lo de forma confiável); o alinhamento posicional é suficiente e é o que os fixtures testam.
- **Convenção de paridade**: semana ISO **par** roda o nível equipe; **ímpar** não. Se a primeira execução cair numa semana ímpar, o nível equipe só dispara na semana seguinte — comportamento esperado.

## Passos manuais do usuário (pós-implementação)

1. Os SQLs já foram aplicados no B1; nada novo a rodar. Garantir que `colaborador_discord` tem os `webhook_url` dos **supervisores** e da **gerência** preenchidos (o B2 só envia para esses papéis).
2. Importar `projeto/Supervisor IA - Reincidencia.json`.
3. Conferir a credencial OpenAI e o modelo `gpt-4.1-mini`.
4. Confirmar o **fuso do servidor n8n** (a segunda 07:30 é horário do servidor) e a **paridade da semana** desejada para o nível equipe.
5. Testar manualmente (Execute Workflow) sobre um período com falhas; conferir cards de analista (→ supervisor), cards de equipe em semana par (→ gerência), idempotência (rodar 2x não duplica) e truncamento 2000.
6. Ativar o Schedule.

## Critérios de aceite (do spec)

- [ ] Analista com mesma categoria de falha ≥2 tickets em 7d gera card ao(s) supervisor(es).
- [ ] Em semanas alternadas, categoria afetando 2+ analistas em 14d gera card à gerência.
- [ ] Contagem 100% determinística (JS); IA só classifica em taxonomia fixa.
- [ ] Idempotente por card (chave composta), respeita 2000 chars e registro atômico 2xx.
- [ ] Entregue como arquivo importável + scripts, sem SQL novo e sem tocar no n8n/produção.
