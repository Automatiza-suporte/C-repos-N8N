# Supervisor IA — Bloco B1 (Comunicação diária Discord) — Plano de Implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Gerar `projeto/Supervisor IA - Comunicacao Discord.json` (workflow n8n importável) + `sql/colaborador_discord.sql` (com roster) + `sql/discord_envios.sql`, que toda manhã (07:00) lê a `ticket_analise_ia` do dia anterior das 7 equipes e envia ao Discord: feedback individual, rankings, alertas e relatório gerencial — sem tocar no n8n nem na produção.

**Architecture:** Script gerador determinístico (`scripts/build-discord.js`) monta o workflow com helpers compartilhados (normalização, roteamento por equipe, truncamento 2000 chars) escritos uma vez. Os 4 ramos (feedback/ranking/alerta/gerencial) leem os dados carregados de `$('carregar dados')`, calculam, e produzem itens `{tipo, destinatario, webhook_url, content}` que convergem num enviador unificado (idempotência → chunk → POST → registra). Validador (`scripts/validate-discord.js`) checa estrutura e **executa** os nós Code de lógica pura contra fixtures.

**Tech Stack:** Node.js (`fs`), workflow JSON n8n, MySQL (`mysql` lib), LangChain agent + OpenAI gpt-4.1-mini, Discord webhooks (HTTP).

---

## Estrutura de arquivos

- **Criar:** `sql/colaborador_discord.sql` — DDL + roster (7 equipes, supervisores, gerente).
- **Criar:** `sql/discord_envios.sql` — DDL idempotência.
- **Criar:** `scripts/build-discord.js` — gerador.
- **Criar:** `scripts/validate-discord.js` — validador + fixtures.
- **Gerado:** `projeto/Supervisor IA - Comunicacao Discord.json` (no `.gitignore`).
- **Não tocar:** produção, Bloco A, n8n.

**Contratos de dados (mantidos entre tarefas):**
- `carregar dados` → 1 item: `{ analises:[...], hist:[...], mapa:[...] }`.
  - `analises[]`: `{ ticket_id, equipe, responsavel_ticket, nota, sentimento_cliente, risco_cancelamento, qualidade_atendimento, tempo_resolucao_horas, classificacao_ticket, falhas }`.
  - `hist[]`: `{ equipe, dia, volume, nota_media, qtd_risco_alto, qtd_sent_neg }` (7 dias, por equipe/dia).
  - `mapa[]`: `{ nome_normalizado, nome_exibicao, equipe, papel, webhook_url, ativo }`.
- Cada ramo → itens `{ tipo, destinatario, webhook_url, content }` (`tipo` ∈ feedback|ranking|alerta|gerencial).

**Fluxo de nós:**
```
Start(07:00) → carregar dados → (4 ramos em paralelo a partir de 'carregar dados')
  feedback:  agregar analistas → feedback IA(mini) → montar feedback ┐
  ranking:   calcular rankings ───────────────────────────────────────┤
  alerta:    detectar alertas ─────────────────────────────────────────┤→ preparar envio → POST Discord → registrar envio
  gerencial: agregar equipes → gerencial IA(mini) → montar gerencial ──┘
OpenAI Chat(mini) ─ai_languageModel→ feedback IA  e  gerencial IA
```
`preparar envio` faz idempotência (consulta discord_envios) + truncamento 2000. `registrar envio` insere com INSERT IGNORE.

**Nota git:** repo já inicializado. A saída entra no `.gitignore`. Commits por tarefa.

---

### Task 1: SQL — `colaborador_discord` (com roster) + `discord_envios`

**Files:**
- Create: `sql/colaborador_discord.sql`
- Create: `sql/discord_envios.sql`

- [ ] **Step 1: Escrever `sql/discord_envios.sql`**

```sql
CREATE TABLE IF NOT EXISTS discord_envios (
  id INT AUTO_INCREMENT PRIMARY KEY,
  data_ref DATE,
  tipo VARCHAR(30),
  destinatario VARCHAR(150),
  enviado_em DATETIME,
  UNIQUE KEY uniq_envio (data_ref, tipo, destinatario)
);
```

- [ ] **Step 2: Escrever `sql/colaborador_discord.sql` (DDL + roster)**

```sql
CREATE TABLE IF NOT EXISTS colaborador_discord (
  id INT AUTO_INCREMENT PRIMARY KEY,
  nome_normalizado VARCHAR(150),
  nome_exibicao VARCHAR(150),
  equipe VARCHAR(100),
  papel VARCHAR(20),
  webhook_url VARCHAR(500),
  ativo CHAR(1) DEFAULT 'S',
  UNIQUE KEY uniq_pessoa_papel_equipe (nome_normalizado, papel, equipe)
);

INSERT IGNORE INTO colaborador_discord (nome_normalizado, nome_exibicao, equipe, papel, webhook_url) VALUES
-- Equipe Vermelha
('breno soares nepomuceno','BRENO SOARES NEPOMUCENO','Equipe Vermelha','analista',''),
('heitor pereira santos','HEITOR PEREIRA SANTOS','Equipe Vermelha','analista',''),
('marco antonio queiroz ribeiro','MARCO ANTONIO QUEIROZ RIBEIRO','Equipe Vermelha','analista',''),
('marcone alves','MARCONE ALVES','Equipe Vermelha','analista',''),
('alisson gabriel','ALISSON GABRIEL','Equipe Vermelha','analista',''),
('hugo sanches','HUGO SANCHES','Equipe Vermelha','analista',''),
('tiago nunes','TIAGO NUNES','Equipe Vermelha','analista',''),
('jose augusto - automatiza sistema','JOSE AUGUSTO - AUTOMATIZA SISTEMA','Equipe Vermelha','analista',''),
('victor modesto','Víctor Modesto','Equipe Vermelha','supervisor',''),
-- Equipe Amarela
('brendon thiago','Brendon Thiago','Equipe Amarela','analista',''),
('jose leone','JOSE LEONE','Equipe Amarela','analista',''),
('jardel mota silva','JARDEL MOTA SILVA','Equipe Amarela','analista',''),
('henrique - automatiza sistemas','Henrique - Automatiza Sistemas','Equipe Amarela','analista',''),
('marcos guilherme','MARCOS GUILHERME','Equipe Amarela','analista',''),
('cristiano almeida','CRISTIANO ALMEIDA','Equipe Amarela','analista',''),
('joao almeida soares','JOAO ALMEIDA SOARES','Equipe Amarela','analista',''),
('felipe alquimim','felipe alquimim','Equipe Amarela','supervisor',''),
-- Banco de Dados
('erick carlos fonseca dos santos','ERICK CARLOS FONSECA DOS SANTOS','Banco de Dados','analista',''),
('matheus goncalves dias','MATHEUS GONCALVES DIAS','Banco de Dados','analista',''),
('pedro mendes goncalves','PEDRO MENDES GONCALVES','Banco de Dados','analista',''),
('ronaldo linhares','RONALDO LINHARES','Banco de Dados','analista',''),
('luiz gabriel pereira oliveira','LUIZ GABRIEL PEREIRA OLIVEIRA','Banco de Dados','supervisor',''),
-- Equipe Verde
('emerson mendes dias','EMERSON MENDES DIAS','Equipe Verde','analista',''),
('adryan pedro','Adryan Pedro','Equipe Verde','analista',''),
('reynan ortiz','REYNAN ORTIZ','Equipe Verde','analista',''),
('madson','Madson','Equipe Verde','analista',''),
('samuel catulino','SAMUEL CATULINO','Equipe Verde','analista',''),
('thallisson rodrigues','Thallisson Rodrigues','Equipe Verde','analista',''),
('bruno dantas','BRUNO DANTAS','Equipe Verde','analista',''),
('cleuber pereira de almeida    c','CLEUBER PEREIRA DE ALMEIDA','Equipe Verde','analista',''),
('gabriel mesquita','Gabriel Mesquita','Equipe Verde','analista',''),
('wesley  veloso','Wesley Veloso','Equipe Verde','supervisor',''),
-- Equipe Azul
('sabrina ramos barbosa','SABRINA RAMOS BARBOSA','Equipe Azul','analista',''),
('vitor gabriel ferreira santos','Vitor Gabriel Ferreira santos','Equipe Azul','analista',''),
('marco antonio alves','MARCO ANTONIO ALVES','Equipe Azul','analista',''),
('jose augusto - automatiza sistema','JOSE AUGUSTO - AUTOMATIZA SISTEMA','Equipe Azul','analista',''),
('victor oliveira mendes','VICTOR OLIVEIRA MENDES','Equipe Azul','analista',''),
('geovane dutra caetano de matos','Geovane Dutra Caetano de Matos','Equipe Azul','analista',''),
('maria nunes','Maria Nunes','Equipe Azul','analista',''),
('gabriel francisco siqueira de andrade','GABRIEL FRANCISCO SIQUEIRA DE ANDRADE','Equipe Azul','analista',''),
('tadeu felipe','Tadeu Felipe','Equipe Azul','supervisor',''),
-- Fiscal
('daniel juneo ferreira','DANIEL JUNEO FERREIRA','Fiscal','analista',''),
('nilglauber','NILGLAUBER','Fiscal','analista',''),
('arthur s. aquino alkimim','ARTHUR S. AQUINO ALKIMIM','Fiscal','analista',''),
('rodrigo dias rocha','RODRIGO DIAS ROCHA','Fiscal','supervisor',''),
-- Receptivo Automatiza
('pedro henrique veloso souza','Pedro Henrique Veloso Souza','Receptivo Automatiza','analista',''),
('felipe alquimim','felipe alquimim','Receptivo Automatiza','supervisor',''),
-- Gerência
('felipe alquimim','felipe alquimim','','gerente','');
```

