# Supervisor IA — Bloco B2: Reincidência

**Data:** 2026-06-19
**Autor:** Felipe (felipe@automatizasistemas.com.br)
**Status:** Aprovado para planejamento

## Contexto

O Supervisor IA tem dois blocos: **Bloco A** (auditoria/reprocessamento — implementado,
deixa a `ticket_analise_ia` corrigida), e **Bloco B** (comunicação via Discord). O Bloco B
foi faseado:

- **B1 (implementado):** digest diário às 07:00 — feedback individual, rankings, alertas
  operacionais e relatório gerencial.
- **B2 (este spec):** reincidência — detecta **recorrência de falhas** e escala: semanal
  (analista reincidente → supervisor) e quinzenal (equipe com falha sistêmica → gerência).

Cobre as mesmas **7 equipes do ongoing** do B1: Equipe Vermelha, Equipe Amarela, Banco de
Dados, Equipe Verde, Equipe Azul, Fiscal e Receptivo Automatiza. CSM Multifarma e Academia
Automatiza ficam fora de escopo (como no B1).

## Objetivo do B2

Detectar quando a **mesma categoria de falha** se repete e escalar para quem gerencia:

- **Nível analista (semanal, toda segunda):** o analista é **reincidente** se a mesma
  categoria de falha (classificada pela IA) aparece em **2+ tickets distintos** na janela
  dos últimos **7 dias**. → card para o(s) **supervisor(es)** da(s) equipe(s) dele.
- **Nível equipe (quinzenal, segundas alternadas):** a equipe tem **falha sistêmica** se a
  mesma categoria de falha afeta **2+ analistas distintos** na janela dos últimos **14
  dias**. → card para a **gerência**.

## Decisões travadas (do brainstorming)

1. **Híbrido (métrica determinística + IA classificadora).** Métricas estruturadas em JS
   definem QUEM é reincidente de forma 100% determinística; a IA (gpt-4.1-mini) apenas
   **classifica** o texto livre de `falhas` numa taxonomia fixa. A IA não decide limiar nem
   inventa números.
2. **Janela de avaliação:** repetição **dentro da janela** (stateless, sem histórico entre
   semanas). Nível analista = 7 dias; nível equipe = 14 dias. Cada execução é independente.
3. **Equipe reincidente = falha sistêmica:** mesma categoria afetando **2+ analistas
   distintos** (problema de processo, não de uma pessoa só).
4. **Taxonomia fixa (classificador):** lista fechada de categorias derivada da rubrica do
   analista de produção (inverso das dimensões avaliadas) + balde `outros`. Contagem de
   recorrência é determinística em JS.
5. **Roteamento:**
   - Card analista → apenas o(s) **supervisor(es)** da(s) equipe(s) do analista (escalada de
     gestão; o analista já recebe feedback diário no B1).
   - Card equipe → apenas a **gerência**.
6. **Agendamento:** um workflow, Schedule semanal (segunda 07:30). Nível analista roda toda
   semana; nível equipe roda em **semanas alternadas**, decidido por **paridade do número
   ISO da semana** calculada em runtime — robusto a reinícios (não depende do intervalo "a
   cada 2 semanas" do n8n). Janela de equipe = 14 dias (quinzena alinhada à paridade
   semanal, em vez de 15 dias exatos).

## Taxonomia fixa de falhas

`falhas` é texto livre na `ticket_analise_ia`; a rubrica de produção não enumera categorias.
A taxonomia é derivada do **inverso das dimensões que a nota avalia** (cordialidade, clareza,
educação, profissionalismo, rapidez, acompanhamento, proatividade, organização, empatia,
tentativa de resolução, comunicação, qualidade técnica) mais as regras de telefonia/
encerramento da rubrica:

| Categoria         | Significado                                                        |
|-------------------|--------------------------------------------------------------------|
| `relacionamento`  | falta de cordialidade/educação/empatia/profissionalismo            |
| `comunicacao`     | falta de clareza/comunicação com o cliente                         |
| `rapidez`         | demora/lentidão imputável ao atendente                             |
| `acompanhamento`  | não retornou / sem follow-up                                       |
| `proatividade`    | passivo, não antecipou                                             |
| `organizacao`     | desorganização / condução confusa                                  |
| `resolucao`       | não tentou resolver / resolução incompleta                         |
| `tecnica`         | erro técnico do próprio atendente                                  |
| `registro`        | não registrou contato/tentativa (telefonia/documentação)           |
| `encerramento`    | encerrou sem aguardar prazo / sem justificativa                    |
| `outros`          | não se encaixa nas categorias acima                                |

