# Supervisor IA — Bloco B1: Comunicação matinal diária via Discord

**Data:** 2026-06-18
**Autor:** Felipe (felipe@automatizasistemas.com.br)
**Status:** Aprovado para planejamento

## Contexto

O Supervisor IA tem dois blocos: **Bloco A** (auditoria/reprocessamento — já implementado,
deixa a `ticket_analise_ia` corrigida) e **Bloco B** (comunicação matinal via Discord).
O Bloco B foi faseado em:

- **B1 (este spec):** digest diário às 07:00 — feedback individual, rankings, alertas
  operacionais e relatório gerencial.
- **B2 (spec futuro):** reincidência — semanal (analista reincidente → supervisor) e
  quinzenal (equipe reincidente → gerência).

## Objetivo do B1

Toda manhã às 07:00, ler as análises do dia anterior (já auditadas pelo Bloco A),
calcular métricas e distribuir mensagens no Discord para analistas, supervisores e
gerência, via webhook por canal (privado por pessoa). Cobre **7 equipes do ongoing**:
Equipe Vermelha, Equipe Amarela, Banco de Dados, Equipe Verde, Equipe Azul, Fiscal e
Receptivo Automatiza.

## Decisões travadas (do brainstorming)

1. **Entrega:** webhook do Discord por canal (sem bot). Cada pessoa tem seu canal/webhook.
2. **Feedback individual híbrido:** métricas calculadas por SQL/JS (exatas); um parágrafo
   curto de IA (gpt-4.1-mini) gera só pontos fortes/oportunidades a partir das métricas +
   falhas. A IA não inventa números.
3. **Alertas por equipe vs média de 7 dias**, com quatro sinais: **volume ±50%**, **nota
   média do dia < 7**, **pico de `risco_cancelamento='alto'`** e **pico de
   `sentimento_cliente='negativo'`**.
4. **Roteamento:**
   - Analista → seu próprio feedback.
   - Supervisor → feedback de **todos os analistas da(s) sua(s) equipe(s)** + relatório
     agregado da equipe + rankings + alertas da equipe.
   - Gerência (felipe alquimim) → relatório agregado de **todas** as equipes + rankings +
     alertas.
5. **Estrutura:** um workflow com 4 ramos e um enviador unificado.

## Tabelas novas

```sql
CREATE TABLE IF NOT EXISTS colaborador_discord (
  id INT AUTO_INCREMENT PRIMARY KEY,
  nome_normalizado VARCHAR(150),   -- LOWER(TRIM(nome)) p/ casar com responsavel_ticket
  nome_exibicao VARCHAR(150),
  equipe VARCHAR(100),
  papel VARCHAR(20),               -- analista | supervisor | gerente
  webhook_url VARCHAR(500),
  ativo CHAR(1) DEFAULT 'S',
  UNIQUE KEY uniq_pessoa_papel_equipe (nome_normalizado, papel, equipe)
);

CREATE TABLE IF NOT EXISTS discord_envios (
  id INT AUTO_INCREMENT PRIMARY KEY,
  data_ref DATE,
  tipo VARCHAR(30),                -- feedback | ranking | alerta | gerencial
  destinatario VARCHAR(150),       -- nome_normalizado do destinatário
  enviado_em DATETIME,
  UNIQUE KEY uniq_envio (data_ref, tipo, destinatario)
);
```

- `colaborador_discord` é entregue **pré-populada** com a estrutura organizacional (9
  equipes, membros, supervisores e gerente). O `webhook_url` fica em branco para o
  usuário preencher. `UNIQUE (nome_normalizado, papel, equipe)` permite que felipe
  alquimim tenha linhas de supervisor (Amarela, Receptivo) e de gerente.

## Arquitetura (workflow `Supervisor IA - Comunicacao Discord`)

**Cadência:** Schedule Trigger diário às 07:00.

**Fluxo:**

1. **Start** (07:00).
2. **carregar dados** — 3 consultas MySQL (Code node, padrão `mysql`):
   - `analises_d1`: tickets de `date(data_finalizacao)=curdate()-1` com
     `LOWER(TRIM(equipe)) IN (<7 equipes minúsculas>)`.
   - `hist_7d`: por equipe e por dia (últimos 7 dias): total de tickets (volume), nota
     média, contagem de `risco_cancelamento='alto'` e contagem de
     `sentimento_cliente='negativo'` — base de comparação dos alertas.
   - `mapa`: `SELECT * FROM colaborador_discord WHERE ativo='S'`.
   Saída: um item único com `{ analises, hist, mapa }`.
