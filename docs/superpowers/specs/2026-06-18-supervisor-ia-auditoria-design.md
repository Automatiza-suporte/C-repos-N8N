# Supervisor IA — Bloco A: Auditoria + Reprocessamento

**Data:** 2026-06-18
**Autor:** Felipe (felipe@automatizasistemas.com.br)
**Status:** Aprovado para planejamento

## Contexto

O workflow de produção (`projeto/Felipe Junior-Producao.json`) é o **Analista IA** (Nível 1):
lê ticket + transcrição, gera nota, classifica, detecta insatisfação e risco de
cancelamento, resume e aponta falhas — gravando em `ticket_analise_ia`.

Este projeto cria o **Supervisor IA** (Nível 2), que audita o trabalho do Analista e
garante a qualidade das avaliações. O escopo total do Supervisor tem dois blocos
independentes; este spec cobre **apenas o Bloco A**:

- **Bloco A (este spec):** Auditoria das análises + correção + reprocessamento.
  Controle de qualidade interno dos dados.
- **Bloco B (spec futuro):** Comunicação matinal via Discord (feedback individual,
  ranking, alertas operacionais, relatório gerencial).

## Objetivo do Bloco A

Todo dia de manhã, auditar **100% das análises** do dia anterior pertencentes às
equipes do ongoing, corrigir erros leves diretamente, reprocessar erros graves via
Analista IA, e registrar tudo em uma tabela de auditoria — deixando a
`ticket_analise_ia` correta **antes** de o Bloco B comunicá-la.

## Decisões travadas (do brainstorming)

1. **Escopo:** auditar 100% dos tickets cujas `equipe` esteja na lista das 9 equipes
   do ongoing (sem amostragem).
2. **Heurística:** é apenas um **sinal extra** (pré-flag de suspeita + motivo)
   anexado a cada ticket como dica ao auditor; NÃO filtra quem é auditado.
3. **Política de correção:** a severidade decide. Erro leve → Supervisor corrige
   valores direto na `ticket_analise_ia`. Erro grave → reprocessa via Analista IA
   (máx. 1 reprocessamento). Análise correta → só registra auditoria.
4. **Fonte de contexto:** auto-suficiente — usa `transcricao_audio` + `analise_completa`
   + colunas já gravadas na `ticket_analise_ia`. NÃO re-busca o Movidesk.
5. **Estrutura:** um único workflow n8n com ramificações.

## Equipes do ongoing (filtro de auditoria)

```
Equipe Vermelha
Equipe Amarela
Banco de Dados
Equipe Verde
Equipe Azul
Fiscal
Receptivo Automatiza
CSM Multifarma
Academia Automatiza
```

> Os nomes de equipe são comparados com `TRIM` (a coluna `equipe`/`equipe_responsavel`
> da `ticket_analise_ia` pode ter espaços). A estrutura organizacional completa
> (membros e supervisores por equipe, gerente geral = felipe alquimim) foi fornecida
> e será usada no **Bloco B** para roteamento de mensagens; no Bloco A só o nome da
> equipe importa.

## Arquitetura (workflow `Supervisor IA - Auditoria`)

**Cadência:** Schedule Trigger diário às **06:00** (antes das 07:00 do Bloco B),
auditando análises de `date(data_analise) = curdate()-1`.

**Fluxo de nós:**

1. **Start** — Schedule Trigger, diário 06:00.
2. **buscar análises** — MySQL (Code node, padrão `mysql` igual à produção):
   ```sql
   SELECT * FROM ticket_analise_ia
   WHERE DATE(data_analise) = CURDATE() - INTERVAL 1 DAY
     AND TRIM(equipe) IN (<9 equipes>)
     AND ticket_id NOT IN (
       SELECT ticket_id FROM ticket_auditoria_ia
       WHERE DATE(data_auditoria) = CURDATE()
     )
   ```
   O `NOT IN` garante **idempotência** (não re-audita no mesmo dia).
