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

describe('bolão sem nenhuma cota vendida é encerrado e arquivado no prazo do sorteio', () => {
  const { archiveEmptyFinishedPools, emptyFinishedWhere } = require('./pool-auto-close');
  const now = new Date('2026-12-19T22:00:00Z');

  it('filtro: só bolão sem venda, sem reserva aguardando Pix, fora de teste e com prazo vencido', () => {
    const where = emptyFinishedWhere(now);
    expect(where).toMatchObject({ arquivadoEm: null, teste: false, cotasVendidas: 0, status: { in: ['rascunho', 'aberto', 'fechado'] } });
    expect(where.concurso).toEqual({ OR: [{ cutoffAt: { lte: now } }, { resultado: { isNot: null } }] });
    expect(where.cotas).toEqual({ none: { status: { in: ['reservada', 'paga', 'registrada', 'apurada', 'premiada'] } } });
  });

  it('fecha, arquiva, repete o filtro na gravação e registra no histórico', async () => {
    const prisma: any = { bolao: { findMany: jest.fn(async () => [{ id: 'v1', status: 'aberto' }]), updateMany: jest.fn(async () => ({ count: 1 })) } };
    const audit: any = { record: jest.fn(async () => undefined) };
    expect(await archiveEmptyFinishedPools(prisma, audit, now)).toEqual(['v1']);
    expect(prisma.bolao.updateMany).toHaveBeenCalledWith({ where: { id: { in: ['v1'] }, ...emptyFinishedWhere(now) }, data: { status: 'fechado', arquivadoEm: now } });
    expect(audit.record.mock.calls[0][1]).toMatchObject({ entidade: 'bolao', entidadeId: 'v1', evento: 'bolao.arquivado_automatico' });
  });

  it('sem bolão vazio vencido, não grava nada', async () => {
    const prisma: any = { bolao: { findMany: jest.fn(async () => []), updateMany: jest.fn() } };
    expect(await archiveEmptyFinishedPools(prisma, null, now)).toEqual([]);
    expect(prisma.bolao.updateMany).not.toHaveBeenCalled();
  });
});