- [ ] **Step 3: Validar parse dos dois arquivos**

```bash
cd "C:/repos/N8N" && node -e "for(const f of ['sql/colaborador_discord.sql','sql/discord_envios.sql']){const s=require('fs').readFileSync(f,'utf8'); if(!/CREATE TABLE/i.test(s)) throw new Error('sem CREATE em '+f); console.log(f,'ok',s.split(/\n/).length,'linhas');}"
```
Expected: ambos "ok".

- [ ] **Step 4: Commit**

```bash
cd "C:/repos/N8N" && git add sql/colaborador_discord.sql sql/discord_envios.sql && git commit -m "feat: SQL colaborador_discord (roster) + discord_envios"
```

---

### Task 2: Esqueleto gerador + validador

**Files:**
- Create: `scripts/build-discord.js`
- Create: `scripts/validate-discord.js`

- [ ] **Step 1: Escrever o validador (falha esperada)**

Create `scripts/validate-discord.js`:

```js
const fs = require('fs');
const path = require('path');
const OUT = path.join(__dirname, '..', 'projeto', 'Supervisor IA - Comunicacao Discord.json');

const fails = [];
function check(desc, cond) {
  if (cond) console.log('  ok  -', desc);
  else { console.log('FAIL  -', desc); fails.push(desc); }
}
function runCode(jsCode, argNames, args) { return new Function(...argNames, jsCode)(...args); }

if (!fs.existsSync(OUT)) { console.log('FAIL  - saída não existe:', OUT); process.exit(1); }
const out = JSON.parse(fs.readFileSync(OUT, 'utf8'));
const byName = {}; for (const n of out.nodes) byName[n.name] = n;

// Task 2
check('JSON com nodes/connections', Array.isArray(out.nodes) && typeof out.connections === 'object');
check('workflow inativo', out.active === false);
check('Start scheduleTrigger 07:00', byName['Start'] && byName['Start'].type === 'n8n-nodes-base.scheduleTrigger' && JSON.stringify(byName['Start'].parameters).includes('7'));

// Compila todos os nós Code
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

- [ ] **Step 2: Rodar e confirmar falha**

```bash
cd "C:/repos/N8N" && node scripts/validate-discord.js
```
Expected: FAIL — "saída não existe".

- [ ] **Step 3: Escrever o esqueleto do gerador**

Create `scripts/build-discord.js`:

```js
const fs = require('fs');
const path = require('path');
const OUT = path.join(__dirname, '..', 'projeto', 'Supervisor IA - Comunicacao Discord.json');

const MYSQL = "const mysql = require('mysql');\nconst connection = mysql.createConnection({ host: '127.0.0.1', user: 'n8n', password: 'senha123', database: 'movidesk', port: 3306 });\n\n";

// Helpers compartilhados (injetados nos nós Code)
const HELPERS = `
function norm(s){ return String(s == null ? '' : s).trim().toLowerCase(); }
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

// Roteamento: requer 'mapa' (array colaborador_discord) no escopo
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
  return add({ parameters: Object.assign({ jsCode }, extra || {}), type: 'n8n-nodes-base.code', typeVersion: 2, position: pos, id: 'disc-' + name.replace(/\\W+/g, '-').toLowerCase(), name });
}
function connect(from, to, opts) {
  opts = opts || {}; const type = opts.type || 'main'; const outIdx = opts.outIndex || 0;
  connections[from] = connections[from] || {};
  connections[from][type] = connections[from][type] || [];
  while (connections[from][type].length <= outIdx) connections[from][type].push([]);
  connections[from][type][outIdx].push({ node: to, type, index: opts.inIndex || 0 });
}

// Start
add({
  parameters: { rule: { interval: [{ field: 'days', triggerAtHour: 7 }] } },
  type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.3, position: [-1400, 0],
  id: 'disc-start', name: 'Start'
});

// === nós adicionados nas próximas tarefas ===

const wf = {
  name: 'Supervisor IA - Comunicacao Discord',
  nodes, connections, pinData: {}, active: false,
  settings: { executionOrder: 'v1' }, meta: { templateCredsSetupCompleted: true }, tags: []
};
fs.writeFileSync(OUT, JSON.stringify(wf, null, 2), 'utf8');
console.log('gerado:', OUT, '| nós:', nodes.length);
```

- [ ] **Step 4: .gitignore + rodar**

```bash
cd "C:/repos/N8N" && printf "projeto/Supervisor IA - Comunicacao Discord.json\n" >> .gitignore && node scripts/build-discord.js && node scripts/validate-discord.js
```
Expected: "nós: 1"; "TODAS as verificações passaram".

- [ ] **Step 5: Commit**

```bash
cd "C:/repos/N8N" && git add scripts/build-discord.js scripts/validate-discord.js .gitignore && git commit -m "feat: esqueleto gerador/validador Comunicacao Discord"
```

---

### Task 3: Nó `carregar dados` (3 queries MySQL)

**Files:**
- Modify: `scripts/build-discord.js`, `scripts/validate-discord.js`

- [ ] **Step 1: Asserts (falha esperada)**

Em `scripts/validate-discord.js`, antes de `if (fails.length)`:

