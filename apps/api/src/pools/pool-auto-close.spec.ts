import { closeFinishedPools, finishedSaleWhere, onSaleContestWhere } from './pool-auto-close';

describe('bolão sai da venda quando o concurso passa do horário limite', () => {
  const now = new Date('2026-12-08T12:00:00Z');

  it('filtros: fecha só o que está aberto e com concurso vencido ou sorteado', () => {
    expect(finishedSaleWhere(now)).toEqual({ status: 'aberto', concurso: { OR: [{ cutoffAt: { lte: now } }, { resultado: { isNot: null } }] } });
    expect(onSaleContestWhere(now)).toEqual({ cutoffAt: { gt: now }, resultado: { is: null } });
  });

  it('muda de aberto para fechado, repete o filtro na gravação e registra na auditoria', async () => {
    const prisma: any = { bolao: { findMany: jest.fn(async () => [{ id: 'b1' }, { id: 'b2' }]), updateMany: jest.fn(async () => ({ count: 2 })) } };
    const audit: any = { record: jest.fn(async () => undefined) };
    expect(await closeFinishedPools(prisma, audit, now)).toEqual(['b1', 'b2']);
    expect(prisma.bolao.updateMany).toHaveBeenCalledWith({ where: { id: { in: ['b1', 'b2'] }, ...finishedSaleWhere(now) }, data: { status: 'fechado' } });
    expect(audit.record).toHaveBeenCalledTimes(2);
    expect(audit.record.mock.calls[0][1]).toMatchObject({ entidade: 'bolao', entidadeId: 'b1', evento: 'bolao.fechado_automatico' });
  });

  it('sem nada vencido não grava nada', async () => {
    const prisma: any = { bolao: { findMany: jest.fn(async () => []), updateMany: jest.fn() } };
    expect(await closeFinishedPools(prisma, null, now)).toEqual([]);
    expect(prisma.bolao.updateMany).not.toHaveBeenCalled();
  });
});
