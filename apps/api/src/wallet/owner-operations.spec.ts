import { ValidationPipe } from '@nestjs/common';
import { OwnerOperations, CreditDto, requireOwner } from './owner-operations';
import { reconcileRow } from '../reports/pool-monitor';
import { checkPurchase } from '../shares/credit';
import { buyerName } from './credit-sale';
import { randomUUID } from 'node:crypto';

describe('Operações privadas',()=>{
  const previous=process.env.ADMIN_BOOTSTRAP_EMAIL;
  const actor={id:randomUUID(),email:'principal@example.invalid',papel:'admin'} as const;
  beforeAll(()=>{process.env.ADMIN_BOOTSTRAP_EMAIL=actor.email;});
  afterAll(()=>{if(previous===undefined) delete process.env.ADMIN_BOOTSTRAP_EMAIL;else process.env.ADMIN_BOOTSTRAP_EMAIL=previous;});
  it('exige um titular real para a compra a prazo',()=>{
    for(const name of ['','Administrador BL','Admin','Cliente','Sem nome','1234'])expect(()=>buyerName(name)).toThrow();
    expect(buyerName(' Maria  da Conceição ')).toBe('Maria da Conceição');
  });
  it('bloqueia alterações financeiras em sessão de visualização',async()=>{
    const ops=new OwnerOperations({} as any,{} as any);
    const viewer={...actor,espelho:true} as any;
    await expect(ops.manage(viewer,{} as any)).rejects.toThrow(/exclusiva/);
    await expect(ops.settle(viewer,{} as any)).rejects.toThrow(/exclusiva/);
  });
  it('isola a conta principal e recusa espelho e impersonação',()=>{
    expect(()=>requireOwner(actor as any)).not.toThrow();
    for(const change of [{papel:'cotista'},{email:'outro@example.invalid'},{verComoPor:'staff'},{espelho:true}])
      expect(()=>requireOwner({...actor,...change} as any)).toThrow();
  });
  it('revalida o papel no banco',async()=>{
    const db={usuario:{findUnique:async()=>({...actor,papel:'cotista'})}};
    const ops=new OwnerOperations(db as any,{} as any);
    await expect(ops.ledger(actor as any,{})).rejects.toThrow();
  });
  it('não converte aceite textual falso em autorização',async()=>{
    const pipe=new ValidationPipe({whitelist:true,transform:true,transformOptions:{enableImplicitConversion:true},forbidNonWhitelisted:true});
    const dto={operacaoId:randomUUID(),usuarioId:randomUUID(),bolaoId:randomUUID(),email:'abc@example.com',motivo:'registro',confirmado:true,
      quantidade:1,termoMandatoHash:'x'.repeat(64),aceiteTermoConfirmado:true,limite:'2026',concurso:123,valorCota:'10.00',
      tetoCentavos:1000,vencimento:'2035-01-01',aceitePrazo:true};
    const metadata={metatype:CreditDto,type:'body' as const};
    expect(await pipe.transform({...dto},metadata)).toBeInstanceOf(CreditDto);
    const {tetoCentavos,...automatic}=dto;
    expect(await pipe.transform(automatic,metadata)).toBeInstanceOf(CreditDto);
    for(const key of ['confirmado','aceiteTermoConfirmado','aceitePrazo'])
      await expect(pipe.transform({...dto,[key]:'false'},metadata)).rejects.toThrow();
  });
  it('trava por usuário antes de consultar dívida em qualquer bolão',async()=>{
    const tx={$queryRaw:jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{id:'1'}])};
    await expect(checkPurchase(tx as any,actor.id)).rejects.toThrow(/pendente/);
    expect(tx.$queryRaw.mock.calls[0][0].join('')).toContain('FOR UPDATE');
  });
  it('concilia cortesia e dívida sem ocultar divergências',()=>{
    const debt={status:'pendente',valorBruto:60};
    expect(reconcileRow('paga',0,null,'cortesia')).toBeNull();
    expect(reconcileRow('paga',0,null)).toBeTruthy();
    expect(reconcileRow('paga',0,debt,'cortesia')).toBeTruthy();
    expect(reconcileRow('paga',0,null,'a_prazo')).toBeTruthy();
    expect(reconcileRow('registrada',60,{...debt,status:'confirmado'},'a_prazo')).toBeNull();
    expect(reconcileRow('apurada',60,debt,'a_prazo')).toBeTruthy();
    expect(reconcileRow('premiada',60,{...debt,status:'confirmado'},'prazo_quitado')).toBeNull();
  });
});