```js
// Task 3
const cd = byName['carregar dados'];
check('carregar dados existe (Code)', !!cd && cd.type === 'n8n-nodes-base.code');
check('carregar dados lê D-1 + 7 equipes', cd && cd.parameters.jsCode.includes('CURDATE() - INTERVAL 1 DAY') && cd.parameters.jsCode.includes('Receptivo Automatiza'));
check('carregar dados monta hist 7 dias', cd && cd.parameters.jsCode.includes('INTERVAL 7 DAY') && cd.parameters.jsCode.includes('qtd_risco_alto') && cd.parameters.jsCode.includes('qtd_sent_neg'));
check('carregar dados lê colaborador_discord', cd && cd.parameters.jsCode.includes('colaborador_discord'));
check('carregar dados retorna analises/hist/mapa', cd && cd.parameters.jsCode.includes('analises') && cd.parameters.jsCode.includes('hist') && cd.parameters.jsCode.includes('mapa'));
```

- [ ] **Step 2: Rodar e confirmar falha**

```bash
cd "C:/repos/N8N" && node scripts/build-discord.js && node scripts/validate-discord.js
```
Expected: FAIL nos asserts da Task 3.

- [ ] **Step 3: Adicionar o nó no gerador**

Em `scripts/build-discord.js`, após o nó Start:

```js
codeNode('carregar dados', [-1200, 0], MYSQL +
`const equipes = ['equipe vermelha','equipe amarela','banco de dados','equipe verde','equipe azul','fiscal','receptivo automatiza'];

function q(sql, params) {
  return new Promise((resolve, reject) => connection.query(sql, params, (e, r) => e ? reject(e) : resolve(r)));
}

