-- Controle dos bolões: teste, vitrine e arquivo. Tudo começa desligado (nada muda nos bolões que já existem).
ALTER TABLE "boloes" ADD COLUMN IF NOT EXISTS "teste" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "boloes" ADD COLUMN IF NOT EXISTS "oculto_vitrine" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "boloes" ADD COLUMN IF NOT EXISTS "arquivado_em" TIMESTAMP(3);
