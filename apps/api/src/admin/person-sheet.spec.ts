import { PersonSheets, personPdf } from './person-sheet.controller';
import type { AuthUser } from '../auth/auth.utils';
const admin: AuthUser = { id: 'admin', papel: 'admin', email: 'admin@example.test' };
const op: AuthUser = { ...admin, papel: 'operacao', id: 'op' };
function setup(papel: string, modules: string[], id = 'target', email = 'target@example.test') {
  const record = jest.fn();
  const db = {
    usuario: {
      findUnique: jest
        .fn()
        .mockResolvedValue({
          id,
          email,
          papel,
          nome: 'Teste',
          cpf: '11144477735',
          statusKyc: 'nao_iniciado',
          _count: { boloesCriados: 3, gruposCriados: 0 },
          senhaHash: 'SECRETO',
          totpSecret: 'SECRETO',
        }),
    },
    crmPerfil: { findUnique: async () => null },
    crmNota: { findMany: async () => [] },
    cota: { findMany: async () => [] },
    afiliado: { findUnique: async () => null },
  };
  const service = new PersonSheets(
    db as never,
    { effectiveModules: async () => modules } as never,
    { record } as never,
  );
  return { service, record };
}
it.each(['pdf', 'tela'] as const)('protege superiores e pares mesmo pela rota direta %s', async (format) => {
  const { service, record } = setup('admin', ['usuarios']);
  for (const actor of [op, admin]) await expect(service.read('target', actor, format)).rejects.toThrow();
  expect(record).not.toHaveBeenCalled();
});
it('admin comum não acessa conta principal e conta principal vê admin', async () => {
  const old = process.env.ADMIN_BOOTSTRAP_EMAIL;
  process.env.ADMIN_BOOTSTRAP_EMAIL = 'owner@example.test';
  try {
    const owner = { ...admin, id: 'owner', email: 'owner@example.test' };
    await expect(
      setup('admin', ['usuarios'], 'owner', owner.email).service.read('owner', admin, 'pdf'),
    ).rejects.toThrow();
    await expect(setup('admin', ['usuarios']).service.read('target', owner, 'pdf')).resolves.toMatchObject({
      role: 'Administrador',
    });
  } finally {
    if (old === undefined) delete process.env.ADMIN_BOOTSTRAP_EMAIL;
    else process.env.ADMIN_BOOTSTRAP_EMAIL = old;
  }
});
it('autoriza própria conta, exclui segredos e gera PDF auditado', async () => {
  const { service, record } = setup('admin', ['usuarios'], admin.id, admin.email);
  const sheet = await service.read(admin.id, admin, 'pdf');
  expect(JSON.stringify(sheet)).not.toContain('SECRETO');
  expect(record).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ atorId: admin.id, evento: 'ficha.pdf_solicitado' }),
  );
  expect((await personPdf(sheet)).subarray(0, 5).toString()).toBe('%PDF-');
});
it('separa funções de cliente e afiliado', async () => {
  await expect(setup('cotista', ['afiliados']).service.read('target', op, 'pdf')).rejects.toThrow();
  await expect(setup('afiliado', ['crm']).service.read('target', op, 'tela')).rejects.toThrow();
  await expect(setup('cotista', ['crm']).service.read('target', op, 'tela')).resolves.toMatchObject({
    role: 'Cotista',
  });
  await expect(setup('afiliado', ['afiliados']).service.read('target', op, 'pdf')).resolves.toMatchObject({
    role: 'Afiliado',
  });
});
