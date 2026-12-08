import { Prisma } from '@prisma/client';
import { cancelInviteCommission, createInviteCommission, inviteCommissionValue, inviterFor, moveInviteCommission, normalizeInvitePct, readInviteCommissionPct } from './invite-commission';

const D = (value: number) => new Prisma.Decimal(value);
const admin = { id: 'adm-1', papel: 'admin', email: 'equipe@bl.com', desativadoEm: null };

function makeTx(affiliates: Record<string, any>, existing: any = null, config: string | null = null) {
  return {
    afiliado: { findUnique: jest.fn(async ({ where }: any) => affiliates[where.id] ?? null) },
    configuracaoSistema: { findUnique: jest.fn(async () => (config ? { valor: config } : null)) },
    comissaoConvite: {
      upsert: jest.fn(async (args: any) => ({ id: 'cc1', ...args.create })),
      findUnique: jest.fn(async () => existing),
      update: jest.fn(async (args: any) => ({ ...existing, ...args.data })),
      create: jest.fn(async (args: any) => ({ id: 'cc2', ...args.data })),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
  } as any;
}

describe('comissão de quem convidou o afiliado', () => {
  it('percentual: padrão 10%, aceita de 0 a 50 e ignora valor inválido', () => {
    expect(normalizeInvitePct(undefined)).toBe(10);
    expect(normalizeInvitePct('12.345')).toBe(12.35);
    expect(normalizeInvitePct(0)).toBe(0);
    expect(normalizeInvitePct(80)).toBe(10);
    expect(normalizeInvitePct(-1, 0)).toBe(0);
  });

  it('valor: percentual sobre a taxa de administração da venda', () => {
    expect(inviteCommissionValue(8, 10)).toBe(0.8);
    expect(inviteCommissionValue(25.93, 10)).toBe(2.59);
    expect(inviteCommissionValue(0, 10)).toBe(0);
    expect(inviteCommissionValue(10, 0)).toBe(0);
  });

  it('padrão do sistema vem da configuração (ou 10% se não houver)', async () => {
    expect(await readInviteCommissionPct(makeTx({}))).toBe(10);
    expect(await readInviteCommissionPct(makeTx({}, null, JSON.stringify({ pct: 7.5 })))).toBe(7.5);
    expect(await readInviteCommissionPct(makeTx({}, null, 'quebrado'))).toBe(10);
  });

  it('só administrador ativo recebe; o percentual do afiliado vale antes do padrão', async () => {
    const tx = makeTx({
      a1: { usuarioId: 'u1', comissaoConvitePct: null, convidadoPor: admin },
      a2: { usuarioId: 'u2', comissaoConvitePct: D(15), convidadoPor: admin },
      a3: { usuarioId: 'u3', comissaoConvitePct: null, convidadoPor: { id: 'x', papel: 'afiliado', desativadoEm: null } },
      a4: { usuarioId: 'u4', comissaoConvitePct: null, convidadoPor: { ...admin, desativadoEm: new Date() } },
      a5: { usuarioId: 'u5', comissaoConvitePct: D(0), convidadoPor: admin },
      a6: { usuarioId: 'u6', comissaoConvitePct: null, convidadoPor: null },
    });
    expect(await inviterFor(tx, 'a1')).toEqual({ usuarioId: 'adm-1', pct: 10 });
    expect(await inviterFor(tx, 'a2')).toEqual({ usuarioId: 'adm-1', pct: 15 });
    expect(await inviterFor(tx, 'a3')).toBeNull();
    expect(await inviterFor(tx, 'a4')).toBeNull();
    expect(await inviterFor(tx, 'a5')).toBeNull();
    expect(await inviterFor(tx, 'a6')).toBeNull();
    expect(await inviterFor(tx, 'nao-existe')).toBeNull();
  });

  it('a conta principal (a empresa) não recebe comissão de convite', async () => {
    const old = process.env.ADMIN_BOOTSTRAP_EMAIL;
    process.env.ADMIN_BOOTSTRAP_EMAIL = 'dono@bl.com';
    try {
      const tx = makeTx({ a1: { usuarioId: 'u1', comissaoConvitePct: null, convidadoPor: { id: 'dono', papel: 'admin', email: 'dono@bl.com', desativadoEm: null } }, a2: { usuarioId: 'u2', comissaoConvitePct: null, convidadoPor: admin } });
      expect(await inviterFor(tx, 'a1')).toBeNull();
      expect(await inviterFor(tx, 'a2')).toEqual({ usuarioId: 'adm-1', pct: 10 });
    } finally {
      if (old === undefined) delete process.env.ADMIN_BOOTSTRAP_EMAIL; else process.env.ADMIN_BOOTSTRAP_EMAIL = old;
    }
  });

  it('cria uma vez por cota (upsert sem mexer na que já existe)', async () => {
    const tx = makeTx({ a1: { usuarioId: 'u1', comissaoConvitePct: null, convidadoPor: admin } });
    await createInviteCommission(tx, { cotaId: 'c1', afiliadoId: 'a1', base: 8 });
    const args = tx.comissaoConvite.upsert.mock.calls[0][0];
    expect(args.where).toEqual({ cotaId: 'c1' });
    expect(args.update).toEqual({});
    expect(args.create).toMatchObject({ usuarioId: 'adm-1', afiliadoId: 'a1', cotaId: 'c1', status: 'pendente' });
    expect(Number(args.create.valor)).toBe(0.8);
    const none = makeTx({ a6: { usuarioId: 'u6', comissaoConvitePct: null, convidadoPor: null } });
    expect(await createInviteCommission(none, { cotaId: 'c1', afiliadoId: 'a6', base: 8 })).toBeNull();
    expect(none.comissaoConvite.upsert).not.toHaveBeenCalled();
  });

  it('venda cancelada: só a pendente é cancelada (a paga fica)', async () => {
    const tx = makeTx({});
    await cancelInviteCommission(tx, 'c1', 'Venda estornada');
    expect(tx.comissaoConvite.updateMany).toHaveBeenCalledWith({ where: { cotaId: 'c1', status: 'pendente' }, data: { status: 'cancelada', observacao: 'Venda estornada' } });
  });

  it('venda transferida: acompanha o novo afiliado, cancela na venda direta e nunca mexe na paga', async () => {
    const affiliates = { novo: { usuarioId: 'u9', comissaoConvitePct: null, convidadoPor: { id: 'adm-2', papel: 'admin', desativadoEm: null } } };
    const pending = { id: 'cc1', cotaId: 'c1', status: 'pendente' };
    const moved = makeTx(affiliates, pending);
    await moveInviteCommission(moved, { cotaId: 'c1', afiliadoId: 'novo', base: 8, observacao: 'Venda transferida' });
    expect(moved.comissaoConvite.update.mock.calls[0][0].data).toMatchObject({ usuarioId: 'adm-2', afiliadoId: 'novo', status: 'pendente' });

    const direct = makeTx(affiliates, pending);
    await moveInviteCommission(direct, { cotaId: 'c1', afiliadoId: null, base: 8, observacao: 'Venda transferida' });
    expect(direct.comissaoConvite.update.mock.calls[0][0].data).toEqual({ status: 'cancelada', observacao: 'Venda transferida' });

    const paid = makeTx(affiliates, { ...pending, status: 'paga' });
    await moveInviteCommission(paid, { cotaId: 'c1', afiliadoId: 'novo', base: 8, observacao: 'x' });
    expect(paid.comissaoConvite.update).not.toHaveBeenCalled();
    expect(paid.comissaoConvite.create).not.toHaveBeenCalled();

    const fresh = makeTx(affiliates, null);
    await moveInviteCommission(fresh, { cotaId: 'c1', afiliadoId: 'novo', base: 8, observacao: 'x' });
    expect(fresh.comissaoConvite.create.mock.calls[0][0].data).toMatchObject({ cotaId: 'c1', usuarioId: 'adm-2' });
  });
});