3. **Quatro ramos** (cada um Code + opcional IA), produzindo itens
   `{ tipo, destinatario, webhook_url, content }`:

   - **Papel 3 — Feedback individual** (`tipo='feedback'`):
     - Agrega por `LOWER(TRIM(responsavel_ticket))`: qtd tickets, nota média,
       contagem de sentimentos (positivo/neutro/negativo), tempo médio
       (`tempo_resolucao_horas`), qtd risco_cancelamento='alto', distribuição de
       qualidade, e amostra de falhas não vazias.
     - **IA (gpt-4.1-mini)**, por pessoa: gera apenas o parágrafo de pontos
       fortes/oportunidades a partir das métricas + falhas (instruída a NÃO inventar
       números nem citar dados externos).
     - Monta o card (métricas + parágrafo da IA).
     - **Destino:** webhook da própria pessoa **+** webhook do(s) supervisor(es) da(s)
       equipe(s) presentes nos tickets da pessoa naquele dia.

   - **Papel 4 — Rankings TOP 10** (`tipo='ranking'`):
     - Global nas 7 equipes: TOP 10 nota média (mínimo de N tickets para entrar, N=3),
       TOP 10 produtividade (qtd), TOP 10 menor tempo médio, TOP 10 "melhores
       atendentes" (índice composto: nota média + produção normalizada).
     - **Destino:** todos os supervisores + gerência.

   - **Papel 5 — Alertas operacionais** (`tipo='alerta'`):
     - Por equipe, compara D-1 com a média dos últimos 7 dias (de `hist_7d`). Quatro sinais:
       - **volume ±50%:** volume de D-1 desvia mais de ±50% da média_7d de volume.
       - **nota baixa:** nota média do dia < 7.
       - **pico de risco alto:** contagem de `risco_cancelamento='alto'` em D-1 ≥
         `max(2, média_7d_risco * 1.5)`.
       - **pico de sentimento negativo:** contagem de `sentimento_cliente='negativo'` em
         D-1 ≥ `max(2, média_7d_neg * 1.5)`.
       Gera alerta só para as equipes que disparam ao menos um sinal (o alerta lista
       quais sinais dispararam e os números do dia vs. média).
     - **Destino:** supervisor da equipe + gerência.

   - **Papel 6 — Relatório gerencial por equipe** (`tipo='gerencial'`):
     - Agrega por equipe: produção, nota média, distribuição de risco, principais
       assuntos (`classificacao_ticket`), falhas recorrentes (amostra).
     - **IA (gpt-4.1-mini)**, por equipe: gera uma recomendação curta.
     - **Destino:** supervisor da equipe (o relatório da sua equipe) + gerência
       (um item por equipe → consolidado de todas).

4. **Merge** dos 4 ramos → **idempotência**: para cada item, consulta `discord_envios`
   por `(data_ref=curdate()-1, tipo, destinatario)`; se já enviado, pula.
5. **HTTP POST** no `{{ $json.webhook_url }}` com body `{ "content": <texto> }`.
   - Respeita o limite de **2000 caracteres** do Discord: conteúdo maior é quebrado em
     múltiplas mensagens sequenciais.
   - `onError: continueRegularOutput`, `retryOnFail`, espera entre tentativas (rate-limit
     429).
6. **registrar envio** — insere em `discord_envios` os itens efetivamente enviados.

## Roteamento (helper)

A partir de `mapa` (colaborador_discord, ativo='S'):
- `webhookDaPessoa(nome_normalizado)` → linha `papel='analista'|'supervisor'` daquela pessoa.
- `supervisoresDaEquipe(equipe)` → linhas `papel='supervisor' AND equipe=<equipe>`.
- `gerencia()` → linhas `papel='gerente'`.

Pessoa em duas equipes (ex.: JOSE AUGUSTO): um único card (agrega todos os tickets do
dia), roteado para o próprio webhook + supervisores de cada equipe que aparece nos
tickets dela.

## Tratamento de erros

- Pessoa sem `webhook_url` ou `ativo='N'`: pulada (logada no output, sem POST).
- POST com falha (timeout/4xx/5xx/429): `continueRegularOutput` + retry; não derruba o lote.
- Idempotência: `discord_envios` evita reenvio no mesmo dia/tipo/destinatário.
- Nomes/equipes normalizados com `LOWER(TRIM(...))` dos dois lados.
- Lote vazio (sem análises no dia): ramos produzem 0 itens; nada é enviado.

## Entrega

- **`projeto/Supervisor IA - Comunicacao Discord.json`** — workflow novo, importável
  (`active:false`). Nada alterado no n8n nem na produção.
- **`sql/colaborador_discord.sql`** — DDL + INSERTs do roster pré-populado (webhooks em
  branco).
- **`sql/discord_envios.sql`** — DDL da tabela de idempotência.

## Roster pré-populado (papéis e equipes)

Equipes e membros (analistas, salvo indicação de supervisor); gerente geral: felipe alquimim.
Os nomes vão no roster como `nome_exibicao` e `nome_normalizado=LOWER(TRIM(nome))`.

