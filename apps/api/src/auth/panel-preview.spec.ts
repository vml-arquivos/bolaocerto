import { ForbiddenException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { openPreview, previewAllowed, readPreview } from './panel-preview';
import { LotericasService } from '../lotericas/lotericas.service';
import { JwtAuthGuard } from './jwt-auth.guard';

const jwt = new JwtService({});
const secret = 'test-secret-only-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx';
const actor = { id: 'owner', email: 'principal@example.invalid', papel: 'admin' as const, tokenVersion: 1 };
const target = {
  id: 'person',
  nome: 'Ana',
  email: 'ana@example.invalid',
  papel: 'cotista',
  tokenVersion: 4,
  desativadoEm: null,
  afiliado: null,
  lotericasOperadas: [],
};
const previous = process.env.ADMIN_BOOTSTRAP_EMAIL;
beforeEach(() => {
  process.env.ADMIN_BOOTSTRAP_EMAIL = actor.email;
});
afterEach(() => {
  if (previous === undefined) delete process.env.ADMIN_BOOTSTRAP_EMAIL;
  else process.env.ADMIN_BOOTSTRAP_EMAIL = previous;
});
function mock(extra: Record<string, unknown> = {}) {
  const user = { ...target, ...extra };
  const record = jest.fn();
  const db = {
    usuario: { findUnique: jest.fn(async ({ where }: any) => (where.id === actor.id ? actor : user)) },
    auditoriaEvento: { create: record },
  };
  return { db: db as never, user, record };
}
it.each(['conta', 'afiliado', 'loterica'])('autoriza a tela real e registra abertura de %s', async (area) => {
  const { db, record } = mock({
    papel: 'afiliado',
    afiliado: { id: 'af' },
    lotericasOperadas: [{ id: 'lot' }],
  });
  const { ticket } = await openPreview(db, jwt, secret, actor, target.id, area);
  const path =
    area === 'conta'
      ? 'cotas/minhas'
      : area === 'afiliado'
        ? 'afiliados/me/dashboard'
        : 'loterica/jogos?situacao=pendentes';
  const identity = await readPreview(db, jwt, secret, actor, ticket, 'GET', '/api/v1/' + path);
  expect(identity).toMatchObject({ id: 'person', verComoPor: 'owner', espelho: area });
  expect(record).toHaveBeenCalledWith({
    data: expect.objectContaining({
      atorId: actor.id,
      entidadeId: target.id,
      evento: 'painel.visualizacao.aberta',
    }),
  });
  expect(JSON.stringify(record.mock.calls)).not.toContain(ticket);
});
it('bloqueia alterações, exportação da conta, área administrativa e acesso cruzado', () => {
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'HEAD'])
    expect(previewAllowed('conta', method, '/api/v1/auth/me')).toBe(false);
  for (const path of [
    'usuarios/me/dados',
    'admin/usuarios',
    'loterica/me',
    'afiliados/me/dashboard',
    'cotas/minhas/../outra',
    'auth/refresh',
  ])
    expect(previewAllowed('conta', 'GET', '/api/v1/' + path)).toBe(false);
  expect(previewAllowed('conta', 'GET', '/api/v1/usuarios/me/alertas-bolao')).toBe(true);
  expect(previewAllowed('afiliado', 'GET', '/api/v1/afiliados/me/contrato')).toBe(true);
  expect(previewAllowed('afiliado', 'POST', '/api/v1/afiliados/me/contrato/aceitar')).toBe(false);
  expect(previewAllowed('afiliado', 'GET', '/api/v1/loterica/me')).toBe(false);
  expect(previewAllowed('loterica', 'GET', '/api/v1/usuarios/me/perfil')).toBe(false);
});
it('não libera visualização a outra conta nem em sessão delegada', async () => {
  const { db, record } = mock();
  for (const principal of [
    { ...actor, email: 'outro@example.invalid' },
    { ...actor, verComoPor: 'outro' },
    { ...actor, papel: 'operacao' as const },
  ])
    await expect(openPreview(db, jwt, secret, principal, 'person', 'conta')).rejects.toThrow(
      ForbiddenException,
    );
  for (const area of ['admin', 'afiliado', 'loterica'])
    await expect(openPreview(db, jwt, secret, actor, 'person', area)).rejects.toThrow(ForbiddenException);
  expect(record).not.toHaveBeenCalled();
});
it('bloqueia vínculo ambíguo, conta desativada e equipe na área cliente', async () => {
  for (const extra of [{ desativadoEm: new Date() }, { papel: 'admin' }, { papel: 'operacao' }])
    await expect(openPreview(mock(extra).db, jwt, secret, actor, 'person', 'conta')).rejects.toThrow(
      ForbiddenException,
    );
  await expect(
    openPreview(mock({ lotericasOperadas: [{}, {}] }).db, jwt, secret, actor, 'person', 'loterica'),
  ).rejects.toThrow(ForbiddenException);
});
it('encerra acesso quando a versão de sessão muda ou o prazo expira', async () => {
  const { db, user } = mock();
  const { ticket } = await openPreview(db, jwt, secret, actor, 'person', 'conta');
  const verify = (t: string) => readPreview(db, jwt, secret, actor, t, 'GET', '/api/v1/auth/me');
  await expect(
    verify(
      await jwt.signAsync(
        { typ: 'panel-preview', owner: actor.id, target: 'person', area: 'conta', version: 4 },
        { secret, expiresIn: -1 },
      ),
    ),
  ).rejects.toThrow(ForbiddenException);
  user.tokenVersion++;
  await expect(verify(ticket)).rejects.toThrow(ForbiddenException);
});
it('mantém sessão administrativa intacta e exige o acesso normal além da supervisão', async () => {
  const { db } = mock();
  const { ticket } = await openPreview(db, jwt, secret, actor, 'person', 'conta');
  const guard = new JwtAuthGuard(jwt, { getOrThrow: () => secret } as never, db);
  const token = await jwt.signAsync({ ...actor, typ: 'access', tv: 1 }, { secret });
  const request: any = {
    method: 'GET',
    originalUrl: '/api/v1/cotas/minhas',
    cookies: { access_token: token },
    headers: { 'x-bl-espelho': ticket },
  };
  const run = () => guard.canActivate({ switchToHttp: () => ({ getRequest: () => request }) } as never);
  await run();
  expect(request.user.id).toBe('person');
  request.method = 'POST';
  await expect(run()).rejects.toThrow(ForbiddenException);
  request.method = 'GET';
  request.headers = {};
  await run();
  expect(request.user.id).toBe('owner');
  request.cookies.access_token = ticket;
  await expect(run()).rejects.toThrow();
});
it('não confirma leitura de mensagens ou recebimento de jogos da lotérica', async () => {
  const update = jest.fn();
  const service = Object.assign(Object.create(LotericasService.prototype), {
    prisma: { mensagemLoterica: { updateMany: update }, bolao: { update } },
    lotteryOf: async () => ({ id: 'l' }),
    ownPool: async () => ({ id: 'p', lotericaVistoEm: null }),
    thread: async () => [],
    view: () => ({}),
  });
  const user = { ...target, verComoPor: actor.id };
  await service.lotteryMessages(user);
  await service.gameDetail(user, 'p');
  expect(update).not.toHaveBeenCalled();
  await service.lotteryMessages(target);
  await service.gameDetail(target, 'p');
  expect(update).toHaveBeenCalledTimes(2);
});
