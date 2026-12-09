-- Telefone fixo da loja, separado do WhatsApp.
--
-- Por que: o unico contato que o sistema conhecia era `whatsappNumber`, e o
-- JSON-LD do Restaurant montava o `telephone` a partir dele. Quem achava a
-- loja pelo Google ou pelo site nao tinha um numero para LIGAR.
--
-- ADITIVA: coluna nullable, sem default, sem FK, sem indice. Nao reescreve a
-- tabela e nao altera nenhuma linha existente. Runtime antigo ignora a coluna,
-- entao o rollback de imagem continua seguro.
ALTER TABLE "Settings" ADD COLUMN "phoneNumber" TEXT;
