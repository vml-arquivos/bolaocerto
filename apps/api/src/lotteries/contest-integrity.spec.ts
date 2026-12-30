import { contestCutoff, insideSale } from '../pools/deadline';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { preserveFestivalSchedule } from '@bolaocerto/shared-types';
import { ContestIntegrity, reviewContest } from './contest-integrity';
import { LotteriesService } from './lotteries.service';
import { modulesForRoute } from '../access/access.catalog';

const now=new Date('2026-12-30T10:00Z');
const base = {
  id:'festival',modalidade:'megasena',numeroConcurso:3100,numeroDefinido:true,especial:'mega-da-virada',nomeEspecial:'Mega da Virada',
  dataSorteio:new Date('2027-01-01T03:00Z'),cutoffAt:new Date('2027-01-01T22:00Z'),status:'aberto',
  fonteSincronizacao:'caixa',resultado:null,config:{horarioCorteLocal:'19:00'},_count:{boloes:12},
};
const actor={id:'owner',papel:'admin' as const,email:'principal@example.invalid'};
const old=process.env.ADMIN_BOOTSTRAP_EMAIL;
beforeEach(()=>{jest.useFakeTimers().setSystemTime(now);process.env.ADMIN_BOOTSTRAP_EMAIL=actor.email;});
afterEach(()=>{jest.useRealTimers();if(old===undefined)delete process.env.ADMIN_BOOTSTRAP_EMAIL;else process.env.ADMIN_BOOTSTRAP_EMAIL=old;});

it('resume próximos abertos incluindo festas sem limitar ao maior número',async()=>{
  const findFirst=jest.fn(async ({where}:any)=>where.modalidade==='megasena' && where.status==='aberto' && where.especial===undefined ? base:null);
  const service=new LotteriesService({concurso:{findFirst,findMany:async()=>[]}} as never,{} as never);
  const rows=await service.situationByModality();
  expect(rows.find(x=>x.modalidade==='megasena')).toMatchObject({aberto:true,ultimo:{numero:3100,nome:'Mega da Virada'}});
});
it('protege hora de festa na mesma data civil sem impedir mudança de dia',()=>{
  const current = {...base,dataSorteio:new Date('2027-01-01T13:00Z')};
  expect(preserveFestivalSchedule(current,base.dataSorteio)).toBe(true);
  expect(preserveFestivalSchedule(current,new Date('2027-01-02T03:00Z'))).toBe(false);
  expect(preserveFestivalSchedule({...current,especial:null},base.dataSorteio)).toBe(false);
});
it('traz uma proposta do calendário interno por concurso, sem alterar a origem',()=>{
  expect(reviewContest(base,now)).toMatchObject({boloes:12,proposta:{sorteio:'2027-01-01T14:00:00.000Z',limite:'2026-12-31T22:00:00.000Z'}});
  expect(base.dataSorteio.getUTCHours()).toBe(3);
  expect(reviewContest({...base,especial:null},now)).toMatchObject({problema:'Hora a confirmar',proposta:null});
});
it('não sugere ajuste sem calendário, após limite, com resultado ou número provisório',()=>{
  for(const diff of [{especial:'desconhecido'},{numeroDefinido:false},{resultado:{id:'r'}},{status:'fechado'},{config:{horarioCorteLocal:'erro'}}])
    expect(reviewContest({...base,...diff},now)?.proposta).toBeNull();
  expect(reviewContest(base,new Date('2027-01-01T12:00Z'))?.proposta).toBeNull();
  expect(reviewContest({...base,dataSorteio:new Date('2027-01-01T23:00Z')},now)?.proposta?.sorteio).toBe('2027-01-01T14:00:00.000Z');
});
function setup(){
  const tx={ $queryRaw:jest.fn(),concurso:{findUnique:jest.fn().mockResolvedValue(base),update:jest.fn()},
    cota:{count:jest.fn().mockResolvedValue(0)},bolao:{count:jest.fn().mockResolvedValue(0)} };
  const record=jest.fn();
  const service=new ContestIntegrity({$transaction:(f:any)=>f(tx)} as never,{record} as never);
  return {tx,record,service};
}
const confirm={referencia:'Comunicado de teste',conferido:true};
it('prévia não grava e ajuste gera auditoria na mesma transação',async()=>{
  const {tx,record,service}=setup();
  const {versao}=await service.inspect(base.id);
  expect(tx.concurso.update).not.toHaveBeenCalled();
  await service.apply(base.id,{versao,...confirm},actor);
  expect(tx.concurso.update).toHaveBeenCalledWith({where:{id:base.id},data:{dataSorteio:new Date('2027-01-01T14:00Z'),cutoffAt:new Date('2026-12-31T22:00Z')}});
  expect(record).toHaveBeenCalledWith(tx,expect.objectContaining({atorId:actor.id,evento:'concurso.horario.revisado'}));
});
it('rejeita prévia obsoleta, reserva e janela de venda incompatíveis',async()=>{
  const {service,tx}=setup();
  const {versao}=await service.inspect(base.id);
  await expect(service.apply(base.id,{...confirm,versao:versao+'x'},actor)).rejects.toThrow(ConflictException);
  for(const repo of [tx.cota,tx.bolao]){
    repo.count.mockResolvedValue(1);
    const p=await service.inspect(base.id);
    await expect(service.apply(base.id,{...confirm,versao:p.versao},actor)).rejects.toThrow(ConflictException);
    repo.count.mockResolvedValue(0);
  }
  expect(tx.concurso.update).not.toHaveBeenCalled();
});
it('limita o módulo e impede ajuste por outros perfis ou durante visualização delegada',async()=>{
  expect(modulesForRoute('GET','/api/v1/admin/concursos/integridade')).toEqual(['concursos']);
  const {service,tx}=setup();
  for(const user of [{...actor,email:'outro@example.invalid'},{...actor,verComoPor:'x'},{...actor,papel:'operacao' as const}])
    await expect(service.apply(base.id,{...confirm,versao:'x'},user)).rejects.toThrow(ForbiddenException);
  expect(tx.$queryRaw).not.toHaveBeenCalled();
});

