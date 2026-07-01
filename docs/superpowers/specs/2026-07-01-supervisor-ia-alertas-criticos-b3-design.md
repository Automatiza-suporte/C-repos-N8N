# Design — Bloco B3: Alertas Críticos (Discord)

Data: 2026-07-01
Status: aprovado (aguardando review do usuário)

## Objetivo

Quando um ticket é analisado e inserido em `ticket_analise_ia`, e esse ticket
bate em pelo menos um critério crítico, notificar via Discord **o responsável
pelo ticket** e **o supervisor da equipe**, com: número do ticket, responsável,
filial, motivo(s) do alerta e resumo/falha detectada.

## Restrições (herdadas do projeto)

- **Não modificar a produção** (`Felipe Junior-Producao.json`) nem alterar o n8n
  diretamente. Entregar **arquivo JSON importável** (`active:false`).
- Como não podemos disparar a partir do INSERT de produção, o alerta é um
  **workflow separado e agendado** que lê a base e deduplica os envios.
- Segredos herdados (senha MySQL, credencial OpenAI) permanecem fora de escopo.

## Critério de disparo (OR)

Um ticket é candidato se **qualquer** uma for verdadeira:

```
sentimento_cliente = 'negativo'
OR LOWER(TRIM(risco_cancelamento)) IN ('medio','alto')
OR ( nota <= 6 AND LOWER(TRIM(qualidade_atendimento)) IN ('ruim','regular') )
```

## Corte de histórico (evitar flood na ativação)

- Constante `DATA_CORTE` no topo do nó de carga (default `'2026-07-01'`; o usuário
  ajusta para o dia em que ativar o fluxo).
- Só entram tickets com `DATE(data_finalizacao) >= DATA_CORTE`.
- Resolução antiga (mesmo que reprocessada agora, com `data_analise` nova) é
  descartada.

## Arquitetura (padrão B1/B2)

Arquivo: `projeto/Supervisor IA - Alertas Criticos.json` — `active:false`.
Geradores: `scripts/build-alertas.js` + `scripts/validate-alertas.js`.

### Nós

1. **Start** — `scheduleTrigger`, a cada 30 minutos.

2. **carregar candidatos** (Code, lib `mysql`) — `SELECT` em `ticket_analise_ia`:
   - Filtro: `DATE(data_finalizacao) >= DATA_CORTE` **AND** critério de disparo (OR acima).
   - Resolução de pessoa/equipe (consistente com B1/B2/Auditoria):
     - `COALESCE(NULLIF(TRIM(responsavel_ticket),''), responsavel) AS responsavel`
     - `TRIM(COALESCE(NULLIF(TRIM(equipe_responsavel),''), equipe)) AS equipe`
   - Datas formatadas com `DATE_FORMAT(..., '%Y-%m-%d %H:%i:%s')`.
   - Campos: `ticket_id, responsavel, equipe, cliente_filial, sentimento_cliente,
     risco_cancelamento, nota, qualidade_atendimento, resumo, falhas, data_finalizacao`.

3. **carregar colaboradores + envios** (Code, lib `mysql`) — dois SELECTs:
   - `colaborador_discord` onde `ativo='S'` (nome_normalizado, equipe, papel, webhook_url).
   - Chaves já enviadas: `SELECT data_ref, destinatario FROM discord_envios WHERE tipo='alerta_critico'`.
   - Passa candidatos adiante junto (merge no `json`).

4. **montar alertas** (Code, 100% determinístico) — por ticket candidato:
   - **Motivos**: monta array só com os que dispararam:
     - sentimento negativo → `"Sentimento negativo"`
     - risco medio/alto → `"Risco de cancelamento (<nivel>)"`
     - nota baixa + qualidade → `"Nota <n>/10 — qualidade <qualidade>"`
   - **Destinatários**:
     - analista: match por `normalizeName(responsavel)` em colaboradores com
       `papel='analista'` e `webhook_url` não vazio.
     - supervisor: match por `equipe` (normalizada) com `papel='supervisor'` e webhook.
     - Se analista não cadastrado/sem webhook → **só supervisor** (não perde o crítico).
   - **Idempotência**: para cada destinatário resolvido, chave
     `data_ref = DATE(data_finalizacao)`, `tipo='alerta_critico'`,
     `destinatario = '<ticket_id>::<papel>'`. Pula os que já existem em
     `discord_envios` (dedup "uma vez por ticket por canal, para sempre";
     permite reenvio só do canal que falhou).
   - Emite 1 item de envio por destinatário pendente, com `webhook_url`, texto
     montado (chunk 2000) e a chave para registro.

5. **POST Discord** (HTTP Request) — `fullResponse:true`, `retryOnFail`, trata 429,
   `onError:continueRegularOutput` (mesmo padrão do B1/B2).

6. **registrar envios** (Code, lib `mysql`) — `INSERT IGNORE` atômico em
   `discord_envios` **apenas** para itens com `statusCode` 2xx (helper
   `decidirRegistros` reaproveitado do B1/B2).

## Formato da mensagem (por card)

```
🚨 Alerta de atendimento — Ticket #<ticket_id>
👤 Responsável: <responsavel>
🏢 Filial: <cliente_filial>
⚠️ Motivo: <motivos join '; '>
📝 Resumo: <resumo>
❌ Falha detectada: <falhas || 'não informada'>
```

## Reúso do B1/B2

`normalizeName`, mapa de colaboradores, `chunk2000`, POST Discord com
retry/fullResponse e `decidirRegistros` idempotente. Padrão gerador+validador:
o validador compila todo Code node via AsyncFunction e executa as funções puras
(`montarAlertas`, `decidirRegistros`, `normalizeName`) contra fixtures.

## Casos de teste (validador)

- Ticket com sentimento negativo, sem risco, nota alta → 1 motivo, alerta.
- Ticket risco 'alto' + nota 8 → alerta por risco.
- Ticket nota 6 + qualidade 'regular' → alerta; nota 6 + qualidade 'boa' → **não** alerta.
- Ticket nota 4 + qualidade 'ruim' → alerta.
- Ticket que não bate em nada → sem item.
- `data_finalizacao` anterior a `DATA_CORTE` → descartado.
- Analista sem webhook → só supervisor.
- Analista e supervisor ambos cadastrados → 2 itens.
- Já enviado (chave em discord_envios) → pulado.
- Só analista já enviado, supervisor pendente → só supervisor reenviado.
- `ticket_id` = 'constructor' / chave de protótipo → sem crash (Object.create(null)).
- Ordem dos candidatos não altera resultado.
```
