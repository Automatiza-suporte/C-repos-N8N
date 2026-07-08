# Design — Bloco B4: Conformidade com a Base de Conhecimento

Data: 2026-07-02
Status: aprovado (aguardando review do usuário)

## Objetivo

Avaliar se os analistas instruem o cliente de acordo com a base de conhecimento
(KB) do Movidesk. Diariamente, amostrar parte dos atendimentos finalizados e, para
os que têm artigo de KB relacionado, comparar o que o analista informou (áudio +
mensagens) com o conteúdo do artigo, classificando a conformidade e alertando as
divergências.

## Restrições (herdadas do projeto)

- **Não modificar a produção** nem o n8n diretamente. Entregar **JSON importável**
  (`active:false`). Ver [[delivery-importable-json-only]] e [[supervisor-ia-suite]].
- Sem infraestrutura nova: RAG feito com embeddings guardados em MySQL + similaridade
  de cosseno em nó Code (JS). Nada de vector DB externo.
- API Movidesk: **limite de 10 requisições/minuto** — throttle obrigatório.
- Segredos herdados (token Movidesk, credencial OpenAI, MySQL) fora de escopo.

## Decisão-chave: RAG em MySQL

- Sincronização gera embedding (`text-embedding-3-small`) de cada artigo e guarda o
  vetor como JSON numa coluna de `kb_artigos`.
- Avaliação embeda o atendimento e faz cosseno contra os vetores da tabela, em JS
  (brute-force; KB de centenas de artigos → instantâneo).

## Dois workflows

### B4a — Sincronização da KB (`Supervisor IA - KB Sync.json`)

Agendamento: **semanal**, madrugada (ex.: domingo 03:00).

1. **Start** (scheduleTrigger).
2. **listar artigos** (Code node, pagina via `this.helpers.httpRequest`):
   `GET https://api.movidesk.com/public/v1/kb/article` com `token`, `status=1`,
   `pageSize=100`, `page=0..N`. **A API limita `pageSize` a 100** (≥200 → HTTP 400) —
   verificado ao vivo; a KB tem ~152 artigos. Loop de páginas até `todos.length >=
   totalSize` (envelope `{items, totalSize}`), coletando só o `id`.
   Re-sincronização completa semanal (sem `updatedDateFrom`); trava de segurança em
   200 páginas.
3. **buscar conteúdo** (Code node, loop com `this.helpers.httpRequest`): para cada
   `id`, `GET /public/v1/article/{id}` (sem `/kb`; verificado na API real) → objeto
   com `title`, `categories` (`[{name}]`), `contentText` (texto puro) e `contentHtml`.
   Usa `contentText`, fallback `htmlToText(contentHtml)`; extrai inline (`montarArtigo`).
   **Sem throttle** — a API respondeu ~152 fetches em ~74s sem 429; cada request tem
   `timeout: 20000` e `try/catch` (pula artigo com falha, não trava). (Só o `id` vem
   da listagem; título/categorias/texto/data vêm daqui, pois os nomes de campo diferem
   entre os dois endpoints. Um nó HTTP por-item com `batchInterval` de 6s travava a
   execução manual — evitado.)
4. **gerar embedding** (HTTP Request → `POST https://api.openai.com/v1/embeddings`,
   `text-embedding-3-small`): vetor de `titulo + '\n' + conteudo_texto`.
   (Nó de embeddings nativo do n8n é acoplado a vector store; para embeddar texto
   avulso usamos o HTTP Request direto na API da OpenAI, com a credencial existente.)
5. **upsert kb_artigos** (Code + mysql): `INSERT ... ON DUPLICATE KEY UPDATE`
   (id, titulo, categorias, conteudo_texto, embedding JSON, updated_movidesk, atualizado_em).

Reexecução é idempotente (upsert por id + filtro incremental por data).

### B4b — Avaliação de conformidade (`Supervisor IA - KB Avaliacao.json`)

Agendamento: **diário**, após a Auditoria (ex.: 06:30).

1. **Start** (scheduleTrigger).
2. **carregar pool + KB** (Code + mysql): tickets finalizados **no dia anterior**
   (`DATE(data_finalizacao) = CURDATE() - INTERVAL 1 DAY`), com `resumo`,
   `transcricao_audio`, `responsavel`/`equipe` resolvidos como nos outros blocos
   (`responsavel_ticket`/`equipe_responsavel` + fallback). Carrega também
   `kb_artigos` (id, titulo, embedding) e `colaborador_discord` (ativos).
3. **portão de relevância + amostragem** (Code): o texto barato (`resumo` +
   `transcricao_audio`) é embedado no nó anterior (`embeddar atendimento`, HTTP).
   - **Performance:** os vetores dos artigos são normalizados **uma vez**; o portão
     calcula `simMax` (produto escalar) por ticket — O(tickets × artigos), ~175ms para
     608 × 152 × 1536 dims — e **cede o event loop** a cada 16 tickets (`await`), para
     o task runner do n8n não matar o nó por heartbeat em volumes grandes.
   - Ticket **qualifica** se `simMax ≥ TAU` (default `0.35`). **Amostra 30%** dos
     qualificados **por analista** (`Math.ceil(0.3 * n)`, mín. 1; analista vazio =
     bucket próprio). O top-k (k=3, com conteúdo) é calculado **só para os amostrados**.