3. **marcar suspeitos** — Code (heurística barata). Para CADA ticket calcula
   `suspeito` (boolean) e `motivo_heuristica` (string), e repassa o ticket adiante
   (nenhum ticket é descartado).

   **Princípio (alinhado ao prompt do Analista):** a heurística NÃO usa divergência
   nota↔sentimento como sinal de erro, porque o prompt do Analista trata sentimento
   como **contexto** e determina que insatisfação por fatores externos ao atendente
   (ERP, desenvolvimento, terceiros, SEFAZ, internet/infra do cliente) **não** reduz a
   nota. Logo, *nota alta com sentimento negativo é comportamento esperado*, não
   suspeita. A heurística só marca **violações de regra dura do próprio prompt** e
   **contradições entre campos sob controle do atendente**. Os casos nuançados ficam
   para o Auditor IA, que lê a transcrição e julga o mérito (e como auditamos 100%,
   todo ticket passa por ele de qualquer forma).

   Regras que marcam suspeito:
   - **Valores inválidos:** `nota` nula, `< 0` ou `> 10`; `sentimento_cliente` ∉
     {positivo, neutro, negativo}; `qualidade_atendimento` ∉ {otima, boa, regular,
     ruim}; `risco_cancelamento` ∉ {baixo, medio, alto}; `demora_atendimento` ∉
     {rapida, media, lenta}; `tempo_resolucao_horas < 0`.
   - **Violação das regras mínimas do prompt:** `qualidade_atendimento='otima'` e
     `nota < 8`; `sentimento_cliente='positivo'` **e** `falhas` vazio **e** `nota < 8`.
   - **Contradição entre campos do atendente:** `qualidade_atendimento='ruim'` e
     `nota >= 8`; `qualidade_atendimento='otima'` e `nota <= 2`.

   Explicitamente **NÃO marca** como suspeito: nota alta com sentimento negativo
   (insatisfação plausivelmente externa ao atendimento). Tickets sem nenhuma flag
   recebem `suspeito=false`, `motivo_heuristica='sem flag'`.
4. **Auditor IA** — LLM agent, **gpt-4.1** (mais forte que o `gpt-4.1-mini` do
   Analista; mesma credencial OpenAI), modo por item, `onError: continueRegularOutput`.
   Entrada: transcrição + resumo + falhas + nota + sentimento + risco + qualidade +
   classificação + `suspeito`/`motivo_heuristica`. Saída obrigatória (JSON):
   ```json
   {
     "analise_correta": true,
     "confianca": 95,
     "necessita_reprocessamento": false,
     "severidade": "leve",
     "motivo": "",
     "nota_corrigida": null,
     "classificacao_corrigida": null,
     "falha_inexistente": false
   }
   ```
   **Rubrica do auditor:** o *system prompt* do Auditor **incorpora a mesma rubrica do
   Analista** (sentimento é só contexto; insatisfação por fatores externos — ERP,
   desenvolvimento, terceiros, SEFAZ, internet/infra do cliente — NÃO reduz a nota;
   regras de nota mínima por qualidade/sentimento; análise de tempo só em horário
   útil; tratamento de chamadas canceladas), e por cima disso recebe a meta-tarefa de
   **auditar** a análise do Analista. Assim o auditor NÃO rebaixa uma nota alta
   legítima só porque o cliente estava insatisfeito por algo alheio ao atendente — ele
   só aponta erro quando a análise realmente contradiz a evidência ou as regras.
   O auditor valida: coerência da nota com a evidência **e com a rubrica**; sentimento;
   risco de cancelamento (não superestimado — reclamar de uma impressora não é risco
   alto); qualidade vs. conversa; e **falhas inventadas** (compara as `falhas`
   apontadas com a transcrição; se não ocorreram, marca `falha_inexistente=true`).
5. **decidir ação** — Code. Faz parse robusto do JSON do auditor e define `acao`:
   - JSON inválido/ausente → `acao = 'erro'` (não altera a análise);
   - `analise_correta = true` → `acao = 'ok'`;
   - erro com `necessita_reprocessamento = true` OU `severidade = 'grave'` OU
     `confianca < 60` → `acao = 'reprocessar'`;
   - caso contrário (erro leve com `nota_corrigida` e/ou `classificacao_corrigida`)
     → `acao = 'corrigido'`.
6. **Switch por `acao`:**
   - **`corrigido`** → `UPDATE ticket_analise_ia SET nota = COALESCE(?,nota),
     classificacao_ticket = COALESCE(?,classificacao_ticket) WHERE ticket_id = ?`
     + insere registro em `ticket_auditoria_ia`.
   - **`reprocessar`** → ramo de reprocessamento (abaixo).
   - **`ok`** → insere registro em `ticket_auditoria_ia` (`analise_correta='S'`).
   - **`erro`** → insere registro (`acao='erro'`, `analise_correta` NULL); não altera
     a análise.
7. **Ramo reprocessar:**
   - **montar prompt corretivo** (Code): reusa o *system prompt* do Analista de
     produção + um bloco de instruções corretivas contendo o `motivo` do supervisor e
     os campos a revisar, alimentado por `transcricao_audio` + colunas armazenadas
     (assunto, equipe, datas, etc.).
   - **Analista IA (reprocessamento)** — LLM agent, **gpt-4.1-mini** (igual à
     produção), `onError: continueRegularOutput`.
   - **aplicar reprocessamento** (Code + MySQL): parse do novo JSON; se válido,
     `UPDATE ticket_analise_ia` com os novos campos (nota, classificacao_ticket,
     sub_classificacao_ticket, resumo, falhas, nivel_insatisfacao, risco_cancelamento,
     qualidade_atendimento, sentimento_cliente, demora_atendimento, analise_completa) +
     insere `ticket_auditoria_ia` (`acao='reprocessado'`, `tentativa_reprocessamento=1`,
     `nota_original`, `nota_corrigida`). Se o reprocessamento falhar/JSON inválido →
     mantém o original e registra `acao='erro'`.
   - **Guarda anti-loop:** máximo 1 reprocessamento por ticket por execução
     (`tentativa_reprocessamento = 1`); como a auditoria roda 1x/dia e a query exclui
     tickets já auditados hoje, não há recursão.

