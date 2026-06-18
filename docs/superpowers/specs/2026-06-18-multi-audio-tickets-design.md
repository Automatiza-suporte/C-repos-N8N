# Ajuste: captura de todos os áudios de ligação por ticket

**Data:** 2026-06-18
**Autor:** Felipe (felipe@automatizasistemas.com.br)
**Status:** Aprovado para planejamento

## Problema

O workflow de produção (`projeto/Felipe Junior-Producao.json`) analisa tickets do
Movidesk que possuem ligações telefônicas. Para cada ligação, há um áudio que é
baixado, transcrito (Deepgram) e enviado para análise de IA.

Em tickets com **mais de uma ligação**, o fluxo atual captura **apenas o primeiro
áudio**, perdendo as demais transcrições. Isso ocorre por dois motivos no fluxo de
produção:

1. **Nó `localizar audio`** — usa `html.match(...)` (sem flag global) e dá `break`
   ao encontrar o primeiro registro `records?id=`, então captura só 1 áudio por ticket.
2. **Nó `If`** — testa somente `actions[0].htmlDescription`, ou seja, olha apenas a
   primeira interação do ticket.

O usuário criou um segundo workflow (`projeto/Projeto teste.json`) que prototipou a
solução usando o ticket de exemplo **264258** (que contém múltiplas ligações).

## Objetivo

Fazer o workflow de produção capturar, transcrever e analisar **todos** os áudios de
ligação de um ticket, combinando as transcrições em uma única análise por ticket
(uma linha por ticket no banco), **sem alterar** a lógica específica de produção.

## Decisão de comportamento

Quando um ticket tem várias ligações: **combinar**. Transcrever todos os áudios,
concatenar em um único texto na ordem (`Áudio 1:...`, `Áudio 2:...`), executar
**uma** análise da IA e gravar **uma** linha por ticket no banco. (Mesmo
comportamento já prototipado no Projeto teste.)

## Abordagem escolhida

**Portar o padrão do Projeto teste "in place" na Produção.** Alterar apenas o
necessário e preservar integralmente a lógica específica de produção. Rejeitada a
alternativa de recriar a produção a partir do teste (alto risco de perder os ajustes
de produção e o teste usa lógica simplificada `INSERT IGNORE` sem incremental/dedup).

## Fluxo resultante

```
Start
  → ultimo id (incremental por data — INALTERADO)
  → buscar ticket ($top/$filter/$skip — INALTERADO)
  → Code in JavaScript (dedup de tickets já inseridos — INALTERADO)
  → Buscar Detalhe Ticket (INALTERADO)
  → localizar audio (MODIFICADO: multi-áudio)
  → If (MODIFICADO: possui_audio === true)
       ├─ true  → separar audio (NOVO: fan-out 1 item por áudio)
       │            → baixar audio (INALTERADO)
       │            → HTTP Request / Deepgram (INALTERADO)
       │            → agrupar transcricoes (NOVO: reagrupa por ticket e concatena)
       │            → Preparar dados para IA (AJUSTADO: consome o reagrupamento)
       │            → Felipe Junior
       └─ false → Felipe Junior
  → Felipe Junior (prompt — INALTERADO)
  → insercao data base (ON DUPLICATE KEY UPDATE — INALTERADO)
```

## Mudanças detalhadas

### 1. `localizar audio` (modificado)
- Trocar `html.match(/records\?id=.../i)` + `break` por
  `[...html.matchAll(/records\?id=([^"'<>\s&]+)/gi)]`.
- Iterar **todas** as actions e coletar **todos** os áudios em um array `audios[]`,
  cada um com `audio_id`, `audio_url`, `action_id`, `action_createdDate`.
- Saída por ticket: `ticket_id`, `assunto`, `ticket_original`, `possui_audio`
  (`audios.length > 0`), `total_audios`, `audios[]`.

### 2. `If` (modificado)
- Condição passa a ser um booleano verdadeiro sobre `possui_audio === true`
  (substituindo a checagem textual em `actions[0].htmlDescription`).
