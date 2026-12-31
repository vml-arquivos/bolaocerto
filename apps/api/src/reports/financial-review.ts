import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { isSuperAdmin } from '../admin/superadmin';
import type { AuthUser } from '../auth/auth.utils';
import type { PrismaService } from '../common/prisma.service';
import { reconcileRow } from './pool-monitor';

type Sale = {
  status:string; origemVenda:string; valorPago:unknown;
  pagamento:null | {
    status:string; confirmadoEm:Date|null; valorBruto:unknown;
    valorCustoBilhete:unknown; valorTaxaAdmin:unknown; valorComissaoAfiliado:unknown;
  };
};
const cents = (v:unknown) => Math.round(Number(v)*100);

export function reviewSale(s:Sale, now:Date) {
  const payment = s.pagamento;
  const flags:string[] = [];
  const mismatch = reconcileRow(s.status,s.valorPago,payment,s.origemVenda);
  if (mismatch) flags.push(mismatch);
  if (payment?.status==='confirmado') {
    if (!payment.confirmadoEm) flags.push('Confirmação sem data');
    else if (payment.confirmadoEm > now) flags.push('Confirmação com data futura');
    if (s.origemVenda==='a_prazo' && !['paga','registrada','apurada','premiada'].includes(s.status))
      flags.push('Crédito confirmado sem cota ativa');
    const fee = cents(payment.valorTaxaAdmin);
    const cost = cents(payment.valorCustoBilhete);
    const gross = cents(payment.valorBruto);
    const commission = cents(payment.valorComissaoAfiliado);
    if (gross !== fee + cost) flags.push('Total diferente de bilhete mais taxa');
    if (commission > fee) flags.push('Comissão acima da taxa');
    if (Math.min(gross,cost,fee,commission)<0) flags.push('Componente negativo');
  }
  return flags;
}

export function reviewStart(period:unknown, now:Date) {
  const date = new Date(now.getTime()-10800000).toISOString();
  if (period==='hoje') return new Date(date.slice(0,10)+'T00:00:00-03:00');
  if (period==='mes') return new Date(date.slice(0,7)+'-01T00:00:00-03:00');
  if (period==='7d'||period==='30d') return new Date(now.getTime()-(period==='7d'?7:30)*86400000);
  throw new BadRequestException('Período inválido.');
}

export async function financialReview(db:PrismaService, actor:AuthUser, period:unknown, after?:string, until?:string) {
  if (!isSuperAdmin(actor) || actor.verComoPor || actor.espelho) throw new ForbiddenException();
  const now = new Date();
  if (after!==undefined && (typeof after!=='string'||!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(after)))
    throw new BadRequestException('Página inválida.');
  const end = until===undefined ? now : new Date(until);
  if ((after===undefined)!==(until===undefined) || !Number.isFinite(end.getTime()) ||
      (until!==undefined && end.toISOString()!==until) || end>now || now.getTime()-end.getTime()>3600000)
    throw new BadRequestException('Consulta expirada. Reinicie a auditoria.');
  const range = {gte:reviewStart(period,end),lte:end};
  // Keep each read bounded. Dates of creation also catch a missing confirmation timestamp.
  const rows = await db.cota.findMany({
    where:{
      ...(after ? {id:{gt:after}} : {}), bolao:{teste:false},
      OR:[{criadoEm:range},{pagamento:{confirmadoEm:range}}],
    },
    orderBy:{id:'asc'},take:501,
    select:{id:true,bolaoId:true,status:true,origemVenda:true,valorPago:true,
      pagamento:{select:{status:true,confirmadoEm:true,valorBruto:true,valorTaxaAdmin:true,
        valorCustoBilhete:true,valorComissaoAfiliado:true}}},
  });
  const page = rows.slice(0,500);
  const items = page.flatMap(s=>{
    const flags = reviewSale(s,now);
    if (!flags.length) return [];
    const p = s.pagamento;
    return [{id:s.id,bolao:s.bolaoId,flags,status:s.status,pagamento:p?.status??'ausente',
      pago:s.valorPago==null?null:cents(s.valorPago),bruto:p?cents(p.valorBruto):null,
      taxa:p?cents(p.valorTaxaAdmin):null,bilhete:p?cents(p.valorCustoBilhete):null,
      comissao:p?cents(p.valorComissaoAfiliado):null}];
  });
  return {at:end.toISOString(),checked:page.length,items,next:rows.length>500?page[499]!.id:null};
}
