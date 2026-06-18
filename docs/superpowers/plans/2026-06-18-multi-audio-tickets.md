# Multi-áudio por ticket — Plano de Implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Gerar `projeto/Felipe Junior-Producao-ajustado.json` que captura, transcreve e combina TODOS os áudios de ligação de um ticket (não só o primeiro), preservando intacta a lógica incremental/dedup/upsert de produção.

**Architecture:** Um script gerador (`scripts/build-ajustado.js`) lê o JSON de produção como fonte da verdade, aplica transformações determinísticas (modifica 2 nós Code, modifica o `If`, adiciona 2 nós, reconecta) e escreve o JSON ajustado. Um script validador (`scripts/validate-ajustado.js`) faz asserts estruturais sobre o JSON gerado. Desenvolvimento por TDD: cada tarefa adiciona um assert (falha), depois a transformação (passa).

**Tech Stack:** Node.js (sem dependências externas — apenas `fs`), workflow JSON do n8n.

---

## Estrutura de arquivos

- **Criar:** `scripts/validate-ajustado.js` — harness de asserts sobre o JSON gerado (o "teste").
- **Criar:** `scripts/build-ajustado.js` — gerador determinístico que transforma o JSON de produção.
- **Gerado:** `projeto/Felipe Junior-Producao-ajustado.json` — saída importável (não versionar como fonte; é produto do gerador).
- **Não tocar:** `projeto/Felipe Junior-Producao.json` (fonte) e `projeto/Projeto teste.json` (referência).

**Nota sobre git:** o diretório não é um repositório git. A Tarefa 0 inicializa para permitir commits frequentes. Se preferir não versionar, pule os passos de commit.

**Nota sobre IDs:** novos nós usam IDs fixos (strings constantes) para manter o gerador determinístico e reexecutável.

---

### Task 0: Inicializar git (opcional, habilita commits)

**Files:**
- Create: `.gitignore`

- [ ] **Step 1: Inicializar repositório e ignorar a saída gerada**

```bash
cd "C:/repos/N8N"
git init
printf "projeto/Felipe Junior-Producao-ajustado.json\nnode_modules/\n" > .gitignore
git add .gitignore docs/superpowers/specs/2026-06-18-multi-audio-tickets-design.md docs/superpowers/plans/2026-06-18-multi-audio-tickets.md "projeto/Felipe Junior-Producao.json" "projeto/Projeto teste.json"
git commit -m "chore: baseline workflows + spec + plano multi-audio"
```

Expected: commit criado com a baseline.

---

### Task 1: Harness de validação + gerador "cópia fiel"

Começa com o gerador apenas copiando a fonte para a saída, e o validador checando que a saída é um JSON válido com a mesma quantidade de nós + 2 (os que serão adicionados). Esse delta de +2 é a primeira asserção que força as próximas tarefas.

**Files:**
- Create: `scripts/build-ajustado.js`
- Create: `scripts/validate-ajustado.js`

- [ ] **Step 1: Escrever o validador (falha esperada — saída ainda não existe)**

Create `scripts/validate-ajustado.js`:

```js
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

if (fails.length) { console.log('\n' + fails.length + ' falha(s)'); process.exit(1); }
console.log('\nTODAS as verificações passaram');
```

- [ ] **Step 2: Rodar o validador e confirmar que falha**

```bash
cd "C:/repos/N8N" && node scripts/validate-ajustado.js
```

Expected: FAIL — "arquivo de saída não existe".

- [ ] **Step 3: Escrever o gerador (cópia fiel da fonte para a saída)**

Create `scripts/build-ajustado.js`:

