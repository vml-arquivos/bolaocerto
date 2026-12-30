import { monitorPools, reconcileRow, selectedPools } from './pool-monitor';
import { poolCodeRange, receiptRange } from '../pools/pool-code';
import { ReportsService } from './reports.service';
const a = '83eeb1ed-1ce9-4c5d-ac76-67ec9a48177c',
  b = '11ebd7fd-7c01-4983-93d9-0d3189eb2fee';
const selecao = Buffer.from((b + a).replace(/-/g, ''), 'hex').toString('base64url');
const confirmed = { status: 'confirmado', valorBruto: 36 };
it('distingue recibo de bolão', () => {
  expect(receiptRange('BL-83EEB1ED')?.gte).toBe('83eeb1ed-0000-0000-0000-000000000000');
  expect(receiptRange('BL-83EEB1ED-1CE9')).toBeNull();
  expect(poolCodeRange('BL-83EEB1ED')).toBeNull();
});
it('valida seleção e ordem', () => {
  expect(selectedPools(selecao)).toEqual([b, a]);
  for (const v of ['', selecao + '!', selecao.slice(1), 'a'.repeat(6401)]) expect(() => selectedPools(v)).toThrow();
});
it('confere status e centavos', () => {
  expect(reconcileRow('paga', 36, confirmed)).toBeNull();
  expect(reconcileRow('premiada', 35.99, confirmed)).toBeTruthy();
  expect(reconcileRow('reservada', null, confirmed)).toBeTruthy();
  expect(reconcileRow('registrada', 36, null)).toBeTruthy();
  expect(reconcileRow('cancelada', 0, null)).toBeNull();
});
it('separa jogos, comprovantes, pagamentos e reservas por bolão', async () => {
  const db = {
    jogoBolao: { groupBy: async () => [{ bolaoId: a, _count: { _all: 5 } }] },
    anexo: { groupBy: async () => [{ bolaoId: b, visivelParticipantes: true, _count: { _all: 1 } }, { bolaoId: b, visivelParticipantes: false, _count: { _all: 2 } }] },
    cota: {
      findMany: async () => [
        { bolaoId: a, status: 'paga', valorPago: 36, pagamento: confirmed },
        { bolaoId: b, status: 'reservada', expiraReservaEm: new Date(0) },
        { bolaoId: b, status: 'paga', valorPago: 35, pagamento: { ...confirmed, notaFiscal: { status: 'erro' } } },
      ],
    },
  };
  const m = await monitorPools(db as never, [a, b], new Date(1));
  expect(m.get(a)).toEqual({
    jogosCadastrados: 5,
    provas: 0, comprovantesVisiveis: 0,
    notasErro: 0,
    semNota: 1,
    vencidas: 0,
    divergencias: 0,
    confirmadoCentavos: 3600,
  });
  expect(m.get(b)).toEqual({
    jogosCadastrados: 0,
    provas: 3, comprovantesVisiveis: 1,
    notasErro: 1,
    semNota: 0,
    vencidas: 1,
    divergencias: 1,
    confirmadoCentavos: 3600,
  });
});
it.each(['pdf', 'xlsx', 'csv'] as const)('mantém seleção na prévia e no arquivo %s', async (formato) => {
  const rows = [a, b].map((id) => ({
    id,
    status: 'aberto',
    concurso: { modalidade: 'megasena', numeroConcurso: 1, dataSorteio: new Date() },
    grupo: { nome: id },
    valorCota: 36,
    totalCotas: 5,
    premioMinimoLiberacao: null,
  }));
  const findMany = jest.fn().mockResolvedValue(rows),
    record = jest.fn();
  const svc = new ReportsService(
    { bolao: { findMany }, cota: { findMany: async () => [], groupBy: async () => [] } } as never,
    { record } as never,
  );
  const admin = { id: '1', papel: 'admin' } as never;
  const r = await svc.pools({ selecao, formato, previa: '1' }, admin);
  if (!('preview' in r)) throw Error('sem prévia');
  expect(r.sections[0]!.rows.map((row) => row.grupo)).toEqual([b, a]);
  expect(record).not.toHaveBeenCalled();
  const file = await svc.pools({ selecao, formato }, admin);
  expect(file).toHaveProperty('buffer');
  expect(findMany.mock.calls[1][0].where.AND[0].id.in).toEqual([b, a]);
  expect(record).toHaveBeenCalledTimes(1);
  findMany.mockResolvedValueOnce(rows.slice(1));
  await expect(svc.pools({ selecao, formato }, admin)).rejects.toThrow('lista mudou');
});
