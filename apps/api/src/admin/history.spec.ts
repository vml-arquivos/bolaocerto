import { readHistory, safeSnapshot, requireOwner, readPanel } from './history';
import { ForbiddenException } from '@nestjs/common';
const paging = { page: 1, pageSize: 10, take: 10, skip: 0 };
describe('Histórico exclusivo da conta principal', () => {
  it('não admite conta delegada, visualização como terceiro ou configuração ausente', () => {
    const old = process.env.ADMIN_BOOTSTRAP_EMAIL;
    try {
      const actor = { id: 'principal', papel: 'admin' as const, email: 'principal@example.test' };
      process.env.ADMIN_BOOTSTRAP_EMAIL = actor.email;
      expect(() => requireOwner(actor)).not.toThrow();
      expect(() => requireOwner({ ...actor, verComoPor: 'outro' })).toThrow(ForbiddenException);
      expect(() => requireOwner({ ...actor, email: 'outro@example.test' })).toThrow(ForbiddenException);
      expect(() => requireOwner({ ...actor, papel: 'operacao' })).toThrow(ForbiddenException);
      delete process.env.ADMIN_BOOTSTRAP_EMAIL;
      expect(() => requireOwner(actor)).toThrow(ForbiddenException);
    } finally {
      if (old === undefined) delete process.env.ADMIN_BOOTSTRAP_EMAIL;
      else process.env.ADMIN_BOOTSTRAP_EMAIL = old;
    }
  });
  it('protege campos aninhados sem mudar o original', () => {
    const raw = {
      pagamento: [{ qrCodePix: 'privado', cpf: 'privado', status: 'confirmado', valorBruto: 36 }],
      senhaHash: 'privado',
    };
    expect(JSON.stringify(safeSnapshot(raw))).not.toContain('privado');
    expect(safeSnapshot(raw)).toMatchObject({ pagamento: [{ status: 'confirmado', valorBruto: 36 }] });
    expect(raw.senhaHash).toBe('privado');
  });
  it('rejeita datas invertidas antes da consulta', async () => {
    await expect(readHistory({} as any, {}, paging, { gte: new Date(100), lte: new Date(0) })).rejects.toThrow(
      /invertido/,
    );
  });
  it('isola compras da conta e vendas por referência, com paginação', async () => {
    const findMany = jest.fn().mockResolvedValue(Array(11).fill({ id: 'cota' }));
    const db = { usuario: { findUnique: async () => ({ nome: 'Teste' }) }, cota: { findMany } } as any;
    const result = await readPanel(db, 'u1', { modalidade: 'cliente' }, paging);
    expect(result.more).toBe(true);
    expect(result.items).toHaveLength(10);
    expect(findMany.mock.calls[0][0].where).toEqual({ compradorId: 'u1' });
    await readPanel(db, 'u2', { modalidade: 'afiliado' }, paging);
    expect(findMany.mock.calls[1][0].where).toEqual({ afiliadoReferencia: { usuarioId: 'u2' } });
    await expect(readPanel(db, 'u2', { modalidade: 'outra' }, paging)).rejects.toThrow(/inválido/);
  });
});
