-- Canal direto com as lotéricas parceiras: envio dos jogos para registrar e conversa com a equipe.
ALTER TABLE "lotericas_parceiras" ADD COLUMN IF NOT EXISTS "telefone" VARCHAR(20);
ALTER TABLE "lotericas_parceiras" ADD COLUMN IF NOT EXISTS "email" VARCHAR(180);
ALTER TABLE "boloes" ADD COLUMN IF NOT EXISTS "loterica_enviado_em" TIMESTAMP(3);
ALTER TABLE "boloes" ADD COLUMN IF NOT EXISTS "loterica_visto_em" TIMESTAMP(3);

CREATE TABLE IF NOT EXISTS "mensagens_loterica" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "loterica_id" UUID NOT NULL,
  "bolao_id" UUID,
  "autor_id" UUID NOT NULL,
  "da_equipe" BOOLEAN NOT NULL DEFAULT true,
  "texto" VARCHAR(2000) NOT NULL,
  "lida_em" TIMESTAMP(3),
  "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "mensagens_loterica_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "mensagens_loterica_loterica_id_criado_em_idx" ON "mensagens_loterica"("loterica_id", "criado_em");
DO $$ BEGIN
  ALTER TABLE "mensagens_loterica" ADD CONSTRAINT "mensagens_loterica_loterica_id_fkey" FOREIGN KEY ("loterica_id") REFERENCES "lotericas_parceiras"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "mensagens_loterica" ADD CONSTRAINT "mensagens_loterica_bolao_id_fkey" FOREIGN KEY ("bolao_id") REFERENCES "boloes"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "mensagens_loterica" ADD CONSTRAINT "mensagens_loterica_autor_id_fkey" FOREIGN KEY ("autor_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
