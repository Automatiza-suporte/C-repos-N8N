CREATE TABLE IF NOT EXISTS ticket_kb_avaliacao (
  id INT AUTO_INCREMENT PRIMARY KEY,
  ticket_id VARCHAR(50) UNIQUE,
  analista VARCHAR(150),
  equipe VARCHAR(100),
  data_ref DATE,
  veredito VARCHAR(20),
  artigo_id INT NULL,
  artigo_titulo VARCHAR(300) NULL,
  similaridade DECIMAL(6,4) NULL,
  justificativa TEXT,
  avaliado_em DATETIME
);
