import { financialReview,reviewSale,reviewStart } from './financial-review';
const now = new Date('2026-12-01T01:02:00Z');
const payment = {status:'confirmado',confirmadoEm:now,valorBruto:36,valorCustoBilhete:25.2,valorTaxaAdmin:10.8,valorComissaoAfiliado:2};
const sale = {status:'paga',origemVenda:'online',valorPago:36,pagamento:payment};
const actor = {id:'x',papel:'admin' as const,email:'owner@example.invalid'};
const before = process.env.ADMIN_BOOTSTRAP_EMAIL;
beforeAll(()=>{process.env.ADMIN_BOOTSTRAP_EMAIL=actor.email;});
afterAll(()=>{if(before===undefined)delete process.env.ADMIN_BOOTSTRAP_EMAIL;else process.env.ADMIN_BOOTSTRAP_EMAIL=before;});
it('Respeita o início do dia e do mês em Brasília',()=>{
 expect(reviewStart('hoje',now).toISOString()).toBe('2026-11-30T03:00:00.000Z');
 expect(reviewStart('mes',now).toISOString()).toBe('2026-11-01T03:00:00.000Z');
 expect(()=>reviewStart('todo',now)).toThrow();
});
it('Aceita venda, crédito, quitação, cortesia, cupom e estorno válidos',()=>{
 for(const origemVenda of ['online','a_prazo','prazo_quitado']) expect(reviewSale({...sale,origemVenda},now)).toEqual([]);
 expect(reviewSale({...sale,origemVenda:'cortesia',valorPago:0,pagamento:null},now)).toEqual([]);
 expect(reviewSale({...sale,valorPago:0,pagamento:{...payment,valorBruto:0,valorTaxaAdmin:0,valorCustoBilhete:0,valorComissaoAfiliado:0}},now)).toEqual([]);
 expect(reviewSale({...sale,status:'cancelada',origemVenda:'prazo_excluido',valorPago:0,pagamento:{...payment,status:'estornado'}},now)).toEqual([]);
});
it('Sinaliza um centavo, taxa insuficiente e data ausente',()=>{
 expect(reviewSale({...sale,pagamento:{...payment,valorBruto:36.01,confirmadoEm:null,valorComissaoAfiliado:11}},now)).toHaveLength(4);
 expect(reviewSale({...sale,pagamento:null},now)).toHaveLength(1);
 expect(reviewSale({...sale,status:'cancelada'},now)).toHaveLength(1);
 expect(reviewSale({...sale,pagamento:{...payment,confirmadoEm:new Date(now.getTime()+1)}},now)).toHaveLength(1);
});
it('Recusa acesso delegado e parâmetros inválidos antes de consultar dados',async()=>{
 const db={cota:{findMany:jest.fn()}} as any;
 for(const user of [{...actor,email:'other'},{...actor,verComoPor:'abc'},{...actor,papel:'operacao' as const}])
   await expect(financialReview(db,user,'mes')).rejects.toMatchObject({status:403});
 await expect(financialReview(db,actor,'mes','x')).rejects.toMatchObject({status:400});
 expect(db.cota.findMany).not.toHaveBeenCalled();
});
it('Limita lotes, exclui testes e mostra só itens a revisar',async()=>{
 const rows=Array.from({length:501},(_,i)=>({...sale,id:String(i),valorPago:i===1?35:36}));
 const findMany=jest.fn().mockResolvedValue(rows);
 const report=await financialReview({cota:{findMany}} as any,actor,'30d');
 expect(findMany.mock.calls[0][0].where.bolao.teste).toBe(false);
 expect(report).toMatchObject({checked:500,next:'499',items:[{id:'1',pago:3500,bruto:3600}]});
});
