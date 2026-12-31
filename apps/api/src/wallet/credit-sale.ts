import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { addEntry, lockWallet } from './wallet';

export function buyerName(input:string) {
  const name=input.trim().replace(/\s+/g,' ');
  if(name.length>150 || name.length<3 || !/^\p{L}[\p{L}\p{M} .’'\-]+$/u.test(name) ||
    /^(?:administrador|admin|superadmin|super admin|bolão livre|sistema|sem nome|cotista|cliente)(?:\s|$)/i.test(name))
    throw new ConflictException('Informe o nome real do titular do CPF desta conta.');
  return name;
}

export async function creditMovement(tx:Prisma.TransactionClient, id:string, user:string, share:string,
  cents:number, kind:'compra_prazo'|'quitacao_prazo'|'estorno_prazo',actor?:string) {
  const opening=kind==='compra_prazo';
  const key='prazo:'+id;
  if(!opening){
    const debit=await tx.carteiraMovimento.findUnique({where:{chave:key}});
    if(debit?.usuarioId!==user || debit.valorCentavos!==-cents || debit.tipo!=='compra_prazo')
      throw new ConflictException('Confira o débito original antes de prosseguir.');
  }
  if(!await addEntry(tx,{usuarioId:user,tipo:kind,valorCentavos:opening?-cents:cents,
    descricao:({compra_prazo:'Compra a prazo',quitacao_prazo:'Quitação',estorno_prazo:'Estorno da dívida'})[kind]+' · cota '+share.slice(0,8),
    chave:opening?key:'fim:'+key,criadoPor:actor})) throw new ConflictException('Movimento já registrado.');
}

// A venda já foi computada. A liquidação apenas recompõe a carteira.
export async function collectCredit(tx:Prisma.TransactionClient,paymentId:string,userId:string,cents:number,
  method:string,actor?:string,transaction?:string) {
  await lockWallet(tx,userId);
  const p=await tx.pagamento.findUniqueOrThrow({where:{id:paymentId},include:{cota:true}});
  if(p.origem!=='a_prazo'||p.status!=='confirmado'||p.cota.compradorId!==userId||
     !p.valorBruto.times(100).equals(cents)||cents<=0||
     (transaction ? p.pspTransactionId!==transaction : p.pspProvedor!=='manual'))
    throw new ConflictException('Pagamento incompatível com a dívida.');
  if(transaction && p.cota.origemVenda==='prazo_quitado')return;
  const change=await tx.cota.updateMany({where:{id:p.cotaId,origemVenda:'a_prazo',
    status:{in:['paga','registrada','apurada','premiada']}},data:{origemVenda:'prazo_quitado'}});
  if(change.count!==1)throw new ConflictException('Venda alterada ou quitada.');
  await creditMovement(tx,p.id,userId,p.cotaId,cents,'quitacao_prazo',actor);
  await tx.pagamento.update({where:{id:p.id},data:{formaBaixa:method,baixaPor:actor}});
  await tx.notificacao.create({data:{usuarioId:userId,canal:'push',tipo:'cota.quitacao',
    payload:{titulo:'Pagamento registrado',mensagem:'Compra a prazo quitada. Confira o extrato.',link:'/minha-conta'}}});
  if(transaction)await tx.auditoriaEvento.create({data:{entidade:'gestao_privada',entidadeId:p.cota.bolaoId,
    evento:'privado.quitacao',payloadDepois:{usuarioId:userId,email:(await tx.usuario.findUniqueOrThrow({where:{id:userId},select:{email:true}})).email,nome:p.cota.titularNome,autor:'Cora',motivo:'Boleto liquidado',
      forma:method,pagamentoId:p.id,cotaId:p.cotaId,bolaoId:p.cota.bolaoId,valorCentavos:cents}}});
}