A IA **só classifica** cada `falhas` não-vazio em 1+ categorias dessa lista. A taxonomia é
hardcoded no gerador (lista de strings); a contagem de recorrência é JS puro.

## Arquitetura (workflow `Supervisor IA - Reincidencia`)

**Cadência:** Schedule Trigger semanal, segunda-feira 07:30 (após o B1 das 07:00).
Entregue `active:false`.

**Fluxo:**

1. **Start** (segunda 07:30).
2. **carregar dados** — Code node (padrão `mysql`):
   - `tickets`: `ticket_analise_ia` com `data_finalizacao` nos últimos **14 dias**,
     `LOWER(TRIM(equipe)) IN (<7 equipes minúsculas>)` e `falhas` não-vazio. Campos:
     ticket_id, responsavel_ticket, equipe, data_finalizacao, falhas (+ nota/sentimento
     para enriquecer o card).
   - `mapa`: `SELECT * FROM colaborador_discord WHERE ativo='S'`.
   - Calcula `rodarEquipe` em runtime: paridade do número ISO da semana corrente (par/ímpar
     fixo) → roda o nível equipe em semanas alternadas.
   - Saída: um item único `{ tickets, mapa, rodarEquipe, dataRef }`.
3. **pré-gate analista** (Code, JS puro):
   - Filtra os tickets aos **últimos 7 dias** (subconjunto dos 14d carregados).
   - Candidatos = analistas (`LOWER(TRIM(responsavel_ticket))`) com **≥2 tickets** de
     `falhas` não-vazio nesse recorte. Quem não atinge 2 nunca pode ser reincidente →
     não vai para a IA (controle de custo).
   - Para o nível equipe, todos os tickets de 14d seguem para classificação (se
     `rodarEquipe`).
   - Emite um item por analista a classificar, com seus `[{ticket_id, falhas}]`.
4. **classificar falhas** — IA (gpt-4.1-mini), **uma chamada por analista** (lote):
   recebe a lista `[{ticket_id, falhas}]` e devolve um JSON `{ "<ticket_id>": ["categoria",
   ...] }` usando **somente** a taxonomia fixa. Parse robusto por brace-extraction
   (`indexOf('{')`/`lastIndexOf('}')`). Falha de parse para um analista → loga e pula
   aquele analista (não derruba o lote).
5. **contar reincidência** (Code, JS puro):
   - **Analista (7d):** por analista, conta **tickets distintos** por categoria; reincidente
     se alguma categoria ≥2. Guarda categorias recorrentes + contagens + exemplos de
     `falhas`.
   - **Equipe (14d, só se `rodarEquipe`):** por equipe, por categoria, conta **analistas
     distintos**; sistêmica se alguma categoria ≥2 analistas. Reaproveita as classificações
     do lote 14d.
6. **montar cards** (Code + opcional parágrafo curto de IA):
   - Card analista (`tipo='reincidencia_analista'`): nome, equipe(s), categorias
     recorrentes com contagem, exemplos de `falhas`. Destino: `supervisoresEquipe(equipe)`.
   - Card equipe (`tipo='reincidencia_equipe'`): equipe, categorias sistêmicas, quais e
     quantos analistas por categoria. Destino: `gerencia()`.
7. **preparar envio** — idempotência via `discord_envios`:
   - Chave composta em `destinatario`: `reincidencia_analista` → `<supervisor>|<analista>`;
     `reincidencia_equipe` → `<gerente>|<equipe>`. Assim cada card é idempotente de forma
     independente (melhoria sobre a granularidade do B1).
   - `data_ref` = a **segunda** da execução (`CURDATE()` ajustado p/ início da semana, ou a
     própria data da run).
   - Quebra conteúdo > **2000 chars** em múltiplas partes.
8. **POST Discord** — `options.response.response.fullResponse:true`, `retryOnFail`, espera
   entre tentativas (429), `onError: continueRegularOutput`.
9. **registrar envio** — registro **atômico**: só grava `(data_ref, tipo, destinatario)` se
   **todas** as partes da mensagem retornaram 2xx (mesma lógica `decidirRegistros` do B1).

## Roteamento (helpers reaproveitados do B1)