4. **montar fala** (Code, loop com `this.helpers.httpRequest`): só para os amostrados,
   busca as ações via `GET /public/v1/tickets?id={id}&$select=id,actions&$expand=actions`
   (`timeout: 20000` + `try/catch`, **sem throttle** — evita o travamento de um nó HTTP
   por-item com `batchInterval`). Monta a "fala" = `transcricao_audio` + mensagens.
5. **juiz IA** (agent + lmChatOpenAi `gpt-4.1-mini`): recebe a fala do analista e os
   top-k artigos (título + trecho de conteúdo). Responde **SOMENTE JSON**:
   `{"veredito":"conforme|parcial|divergente|nao_aplicavel","artigo_id":<id|null>,
   "justificativa":"..."}`.
6. **registrar avaliação** (Code + mysql): grava em `ticket_kb_avaliacao`
   (idempotente por `ticket_id`), incluindo veredito, artigo escolhido, similaridade,
   justificativa.
7. **preparar envio** (Code + mysql): para veredito ∈ {`parcial`,`divergente`}, monta
   alerta ao **analista** e ao **supervisor** da equipe (mesma resolução de
   destinatários do B3), dedup via `discord_envios` (`tipo='kb_divergencia'`,
   `destinatario='<ticket_id>::<papel>::<nome>'`), chunk 2000.
8. **POST Discord** (fullResponse, retry, onError continue).
9. **registrar envio** (Code + mysql): `INSERT IGNORE` só dos grupos 2xx (`decidirRegistros`).

**Nota de fluxo (embeddings do pool):** os embeddings do pool são obtidos via HTTP
Request na API de embeddings da OpenAI (`text-embedding-3-small`), em lote — barato e
sem tocar a API do Movidesk. Só a amostra qualificada paga o custo de API de
mensagens do Movidesk + juiz IA.

## Conteúdo do alerta (parcial/divergente)

```
📚 Conformidade com a KB — Ticket #<ticket_id>
👤 Responsável: <analista>   🏢 Equipe: <equipe>
🔎 Veredito: <PARCIAL|DIVERGENTE>
📄 Artigo de referência: <titulo> (#<artigo_id>)
📝 O que divergiu: <justificativa>
```

## Modelo de dados (novas tabelas)

**`kb_artigos`**
- `id` INT PK (id do artigo no Movidesk)
- `titulo` VARCHAR
- `categorias` VARCHAR
- `conteudo_texto` MEDIUMTEXT
- `embedding` JSON (array de floats)
- `updated_movidesk` DATETIME
- `atualizado_em` DATETIME

**`ticket_kb_avaliacao`**
- `id` INT AUTO_INCREMENT PK
- `ticket_id` VARCHAR UNIQUE (idempotência: 1 avaliação por ticket)
- `analista` VARCHAR, `equipe` VARCHAR
- `data_ref` DATE
- `veredito` VARCHAR (conforme|parcial|divergente|nao_aplicavel)
- `artigo_id` INT NULL, `artigo_titulo` VARCHAR NULL
- `similaridade` DECIMAL(5,4) NULL
- `justificativa` TEXT
- `avaliado_em` DATETIME

Reuso de `colaborador_discord` e `discord_envios` (novo `tipo='kb_divergencia'`).

## Tratamento de erros

- **API Movidesk**: throttle ≤10/min (batching no HTTP node); `retryOnFail`,
  `onError:continueRegularOutput` para não derrubar o run se um artigo/ticket falhar.
- **KB vazia** (B4a nunca rodou): B4b sem `kb_artigos` → nenhum ticket qualifica →
  run vazio sem erro (registrar nada). Documentar: rodar B4a antes.
- **Juiz IA sem JSON válido**: `parseVeredito` robusto (extrai `{...}`, default seguro
  `nao_aplicavel` quando não parseia) — não trava o run.
- **Embedding falho**: ticket sem embedding é ignorado no portão (não qualifica).

## Testes (padrão gerador+validador)

Cada workflow tem `build-*.js` + `validate-*.js`. O validador compila todo Code node
(AsyncFunction, pega SyntaxError) e executa as funções puras contra fixtures.

Funções puras testáveis:
- `htmlToText` (B4a): remove tags, decodifica entidades, colapsa espaços.
- `cosineTopK(vetor, artigos, k)`: similaridade correta, ordena desc, retorna top-k;
  vetores de dimensões diferentes / vazios não quebram.
- `qualificaEamostra(pool, τ, taxa)`: só qualificados (≥τ), 30% por analista com mín. 1,
  contagem correta; pool vazio → []; ordem não altera o conjunto de elegíveis
  (o sorteio em si é estocástico — testar contagem/mín-1 com seleção injetável).
- `parseVeredito(texto)`: extrai JSON de veredito, categoria fora do enum → `nao_aplicavel`,
  lixo → default seguro.
- `montarAlertas` / `decidirRegistros`: só parcial/divergente viram alerta; chave de
  idempotência `data_ref|tipo|ticket::papel::nome`; grupo 2xx registra 1x.

## Ordem de operação (deploy)

1. Criar tabelas (`sql/kb_artigos.sql`, `sql/ticket_kb_avaliacao.sql`).
2. Importar e rodar **B4a** (popular `kb_artigos` + embeddings).
3. Importar **B4b**, calibrar `TAU` observando os primeiros resultados, então ativar.
