import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

// A mesma trava por comprador serializa reservas e concessões em bolões distintos.
export async function checkPurchase(tx:Prisma.TransactionClient, id:string) {
  await tx.$queryRaw`SELECT id FROM usuarios WHERE id=${id}::uuid FOR UPDATE`;
  const debts=await tx.$queryRaw<{id:string}[]>`SELECT id FROM cotas WHERE comprador_id=${id}::uuid AND origem_venda='a_prazo' LIMIT 1`;
  if (debts?.length) throw new ConflictException('Há uma compra a prazo pendente. Consulte Minhas cotas e quite o valor com a equipe antes de comprar novamente.');
}

export function validUncollected(origin:string|undefined,paid:unknown,payment?:{status:string;valorBruto:unknown}|null) {
  if(origin==='a_prazo')return payment?.status==='confirmado'&&Number(paid)>0&&Number(paid)===Number(payment.valorBruto);
  if (paid==null || Number(paid)!==0) return false;
  return origin==='cortesia' && !payment;
}
