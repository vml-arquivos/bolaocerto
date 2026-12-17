import { atribuirVendasDoAfiliado, VENDAS_WESLEY } from './vendas-afiliado-wesley';

function setup(pagamentos: Record<string, any>[]) {
  const coms: unknown[] = []; const aud: Array<Record<string, unknown>> = [];
  const prisma: Record<string, any> = {
    pagamento: {
      findMany: jest.fn(async ({ where }) => pagamentos.filter((p) => p.cota.email === where.cota.comprador.email && p.cota.criadoEm >= where.cota.criadoEm.gte && p.cota.criadoEm <= where.cota.criadoEm.lte)),
      update: jest.fn(async ({ where, data }) => Object.assign(pagamentos.find((p) => p.id === where.id)!, data)),
    },
    cota: { updateMany: jest.fn(async ({ where, data }) => { const p = pagamentos.find((x) => x.cota.id === where.id && !x.cota.afiliadoReferenciaId); if (!p) return { count: 0 }; Object.assign(p.cota, data); return { count: 1 }; }), findMany: jest.fn(async () => []) },
    afiliado: { findFirst: jest.fn(async () => ({ id: 'afW', usuarioId: 'uw', comissaoPadraoPct: 20, usuario: { nome: 'Wesley Batista Pereira' } })), findUnique: jest.fn(async () => ({ usuarioId: 'uw', comissaoConvitePct: null, convidadoPor: null })) },
    comissao: { create: jest.fn(async ({ data }) => { coms.push(data); return data; }) },
    comissaoConvite: { upsert: jest.fn() },
    bolaoAfiliado: { findUnique: jest.fn(async () => ({ id: 'x' })), create: jest.fn() },
    auditoriaEvento: { findFirst: jest.fn(async () => null), create: jest.fn(async ({ data }) => aud.push(data)) },
  };
  prisma.$transaction = (fn: (tx: unknown) => unknown) => fn(prisma);
  return { prisma, coms, aud };
}
const pay = (id: string, email: string, quando: string, extra: Record<string, any> = {}) => ({
  id, status: 'confirmado', valorBruto: 36, valorTaxaAdmin: 10.8, confirmadoEm: new Date(quando),
  cota: { id: 'c' + id, email, compradorId: 'buyer-' + id, status: 'paga', quantidade: 1, criadoEm: new Date(quando), afiliadoReferenciaId: null, comissao: null, bolaoId: 'b1', bolao: { valorCota: 36, taxaAdministracaoPct: 30, precificacao: null, criadoPor: 'adm' }, ...extra },
});

describe('vendas do afiliado conferidas com os comprovantes', () => {
  it('liga a venda do dia certo ao Wesley com a comissão e não repete', async () => {
    const pagamentos = [pay('p1', 'lucimargermano3@gmail.com', '2026-11-16T17:52:00Z'), pay('p2', 'heliosilva81@hotmail.com', '2026-11-17T00:26:00Z')];
    const { prisma, coms } = setup(pagamentos);
    const log = jest.fn();
    const r = await atribuirVendasDoAfiliado(prisma as never, log, VENDAS_WESLEY.slice(0, 2));
    expect(r).toMatchObject({ ligadas: 2, conferir: 0 });
    expect(coms).toHaveLength(2);
    expect(coms[0]).toMatchObject({ afiliadoId: 'afW', status: 'pendente' });
    expect(Number((coms[0] as { valor: unknown }).valor)).toBe(2.16);
    // Hélio pagou 21:26 de Brasília no dia 16 (00:26 do dia 17 no relógio do servidor): entra no dia certo.
    expect(pagamentos[1]!.cota.afiliadoReferenciaId).toBe('afW');
    const again = await atribuirVendasDoAfiliado(prisma as never, log, VENDAS_WESLEY.slice(0, 2));
    expect(again).toMatchObject({ ligadas: 0, jaLigadas: 2 });
    expect(coms).toHaveLength(2);
  });
  it('nunca dá comissão ao afiliado pela própria compra', async () => {
    const { prisma, coms } = setup([pay('p1', 'lucimargermano3@gmail.com', '2026-11-16T17:52:00Z', { compradorId: 'uw' })]);
    const r = await atribuirVendasDoAfiliado(prisma as never, jest.fn(), VENDAS_WESLEY.slice(0, 1));
    expect(r.ligadas).toBe(0);
    expect(coms).toHaveLength(0);
  });
  it('não mexe quando há duas compras iguais no dia nem quando não acha a venda', async () => {
    const { prisma, coms } = setup([pay('p1', 'lucimargermano3@gmail.com', '2026-11-16T15:00:00Z'), pay('p2', 'lucimargermano3@gmail.com', '2026-11-16T18:00:00Z')]);
    const r = await atribuirVendasDoAfiliado(prisma as never, jest.fn(), VENDAS_WESLEY.slice(0, 2));
    expect(r).toMatchObject({ ligadas: 0, conferir: 2 });
    expect(coms).toHaveLength(0);
  });
  it('a lista tem as 15 vendas do Wesley, todas de R$ 36,00', () => {
    expect(VENDAS_WESLEY).toHaveLength(15);
    expect(new Set(VENDAS_WESLEY.map((v) => v.email)).size).toBe(15);
    expect(VENDAS_WESLEY.every((v) => v.valor === 36 && v.afiliadoEmail === 'wesleypb696@gmail.com')).toBe(true);
  });
});