```js
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', 'projeto', 'Felipe Junior-Producao.json');
const OUT = path.join(__dirname, '..', 'projeto', 'Felipe Junior-Producao-ajustado.json');

const wf = JSON.parse(fs.readFileSync(SRC, 'utf8'));

function node(name) {
  const n = wf.nodes.find(x => x.name === name);
  if (!n) throw new Error('nó não encontrado: ' + name);
  return n;
}

// === As transformações serão adicionadas aqui nas próximas tarefas ===

wf.name = 'Felipe Junior - Ajustado';
fs.writeFileSync(OUT, JSON.stringify(wf, null, 2), 'utf8');
console.log('gerado:', OUT, '| nós:', wf.nodes.length);
```

- [ ] **Step 4: Rodar o gerador e o validador**

```bash
cd "C:/repos/N8N" && node scripts/build-ajustado.js && node scripts/validate-ajustado.js
```

Expected: gerador imprime "nós: 13"; validador FALHA no assert "+2 nós" (ainda 13, esperado 15). Isso é esperado — os nós são adicionados na Task 4.

- [ ] **Step 5: Commit**

```bash
cd "C:/repos/N8N" && git add scripts/build-ajustado.js scripts/validate-ajustado.js && git commit -m "test: harness de validação + gerador cópia-fiel (WIP)"
```

---

### Task 2: Modificar `localizar audio` para multi-áudio

**Files:**
- Modify: `scripts/validate-ajustado.js`
- Modify: `scripts/build-ajustado.js`

- [ ] **Step 1: Adicionar asserts (falha esperada)**

Em `scripts/validate-ajustado.js`, ANTES da linha `if (fails.length)`, inserir:

```js
// Task 2 — localizar audio multi-áudio
const la = byName['localizar audio'];
check('localizar audio existe e é Code', !!la && la.type === 'n8n-nodes-base.code');
check('localizar audio usa matchAll', la && la.parameters.jsCode.includes('matchAll'));
check('localizar audio NÃO usa break', la && !la.parameters.jsCode.includes('break'));
check('localizar audio produz possui_audio', la && la.parameters.jsCode.includes('possui_audio'));
check('localizar audio produz array audios', la && /audios\s*:\s*audios/.test(la.parameters.jsCode));
```

- [ ] **Step 2: Rodar validador e confirmar falha**

```bash
cd "C:/repos/N8N" && node scripts/build-ajustado.js && node scripts/validate-ajustado.js
```

Expected: FAIL em "localizar audio usa matchAll" e "NÃO usa break".

- [ ] **Step 3: Implementar a transformação no gerador**

Em `scripts/build-ajustado.js`, na seção de transformações, adicionar:

```js
// Task 2 — localizar audio: capturar TODOS os áudios de TODAS as actions
node('localizar audio').parameters.jsCode =
`const resultado = [];