const analises = await q(
  \`SELECT ticket_id, equipe, responsavel_ticket, nota, sentimento_cliente, risco_cancelamento,
          qualidade_atendimento, tempo_resolucao_horas, classificacao_ticket, falhas
   FROM ticket_analise_ia
   WHERE DATE(data_finalizacao) = CURDATE() - INTERVAL 1 DAY
     AND LOWER(TRIM(equipe)) IN (?)\`,
  [equipes]
);

const hist = await q(
  \`SELECT TRIM(equipe) AS equipe, DATE(data_finalizacao) AS dia,
          COUNT(*) AS volume,
          AVG(nota) AS nota_media,
          SUM(LOWER(TRIM(risco_cancelamento)) = 'alto') AS qtd_risco_alto,
          SUM(LOWER(TRIM(sentimento_cliente)) = 'negativo') AS qtd_sent_neg
   FROM ticket_analise_ia
   WHERE DATE(data_finalizacao) BETWEEN CURDATE() - INTERVAL 7 DAY AND CURDATE() - INTERVAL 1 DAY
     AND LOWER(TRIM(equipe)) IN (?)
   GROUP BY TRIM(equipe), DATE(data_finalizacao)\`,
  [equipes]
);

const mapa = await q("SELECT nome_normalizado, nome_exibicao, equipe, papel, webhook_url, ativo FROM colaborador_discord WHERE ativo = 'S'");

connection.end();
return [{ json: { analises, hist, mapa } }];`);
```

- [ ] **Step 4: Rodar e confirmar**

```bash
cd "C:/repos/N8N" && node scripts/build-discord.js && node scripts/validate-discord.js
```
Expected: asserts da Task 3 passam.

- [ ] **Step 5: Commit**

```bash
cd "C:/repos/N8N" && git add scripts/ && git commit -m "feat: carregar dados (analises D-1, hist 7d, mapa)"
```

---

### Task 4: Nó `agregar analistas` + fixtures

**Files:**
- Modify: `scripts/build-discord.js`, `scripts/validate-discord.js`

- [ ] **Step 1: Asserts + fixtures (falha esperada)**

Em `scripts/validate-discord.js`, antes de `if (fails.length)`:

```js
// Task 4
const aa = byName['agregar analistas'];
check('agregar analistas existe', !!aa && aa.type === 'n8n-nodes-base.code');
if (aa) {
  const dados = { analises: [
    { responsavel_ticket: 'João Silva', equipe: 'Fiscal', nota: 9, sentimento_cliente: 'positivo', risco_cancelamento: 'baixo', qualidade_atendimento: 'otima', tempo_resolucao_horas: '2.0', falhas: '' },
    { responsavel_ticket: 'joão silva ', equipe: 'Fiscal', nota: 8, sentimento_cliente: 'neutro', risco_cancelamento: 'baixo', qualidade_atendimento: 'boa', tempo_resolucao_horas: '4.0', falhas: 'demora no retorno' },
    { responsavel_ticket: 'João Silva', equipe: 'Fiscal', nota: 7, sentimento_cliente: 'negativo', risco_cancelamento: 'alto', qualidade_atendimento: 'boa', tempo_resolucao_horas: '6.0', falhas: '' }
  ], hist: [], mapa: [] };
  const $mock = () => ({ first: () => ({ json: dados }), all: () => [{ json: dados }] });
  const r = runCode(aa.parameters.jsCode, ['$'], [$mock]);
  check('agg: 1 analista (normaliza nome)', r.length === 1);
  check('agg: qtd=3', r[0].json.qtd === 3);
  check('agg: nota_media=8', Math.abs(r[0].json.nota_media - 8) < 0.01);
  check('agg: sentimentos', r[0].json.sent.positivo === 1 && r[0].json.sent.neutro === 1 && r[0].json.sent.negativo === 1);
  check('agg: risco_alto=1', r[0].json.risco_alto === 1);
  check('agg: equipes inclui Fiscal', r[0].json.equipes.includes('Fiscal'));
  check('agg: coleta falhas não vazias', r[0].json.falhas.length === 1);
}
```

- [ ] **Step 2: Rodar e confirmar falha**

```bash
cd "C:/repos/N8N" && node scripts/build-discord.js && node scripts/validate-discord.js
```
Expected: FAIL nos asserts da Task 4.

- [ ] **Step 3: Adicionar o nó no gerador**

Em `scripts/build-discord.js`, após `carregar dados`:

```js
codeNode('agregar analistas', [-1000, -300], HELPERS +
`const dados = $('carregar dados').first().json;
const grupos = {};

for (const t of dados.analises) {
  const k = norm(t.responsavel_ticket);
  if (!k) continue;
  if (!grupos[k]) grupos[k] = {
    nome_normalizado: k, nome_exibicao: String(t.responsavel_ticket).trim(),
    equipes: [], qtd: 0, somaNota: 0, nNota: 0,
    sent: { positivo: 0, neutro: 0, negativo: 0 },
    somaTempo: 0, nTempo: 0, risco_alto: 0,
    qualidade: { otima: 0, boa: 0, regular: 0, ruim: 0 }, falhas: []
  };
  const g = grupos[k];
  g.qtd++;
  if (!g.equipes.includes(String(t.equipe).trim())) g.equipes.push(String(t.equipe).trim());
  const nt = num(t.nota); if (nt !== null) { g.somaNota += nt; g.nNota++; }
  const s = norm(t.sentimento_cliente); if (g.sent[s] !== undefined) g.sent[s]++;
  const tempo = num(t.tempo_resolucao_horas); if (tempo !== null) { g.somaTempo += tempo; g.nTempo++; }
  if (norm(t.risco_cancelamento) === 'alto') g.risco_alto++;
  const ql = norm(t.qualidade_atendimento); if (g.qualidade[ql] !== undefined) g.qualidade[ql]++;
  const f = String(t.falhas == null ? '' : t.falhas).trim();
  if (f && g.falhas.length < 5) g.falhas.push(f);
}

return Object.values(grupos).map(g => ({ json: {
  tipo: 'feedback',
  nome_normalizado: g.nome_normalizado, nome_exibicao: g.nome_exibicao,
  equipes: g.equipes, qtd: g.qtd,
  nota_media: g.nNota ? Number((g.somaNota / g.nNota).toFixed(2)) : null,
  sent: g.sent, tempo_medio: g.nTempo ? Number((g.somaTempo / g.nTempo).toFixed(2)) : null,
  risco_alto: g.risco_alto, qualidade: g.qualidade, falhas: g.falhas
} }));`);
```

- [ ] **Step 4: Rodar e confirmar**

```bash
cd "C:/repos/N8N" && node scripts/build-discord.js && node scripts/validate-discord.js
```
Expected: asserts da Task 4 passam.

- [ ] **Step 5: Commit**

```bash
cd "C:/repos/N8N" && git add scripts/ && git commit -m "feat: agregar analistas (metricas por pessoa)"
```

---

### Task 5: Nó `calcular rankings` + fixtures

**Files:**
- Modify: `scripts/build-discord.js`, `scripts/validate-discord.js`

- [ ] **Step 1: Asserts + fixtures (falha esperada)**

Em `scripts/validate-discord.js`, antes de `if (fails.length)`:

```js
// Task 5
const cr = byName['calcular rankings'];
check('calcular rankings existe', !!cr && cr.type === 'n8n-nodes-base.code');
if (cr) {
  const mkT = (nome, nota) => ({ responsavel_ticket: nome, equipe: 'Fiscal', nota, tempo_resolucao_horas: '3.0' });
  const analises = [];
  for (let i = 0; i < 4; i++) analises.push(mkT('Ana', 10));   // 4 tickets nota 10
  analises.push(mkT('Bob', 10)); analises.push(mkT('Bob', 10)); // 2 tickets (abaixo do min 3)
  const dados = { analises, hist: [], mapa: [
    { nome_normalizado: 'sup', papel: 'supervisor', equipe: 'Fiscal', webhook_url: 'http://w/sup', ativo: 'S' },
    { nome_normalizado: 'ger', papel: 'gerente', equipe: '', webhook_url: 'http://w/ger', ativo: 'S' }
  ] };
  const $mock = () => ({ first: () => ({ json: dados }), all: () => [{ json: dados }] });
  const r = runCode(cr.parameters.jsCode, ['$'], [$mock]);
  check('rankings: gera itens de ranking', r.length > 0 && r.every(x => x.json.tipo === 'ranking'));
  check('rankings: destinos sup + gerencia', r.some(x => x.json.destinatario === 'sup') && r.some(x => x.json.destinatario === 'ger'));
  check('rankings: respeita min 3 tickets (Ana no topo de nota, Bob fora)', r[0].json.content.includes('Ana') && !r[0].json.content.includes('Bob'));
}
```

- [ ] **Step 2: Rodar e confirmar falha**

```bash
cd "C:/repos/N8N" && node scripts/build-discord.js && node scripts/validate-discord.js
```
Expected: FAIL nos asserts da Task 5.

- [ ] **Step 3: Adicionar o nó no gerador**

Em `scripts/build-discord.js`, após `agregar analistas`:

```js
codeNode('calcular rankings', [-1000, -100], HELPERS + ROUTING +
`const dados = $('carregar dados').first().json;
const mapa = dados.mapa;
const MIN_TICKETS = 3;

const por = {};
for (const t of dados.analises) {
  const k = norm(t.responsavel_ticket); if (!k) continue;
  if (!por[k]) por[k] = { nome: String(t.responsavel_ticket).trim(), qtd: 0, somaNota: 0, nNota: 0, somaTempo: 0, nTempo: 0 };
  const g = por[k]; g.qtd++;
  const nt = num(t.nota); if (nt !== null) { g.somaNota += nt; g.nNota++; }
  const tp = num(t.tempo_resolucao_horas); if (tp !== null) { g.somaTempo += tp; g.nTempo++; }
}
const arr = Object.values(por).map(g => ({
  nome: g.nome, qtd: g.qtd,
  nota_media: g.nNota ? g.somaNota / g.nNota : 0,
  tempo_medio: g.nTempo ? g.somaTempo / g.nTempo : null
}));

function top(lista, fmt) { return lista.slice(0, 10).map((x, i) => (i + 1) + '. ' + fmt(x)).join('\\n') || '(sem dados)'; }

const topNota = arr.filter(x => x.qtd >= MIN_TICKETS).sort((a, b) => b.nota_media - a.nota_media);
const topProd = arr.slice().sort((a, b) => b.qtd - a.qtd);
const topTempo = arr.filter(x => x.tempo_medio !== null).sort((a, b) => a.tempo_medio - b.tempo_medio);
const topGeral = arr.filter(x => x.qtd >= MIN_TICKETS)
  .map(x => ({ nome: x.nome, score: x.nota_media + Math.min(x.qtd, 20) / 20 }))
  .sort((a, b) => b.score - a.score);

const content = [
  '**🏆 Ranking diário**',
  '',
  '__TOP 10 — Maiores notas__ (mín. ' + MIN_TICKETS + ' tickets)',
  top(topNota, x => x.nome + ' — ' + x.nota_media.toFixed(2)),
  '',
  '__TOP 10 — Produtividade__',
  top(topProd, x => x.nome + ' — ' + x.qtd + ' tickets'),
  '',
  '__TOP 10 — Menor tempo médio__',
  top(topTempo, x => x.nome + ' — ' + x.tempo_medio.toFixed(2) + 'h'),
  '',
  '__TOP 10 — Melhores atendentes__',
  top(topGeral, x => x.nome)
].join('\\n');

const destinos = [].concat(
  ativos().filter(m => m.papel === 'supervisor').map(m => ({ destinatario: m.nome_normalizado, webhook_url: m.webhook_url })),
  gerencia()
);
return destinos.map(d => ({ json: { tipo: 'ranking', destinatario: d.destinatario, webhook_url: d.webhook_url, content } }));`);
```

- [ ] **Step 4: Rodar e confirmar**

```bash
cd "C:/repos/N8N" && node scripts/build-discord.js && node scripts/validate-discord.js
```
Expected: asserts da Task 5 passam.

- [ ] **Step 5: Commit**

```bash
cd "C:/repos/N8N" && git add scripts/ && git commit -m "feat: calcular rankings (TOP 10) + roteamento"
```

---

### Task 6: Nó `detectar alertas` (4 sinais) + fixtures

**Files:**
- Modify: `scripts/build-discord.js`, `scripts/validate-discord.js`

- [ ] **Step 1: Asserts + fixtures (falha esperada)**

Em `scripts/validate-discord.js`, antes de `if (fails.length)`:

```js
// Task 6
const dal = byName['detectar alertas'];
check('detectar alertas existe', !!dal && dal.type === 'n8n-nodes-base.code');
if (dal) {
  // hist: 6 dias com volume 10, nota 8, risco 0, neg 0
  const hist = [];
  for (let i = 2; i <= 7; i++) hist.push({ equipe: 'Fiscal', dia: '2026-06-0' + i, volume: 10, nota_media: 8, qtd_risco_alto: 0, qtd_sent_neg: 0 });
  // D-1: volume 25 (>+50% vs média 10), nota 6 (<7), 3 risco alto, 3 sent neg
  const analises = [];
  for (let i = 0; i < 25; i++) analises.push({
    equipe: 'Fiscal', responsavel_ticket: 'x', nota: 6,
    risco_cancelamento: i < 3 ? 'alto' : 'baixo',
    sentimento_cliente: i < 3 ? 'negativo' : 'neutro'
  });
  const mapa = [
    { nome_normalizado: 'sup', papel: 'supervisor', equipe: 'Fiscal', webhook_url: 'http://w/sup', ativo: 'S' },
    { nome_normalizado: 'ger', papel: 'gerente', equipe: '', webhook_url: 'http://w/ger', ativo: 'S' }
  ];
  const dados = { analises, hist, mapa };
  const $mock = () => ({ first: () => ({ json: dados }), all: () => [{ json: dados }] });
  const r = runCode(dal.parameters.jsCode, ['$'], [$mock]);
  check('alertas: gera itens de alerta', r.length > 0 && r.every(x => x.json.tipo === 'alerta'));
  const c = r[0].json.content;
  check('alertas: dispara volume', /volume/i.test(c));
  check('alertas: dispara nota', /nota/i.test(c));
  check('alertas: dispara risco', /risco/i.test(c));
  check('alertas: dispara sentimento', /sentimento/i.test(c));
  check('alertas: destinos sup+gerencia', r.some(x => x.json.destinatario === 'sup') && r.some(x => x.json.destinatario === 'ger'));

  // sem desvio => nenhum alerta
  const calmo = { analises: [{ equipe: 'Fiscal', nota: 9, risco_cancelamento: 'baixo', sentimento_cliente: 'positivo' }], hist, mapa };
  const r2 = runCode(dal.parameters.jsCode, ['$'], [() => ({ first: () => ({ json: calmo }), all: () => [{ json: calmo }] })]);
  check('alertas: sem desvio => 0 alertas', r2.length === 0);
}
```

- [ ] **Step 2: Rodar e confirmar falha**

```bash
cd "C:/repos/N8N" && node scripts/build-discord.js && node scripts/validate-discord.js
```
Expected: FAIL nos asserts da Task 6.

- [ ] **Step 3: Adicionar o nó no gerador**

Em `scripts/build-discord.js`, após `calcular rankings`:

```js
codeNode('detectar alertas', [-1000, 100], HELPERS + ROUTING +
`const dados = $('carregar dados').first().json;
const mapa = dados.mapa;

// média 7d por equipe
const histPorEquipe = {};
for (const h of dados.hist) {
  const k = norm(h.equipe);
  if (!histPorEquipe[k]) histPorEquipe[k] = { vol: [], risco: [], neg: [] };
  histPorEquipe[k].vol.push(num(h.volume) || 0);
  histPorEquipe[k].risco.push(num(h.qtd_risco_alto) || 0);
  histPorEquipe[k].neg.push(num(h.qtd_sent_neg) || 0);
}
function media(a){ return a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0; }

// agregado D-1 por equipe
const d1 = {};
for (const t of dados.analises) {
  const k = norm(t.equipe);
  if (!d1[k]) d1[k] = { equipe: String(t.equipe).trim(), volume: 0, somaNota: 0, nNota: 0, risco: 0, neg: 0 };
  const g = d1[k]; g.volume++;
  const nt = num(t.nota); if (nt !== null) { g.somaNota += nt; g.nNota++; }
  if (norm(t.risco_cancelamento) === 'alto') g.risco++;
  if (norm(t.sentimento_cliente) === 'negativo') g.neg++;
}

const itens = [];
for (const k of Object.keys(d1)) {
  const g = d1[k];
  const base = histPorEquipe[k] || { vol: [], risco: [], neg: [] };
  const mVol = media(base.vol), mRisco = media(base.risco), mNeg = media(base.neg);
  const notaMedia = g.nNota ? g.somaNota / g.nNota : null;
  const sinais = [];

  if (mVol > 0 && Math.abs(g.volume - mVol) / mVol > 0.5)
    sinais.push('Volume: ' + g.volume + ' vs média ' + mVol.toFixed(1) + ' (' + (g.volume >= mVol ? '+' : '') + (((g.volume - mVol) / mVol) * 100).toFixed(0) + '%)');
  if (notaMedia !== null && notaMedia < 7)
    sinais.push('Nota média do dia: ' + notaMedia.toFixed(2) + ' (< 7)');
  if (g.risco >= Math.max(2, mRisco * 1.5))
    sinais.push('Pico de risco alto: ' + g.risco + ' (média ' + mRisco.toFixed(1) + ')');
  if (g.neg >= Math.max(2, mNeg * 1.5))
    sinais.push('Pico de sentimento negativo: ' + g.neg + ' (média ' + mNeg.toFixed(1) + ')');

  if (!sinais.length) continue;

  const content = ['**⚠️ Alerta operacional — ' + g.equipe + '**', '', ...sinais.map(s => '• ' + s), '', 'Investigar causa.'].join('\\n');
  const destinos = [].concat(supervisoresEquipe(g.equipe), gerencia());
  for (const d of destinos) itens.push({ json: { tipo: 'alerta', destinatario: d.destinatario, webhook_url: d.webhook_url, content } });
}
return itens;`);
```

- [ ] **Step 4: Rodar e confirmar**

```bash
cd "C:/repos/N8N" && node scripts/build-discord.js && node scripts/validate-discord.js
```
Expected: asserts da Task 6 passam.

- [ ] **Step 5: Commit**

```bash
cd "C:/repos/N8N" && git add scripts/ && git commit -m "feat: detectar alertas (4 sinais vs media 7d)"
```

---

### Task 7: Nó `agregar equipes` (para o relatório gerencial) + fixtures

**Files:**
- Modify: `scripts/build-discord.js`, `scripts/validate-discord.js`

- [ ] **Step 1: Asserts + fixtures (falha esperada)**

Em `scripts/validate-discord.js`, antes de `if (fails.length)`:

```js
// Task 7
const ae = byName['agregar equipes'];
check('agregar equipes existe', !!ae && ae.type === 'n8n-nodes-base.code');
if (ae) {
  const dados = { analises: [
    { equipe: 'Fiscal', nota: 9, risco_cancelamento: 'baixo', classificacao_ticket: 'Fiscal / SNGPC', falhas: 'retorno demorado' },
    { equipe: 'Fiscal', nota: 7, risco_cancelamento: 'alto', classificacao_ticket: 'TEF / Pinpad', falhas: '' }
  ], hist: [], mapa: [] };
  const $mock = () => ({ first: () => ({ json: dados }), all: () => [{ json: dados }] });
  const r = runCode(ae.parameters.jsCode, ['$'], [$mock]);
  check('agg equipes: 1 equipe', r.length === 1 && r[0].json.tipo === 'gerencial_agg');
  check('agg equipes: nome equipe', r[0].json.equipe === 'Fiscal');
  check('agg equipes: qtd=2 e nota média', r[0].json.qtd === 2 && Math.abs(r[0].json.nota_media - 8) < 0.01);
  check('agg equipes: principais assuntos', Array.isArray(r[0].json.principais_assuntos) && r[0].json.principais_assuntos.length >= 1);
}
```

- [ ] **Step 2: Rodar e confirmar falha**

```bash
cd "C:/repos/N8N" && node scripts/build-discord.js && node scripts/validate-discord.js
```
Expected: FAIL nos asserts da Task 7.

- [ ] **Step 3: Adicionar o nó no gerador**

Em `scripts/build-discord.js`, após `detectar alertas`:

```js
codeNode('agregar equipes', [-1000, 320], HELPERS +
`const dados = $('carregar dados').first().json;
const grupos = {};

for (const t of dados.analises) {
  const k = norm(t.equipe); if (!k) continue;
  if (!grupos[k]) grupos[k] = {
    equipe: String(t.equipe).trim(), qtd: 0, somaNota: 0, nNota: 0,
    risco: { baixo: 0, medio: 0, alto: 0 }, assuntos: {}, falhas: []
  };
  const g = grupos[k]; g.qtd++;
  const nt = num(t.nota); if (nt !== null) { g.somaNota += nt; g.nNota++; }
  const rc = norm(t.risco_cancelamento); if (g.risco[rc] !== undefined) g.risco[rc]++;
  const cls = String(t.classificacao_ticket == null ? '' : t.classificacao_ticket).trim();
  if (cls) g.assuntos[cls] = (g.assuntos[cls] || 0) + 1;
  const f = String(t.falhas == null ? '' : t.falhas).trim();
  if (f && g.falhas.length < 5) g.falhas.push(f);
}

return Object.values(grupos).map(g => ({ json: {
  tipo: 'gerencial_agg', equipe: g.equipe, qtd: g.qtd,
  nota_media: g.nNota ? Number((g.somaNota / g.nNota).toFixed(2)) : null,
  risco: g.risco,
  principais_assuntos: Object.entries(g.assuntos).sort((a, b) => b[1] - a[1]).slice(0, 5).map(e => e[0] + ' (' + e[1] + ')'),
  falhas: g.falhas
} }));`);
```

- [ ] **Step 4: Rodar e confirmar**

```bash
cd "C:/repos/N8N" && node scripts/build-discord.js && node scripts/validate-discord.js
```
Expected: asserts da Task 7 passam.

- [ ] **Step 5: Commit**

```bash
cd "C:/repos/N8N" && git add scripts/ && git commit -m "feat: agregar equipes (relatorio gerencial)"
```

---

### Task 8: Nós de IA (OpenAI Chat mini + feedback IA + gerencial IA)

**Files:**
- Modify: `scripts/build-discord.js`, `scripts/validate-discord.js`

- [ ] **Step 1: Asserts (falha esperada)**

Em `scripts/validate-discord.js`, antes de `if (fails.length)`:

```js
// Task 8
const chat = byName['OpenAI Chat'];
const fbIA = byName['feedback IA'];
const gerIA = byName['gerencial IA'];
check('OpenAI Chat é gpt-4.1-mini', chat && chat.type === '@n8n/n8n-nodes-langchain.lmChatOpenAi' && JSON.stringify(chat.parameters.model).includes('gpt-4.1-mini'));
check('feedback IA é agent', fbIA && fbIA.type === '@n8n/n8n-nodes-langchain.agent');
check('feedback IA instrui não inventar números', fbIA && /não invente|nao invente/i.test(fbIA.parameters.text));
check('feedback IA continua em erro', fbIA && fbIA.onError === 'continueRegularOutput');
check('gerencial IA é agent', gerIA && gerIA.type === '@n8n/n8n-nodes-langchain.agent');
check('gerencial IA gera recomendação', gerIA && /recomenda/i.test(gerIA.parameters.text));
```

- [ ] **Step 2: Rodar e confirmar falha**

```bash
cd "C:/repos/N8N" && node scripts/build-discord.js && node scripts/validate-discord.js
```
Expected: FAIL nos asserts da Task 8.

- [ ] **Step 3: Adicionar os nós no gerador**

Em `scripts/build-discord.js`, após `agregar equipes`:

```js
add({
  parameters: { model: { __rl: true, value: 'gpt-4.1-mini', mode: 'list', cachedResultName: 'gpt-4.1-mini' }, options: {} },
  type: '@n8n/n8n-nodes-langchain.lmChatOpenAi', typeVersion: 1.3, position: [-820, 500],
  id: 'disc-chat', name: 'OpenAI Chat',
  credentials: { openAiApi: { id: '2Vtd23TybQm9YpmU', name: 'OpenAI account' } }
});

