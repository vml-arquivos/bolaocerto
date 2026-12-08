-- Comissão de quem convidou o afiliado (administrador que fez o convite ou o cadastro).
ALTER TABLE "afiliados" ADD COLUMN IF NOT EXISTS "convidado_por_usuario_id" UUID;
ALTER TABLE "afiliados" ADD COLUMN IF NOT EXISTS "comissao_convite_pct" DECIMAL(5,2);
DO $$ BEGIN
  ALTER TABLE "afiliados" ADD CONSTRAINT "afiliados_convidado_por_usuario_id_fkey" FOREIGN KEY ("convidado_por_usuario_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS "afiliados_convidado_por_usuario_id_idx" ON "afiliados"("convidado_por_usuario_id");

-- Afiliados que já existem: quem convidou é o administrador que aprovou o cadastro.
UPDATE "afiliados" a SET "convidado_por_usuario_id" = a."aprovado_por"
  FROM "usuarios" u
  WHERE a."convidado_por_usuario_id" IS NULL AND a."aprovado_por" = u."id" AND u."papel" = 'admin';

CREATE TABLE IF NOT EXISTS "comissoes_convite" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "usuario_id" UUID NOT NULL,
  "afiliado_id" UUID NOT NULL,
  "cota_id" UUID NOT NULL,
  "valor" DECIMAL(10,2) NOT NULL,
  "base_calculo" DECIMAL(10,2),
  "percentual" DECIMAL(5,2),
  "status" "StatusComissao" NOT NULL DEFAULT 'pendente',
  "pago_por" UUID,
  "pago_em" TIMESTAMP(3),
  "observacao" TEXT,
  "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "comissoes_convite_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "comissoes_convite_cota_id_key" ON "comissoes_convite"("cota_id");
CREATE INDEX IF NOT EXISTS "comissoes_convite_usuario_id_status_idx" ON "comissoes_convite"("usuario_id", "status");
CREATE INDEX IF NOT EXISTS "comissoes_convite_status_criado_em_idx" ON "comissoes_convite"("status", "criado_em");
DO $$ BEGIN
  ALTER TABLE "comissoes_convite" ADD CONSTRAINT "comissoes_convite_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "comissoes_convite" ADD CONSTRAINT "comissoes_convite_afiliado_id_fkey" FOREIGN KEY ("afiliado_id") REFERENCES "afiliados"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "comissoes_convite" ADD CONSTRAINT "comissoes_convite_cota_id_fkey" FOREIGN KEY ("cota_id") REFERENCES "cotas"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
