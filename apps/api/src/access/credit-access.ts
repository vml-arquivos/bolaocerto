import { isSuperAdmin } from '../admin/superadmin';
import { AuthUser } from '../auth/auth.utils';
import type { Prisma } from '@prisma/client';

type Reader=Pick<Prisma.TransactionClient,'configuracaoSistema'>;
export async function creditAccess(db:Reader,actor:AuthUser|undefined,key:'vender-prazo'|'ver-recebiveis'){
  if(!actor||actor.espelho||actor.verComoPor||!['admin','operacao'].includes(actor.papel))return false;
  if(isSuperAdmin(actor))return true;
  if(!db.configuracaoSistema?.findUnique)return false;
  const row=await db.configuracaoSistema.findUnique({where:{chave:'acesso.usuario.'+actor.id},select:{valor:true}});
  try{
    const list=JSON.parse(row?.valor??'null')?.modulos;
    return Array.isArray(list)&&list.includes(key)&&(key!=='vender-prazo'||list.includes('boloes'));
  }catch{return false;}
}

// Mantém a venda e seu valor. A liquidação e o boleto de quitação são privados.
export function publicSale(row:Record<string,any>){
  for(const key of ['vencimento','vencimentoEm','formaBaixa','baixaPor','observacao','cobranca','provedor','pspTransactionId','pspProvedor','linhaDigitavel','boletoUrl','codigoBarras','qrCodePix','qrCodeUrl','recebido','situacaoBoleto','expiradaEm','dividaCentavos','tetoCentavos','aceitePrazo'])delete row[key];
  row.origem='venda_bl';
  row.metodo='manual';
}