add({
  parameters: { promptType: 'define', text:
`=Você é um líder de qualidade dando feedback diário a um atendente de suporte. Escreva em português, tom respeitoso e motivador, curto (máx. 6 linhas). Use SOMENTE os dados abaixo; NÃO invente números nem fatos. Liste "Pontos fortes" e "Oportunidades" com base nas métricas e nas falhas.

Atendente: {{ $json.nome_exibicao }}
Tickets resolvidos: {{ $json.qtd }}
Nota média: {{ $json.nota_media }}
Sentimentos (pos/neu/neg): {{ $json.sent.positivo }}/{{ $json.sent.neutro }}/{{ $json.sent.negativo }}
Tempo médio (h): {{ $json.tempo_medio }}
Casos de risco alto: {{ $json.risco_alto }}
Falhas registradas: {{ JSON.stringify($json.falhas) }}`,
    options: {} },
  type: '@n8n/n8n-nodes-langchain.agent', typeVersion: 3.1, position: [-820, 300],
  id: 'disc-fb-ia', name: 'feedback IA', retryOnFail: true, onError: 'continueRegularOutput'
});

add({
  parameters: { promptType: 'define', text:
`=Você é um analista de gestão. Com base SOMENTE nos dados da equipe abaixo, escreva uma recomendação curta (máx. 4 linhas) para o supervisor. NÃO invente números.

Equipe: {{ $json.equipe }}
Tickets: {{ $json.qtd }}
Nota média: {{ $json.nota_media }}
Risco (baixo/medio/alto): {{ $json.risco.baixo }}/{{ $json.risco.medio }}/{{ $json.risco.alto }}
Principais assuntos: {{ JSON.stringify($json.principais_assuntos) }}
Falhas recorrentes: {{ JSON.stringify($json.falhas) }}`,
    options: {} },
  type: '@n8n/n8n-nodes-langchain.agent', typeVersion: 3.1, position: [-820, 100],
  id: 'disc-ger-ia', name: 'gerencial IA', retryOnFail: true, onError: 'continueRegularOutput'
});
```

- [ ] **Step 4: Rodar e confirmar**

```bash
cd "C:/repos/N8N" && node scripts/build-discord.js && node scripts/validate-discord.js
```
Expected: asserts da Task 8 passam.

- [ ] **Step 5: Commit**

```bash
cd "C:/repos/N8N" && git add scripts/ && git commit -m "feat: nos de IA (feedback e gerencial, gpt-4.1-mini)"
```

---

### Task 9: `montar feedback` e `montar gerencial` (consomem a IA, roteiam) + fixtures

**Files:**
- Modify: `scripts/build-discord.js`, `scripts/validate-discord.js`

- [ ] **Step 1: Asserts + fixtures (falha esperada)**

Em `scripts/validate-discord.js`, antes de `if (fails.length)`:

```js
// Task 9
const mf = byName['montar feedback'];
const mg = byName['montar gerencial'];
check('montar feedback existe', !!mf && mf.type === 'n8n-nodes-base.code');
check('montar feedback usa itemMatching', mf && mf.parameters.jsCode.includes('itemMatching'));
check('montar gerencial existe', !!mg && mg.type === 'n8n-nodes-base.code');
if (mf) {
  const agg = { nome_normalizado: 'ana', nome_exibicao: 'Ana', equipes: ['Fiscal'], qtd: 5, nota_media: 9.1, sent: { positivo: 4, neutro: 1, negativo: 0 }, tempo_medio: 2.3, risco_alto: 0, qualidade: {}, falhas: [] };
  const dados = { mapa: [
    { nome_normalizado: 'ana', papel: 'analista', equipe: 'Fiscal', webhook_url: 'http://w/ana', ativo: 'S' },
    { nome_normalizado: 'sup', papel: 'supervisor', equipe: 'Fiscal', webhook_url: 'http://w/sup', ativo: 'S' }
  ] };
  const $mock = (nm) => {
    if (nm === 'carregar dados') return { first: () => ({ json: dados }) };
    if (nm === 'agregar analistas') return { all: () => [{ json: agg }], itemMatching: () => ({ json: agg }) };
  };
  const $input = { all: () => [{ json: { output: 'Pontos fortes: cordialidade. Oportunidades: tempo.' } }] };
  const r = runCode(mf.parameters.jsCode, ['$', '$input'], [$mock, $input]);
  check('feedback: roteia p/ pessoa + supervisor', r.some(x => x.json.destinatario === 'ana') && r.some(x => x.json.destinatario === 'sup'));
  check('feedback: content tem métricas + texto IA', r[0].json.content.includes('9.1') && r[0].json.content.includes('Pontos fortes'));
  check('feedback: tipo feedback', r.every(x => x.json.tipo === 'feedback'));
}
```

- [ ] **Step 2: Rodar e confirmar falha**

```bash
cd "C:/repos/N8N" && node scripts/build-discord.js && node scripts/validate-discord.js
```
Expected: FAIL nos asserts da Task 9.

- [ ] **Step 3: Adicionar os nós no gerador**

Em `scripts/build-discord.js`, após os nós de IA:

```js
codeNode('montar feedback', [-600, 300], HELPERS + ROUTING +
`const dados = $('carregar dados').first().json;
const mapa = dados.mapa;
const fontes = $('agregar analistas').all();
const saida = [];

$input.all().forEach((item, i) => {
  let agg = null;
  try { const m = $('agregar analistas').itemMatching(i); if (m && m.json) agg = m.json; } catch (e) {}
  if (!agg) agg = ((fontes[i] || {}).json) || {};
  if (!agg.nome_normalizado) return;

  const textoIA = String(item.json.output || item.json.text || '').trim();
  const content = [
    '**📊 Feedback diário — ' + (agg.nome_exibicao || '') + '**',
    'Equipe(s): ' + (agg.equipes || []).join(', '),
    'Tickets resolvidos: ' + agg.qtd,
    'Nota média: ' + (agg.nota_media == null ? 'n/d' : agg.nota_media),
    'Sentimentos (pos/neu/neg): ' + agg.sent.positivo + '/' + agg.sent.neutro + '/' + agg.sent.negativo,
    'Tempo médio: ' + (agg.tempo_medio == null ? 'n/d' : agg.tempo_medio + 'h'),
    'Casos de risco alto: ' + agg.risco_alto,
    '',
    textoIA || '(sem comentário da IA)'
  ].join('\\n');

  const destinos = [];
  const pessoa = webhookPessoa(agg.nome_normalizado);
  if (pessoa) destinos.push(pessoa);
  for (const eq of (agg.equipes || [])) for (const s of supervisoresEquipe(eq)) destinos.push(s);

  const vistos = new Set();
  for (const d of destinos) {
    if (vistos.has(d.destinatario)) continue;
    vistos.add(d.destinatario);
    saida.push({ json: { tipo: 'feedback', destinatario: d.destinatario, webhook_url: d.webhook_url, content } });
  }
});
return saida;`);

