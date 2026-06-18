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
