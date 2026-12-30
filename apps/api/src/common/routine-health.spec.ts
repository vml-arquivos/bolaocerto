import { recordRun, routineHealth } from './routine-health';
import { SharesService } from '../shares/shares.service';
import { ReservationExpiryJob } from '../shares/reservation-expiry.job';
import { PaymentReconciliationJob } from '../payments/payment-reconciliation.job';

function fixture() {
  const rows = new Map();
  const db = {
    configuracaoSistema: {
      findMany: async () => [...rows.values()],
      upsert: ({create}: any) => rows.set(create.chave, {...create, atualizadoEm: new Date()}),
    },
    $transaction: jest.fn(),
  } as never;
  return { db, rows };
}

it('distingue início, falta de execução e atraso por intervalo', async () => {
  const {db} = fixture();
  expect((await routineHealth(db,new Date())).map(x=>x.estado)).toEqual(['aguardando','aguardando']);
  await recordRun(db,'reservas','normal');
  await recordRun(db,'conciliacao','normal');
  expect((await routineHealth(db,new Date(Date.now()+180000))).map(x=>x.estado)).toEqual(['atrasada','normal']);
  expect((await routineHealth(db,new Date(Date.now()+420000)))[1]?.estado).toBe('atrasada');
});
it('mantém o último sucesso depois de erro sem expor o registro bruto', async () => {
  const {db,rows} = fixture();
  await recordRun(db,'reservas','normal');
  const ok = rows.get('monitor.reservas.ok').atualizadoEm;
  await recordRun(db,'reservas','parcial',2);
  expect((await routineHealth(db,new Date()))[0]).toMatchObject({estado:'parcial',ultimoSucesso:ok,erros:2});
  rows.get('monitor.reservas').valor = 'privado';
  const result = await routineHealth(db,new Date());
  expect(result[0]?.estado).toBe('indisponivel');
  expect(JSON.stringify(result)).not.toContain('privado');
});
it('falha de armazenamento não bloqueia a rotina nem as pendências', async () => {
  const db = {configuracaoSistema:{findMany: async()=>{throw Error();}}} as never;
  await recordRun(db,'reservas','normal');
  expect((await routineHealth(db,new Date())).every(x=>x.estado==='indisponivel')).toBe(true);
});
it('isola falhas e não desconta novamente uma cota já processada', async () => {
  const prazo = new Date(Date.now()-120000);
  const shares = ['a','b','c'].map(id=>({id,quantidade:2,bolaoId:'pool',expiraReservaEm:prazo}));
  const tx = { $queryRaw: jest.fn(), bolao:{update:jest.fn()}, cota:{updateMany:jest.fn()
    .mockRejectedValueOnce(Error()).mockResolvedValueOnce({count:0}).mockResolvedValueOnce({count:1})}};
  const db = {cota:{findMany:async()=>shares}, $transaction:(fn:any)=>fn(tx)};
  const audit = {record:jest.fn()};
  const fail = jest.fn();
  expect(await new SharesService(db as never,audit as never).expireReservations(fail)).toBe(1);
  expect(fail).toHaveBeenCalledWith('a');
  expect(tx.bolao.update).toHaveBeenCalledTimes(1);
  expect(audit.record.mock.calls[0][1]).toMatchObject({entidadeId:'c',payloadDepois:{prazoReserva:prazo.toISOString()}});
  expect(audit.record.mock.calls[0][1].payloadDepois.atrasoSegundos).toBeGreaterThanOrEqual(120);
});
it('evita sobreposição e volta a executar após falha', async () => {
  const {db} = fixture();
  const expireReservations = jest.fn().mockRejectedValueOnce(Error()).mockResolvedValue(0);
  const job = new ReservationExpiryJob({expireReservations} as never,db);
  await Promise.all([job.expire(),job.expire()]);
  expect(expireReservations).toHaveBeenCalledTimes(1);
  expect((await routineHealth(db,new Date()))[0]?.estado).toBe('falha');
  await job.expire();
  expect((await routineHealth(db,new Date()))[0]?.estado).toBe('normal');
});
it('diferencia conciliação desativada e erro parcial',async()=>{
  const {db} = fixture();
  const payments = {reconciliationEnabled:false,reconcilePending:async()=>({verificados:0,erros:payments.reconciliationEnabled?1:0})};
  const job = new PaymentReconciliationJob(payments as never,db);
  await job.run();
  expect((await routineHealth(db,new Date()))[1]?.estado).toBe('desativada');
  payments.reconciliationEnabled = true;
  await job.run();
  expect((await routineHealth(db,new Date()))[1]?.estado).toBe('parcial');
});
