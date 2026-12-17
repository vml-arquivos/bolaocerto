import { ConflictException, ForbiddenException } from '@nestjs/common';
import { PoolControlsService } from './pool-controls.service';

const admin = { id: 'adm', papel: 'admin' } as never;
const future = new Date(Date.now() + 86_400_000);
const past = new Date(Date.now() - 86_400_000);

function setup(pool: Record<string, unknown>, opts: { paid?: number; sent?: number; shares?: Record<string, unknown>[] } = {}) {
  const state: Record<string, unknown> = { ...pool };
  const audit = { record: jest.fn() };
  const tx: Record<string, any> = {
    bolao: { findUnique: jest.fn(async () => ({ ...state })), update: jest.fn(async ({ data }) => Object.assign(state, data)) },
    pagamento: { count: jest.fn(async () => opts.paid ?? 0) },
    bolaoAfiliado: { count: jest.fn(async () => opts.sent ?? 0) },
    cota: { findMany: jest.fn(async () => opts.shares ?? []), aggregate: jest.fn(async () => ({ _sum: { quantidade: (opts.shares ?? []).reduce((n, s) => n + Number(s.quantidade), 0) } })) },
    $queryRaw: jest.fn(),
  };
  tx.$transaction = (fn: (t: unknown) => unknown) => fn(tx);
  return { service: new PoolControlsService(tx as never, audit as never), state, audit };
}
const base = (extra: Record<string, unknown> = {}) => ({ id: 'p1', status: 'aberto', teste: false, ocultoVitrine: false, arquivadoEm: null, cotasVendidas: 0, totalCotas: 50, cotasIlimitadas: false, registradoEm: null, concurso: { cutoffAt: future, resultado: null }, ...extra });

describe('controle do bolão (teste, vitrine e arquivo)', () => {
  it('só administrador muda o bolão', async () => {
    const { service } = setup(base());
    await expect(service.update('p1', { vitrine: false }, { id: 'x', papel: 'afiliado' } as never)).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('tira e devolve da vitrine, com histórico', async () => {
    const { service, state, audit } = setup(base());
    expect(await service.update('p1', { vitrine: false }, admin)).toMatchObject({ vitrine: false });
    expect(state.ocultoVitrine).toBe(true);
    expect(audit.record).toHaveBeenCalledTimes(1);
    expect(await service.update('p1', { vitrine: true }, admin)).toMatchObject({ vitrine: true });
  });
  it('não marca como teste bolão com venda paga ou enviado a afiliado', async () => {
    await expect(setup(base(), { paid: 1 }).service.update('p1', { teste: true }, admin)).rejects.toBeInstanceOf(ConflictException);
    await expect(setup(base(), { sent: 1 }).service.update('p1', { teste: true }, admin)).rejects.toBeInstanceOf(ConflictException);
    expect(await setup(base()).service.update('p1', { teste: true }, admin)).toMatchObject({ teste: true });
  });
  it('não arquiva bolão que ainda está vendendo; arquiva o encerrado e o de concurso passado', async () => {
    await expect(setup(base()).service.update('p1', { arquivado: true }, admin)).rejects.toBeInstanceOf(ConflictException);
    expect((await setup(base({ status: 'fechado' })).service.update('p1', { arquivado: true }, admin)).arquivadoEm).toBeInstanceOf(Date);
    expect((await setup(base({ concurso: { cutoffAt: past, resultado: null } })).service.update('p1', { arquivado: true }, admin)).arquivadoEm).toBeInstanceOf(Date);
    expect((await setup(base({ status: 'fechado', arquivadoEm: new Date() })).service.update('p1', { arquivado: false }, admin)).arquivadoEm).toBeNull();
  });
  it('sem mudança não grava nada', async () => {
    const { service, audit } = setup(base());
    await service.update('p1', { vitrine: true, teste: false, arquivado: false }, admin);
    expect(audit.record).not.toHaveBeenCalled();
  });
});

describe('conferência do bolão', () => {
  const pay = (extra: Record<string, unknown> = {}) => ({ id: 'pg', status: 'confirmado', valorBruto: '36.00', valorTaxaAdmin: '10.80', valorComissaoAfiliado: '0.00', notaFiscal: { status: 'emitida', numero: '1' }, ...extra });
  const share = (extra: Record<string, unknown> = {}) => ({ id: 's', status: 'paga', quantidade: 1, valorPago: '36.00', titularNome: 'Ana', compradorId: 'u1', afiliadoReferenciaId: null, expiraReservaEm: null, pagamento: pay(), comissao: null, ...extra });

  it('tudo certo quando contador, pagamentos, notas e comissões batem', async () => {
    const { service } = setup(base({ cotasVendidas: 2 }), { shares: [share(), share({ id: 's2', compradorId: 'u2', afiliadoReferenciaId: 'af', pagamento: pay({ valorComissaoAfiliado: '2.16' }), comissao: { status: 'pendente', valor: '2.16' } })] });
    const r = await service.check('p1', admin);
    expect(r.ok).toBe(true);
    expect(r.itens).toEqual([expect.objectContaining({ nivel: 'ok' })]);
    expect(r.resumo).toMatchObject({ cotasPagas: 2, compradores: 2, valorCotas: '72.00', valorPagamentos: '72.00', notasEmitidas: 2, comissoes: '2.16' });
  });
  it('aponta contador errado, nota com erro, venda sem nota e comissão faltando', async () => {
    const { service } = setup(base({ cotasVendidas: 5 }), { shares: [
      share({ pagamento: pay({ notaFiscal: { status: 'erro', numero: null } }) }),
      share({ id: 's2', pagamento: pay({ notaFiscal: null }) }),
      share({ id: 's3', afiliadoReferenciaId: 'af', pagamento: pay({ valorComissaoAfiliado: '2.16' }) }),
    ] });
    const r = await service.check('p1', admin);
    expect(r.ok).toBe(false);
    const titles = r.itens.map((item) => item.titulo).join(' | ');
    expect(titles).toContain('Contador de cotas diferente');
    expect(titles).toContain('nota(s) com erro');
    expect(titles).toContain('sem nota');
    expect(titles).toContain('Venda de afiliado sem comissão');
    expect(r.itens.find((item) => item.acao === 'corrigir_contador')).toBeTruthy();
  });
  it('corrige o contador pelas cotas que existem', async () => {
    const { service, state } = setup(base({ cotasVendidas: 5 }), { shares: [share(), share({ id: 's2' })] });
    expect(await service.fixCounter('p1', admin)).toMatchObject({ cotasVendidas: 2, alterado: true });
    expect(state.cotasVendidas).toBe(2);
  });
});