it('simula e confirma hora civil sem prorrogar, bloqueando alteração após prévia',async()=>{
  const {service,tx}=setup();
  tx.concurso.findUnique.mockResolvedValue({...base,especial:null});
  const state=await service.inspect(base.id,'10:00');
  expect(state.proposta.limite).toBe('2027-01-01T12:00:00.000Z');
  expect(tx.concurso.update).not.toHaveBeenCalled();
  await expect(service.apply(base.id,{...confirm,hora:'11:00',versao:state.versao},actor)).rejects.toThrow(ConflictException);
  await service.apply(base.id,{...confirm,hora:'10:00',versao:state.versao},actor);
  expect(tx.concurso.update).toHaveBeenCalledTimes(1);
});
it('recusa hora indevida ou inválida e mantém prazo anterior',async()=>{
  const {service,tx}=setup();
  await expect(service.inspect(base.id,'17:00')).rejects.toThrow(ConflictException);
  tx.concurso.findUnique.mockResolvedValue({...base,especial:null,cutoffAt:new Date('2027-01-01T11:00Z')});
  for(const value of ['00:00','25:00','10:60','9:00'])await expect(service.inspect(base.id,value)).rejects.toThrow(ConflictException);
  expect((await service.inspect(base.id,'22:00')).proposta.limite).toBe('2027-01-01T11:00:00.000Z');
});

it('preserva o corte mais cedo, bloqueia número divergente e não reabre na virada',()=>{
  const cutoffAt = new Date('2026-12-31T15:00:00-03:00');
  expect(reviewContest({...base,cutoffAt},now)?.proposta?.limite).toBe(cutoffAt.toISOString());
  expect(reviewContest({...base,numeroConcurso:3101},now)?.proposta).toBeNull();
  expect(reviewContest(base,new Date('2026-12-31T19:00:00-03:00'))?.proposta).toBeNull();
});

it('bloqueia reservas na véspera mesmo antes de ajustar o cadastro antigo',()=>{
  const end = new Date('2026-12-31T19:00:00-03:00');
  expect(contestCutoff(base)).toEqual(end);
  expect(insideSale({concurso:base},new Date(end.getTime()-1))).toBe(true);
  expect(insideSale({concurso:base},end)).toBe(false);
  expect(contestCutoff({...base,cutoffAt:new Date('2027-01-01T23:30:00-03:00')}))
    .toEqual(new Date('2026-12-31T22:00:00-03:00'));
  expect(contestCutoff({...base,especial:null})).toEqual(base.cutoffAt);
});
