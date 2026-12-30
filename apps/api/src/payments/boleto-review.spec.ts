import {boletoReview} from './boleto-review';
import {AdminService} from '../admin/admin.service';
const now=new Date('2026-12-29T14:00:00Z');
const charge={id:'p',cotaId:'c',metodo:'boleto',status:'falhou',criadoEm:new Date(0),vencimentoEm:new Date(1),pspTransactionId:'inv_test',cota:{status:'cancelada',expiraReservaEm:new Date(1)}};
const setup=(events:unknown[]=[])=>({auditoriaEvento:{findMany:jest.fn().mockResolvedValue(events)}});
it('distingue falha e expiração com evento de cota, sem expor payload',async()=>{
 const db=setup([{entidadeId:'c',criadoEm:now,payloadDepois:'privado'}]);
 const result=await boletoReview(db as never,[charge],now);
 expect(result.get('p')).toEqual({situacaoBoleto:'Reserva expirada',expiradaEm:now});
 expect(db.auditoriaEvento.findMany.mock.calls[0][0].select).toEqual({entidadeId:true,criadoEm:true});
 expect(charge.status).toBe('falhou');
});
it('não infere expiração a partir de um boleto vencido',async()=>{
 const result=await boletoReview(setup() as never,[charge],now);
 expect(result.get('p')).toEqual({situacaoBoleto:'Falha a conferir',expiradaEm:null});
});
it('prioriza liquidações tardias e estornos sobre expiração histórica',async()=>{
 const db=setup([{entidadeId:'c',criadoEm:now}]);
 const result=await boletoReview(db as never,[{...charge,status:'confirmado'},{...charge,id:'s',status:'estornado'}],now);
 expect(result.get('p')?.situacaoBoleto).toContain('conferir cota');
 expect(result.get('s')?.situacaoBoleto).toBe('Estornado');
});
it('separa boleto próximo do prazo, vencido e Pix',async()=>{
 const db=setup();
 const active={...charge,status:'pendente',cota:{status:'reservada',expiraReservaEm:null}};
 const result=await boletoReview(db as never,[active,{...active,id:'b',vencimentoEm:new Date(+now+1000)},{...charge,id:'x',metodo:'pix'}],now);
 expect(result.get('p')?.situacaoBoleto).toContain('Vencido');
 expect(result.get('b')?.situacaoBoleto).toContain('24 h');
 expect(result.has('x')).toBe(false);
 expect(db.auditoriaEvento.findMany).not.toHaveBeenCalled();
});
it('aplica método antes da paginação e no resumo de recebimentos',async()=>{
 const pagamento={findMany:jest.fn().mockResolvedValue([]),count:jest.fn().mockResolvedValue(0),groupBy:jest.fn().mockResolvedValue([])};
 await new AdminService({pagamento} as never,{} as never).listPayments({metodo:'boleto',page:2,pageSize:5});
 for(const f of Object.values(pagamento))expect(f.mock.calls[0][0].where.metodo).toBe('boleto');
 expect(pagamento.findMany.mock.calls[0][0].skip).toBe(5);
});
