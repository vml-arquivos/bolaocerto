-- Transição exclusiva das vendas a prazo V131. Não toca Pix, reservas ou vendas já quitadas.
BEGIN;
WITH abertas AS (
 SELECT p.id,p.valor_bruto,p.criado_em,c.comprador_id,c.id AS cota
 FROM pagamentos p JOIN cotas c ON c.id=p.cota_id
 WHERE p.origem='a_prazo' AND p.status='pendente' AND c.origem_venda='a_prazo'
 AND c.status IN ('paga','registrada','apurada','premiada') AND p.valor_bruto>0
 AND p.psp_transaction_id IS NULL AND p.psp_provedor='manual'
 FOR UPDATE OF p,c
), lancamentos AS (
 INSERT INTO carteira_movimentos (usuario_id,tipo,valor_centavos,descricao,chave,criado_em)
 SELECT comprador_id,'compra_prazo',-(valor_bruto*100)::integer,'Compra a prazo · cota '||left(cota::text,8),'prazo:'||id,criado_em FROM abertas
 ON CONFLICT (chave) DO NOTHING RETURNING chave
), baixas AS (
 UPDATE pagamentos p SET status='confirmado',forma_baixa='credito_bl',confirmado_em=p.criado_em
 FROM lancamentos l WHERE l.chave='prazo:'||p.id RETURNING p.cota_id,p.valor_bruto
)
UPDATE cotas c SET valor_pago=b.valor_bruto FROM baixas b WHERE c.id=b.cota_id;
COMMIT;
