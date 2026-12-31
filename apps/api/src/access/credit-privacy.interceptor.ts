import {CallHandler, ExecutionContext, Injectable, NestInterceptor, StreamableFile} from '@nestjs/common';
import {map} from 'rxjs';
import {PrismaService} from '../common/prisma.service';
import {creditAccess,publicSale} from './credit-access';

export function hideReceivables(value:any):any{
  if(!value||typeof value!=='object'||value instanceof StreamableFile)return value;
  if(Array.isArray(value))return value.map(hideReceivables);
  if(Object.getPrototypeOf(value)!==Object.prototype)return value;
  const row={...value};
  if(Array.isArray(row.dias)&&Array.isArray(row.movimentos)){
    row.movimentos=row.movimentos.filter((m:any)=>m.tipo!=='Quitação');
    row.dias=row.dias.filter((d:any)=>d.qtd>0);
    row.recebiveisVisiveis=false;
  }
  if(['a_prazo','prazo_quitado','prazo_estornado','prazo_excluido'].includes(row.origem)||row.formaBaixa==='credito_bl')publicSale(row);
  if(['a_prazo','prazo_quitado','prazo_cancelado','prazo_excluido','prazo_estornado'].includes(row.origemVenda))row.origemVenda='venda_bl';
  if(row.tipo==='Venda a prazo')row.tipo='Venda';
  if('venda' in row&&'qtd' in row){delete row.entrada;delete row.divida;}
  delete row.saldoEmAbertoCentavos;
  delete row.aReceberPrazo;
  delete row.dividaCentavos;
  delete row.tetoCentavos;
  for(const k of Object.keys(row))if(row[k]&&typeof row[k]==='object')row[k]=hideReceivables(row[k]);
  return row;
}

@Injectable()
export class CreditPrivacyInterceptor implements NestInterceptor{
 constructor(private readonly db:PrismaService){}
 async intercept(ctx:ExecutionContext,next:CallHandler){
   const req=ctx.switchToHttp().getRequest();
   const path=String(req.route?.path||req.originalUrl||req.path||'').split('?')[0]!;
   if(!req.user||!/^\/?(?:api\/v1\/)?admin(?:\/|$)/i.test(path))return next.handle();
   ctx.switchToHttp().getResponse().setHeader('Cache-Control','private, no-store');
   if(await creditAccess(this.db,req.user,'ver-recebiveis'))return next.handle();
   return next.handle().pipe(map(hideReceivables));
 }
}