import { garantirRecibos } from './vendas-afiliado-wesley';
import { reenviarAvisosParados } from './avisos-parados';

describe('recibos e avisos parados', () => {
  const agora = new Date('2026-12-17T15:00:00Z');
  const venda = (avisos: Array<{ enviadoEm: Date | null; criadoEm: Date }>) => {
    const created: unknown[] = [];
    const prisma = {
      pagamento: { findMany: jest.fn(async () => [{ valorBruto: 36, valorCustoBilhete: { toFixed: () => '25.20' }, valorTaxaAdmin: { toFixed: () => '10.80' }, cota: { id: 'c1', compradorId: 'u1', bolao: { jogos: [{ ordem: 1, numeros: [1, 2, 3] }] } } }]) },
      notificacao: { findMany: jest.fn(async () => avisos), create: jest.fn(async ({ data }) => created.push(data)) },
    };
    return { prisma, created };
  };
  it('manda o recibo para quem nunca recebeu', async () => {
    const { prisma, created } = venda([{ enviadoEm: null, criadoEm: new Date('2026-11-16T18:00:00Z') }]);
    expect(await garantirRecibos(prisma as never, jest.fn(), VENDAS_WESLEY.slice(0, 1), agora)).toBe(1);
    expect(created[0]).toMatchObject({ usuarioId: 'u1', tipo: 'pagamento.confirmado', payload: expect.objectContaining({ cotaId: 'c1', titulo: 'Pagamento confirmado' }) });
  });
  it('não repete para quem já recebeu ou tem o envio na fila', async () => {
    expect(await garantirRecibos(venda([{ enviadoEm: new Date(), criadoEm: new Date() }]).prisma as never, jest.fn(), VENDAS_WESLEY.slice(0, 1), agora)).toBe(0);
    expect(await garantirRecibos(venda([{ enviadoEm: null, criadoEm: new Date('2026-12-16T18:00:00Z') }]).prisma as never, jest.fn(), VENDAS_WESLEY.slice(0, 1), agora)).toBe(0);
  });
  it('avisos parados da janela voltam para a fila; os antigos com a data de agora', async () => {
    const updateMany = jest.fn(async () => ({ count: 2 }));
    expect(await reenviarAvisosParados({ notificacao: { updateMany } } as never, jest.fn(), agora)).toBe(4);
    const calls = updateMany.mock.calls as unknown as Array<[{ where: Record<string, any>; data: Record<string, any> }]>;
    expect(calls[0]![0].data).toMatchObject({ tentativas: 0, criadoEm: agora });
    expect(calls[1]![0].where).toMatchObject({ enviadoEm: null, tentativas: { gte: 10 } });
    expect(calls[1]![0].data.criadoEm).toBeUndefined();
  });
});