- Reposicionado para **depois** de `localizar audio` (que agora calcula `possui_audio`).

### 3. `separar audio` (novo)
- Explode `audios[]` em **1 item por áudio** (fan-out).
- Cada item carrega: `ticket_id`, `assunto`, `ticket_original`, `possui_audio`,
  `audio_id`, `audio_url`, `action_id`, `action_createdDate`, `audio_index`
  (1..N), `total_audios`.
- Tickets sem áudio que chegarem aqui (não deveriam, pois o `If` filtra) produzem
  item único com `possui_audio: false`.

### 4. `agrupar transcricoes` (novo)
> Nome **diferente** de `Code in JavaScript` para não colidir com o nó de dedup já
> existente na produção.

- Reagrupa as transcrições do Deepgram por `ticket_id`.
- Concatena na ordem de `audio_index`: `Áudio 1:\n<texto>\n\nÁudio 2:\n<texto>...`.
- **Correção do bug do Projeto teste:** o teste referencia um nó inexistente
  `$('áudio')`, o que casa a transcrição sempre com o primeiro áudio. Aqui o
  pareamento usa o vínculo real de itens do n8n (`pairedItem` / `itemMatching`) a
  partir do nó `separar audio`, garantindo que cada transcrição seja associada ao
  seu `audio_id`/`audio_index` corretos.
- Transcrições vazias são ignoradas na concatenação, mas o ticket é mantido.
- Saída por ticket: `ticket_id`, `assunto`, `ticket_original`, `transcricao_audio`
  (texto combinado).

### 5. `Preparar dados para IA` (ajustado)
- Passa a consumir a saída de `agrupar transcricoes` (1 item por ticket, já com a
  transcrição combinada), entregando à IA o mesmo formato de campos de hoje
  (`ticket_id`, `assunto`, `audio_url` quando aplicável, `ticket_original`,
  `transcricao_audio`).

### Conexões reconfiguradas
- `Buscar Detalhe Ticket → localizar audio`
- `localizar audio → If`
- `If` (true) `→ separar audio`; `If` (false) `→ Felipe Junior`
- `separar audio → baixar audio → HTTP Request → agrupar transcricoes
  → Preparar dados para IA → Felipe Junior`
- `Felipe Junior → insercao data base`

## Preservado sem alteração
`ultimo id` (incremental por data), `buscar ticket` ($top/$filter/$skip),
`Code in JavaScript` (dedup), `Felipe Junior` (prompt), `insercao data base`
(upsert com `ON DUPLICATE KEY UPDATE`, `buscarTranscricao`, `buscarTicketDetalhe`,
`limparTexto`, `formatDate`, `diffHoras`), além de credenciais, ajustes de
`baixar audio`/Deepgram (batching, retry, timeout) e `settings`.

## Tratamento de erros
- Tickets **sem áudio** seguem direto à IA pelo branch `false`, como hoje.
- `baixar audio` e `HTTP Request` (Deepgram) mantêm `onError: continueRegularOutput`:
  se um áudio falhar, os demais do ticket continuam e a contagem de itens é
  preservada para o pareamento em `agrupar transcricoes`.
- `agrupar transcricoes` mantém o ticket mesmo que alguma transcrição venha vazia.

## Entrega
- Gerar um arquivo novo **`projeto/Felipe Junior-Producao-ajustado.json`**, sem
  sobrescrever o export de produção atual.
- O usuário importa/substitui manualmente no n8n. **Nenhuma alteração é feita
  diretamente no n8n.**
- Validação manual recomendada com o ticket **264258** antes de ativar.

## Critérios de sucesso
1. Ticket com múltiplas ligações (ex.: 264258) tem **todas** as transcrições
   capturadas e combinadas em uma única análise/linha.
2. Ticket com uma ligação continua funcionando como antes.
3. Ticket sem ligação continua sendo analisado normalmente (sem transcrição).
4. Lógica incremental, dedup e upsert de produção permanecem idênticas.
5. Arquivo importável gerado sem tocar no n8n.
