import {advise} from './desk-advisor';
describe('Orientação externa',()=>{
 const env=process.env;
 const actor={papel:'admin',email:'admin@example.invalid'} as any;
 beforeEach(()=>{process.env={...env,ADMIN_BOOTSTRAP_EMAIL:actor.email,BL_ASSISTANT_URL:'https://n8n.bolaolivre.com/webhook/demo',BL_ASSISTANT_TOKEN:'x'.repeat(32)};});
 afterEach(()=>{jest.restoreAllMocks();process.env=env;});
 it('recusa perfis, espelho e entradas livres',async()=>{
  const call=jest.spyOn(global,'fetch').mockRejectedValue(new Error());
  for(const extra of [{email:'teste'},{espelho:true},{verComoPor:'x'},{papel:'cotista'}])await expect(advise({...actor,...extra},'hora',0)).rejects.toThrow();
  for(const key of ['__proto__','nome','constructor'])await expect(advise(actor,key,1)).rejects.toThrow();
  process.env.BL_ASSISTANT_URL+='?x=1';
  expect((await advise(actor,'hora',0)).fonte).toBe('local');
  expect(call).not.toHaveBeenCalled();
 });
 it('só transmite categorias e aceita opções restritas',async()=>{
  const call=jest.spyOn(global,'fetch').mockResolvedValueOnce(new Response('{"passos":["prazo"]}')).mockResolvedValueOnce(new Response('{"passos":["fiscal"]}'));
  const time=Date.now();
  const clock=jest.spyOn(Date,'now').mockReturnValue(time);
  expect((await advise(actor,'hora',0)).fonte).toBe('n8n');
  expect(JSON.parse(String(call.mock.calls[0]![1]?.body))).toEqual({assunto:'hora',prioridade:0,opcoes:['concurso','prazo']});
  expect((await advise(actor,'hora',0)).fonte).toBe('local');
  clock.mockReturnValue(time+5100);
  expect((await advise(actor,'hora',0)).fonte).toBe('local');
  expect(call).toHaveBeenCalledTimes(2);
 });
});
