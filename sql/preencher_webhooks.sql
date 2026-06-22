-- Preenchimento dos webhooks do Discord (colaborador_discord)
-- ----------------------------------------------------------------------------
-- Como usar:
--   1. No Discord, crie 1 canal por pessoa e copie a URL do webhook do canal
--      (Editar Canal -> Integrações -> Webhooks -> Novo Webhook -> Copiar URL).
--   2. Cole a URL entre as aspas '' de cada UPDATE abaixo.
--   3. Rode este arquivo no MySQL. Linhas deixadas em branco = pessoa pulada (sem erro).
--
-- Observações:
--   - JOSE AUGUSTO aparece em DUAS equipes (Vermelha e Azul) = mesma pessoa.
--     Se quiser que ele receba num único canal, use a MESMA URL nos dois UPDATEs dele.
--   - felipe alquimim tem 3 papéis (supervisor Amarela, supervisor Receptivo, gerente).
--     Pode usar a MESMA URL nos 3 (recebe tudo num canal só) ou separar.
--   - B1 envia para analistas + supervisores + gerência; B2 só para supervisores + gerência.
-- ----------------------------------------------------------------------------

-- ===== Equipe Vermelha =====
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='breno soares nepomuceno' AND papel='analista' AND equipe='Equipe Vermelha';
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='heitor pereira santos' AND papel='analista' AND equipe='Equipe Vermelha';
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='marco antonio queiroz ribeiro' AND papel='analista' AND equipe='Equipe Vermelha';
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='marcone alves' AND papel='analista' AND equipe='Equipe Vermelha';
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='alisson gabriel' AND papel='analista' AND equipe='Equipe Vermelha';
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='hugo sanches' AND papel='analista' AND equipe='Equipe Vermelha';
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='tiago nunes' AND papel='analista' AND equipe='Equipe Vermelha';
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='jose augusto - automatiza sistema' AND papel='analista' AND equipe='Equipe Vermelha';
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='victor modesto' AND papel='supervisor' AND equipe='Equipe Vermelha';

-- ===== Equipe Amarela =====
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='brendon thiago' AND papel='analista' AND equipe='Equipe Amarela';
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='jose leone' AND papel='analista' AND equipe='Equipe Amarela';
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='jardel mota silva' AND papel='analista' AND equipe='Equipe Amarela';
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='henrique - automatiza sistemas' AND papel='analista' AND equipe='Equipe Amarela';
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='marcos guilherme' AND papel='analista' AND equipe='Equipe Amarela';
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='cristiano almeida' AND papel='analista' AND equipe='Equipe Amarela';
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='joao almeida soares' AND papel='analista' AND equipe='Equipe Amarela';
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='felipe alquimim' AND papel='supervisor' AND equipe='Equipe Amarela';

-- ===== Banco de Dados =====
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='erick carlos fonseca dos santos' AND papel='analista' AND equipe='Banco de Dados';
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='matheus goncalves dias' AND papel='analista' AND equipe='Banco de Dados';
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='pedro mendes goncalves' AND papel='analista' AND equipe='Banco de Dados';
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='ronaldo linhares' AND papel='analista' AND equipe='Banco de Dados';
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='luiz gabriel pereira oliveira' AND papel='supervisor' AND equipe='Banco de Dados';

-- ===== Equipe Verde =====
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='emerson mendes dias' AND papel='analista' AND equipe='Equipe Verde';
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='adryan pedro' AND papel='analista' AND equipe='Equipe Verde';
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='reynan ortiz' AND papel='analista' AND equipe='Equipe Verde';
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='madson' AND papel='analista' AND equipe='Equipe Verde';
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='samuel catulino' AND papel='analista' AND equipe='Equipe Verde';
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='thallisson rodrigues' AND papel='analista' AND equipe='Equipe Verde';
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='bruno dantas' AND papel='analista' AND equipe='Equipe Verde';
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='cleuber pereira de almeida c' AND papel='analista' AND equipe='Equipe Verde';
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='gabriel mesquita' AND papel='analista' AND equipe='Equipe Verde';
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='wesley veloso' AND papel='supervisor' AND equipe='Equipe Verde';

-- ===== Equipe Azul =====
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='sabrina ramos barbosa' AND papel='analista' AND equipe='Equipe Azul';
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='vitor gabriel ferreira santos' AND papel='analista' AND equipe='Equipe Azul';
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='marco antonio alves' AND papel='analista' AND equipe='Equipe Azul';
-- JOSE AUGUSTO: mesma pessoa da Equipe Vermelha; use a MESMA URL do canal dele se quiser unificar
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='jose augusto - automatiza sistema' AND papel='analista' AND equipe='Equipe Azul';
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='victor oliveira mendes' AND papel='analista' AND equipe='Equipe Azul';
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='geovane dutra caetano de matos' AND papel='analista' AND equipe='Equipe Azul';
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='maria nunes' AND papel='analista' AND equipe='Equipe Azul';
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='gabriel francisco siqueira de andrade' AND papel='analista' AND equipe='Equipe Azul';
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='tadeu felipe' AND papel='supervisor' AND equipe='Equipe Azul';

-- ===== Fiscal =====
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='daniel juneo ferreira' AND papel='analista' AND equipe='Fiscal';
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='nilglauber' AND papel='analista' AND equipe='Fiscal';
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='arthur s. aquino alkimim' AND papel='analista' AND equipe='Fiscal';
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='rodrigo dias rocha' AND papel='supervisor' AND equipe='Fiscal';

-- ===== Receptivo Automatiza =====
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='pedro henrique veloso souza' AND papel='analista' AND equipe='Receptivo Automatiza';
-- felipe alquimim (supervisor Receptivo): pode reusar o mesmo canal dos outros papéis dele
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='felipe alquimim' AND papel='supervisor' AND equipe='Receptivo Automatiza';

-- ===== Gerência =====
-- felipe alquimim (gerente): pode reusar o mesmo canal dos papéis de supervisor dele
UPDATE colaborador_discord SET webhook_url='' WHERE nome_normalizado='felipe alquimim' AND papel='gerente' AND equipe='';

-- Conferência: linhas ainda sem webhook (serão puladas pelos fluxos)
-- SELECT nome_exibicao, equipe, papel FROM colaborador_discord WHERE COALESCE(webhook_url,'')='' AND ativo='S';