A partir de `mapa` (`colaborador_discord`, ativo='S'):
- `supervisoresEquipe(equipe)` → linhas `papel='supervisor' AND equipe=<equipe>`.
- `gerencia()` → linhas `papel='gerente'`.
- `webhookPessoa(...)` existe mas **não é usado** no B2 (analista não recebe cópia).

Analista em duas equipes: card roteado para os supervisores de **cada** equipe em que ele
tem tickets na janela.

## Idempotência e custo

- **Sem tabela SQL nova.** Reusa `discord_envios` (B1) e `colaborador_discord` (B1).
- Novos valores de `tipo`: `reincidencia_analista`, `reincidencia_equipe`.
- **Custo de IA:** ~1 chamada por analista **candidato** por semana (não por ticket); o
  nível equipe reaproveita as mesmas classificações do lote 14d. Analistas sem ≥2 falhas
  não geram chamada.

## Tratamento de erros (herdado do B1)

- Pessoa sem `webhook_url` ou `ativo='N'`: pulada (logada, sem POST).
- POST com falha (timeout/4xx/5xx/429): `continueRegularOutput` + retry; não derruba o lote.
- Idempotência: `discord_envios` evita reenvio no mesmo período/tipo/destinatário.
- Nomes/equipes normalizados com `LOWER(TRIM(...))` + colapso de espaços internos
  (`/\s+/g → ' '`), dos dois lados.
- Janela vazia (sem falhas no período): ramos produzem 0 itens; nada é enviado.
- Falha no parse da IA para um analista: loga e pula aquele analista.

## Testes (validador, sem n8n executável neste ambiente)

Validador que checa a estrutura do JSON (nós, conexões, modelo IA, `active:false`),
**compila** todos os nós Code via `AsyncFunction` (pega SyntaxError) e **executa** os nós de
lógica pura contra fixtures:

- **pré-gate:** analista com 1 ticket de falha → não candidato; com 2 → candidato.
- **contagem analista (7d):** categoria em 2 tickets distintos → reincidente; em 1 → não.
- **contagem equipe (14d):** categoria em 2 analistas distintos → sistêmica; em 1 → não.
- **paridade ISO week:** entrada fixa → `rodarEquipe` determinístico (par roda, ímpar não,
  ou convenção escolhida).
- **roteamento:** card analista resolve supervisor(es) da equipe; card equipe resolve
  gerência; pessoa sem webhook é pulada.
- **parse robusto da IA:** saída com cercas de markdown/texto extra → categorias extraídas;
  saída inválida → analista pulado sem derrubar lote.
- **truncamento:** conteúdo > 2000 chars → ≥2 partes.
- **registro atômico:** uma parte sem 2xx → não registra aquele `(tipo,destinatario)`.

## Critérios de sucesso

1. Toda segunda, analista cuja mesma categoria de falha se repete em 2+ tickets nos últimos
   7 dias gera card para o(s) supervisor(es) da(s) equipe(s) dele.
2. Em segundas alternadas, equipe com categoria de falha afetando 2+ analistas nos últimos
   14 dias gera card para a gerência.
3. Contagem de recorrência 100% determinística (JS); IA só classifica em taxonomia fixa, sem
   inventar números.
4. Idempotente: rodar 2x no mesmo período não duplica mensagens (chave composta por card).
5. Respeita limite de 2000 chars e rate-limit 429; registro atômico (só conta envio 2xx).
6. Custo controlado: ~1 chamada de IA por analista candidato/semana.
7. Entregue como arquivo importável + scripts de build/validação, sem tabela SQL nova e sem
   tocar no n8n/produção.

## Entrega

- **`projeto/Supervisor IA - Reincidencia.json`** — workflow novo, importável
  (`active:false`).
- **`scripts/build-reincidencia.js`** — gerador determinístico do workflow.
- **`scripts/validate-reincidencia.js`** — validador (estrutura + compile + fixtures).
- **Sem SQL novo:** reusa `sql/discord_envios.sql` e `sql/colaborador_discord.sql` do B1.
- Nada alterado no n8n nem na produção.

## Fora de escopo

- Persistência de histórico entre semanas / escalada cross-semana (decisão: stateless por
  janela).
- Sub-agrupamento do balde `outros` por IA (taxonomia fixa apenas).
- Alteração de credenciais hardcoded herdadas da origem (MySQL, OpenAI) — concern de
  segurança já sinalizado, fora do escopo destas mudanças.
