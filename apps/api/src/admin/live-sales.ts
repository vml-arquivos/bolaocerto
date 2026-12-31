import { PrismaService } from '../common/prisma.service';

// Um único snapshot por leitura. Conta a venda na confirmação e o boleto na liquidação.
export async function liveSales(db:PrismaService, start:Date, end:Date) {
  const [data]=await db.$queryRaw<{painel:{dias:unknown[],movimentos:unknown[]}}[]>`
    WITH fluxo AS (
      SELECT p.id, p.cota_id AS cota, p.confirmado_em AS hora, c.quantidade AS qtd,
        p.valor_bruto AS venda,CASE WHEN p.origem IN ('gateway','manual') THEN p.valor_bruto ELSE 0 END AS entrada,
        CASE WHEN c.origem_venda='a_prazo' THEN p.valor_bruto ELSE 0 END AS divida,
        CASE WHEN p.origem='a_prazo' THEN 'Venda a prazo' WHEN p.origem='saldo' THEN 'Carteira'
          WHEN p.origem='cupom' THEN 'Cupom' ELSE p.metodo::text END AS tipo
      FROM pagamentos p JOIN cotas c ON c.id=p.cota_id
      WHERE p.status='confirmado' AND p.confirmado_em BETWEEN ${start.toISOString()}::timestamp AND ${end.toISOString()}::timestamp
      UNION ALL
      SELECT m.id,p.cota_id,m.criado_em,0,0,m.valor_centavos/100.0,0,'Quitação'
      FROM carteira_movimentos m JOIN pagamentos p ON m.chave='fim:prazo:'||p.id
      WHERE m.tipo='quitacao_prazo' AND p.status='confirmado' AND m.criado_em BETWEEN ${start.toISOString()}::timestamp AND ${end.toISOString()}::timestamp
    ), dias AS (
      SELECT to_char(hora-interval '3 hours','YYYY-MM-DD') dia,sum(qtd) qtd,sum(venda) venda,
        sum(entrada) entrada,sum(divida) divida FROM fluxo GROUP BY 1
    ), recentes AS (
      SELECT id,cota,to_char(hora-interval '3 hours','DD/MM HH24:MI:SS') horario,qtd,venda,entrada,tipo,hora
      FROM fluxo ORDER BY hora DESC,id DESC LIMIT 30
    )
    SELECT json_build_object('dias',coalesce((SELECT json_agg(dias ORDER BY dia) FROM dias),'[]'),
      'movimentos',coalesce((SELECT json_agg(recentes ORDER BY hora DESC,id DESC) FROM recentes),'[]')) painel
  `;
  return {...data!.painel,atualizadoEm:new Date()};
}