for (const item of items) {
  const ticket = item.json;

  const audios = [];

  for (const action of ticket.actions || []) {
    const html = action.htmlDescription || action.description || '';

    const matches = [...html.matchAll(/records\\?id=([^"'<>\\s&]+)/gi)];

    for (const match of matches) {
      const audioId = match[1];

      audios.push({
        audio_id: audioId,
        audio_url: \`https://server7.ipcom.com.br:6016/records?id=\${audioId}\`,
        action_id: action.id,
        action_createdDate: action.createdDate || null
      });
    }
  }

  resultado.push({
    json: {
      ticket_id: ticket.id,
      assunto: ticket.subject,
      ticket_original: ticket,
      possui_audio: audios.length > 0,
      total_audios: audios.length,
      audios: audios
    }
  });
}

return resultado;`;
```

> Nota sobre escape: dentro do template literal (crases) do gerador, `\\?` e `\\s` viram os caracteres `\?` e `\s` no valor da string em memória; o `JSON.stringify` os reescreve como `\\?` e `\\s` no arquivo JSON, que o n8n lê de volta como a regex `\?` e `\s`. O Step 5 confirma a regex real gerada.

- [ ] **Step 4: Rodar gerador + validador**

```bash
cd "C:/repos/N8N" && node scripts/build-ajustado.js && node scripts/validate-ajustado.js
```

Expected: os 5 asserts da Task 2 passam (o "+2 nós" ainda falha — esperado).

- [ ] **Step 5: Verificar a regex gerada manualmente**

```bash
cd "C:/repos/N8N" && node -e "const w=require('./projeto/Felipe Junior-Producao-ajustado.json'); const c=w.nodes.find(n=>n.name==='localizar audio').parameters.jsCode; const m=c.match(/matchAll\(([^)]+)\)/); console.log('regex no código:', m && m[1]);"
```

Expected: imprime algo como `/records\?id=([^"'<>\s&]+)/gi` (com `\?` e `\s` corretos, flags `gi`).

- [ ] **Step 6: Commit**

```bash
cd "C:/repos/N8N" && git add scripts/ && git commit -m "feat: localizar audio captura todos os audios do ticket"
```

---

### Task 3: Modificar o `If` para testar `possui_audio`

**Files:**
- Modify: `scripts/validate-ajustado.js`
- Modify: `scripts/build-ajustado.js`

- [ ] **Step 1: Adicionar asserts (falha esperada)**

Em `scripts/validate-ajustado.js`, antes de `if (fails.length)`:

```js
// Task 3 — If sobre possui_audio
const ifNode = byName['If'];
check('If existe', !!ifNode && ifNode.type === 'n8n-nodes-base.if');
const cond = ifNode && ifNode.parameters.conditions.conditions[0];
check('If lê possui_audio', cond && String(cond.leftValue).includes('possui_audio'));
check('If usa operador boolean', cond && cond.operator.type === 'boolean');
```

- [ ] **Step 2: Rodar validador e confirmar falha**

```bash
cd "C:/repos/N8N" && node scripts/build-ajustado.js && node scripts/validate-ajustado.js
```

Expected: FAIL em "If lê possui_audio" e "If usa operador boolean".

- [ ] **Step 3: Implementar a transformação no gerador**

Em `scripts/build-ajustado.js`, na seção de transformações:

```js
// Task 3 — If: condição booleana sobre possui_audio
node('If').parameters.conditions.conditions = [
  {
    id: 'cond-possui-audio-0001',
    leftValue: '={{ $json.possui_audio }}',
    rightValue: '',
    operator: { type: 'boolean', operation: 'true', singleValue: true }
  }
];
```

- [ ] **Step 4: Rodar gerador + validador**

```bash
cd "C:/repos/N8N" && node scripts/build-ajustado.js && node scripts/validate-ajustado.js
```

Expected: os 3 asserts da Task 3 passam.

- [ ] **Step 5: Commit**

```bash
cd "C:/repos/N8N" && git add scripts/ && git commit -m "feat: If avalia possui_audio com operador boolean"
```

---

### Task 4: Adicionar `separar audio` e `agrupar transcricoes`

**Files:**
- Modify: `scripts/validate-ajustado.js`
- Modify: `scripts/build-ajustado.js`

- [ ] **Step 1: Adicionar asserts (falha esperada)**

Em `scripts/validate-ajustado.js`, antes de `if (fails.length)`:

```js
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
```

- [ ] **Step 2: Rodar validador e confirmar falha**

```bash
cd "C:/repos/N8N" && node scripts/build-ajustado.js && node scripts/validate-ajustado.js
```

Expected: FAIL — os novos nós não existem; e o assert "+2 nós" continua falhando.

- [ ] **Step 3: Implementar a criação dos nós no gerador**

Em `scripts/build-ajustado.js`, na seção de transformações:

```js
// Task 4 — nó separar audio (fan-out 1 item por áudio)
const separarAudio = {
  parameters: {
    jsCode:
`const resultado = [];

for (const item of items) {
  const dados = item.json;

  if (!dados.possui_audio || !dados.audios || dados.audios.length === 0) {
    resultado.push({
      json: {
        ticket_id: dados.ticket_id,
        assunto: dados.assunto,
        ticket_original: dados.ticket_original,
        possui_audio: false,
        audio_id: null,
        audio_url: null,
        audio_index: 0,
        total_audios: 0
      }
    });
    continue;
  }

  dados.audios.forEach((audio, index) => {
    resultado.push({
      json: {
        ticket_id: dados.ticket_id,
        assunto: dados.assunto,
        ticket_original: dados.ticket_original,
        possui_audio: true,
        audio_id: audio.audio_id,
        audio_url: audio.audio_url,
        action_id: audio.action_id,
        action_createdDate: audio.action_createdDate,
        audio_index: index + 1,
        total_audios: dados.audios.length
      }
    });
  });
}

return resultado;`
  },
  type: 'n8n-nodes-base.code',
  typeVersion: 2,
  position: [-16, 416],
  id: 'separar-audio-0001',
  name: 'separar audio'
};

// Task 4 — nó agrupar transcricoes (reagrupa por ticket; pareamento CORRETO)
const agruparTranscricoes = {
  parameters: {
    jsCode:
`const fontes = $('separar audio').all();
const entrada = $input.all();
const grupos = {};

for (let i = 0; i < entrada.length; i++) {
  const item = entrada[i];
  const j = item.json;

  let srcIndex = i;
  const pi = item.pairedItem;
  if (typeof pi === 'number') srcIndex = pi;
  else if (pi && typeof pi.item === 'number') srcIndex = pi.item;

  const base = ((fontes[srcIndex] || fontes[i] || {}).json) || {};
  const ticketId = base.ticket_id;
  if (ticketId == null) continue;

  const transcricao =
    j.results?.channels?.[0]?.alternatives?.[0]?.paragraphs?.transcript ||
    j.results?.channels?.[0]?.alternatives?.[0]?.transcript ||
    '';

  if (!grupos[ticketId]) {
    grupos[ticketId] = {
      ticket_id: ticketId,
      assunto: base.assunto,
      ticket_original: base.ticket_original,
      transcricoes: []
    };
  }

  grupos[ticketId].transcricoes.push({
    audio_index: base.audio_index || 0,
    audio_id: base.audio_id || '',
    texto: transcricao
  });
}

return Object.values(grupos).map(g => ({
  json: {
    ticket_id: g.ticket_id,
    assunto: g.assunto,
    ticket_original: g.ticket_original,
    transcricao_audio: g.transcricoes
      .filter(t => t.texto && t.texto.trim() !== '')
      .sort((a, b) => a.audio_index - b.audio_index)
      .map(t => \`Áudio \${t.audio_index}:\\n\${t.texto}\`)
      .join('\\n\\n')
  }
}));`
  },
  type: 'n8n-nodes-base.code',
  typeVersion: 2,
  position: [704, 416],
  id: 'agrupar-transcricoes-0001',
  name: 'agrupar transcricoes'
};

wf.nodes.push(separarAudio, agruparTranscricoes);
```

- [ ] **Step 4: Rodar gerador + validador**

```bash
cd "C:/repos/N8N" && node scripts/build-ajustado.js && node scripts/validate-ajustado.js
```

Expected: gerador imprime "nós: 15"; asserts da Task 4 passam; assert "+2 nós" passa. (Conexões ainda não — Task 6.)

- [ ] **Step 5: Commit**

```bash
cd "C:/repos/N8N" && git add scripts/ && git commit -m "feat: nós separar audio e agrupar transcricoes"
```

---

### Task 5: Ajustar `Preparar dados para IA` para consumir o reagrupamento

**Files:**
- Modify: `scripts/validate-ajustado.js`
- Modify: `scripts/build-ajustado.js`

- [ ] **Step 1: Adicionar asserts (falha esperada)**

Em `scripts/validate-ajustado.js`, antes de `if (fails.length)`:

```js
// Task 5 — Preparar dados para IA como pass-through
const prep = byName['Preparar dados para IA'];
check('Preparar dados existe', !!prep && prep.type === 'n8n-nodes-base.code');
check('Preparar dados NÃO usa runOnceForEachItem', prep && prep.parameters.mode !== 'runOnceForEachItem');
check('Preparar dados repassa transcricao_audio', prep && prep.parameters.jsCode.includes('transcricao_audio'));
check('Preparar dados NÃO referencia localizar audio', prep && !prep.parameters.jsCode.includes("$('localizar audio')"));
```

- [ ] **Step 2: Rodar validador e confirmar falha**

```bash
cd "C:/repos/N8N" && node scripts/build-ajustado.js && node scripts/validate-ajustado.js
```

Expected: FAIL em "NÃO usa runOnceForEachItem" e "NÃO referencia localizar audio".

- [ ] **Step 3: Implementar a transformação no gerador**

Em `scripts/build-ajustado.js`, na seção de transformações:

```js
// Task 5 — Preparar dados para IA: pass-through por ticket (já vem combinado)
const prep = node('Preparar dados para IA');
delete prep.parameters.mode; // volta ao padrão runOnceForAllItems
prep.parameters.jsCode =
`return items.map(item => {
  const j = item.json;
  return {
    json: {
      ticket_id: j.ticket_id,
      assunto: j.assunto,
      ticket_original: j.ticket_original,
      transcricao_audio: j.transcricao_audio || ''
    }
  };
});`;
```

- [ ] **Step 4: Rodar gerador + validador**

```bash
cd "C:/repos/N8N" && node scripts/build-ajustado.js && node scripts/validate-ajustado.js
```

Expected: os 4 asserts da Task 5 passam.

- [ ] **Step 5: Commit**

```bash
cd "C:/repos/N8N" && git add scripts/ && git commit -m "feat: Preparar dados para IA consome reagrupamento"
```

---

### Task 6: Reconectar o fluxo

**Files:**
- Modify: `scripts/validate-ajustado.js`
- Modify: `scripts/build-ajustado.js`

- [ ] **Step 1: Adicionar asserts de conexões (falha esperada)**

Em `scripts/validate-ajustado.js`, antes de `if (fails.length)`:

```js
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
```

- [ ] **Step 2: Rodar validador e confirmar falha**

```bash
cd "C:/repos/N8N" && node scripts/build-ajustado.js && node scripts/validate-ajustado.js
```

Expected: FAIL nas conexões novas/alteradas (ex.: "localizar audio -> If", "If(true) -> separar audio", "HTTP Request -> agrupar transcricoes").

- [ ] **Step 3: Implementar a reconfiguração no gerador**

Em `scripts/build-ajustado.js`, na seção de transformações (após criar os nós):

```js
// Task 6 — reconfigurar conexões (preservando as demais)
const conn = wf.connections;
conn['Buscar Detalhe Ticket'] = { main: [[{ node: 'localizar audio', type: 'main', index: 0 }]] };
conn['localizar audio']       = { main: [[{ node: 'If', type: 'main', index: 0 }]] };
conn['If'] = { main: [
  [{ node: 'separar audio', type: 'main', index: 0 }],   // true
  [{ node: 'Felipe Junior', type: 'main', index: 0 }]    // false
] };
conn['separar audio'] = { main: [[{ node: 'baixar audio', type: 'main', index: 0 }]] };
conn['baixar audio']  = { main: [[{ node: 'HTTP Request', type: 'main', index: 0 }]] };
conn['HTTP Request']  = { main: [[{ node: 'agrupar transcricoes', type: 'main', index: 0 }]] };
conn['agrupar transcricoes'] = { main: [[{ node: 'Preparar dados para IA', type: 'main', index: 0 }]] };
conn['Preparar dados para IA'] = { main: [[{ node: 'Felipe Junior', type: 'main', index: 0 }]] };
// Felipe Junior -> insercao data base, buscar ticket -> Code in JavaScript,
// Code in JavaScript -> Buscar Detalhe Ticket, Start/ultimo id e OpenAI Chat Model
// permanecem como na fonte (não sobrescritos).
```

- [ ] **Step 4: Rodar gerador + validador**

```bash
cd "C:/repos/N8N" && node scripts/build-ajustado.js && node scripts/validate-ajustado.js
```

Expected: TODOS os asserts de conexão passam.

- [ ] **Step 5: Commit**

```bash
cd "C:/repos/N8N" && git add scripts/ && git commit -m "feat: reconectar fluxo multi-audio"
```

---

### Task 7: Garantir nós de produção preservados intactos

**Files:**
- Modify: `scripts/validate-ajustado.js`

- [ ] **Step 1: Adicionar asserts de preservação (devem passar de imediato)**

Em `scripts/validate-ajustado.js`, antes de `if (fails.length)`. Compara o `jsCode`/parâmetros dos nós que NÃO devem mudar contra a fonte:

```js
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
```

- [ ] **Step 2: Rodar gerador + validador**

```bash
cd "C:/repos/N8N" && node scripts/build-ajustado.js && node scripts/validate-ajustado.js
```

Expected: todos os asserts de preservação passam. Se algum falhar, o gerador alterou um nó que deveria ficar intocado — corrigir o gerador.

- [ ] **Step 3: Commit**

```bash
cd "C:/repos/N8N" && git add scripts/ && git commit -m "test: asserts de preservação dos nós de produção"
```

---

### Task 8: Validação final do JSON + instruções de importação

**Files:**
- Modify: `scripts/validate-ajustado.js`

- [ ] **Step 1: Adicionar validação de JSON parseável e settings/active**

Em `scripts/validate-ajustado.js`, antes de `if (fails.length)`:

```js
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
```

- [ ] **Step 2: Rodar suíte completa**

```bash
cd "C:/repos/N8N" && node scripts/build-ajustado.js && node scripts/validate-ajustado.js
```

Expected: imprime "TODAS as verificações passaram" e exit 0.

- [ ] **Step 3: Confirmar que o arquivo é importável (JSON estrito)**

```bash
cd "C:/repos/N8N" && node -e "JSON.parse(require('fs').readFileSync('./projeto/Felipe Junior-Producao-ajustado.json','utf8')); console.log('JSON válido para import no n8n');"
```

Expected: "JSON válido para import no n8n".

- [ ] **Step 4: Commit final**

```bash
cd "C:/repos/N8N" && git add scripts/ && git commit -m "test: validação final e sanidade do JSON ajustado"
```

- [ ] **Step 5: Validação manual no n8n (responsabilidade do usuário)**

1. No n8n, **Import from File** → selecione `projeto/Felipe Junior-Producao-ajustado.json`.
2. Confirme as credenciais (OpenAI, e tokens das HTTP Requests) — IDs de credencial são preservados mas revise.
3. Faça um **teste manual** com o ticket **264258** (que tem múltiplas ligações):
   - Use um `buscar ticket` apontando para o id 264258 (como no Projeto teste) OU rode o fluxo normal.
   - Verifique no nó `agrupar transcricoes` que `transcricao_audio` contém `Áudio 1:` **e** `Áudio 2:`.
   - Verifique no banco que há **uma** linha para 264258 com a transcrição combinada.
4. Confirme que um ticket com **uma** ligação e um ticket **sem** ligação continuam funcionando.
5. Só então ative o workflow em produção (substituindo o atual).

---

## Critérios de aceite (mapeados do spec)

1. Ticket multi-ligação (264258) → todas as transcrições combinadas em 1 análise/linha → Tasks 2,4,5,6 + validação manual Step 5.
2. Ticket com 1 ligação → continua funcionando → preservação Task 7 + manual Step 5.
3. Ticket sem ligação → analisado sem transcrição (branch If false) → Tasks 3,6 + manual Step 5.
4. Lógica incremental/dedup/upsert idêntica → Task 7.
5. Arquivo importável gerado sem tocar no n8n → Tasks 1–8 (saída `Felipe Junior-Producao-ajustado.json`).
