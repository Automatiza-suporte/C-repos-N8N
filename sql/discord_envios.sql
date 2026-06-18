CREATE TABLE IF NOT EXISTS discord_envios (
  id INT AUTO_INCREMENT PRIMARY KEY,
  data_ref DATE,
  tipo VARCHAR(30),
  destinatario VARCHAR(150),
  enviado_em DATETIME,
  UNIQUE KEY uniq_envio (data_ref, tipo, destinatario)
);
