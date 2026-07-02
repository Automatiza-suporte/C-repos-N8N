CREATE TABLE IF NOT EXISTS kb_artigos (
  id INT PRIMARY KEY,
  titulo VARCHAR(300),
  categorias VARCHAR(300),
  conteudo_texto MEDIUMTEXT,
  embedding JSON,
  updated_movidesk DATETIME NULL,
  atualizado_em DATETIME
);