- **Equipe Vermelha:** BRENO SOARES NEPOMUCENO, HEITOR PEREIRA SANTOS,
  MARCO ANTONIO QUEIROZ RIBEIRO, MARCONE ALVES, ALISSON GABRIEL, HUGO SANCHES,
  TIAGO NUNES, JOSE AUGUSTO - AUTOMATIZA SISTEMA; supervisor: Víctor Modesto.
- **Equipe Amarela:** Brendon Thiago, JOSE LEONE, JARDEL MOTA SILVA,
  Henrique - Automatiza Sistemas, MARCOS GUILHERME, CRISTIANO ALMEIDA,
  JOAO ALMEIDA SOARES; supervisor: felipe alquimim.
- **Banco de Dados:** ERICK CARLOS FONSECA DOS SANTOS, MATHEUS GONCALVES DIAS,
  PEDRO MENDES GONCALVES, RONALDO LINHARES; supervisor: LUIZ GABRIEL PEREIRA OLIVEIRA.
- **Equipe Verde:** EMERSON MENDES DIAS, Adryan Pedro, REYNAN ORTIZ, Madson,
  SAMUEL CATULINO, Thallisson Rodrigues, BRUNO DANTAS, CLEUBER PEREIRA DE ALMEIDA,
  Gabriel Mesquita; supervisor: Wesley Veloso.
- **Equipe Azul:** SABRINA RAMOS BARBOSA, Vitor Gabriel Ferreira santos,
  MARCO ANTONIO ALVES, JOSE AUGUSTO - AUTOMATIZA SISTEMA, VICTOR OLIVEIRA MENDES,
  Geovane Dutra Caetano de Matos, Maria Nunes, GABRIEL FRANCISCO SIQUEIRA DE ANDRADE;
  supervisor: Tadeu Felipe.
- **Fiscal:** DANIEL JUNEO FERREIRA, NILGLAUBER, ARTHUR S. AQUINO ALKIMIM;
  supervisor: RODRIGO DIAS ROCHA.
- **Receptivo Automatiza:** Pedro Henrique Veloso Souza; supervisor: felipe alquimim.
- **Gerência:** felipe alquimim (papel='gerente').

> CSM Multifarma e Academia Automatiza ficam **fora de escopo** (seus analistas são
> supervisionados por outras equipes); não entram no filtro nem no roster.
>
> Observação: nomes com inconsistência de caixa/espaços (ex.: `Brendon Thiago `,
> `CLEUBER PEREIRA DE ALMEIDA    C`) são normalizados via `LOWER(TRIM())`; o roster usa o
> nome limpo. Pessoas repetidas em duas equipes (JOSE AUGUSTO) entram com uma linha por
> equipe (mesmo webhook).

## Testes (sem n8n executável neste ambiente)

Validador que checa a estrutura do JSON (nós, conexões, modelos, `active:false`) e
**executa** os nós Code de lógica pura contra fixtures:

- **agregação por pessoa:** 3 tickets de um analista → qtd=3, nota média correta,
  contagem de sentimentos correta.
- **rankings:** lista de analistas → TOP por nota respeita o mínimo de N tickets.
- **alertas:** equipe com volume = 2× a média 7d → alerta de volume; nota média do dia
  = 6 → alerta de nota; risco alto do dia ≥ 1.5× a média → alerta de risco; sentimento
  negativo do dia ≥ 1.5× a média → alerta de sentimento; sem desvio → nenhum alerta.
- **roteamento:** dado `equipe`, resolve supervisor e gerência corretos; pessoa sem
  webhook é pulada.
- **montagem/truncamento:** conteúdo > 2000 chars é quebrado em ≥2 partes.

## Critérios de sucesso

1. Feedback individual diário enviado a cada analista (próprio webhook) e ao(s)
   supervisor(es) da(s) equipe(s) dele.
2. Supervisor recebe os cards de todos os seus analistas + relatório agregado + rankings
   + alertas da equipe.
3. Gerência recebe relatório agregado de todas as equipes + rankings + alertas.
4. Métricas exatas (SQL/JS); texto qualitativo via IA sem inventar números.
5. Alertas disparam por volume, nota, pico de risco alto e pico de sentimento negativo
   vs média de 7 dias.
6. Idempotente: rodar 2x no mesmo dia não duplica mensagens.
7. Respeita limite de 2000 chars do Discord e rate-limit 429.
8. Entregue como arquivo importável + SQL (roster pré-populado), sem tocar no
   n8n/produção.

## Fora de escopo (B2, spec futuro)

Reincidência semanal (analista → supervisor) e quinzenal (equipe → gerência), incluindo a
detecção de recorrência de falhas (clusterização de `falhas`).
