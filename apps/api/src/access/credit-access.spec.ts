import {creditAccess} from './credit-access';
import {hideReceivables,CreditPrivacyInterceptor} from './credit-privacy.interceptor';
import {defaultModules,modulesForRoute} from './access.catalog';
import {of,firstValueFrom} from 'rxjs';
describe('Acesso às vendas a prazo',()=>{
 const user={id:'e',email:'vendas@example.invalid',papel:'admin'} as any;
 const db=(modulos:string[])=>({configuracaoSistema:{findUnique:async()=>({valor:JSON.stringify({modulos})})}} as any);
 it('não delega por padrão nem pelo acesso geral à carteira',async()=>{
  for(const role of ['operacao','admin']){
   for(const permission of ['vender-prazo','ver-recebiveis'] as const){
    expect(defaultModules(role)).not.toContain(permission);
    expect(await creditAccess(db(['carteira','boloes','financeiro']),{...user,papel:role},permission)).toBe(false);
   }
  }
  expect(modulesForRoute('POST','/api/v1/admin/carteira/privado/prazo')).toEqual(['vender-prazo']);
  expect(modulesForRoute('GET','/api/v1/admin/carteira/privado/relatorio')).toEqual(['ver-recebiveis']);
 });
 it('separa venda e leitura e recusa espelho e clientes',async()=>{
  const seller=db(['vender-prazo','boloes']), reader=db(['ver-recebiveis']);
  expect(await creditAccess(seller,user,'vender-prazo')).toBe(true);
  expect(await creditAccess(seller,user,'ver-recebiveis')).toBe(false);
  expect(await creditAccess(reader,user,'vender-prazo')).toBe(false);
  expect(await creditAccess(reader,user,'ver-recebiveis')).toBe(true);
  for(const other of [{espelho:'conta'},{verComoPor:'id'},{papel:'cotista'}])expect(await creditAccess(reader,{...user,...other},'ver-recebiveis')).toBe(false);
 });
 it('oculta saldo, quitação, vencimento e boleto sem alterar a venda',()=>{
  const sale={origemVenda:'a_prazo',pagamento:{valorBruto:60,origem:'a_prazo',pspTransactionId:'abc',boletoUrl:'url',vencimentoEm:'data',formaBaixa:'credito_bl'}};
  const result=hideReceivables({kpis:{aReceberPrazo:60,arrecadacao:120},items:[sale],dias:[{venda:60,qtd:2,divida:60,entrada:0},{qtd:0,entrada:60,venda:0}],movimentos:[{tipo:'Quitação'},{tipo:'Venda a prazo',venda:60,qtd:2,entrada:0}]});
  expect(result.kpis).toEqual({arrecadacao:120});
  expect(result.dias).toEqual([{venda:60,qtd:2}]);
  expect(result.movimentos).toEqual([{tipo:'Venda',venda:60,qtd:2}]);
  expect(result.items[0].pagamento).toEqual({origem:'venda_bl',metodo:'manual',valorBruto:60});
  expect(sale.pagamento.boletoUrl).toBe('url');
 });
 it('protege o painel e preserva a carteira pessoal',async()=>{
  const guard=new CreditPrivacyInterceptor(db([])),next={handle:()=>of({dividaCentavos:123})};
  const read=async(path:string)=>firstValueFrom(await guard.intercept({switchToHttp:()=>({getRequest:()=>({user,route:{path}}),getResponse:()=>({setHeader:jest.fn()})})} as any,next));
  expect(await read('/api/v1/admin/dashboard')).toEqual({});
  expect(await read('/api/v1/usuarios/me/carteira')).toEqual({dividaCentavos:123});
 });
});
