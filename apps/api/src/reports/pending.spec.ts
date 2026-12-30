import { Reflector } from '@nestjs/core';
import { RolesGuard } from '../auth/roles.guard';
import { PendingController } from './pending.controller';
import { ReportsService } from './reports.service';

it.each(['admin', 'operacao', 'afiliado', 'cotista'])('acesso a pendências como %s', async (papel) => {
  const customModules = jest.fn().mockResolvedValue([]);
  const guard = new RolesGuard(new Reflector(), { customModules } as never);
  const ctx = {
    getHandler: () => PendingController.prototype.list,
    getClass: () => PendingController,
    switchToHttp: () => ({
      getRequest: () => ({ user: { papel, id: 'x' }, method: 'GET', path: '/api/v1/admin/pendencias' }),
    }),
  };
  if (['admin', 'operacao'].includes(papel)) await expect(guard.canActivate(ctx as never)).resolves.toBe(true);
  else await expect(guard.canActivate(ctx as never)).rejects.toThrow();
});
it('percorre lotes sem expor clientes, comprovantes ou receita', async () => {
  const sample = (i: number) => ({
    id: String(i),
    concurso: { numeroConcurso: 123, modalidade: 'megasena' },
    comprovanteUrl: 'privado',
    status: 'aberto',
  });
  const findMany = jest
    .fn()
    .mockResolvedValueOnce(Array.from({ length: 100 }, (_, i) => sample(i)))
    .mockResolvedValueOnce([sample(100)]);
  const db = {
    bolao: { findMany },
    jogoBolao: { groupBy: async () => [] },
    anexo: { groupBy: async () => [] },
    cota: {
      groupBy: async () => [{ bolaoId: '100', _sum: { quantidade: 1 } }],
      findMany: async ({ where }: any) =>
        where.bolaoId.in.includes('100')
          ? [{ bolaoId: '100', status: 'paga', valorPago: 25, pagamento: null }]
          : [],
    },
  };
  const result = await new PendingController(new ReportsService(db as never, {} as never)).list({
    id: 'staff',
    papel: 'operacao',
    email: 'staff@example.test',
  });
  expect(result.items).toHaveLength(101);
  expect(findMany.mock.calls[1][0].where.id.gt).toBe('99');
  expect(result.items[100]).toMatchObject({ temVenda: true, divergencias: 1, comprovanteExterno: true });
  expect(JSON.stringify(result)).not.toMatch(/privado|confirmadoCentavos|valorPago|comprador|email|cpf/i);
});
it('prioriza o criador e oculta dados do responsável de nível superior', async () => {
  const db = {
    bolao: {
      findMany: async () =>
        ['staff', 'admin'].map((id) => ({
          id,
          criadoPor: id,
          criador: {
            id,
            papel: id === 'staff' ? 'operacao' : 'admin',
            nome: 'Reservado',
            email: 'teste@example.test',
          },
          concurso: {},
          status: 'aberto',
        })),
    },
    jogoBolao: { groupBy: async () => [] },
    anexo: { groupBy: async () => [] },
    cota: { groupBy: async () => [], findMany: async () => [] },
  };
  const result = await new ReportsService(db as never, {} as never).pending({
    id: 'staff',
    email: 'p@example.test',
    papel: 'operacao',
  });
  expect(result.items[0]).toMatchObject({ minha: true, responsavel: 'Você' });
  expect(result.items[1]).toMatchObject({ minha: false, responsavel: 'Responsável da equipe' });
  expect(JSON.stringify(result)).not.toMatch(/Reservado|@example/);
});