## Nova tabela `ticket_auditoria_ia`

```sql
CREATE TABLE ticket_auditoria_ia (
  id INT AUTO_INCREMENT PRIMARY KEY,
  ticket_id BIGINT,
  equipe VARCHAR(100),
  responsavel_ticket VARCHAR(150),
  analise_correta CHAR(1),               -- 'S' / 'N' / NULL (erro)
  confianca INT,
  severidade VARCHAR(10),                -- 'leve' / 'grave' / NULL
  acao VARCHAR(20),                      -- ok | corrigido | reprocessado | erro
  necessita_reprocessamento CHAR(1),     -- 'S' / 'N'
  falha_inexistente CHAR(1),             -- 'S' / 'N'
  motivo TEXT,
  motivo_heuristica VARCHAR(255),        -- regra que marcou suspeita, ou 'sem flag'
  nota_original INT,
  nota_corrigida INT,
  classificacao_original VARCHAR(100),
  classificacao_corrigida VARCHAR(100),
  modelo_auditor VARCHAR(50),
  tentativa_reprocessamento INT DEFAULT 0,
  data_analise_original DATETIME,
  data_auditoria DATETIME,
  INDEX idx_ticket (ticket_id),
  INDEX idx_data_auditoria (data_auditoria)
);
```

## Tratamento de erros

- **JSON inválido do auditor:** `acao='erro'`, nunca altera a análise (não corrompe
  dado bom).
- **Reprocessamento falho/JSON inválido:** mantém o original, registra `erro`.
- **`onError: continueRegularOutput`** nos nós LLM: um ticket ruim não derruba o lote.
- **Normalização:** nomes/equipes comparados com `TRIM` e case-insensitive.
- **Idempotência:** a query exclui tickets já auditados hoje (`NOT IN`), evitando
  duplicidade se o workflow rodar mais de uma vez.

## Entrega

- **`projeto/Supervisor IA - Auditoria.json`** — workflow novo, importável manualmente
  no n8n (`active:false`). **Nada é alterado no n8n nem no workflow de produção.**
- **`sql/ticket_auditoria_ia.sql`** — DDL da nova tabela, para o usuário executar no
  MySQL antes de ativar.

## Testes (sem n8n executável neste ambiente)

Mesmo padrão do projeto anterior: um validador que (a) checa a estrutura do JSON do
workflow (nós existem, conexões corretas, modelos certos, `active:false`) e (b)
**executa os nós Code** contra fixtures:

- **marcar suspeitos:** ticket **nota 9 + sentimento negativo → `suspeito=false`**
  (insatisfação externa, comportamento esperado — não pode ser falso positivo);
  qualidade='otima' com nota 6 → `suspeito=true` (viola regra mínima do prompt);
  qualidade='ruim' com nota 9 → `suspeito=true` (contradição); nota nula → suspeito;
  sentimento fora do enum → suspeito; ticket coerente → `suspeito=false`.
- **decidir ação:** auditor `analise_correta=true` → `ok`; `necessita_reprocessamento=true`
  → `reprocessar`; erro leve com `nota_corrigida` → `corrigido`; JSON inválido → `erro`;
  `confianca<60` → `reprocessar`.
- **montar prompt corretivo:** inclui o `motivo` do supervisor e a transcrição.

## Critérios de sucesso

1. Todas as análises do dia anterior das 9 equipes são auditadas (100%, sem amostragem).
2. Erros leves corrigidos direto na `ticket_analise_ia` + registrados.
3. Erros graves reprocessados via Analista IA (máx. 1x) + registrados.
4. Falhas inventadas detectadas e marcadas (`falha_inexistente='S'`).
5. Idempotente: rodar 2x no mesmo dia não duplica auditoria nem reprocessa de novo.
6. Nenhum dado bom é corrompido em caso de erro de LLM/JSON.
7. Entregue como arquivo importável + SQL, sem tocar no n8n nem na produção.

## Fora de escopo (Bloco B, spec futuro)

Feedback individual via Discord, ranking diário, alertas de risco operacional,
relatório gerencial, tabela `colaborador_discord` e roteamento por equipe/supervisor.