codeNode('montar gerencial', [-600, 100], HELPERS + ROUTING +
`const dados = $('carregar dados').first().json;
const mapa = dados.mapa;
const fontes = $('agregar equipes').all();
const saida = [];

$input.all().forEach((item, i) => {
  let agg = null;
  try { const m = $('agregar equipes').itemMatching(i); if (m && m.json) agg = m.json; } catch (e) {}
  if (!agg) agg = ((fontes[i] || {}).json) || {};
  if (!agg.equipe) return;

  const textoIA = String(item.json.output || item.json.text || '').trim();
  const content = [
    '**📋 Relatório — ' + agg.equipe + '**',
    'Tickets: ' + agg.qtd,
    'Nota média: ' + (agg.nota_media == null ? 'n/d' : agg.nota_media),
    'Risco (baixo/medio/alto): ' + agg.risco.baixo + '/' + agg.risco.medio + '/' + agg.risco.alto,
    'Principais assuntos: ' + (agg.principais_assuntos || []).join('; '),
    'Falhas recorrentes: ' + (agg.falhas || []).join('; '),
    '',
    'Recomendação: ' + (textoIA || '(sem recomendação da IA)')
  ].join('\\n');

  const destinos = [].concat(supervisoresEquipe(agg.equipe), gerencia());
  const vistos = new Set();
  for (const d of destinos) {
    if (vistos.has(d.destinatario)) continue;
    vistos.add(d.destinatario);
    saida.push({ json: { tipo: 'gerencial', destinatario: d.destinatario, webhook_url: d.webhook_url, content } });
  }
});
return saida;`);
```

- [ ] **Step 4: Rodar e confirmar**

```bash
cd "C:/repos/N8N" && node scripts/build-discord.js && node scripts/validate-discord.js
```
Expected: asserts da Task 9 passam.

- [ ] **Step 5: Commit**

```bash
cd "C:/repos/N8N" && git add scripts/ && git commit -m "feat: montar feedback e gerencial (roteamento + dedup)"
```

---

### Task 10: `preparar envio` (idempotência + chunk), `POST Discord`, `registrar envio` + fixtures

**Files:**
- Modify: `scripts/build-discord.js`, `scripts/validate-discord.js`

- [ ] **Step 1: Asserts + fixtures (falha esperada)**

Em `scripts/validate-discord.js`, antes de `if (fails.length)`:

```js
// Task 10
const pe = byName['preparar envio'];
const post = byName['POST Discord'];
const re = byName['registrar envio'];
check('preparar envio existe', !!pe && pe.type === 'n8n-nodes-base.code');
check('preparar envio consulta discord_envios', pe && pe.parameters.jsCode.includes('discord_envios'));
check('preparar envio trunca 2000 (chunk2000)', pe && pe.parameters.jsCode.includes('chunk2000'));
check('POST Discord é httpRequest p/ webhook_url', post && post.type === 'n8n-nodes-base.httpRequest' && JSON.stringify(post.parameters).includes('webhook_url'));
check('POST Discord continua em erro + retry', post && post.onError === 'continueRegularOutput' && post.retryOnFail === true);
check('registrar envio INSERT IGNORE', re && re.parameters.jsCode.includes('INSERT IGNORE') && re.parameters.jsCode.includes('discord_envios'));
// fixture do chunk (função pura dentro do nó): extrai e testa chunk2000 via Function
if (pe) {
  const helperOnly = pe.parameters.jsCode.split('// ---fim helpers---')[0];
  const chunkTest = new Function(helperOnly + '\\n;return chunk2000(arguments[0]);');
  check('chunk2000: <=2000 → 1 parte', chunkTest('a'.repeat(1500)).length === 1);
  check('chunk2000: >2000 → >=2 partes', chunkTest('a'.repeat(4500)).length >= 2);
}
```

- [ ] **Step 2: Rodar e confirmar falha**

```bash
cd "C:/repos/N8N" && node scripts/build-discord.js && node scripts/validate-discord.js
```
Expected: FAIL nos asserts da Task 10.

- [ ] **Step 3: Adicionar os nós no gerador**

Em `scripts/build-discord.js`, após `montar gerencial`:

```js
codeNode('preparar envio', [-380, 200], HELPERS + '// ---fim helpers---\n' + MYSQL +
`const entrada = $input.all().map(i => i.json).filter(x => x && x.webhook_url && x.tipo && x.destinatario);
if (!entrada.length) { connection.end(); return []; }

const jaEnviados = await new Promise((resolve, reject) => {
  connection.query(
    "SELECT tipo, destinatario FROM discord_envios WHERE data_ref = CURDATE() - INTERVAL 1 DAY",
    (e, r) => e ? reject(e) : resolve(r)
  );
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
    options: { batching: { batch: { batchSize: 1, batchInterval: 1200 } } }
  },
  type: 'n8n-nodes-base.httpRequest', typeVersion: 4.4, position: [-160, 200],
  id: 'disc-post', name: 'POST Discord', retryOnFail: true, waitBetweenTries: 3000, onError: 'continueRegularOutput'
});

codeNode('registrar envio', [60, 200], MYSQL +
`const itens = $('preparar envio').all().map(i => i.json);
const chave = new Set();
for (const m of itens) {
  const k = m.tipo + '|' + m.destinatario;
  if (chave.has(k)) continue;
  chave.add(k);
  await new Promise((resolve, reject) => {
    connection.query(
      "INSERT IGNORE INTO discord_envios (data_ref, tipo, destinatario, enviado_em) VALUES (CURDATE() - INTERVAL 1 DAY, ?, ?, NOW())",
      [m.tipo, m.destinatario],
      (e, r) => e ? reject(e) : resolve(r)
    );
  });
}
connection.end();
return $input.all();`);
```

- [ ] **Step 4: Rodar e confirmar**

```bash
cd "C:/repos/N8N" && node scripts/build-discord.js && node scripts/validate-discord.js
```
Expected: asserts da Task 10 passam.

- [ ] **Step 5: Commit**

```bash
cd "C:/repos/N8N" && git add scripts/ && git commit -m "feat: preparar envio (idempotencia+chunk), POST Discord, registrar envio"
```

---

### Task 11: Conexões + validação final + import

**Files:**
- Modify: `scripts/build-discord.js`, `scripts/validate-discord.js`

- [ ] **Step 1: Asserts de conexão (falha esperada)**

Em `scripts/validate-discord.js`, antes de `if (fails.length)`:

```js
// Task 11 — conexões
const C = out.connections;
function liga(de, para, idx) { const s = C[de] && C[de].main && C[de].main[idx || 0]; return Array.isArray(s) && s.some(x => x.node === para); }
function ligaAI(de, para) { const s = C[de] && C[de].ai_languageModel && C[de].ai_languageModel[0]; return Array.isArray(s) && s.some(x => x.node === para); }
check('Start -> carregar dados', liga('Start', 'carregar dados'));
check('carregar dados -> agregar analistas', liga('carregar dados', 'agregar analistas'));
check('carregar dados -> calcular rankings', liga('carregar dados', 'calcular rankings'));
check('carregar dados -> detectar alertas', liga('carregar dados', 'detectar alertas'));
check('carregar dados -> agregar equipes', liga('carregar dados', 'agregar equipes'));
check('agregar analistas -> feedback IA', liga('agregar analistas', 'feedback IA'));
check('feedback IA -> montar feedback', liga('feedback IA', 'montar feedback'));
check('agregar equipes -> gerencial IA', liga('agregar equipes', 'gerencial IA'));
check('gerencial IA -> montar gerencial', liga('gerencial IA', 'montar gerencial'));
check('OpenAI Chat -> feedback IA (ai)', ligaAI('OpenAI Chat', 'feedback IA'));
check('OpenAI Chat -> gerencial IA (ai)', ligaAI('OpenAI Chat', 'gerencial IA'));
['montar feedback','calcular rankings','detectar alertas','montar gerencial'].forEach(n =>
  check(n + ' -> preparar envio', liga(n, 'preparar envio')));
check('preparar envio -> POST Discord', liga('preparar envio', 'POST Discord'));
check('POST Discord -> registrar envio', liga('POST Discord', 'registrar envio'));
check('todos destinos existem', (() => { const nomes = new Set(out.nodes.map(n => n.name)); for (const de of Object.keys(C)) for (const t of Object.keys(C[de])) for (const g of C[de][t]) for (const c of (g||[])) if (!nomes.has(c.node)) return false; return true; })());
```

- [ ] **Step 2: Rodar e confirmar falha**

```bash
cd "C:/repos/N8N" && node scripts/build-discord.js && node scripts/validate-discord.js
```
Expected: FAIL nas conexões.

- [ ] **Step 3: Adicionar conexões no gerador**

Em `scripts/build-discord.js`, imediatamente antes de `const wf = {`:

```js
connect('Start', 'carregar dados');
connect('carregar dados', 'agregar analistas');
connect('carregar dados', 'calcular rankings');
connect('carregar dados', 'detectar alertas');
connect('carregar dados', 'agregar equipes');
connect('agregar analistas', 'feedback IA');
connect('feedback IA', 'montar feedback');
connect('agregar equipes', 'gerencial IA');
connect('gerencial IA', 'montar gerencial');
connect('OpenAI Chat', 'feedback IA', { type: 'ai_languageModel' });
connect('OpenAI Chat', 'gerencial IA', { type: 'ai_languageModel' });
connect('montar feedback', 'preparar envio');
connect('calcular rankings', 'preparar envio');
connect('detectar alertas', 'preparar envio');
connect('montar gerencial', 'preparar envio');
connect('preparar envio', 'POST Discord');
connect('POST Discord', 'registrar envio');
```

- [ ] **Step 4: Rodar suíte completa + JSON importável**

```bash
cd "C:/repos/N8N" && node scripts/build-discord.js && node scripts/validate-discord.js && node -e "JSON.parse(require('fs').readFileSync('./projeto/Supervisor IA - Comunicacao Discord.json','utf8')); console.log('JSON válido para import')"
```
Expected: "TODAS as verificações passaram" + "JSON válido para import".

- [ ] **Step 5: Commit**

```bash
cd "C:/repos/N8N" && git add scripts/ && git commit -m "feat: conexoes do workflow Comunicacao Discord + validacao final"
```

- [ ] **Step 6: Validação manual (responsabilidade do usuário)**

1. Executar `sql/discord_envios.sql` e `sql/colaborador_discord.sql` no MySQL `movidesk`.
2. Preencher `webhook_url` de cada pessoa em `colaborador_discord` (criar o canal/webhook no Discord).
3. n8n → **Import from File** → o `.json`. Conferir credencial OpenAI e que `gpt-4.1-mini` existe.
4. Teste manual: executar sobre um dia com análises; conferir que cada analista recebe o feedback (no próprio canal e no do supervisor), supervisores recebem rankings/alertas/relatório, gerência recebe consolidado.
5. Conferir idempotência (rodar 2x não duplica — `discord_envios`).
6. Conferir truncamento (relatório longo chega em 2+ mensagens).
7. Ativar o Schedule (07:00) após validar.

---

## Critérios de aceite (mapeados do spec)

1. Feedback individual a cada analista + supervisor(es) da(s) equipe(s) → Tasks 4, 8, 9.
2. Supervisor recebe cards dos analistas + relatório + rankings + alertas → Tasks 5, 6, 9.
3. Gerência recebe consolidado + rankings + alertas → Tasks 5, 6, 9 (rota gerencia).
4. Métricas exatas (SQL/JS); IA só texto qualitativo, sem inventar números → Tasks 4, 7, 8.
5. Alertas por volume/nota/risco alto/sentimento negativo vs média 7d → Task 6.
6. Idempotente (discord_envios) → Task 10.
7. Limite 2000 chars (chunk2000) + rate-limit (batchInterval/retry) → Task 10.
8. Entregue como arquivo importável + SQL (roster) sem tocar n8n/produção → Tasks 1–11.
```
