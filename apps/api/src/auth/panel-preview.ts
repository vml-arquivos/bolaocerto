import { ForbiddenException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../common/prisma.service';
import { isSuperAdmin } from '../admin/superadmin';
import { AuthUser } from './auth.utils';

type Scope = 'conta' | 'afiliado' | 'loterica';
type Grant = { typ: 'panel-preview'; owner: string; target: string; area: Scope; version: number };
const denied = () =>
  new ForbiddenException('Visualização indisponível. Volte ao painel e abra a conta novamente.');
const account =
  /^(auth\/me|cotas\/minhas|cotas\/[\da-f-]+\/(recibo|comprovante|premio)|usuarios\/me\/(perfil|foto|comunidade|carteira|indicacao|alertas-bolao|jogo-responsavel|endereco)|notificacoes|depoimentos\/meus|anexos\/meus|conta\/contratos|grupos\/[\da-f-]+\/whatsapp)$/;
const affiliate =
  /^(usuarios\/me\/(perfil|foto)|afiliados\/me\/(limites|dashboard|comissoes|workspace|boloes-recebidos|vendas|cotas|painel|links|extrato|depoimentos|contrato|contratos|contratos\/[\da-f-]+\/pdf|grupos\/[\da-f-]+\/membros|crm\/(resumo|clientes|clientes\/[\da-f-]+)))$/;
const lottery = /^loterica\/(me|mensagens|jogos|jogos\/[\da-f-]+)$/;
export function previewAllowed(area: Scope, method: string, path: string) {
  if (method !== 'GET') return false;
  const route = path.split('?')[0]!.replace(/^\/(api\/v1\/)?/, '');
  if (area === 'conta') return account.test(route) || /^anexos\/[\da-f-]+\/arquivo$/.test(route);
  if (area === 'afiliado') return affiliate.test(route) || /^grupos\/[\da-f-]+\/whatsapp$/.test(route);
  return area === 'loterica' && (lottery.test(route) || /^anexos\/[\da-f-]+\/arquivo$/.test(route));
}

async function resolve(db: PrismaService, actor: AuthUser, target: string, area: string) {
  if (
    !isSuperAdmin(actor) ||
    actor.verComoPor ||
    actor.id === target ||
    !['conta', 'afiliado', 'loterica'].includes(area)
  )
    throw denied();
  const [owner, user] = await Promise.all([
    db.usuario.findUnique({
      where: { id: actor.id },
      select: { email: true, papel: true, desativadoEm: true },
    }),
    db.usuario.findUnique({
      where: { id: target },
      select: {
        id: true,
        nome: true,
        email: true,
        papel: true,
        tokenVersion: true,
        desativadoEm: true,
        afiliado: { select: { id: true } },
        lotericasOperadas: { where: { statusContrato: 'ativo' }, select: { id: true }, take: 2 },
      },
    }),
  ]);
  if (
    !owner ||
    owner.desativadoEm ||
    !isSuperAdmin(owner) ||
    !user ||
    user.desativadoEm ||
    isSuperAdmin(user)
  )
    throw denied();
  if (
    area === 'loterica'
      ? user.lotericasOperadas.length !== 1
      : area === 'afiliado'
        ? user.papel !== 'afiliado' || !user.afiliado
        : !['afiliado', 'cotista'].includes(user.papel)
  )
    throw denied();
  return user;
}

export async function openPreview(
  db: PrismaService,
  jwt: JwtService,
  secret: string,
  actor: AuthUser,
  target: string,
  area: string,
) {
  const user = await resolve(db, actor, target, area);
  const grant: Grant = {
    typ: 'panel-preview',
    owner: actor.id,
    target,
    area: area as Scope,
    version: user.tokenVersion,
  };
  const ticket = await jwt.signAsync(grant, { secret, expiresIn: '10m', algorithm: 'HS256' });
  await db.auditoriaEvento.create({
    data: {
      entidade: 'usuario',
      entidadeId: target,
      atorId: actor.id,
      evento: 'painel.visualizacao.aberta',
      payloadDepois: { painel: area, modo: 'leitura', duracaoMin: 10 },
    },
  });
  return { ticket, nome: user.nome, area, id: target };
}

export async function readPreview(
  db: PrismaService,
  jwt: JwtService,
  secret: string,
  actor: AuthUser,
  raw: unknown,
  method: string,
  path: string,
): Promise<AuthUser> {
  if (typeof raw !== 'string' || !isSuperAdmin(actor)) throw denied();
  const grant = await jwt.verifyAsync<Grant>(raw, { secret, algorithms: ['HS256'] }).catch(() => null);
  if (
    !grant ||
    grant.typ !== 'panel-preview' ||
    grant.owner !== actor.id ||
    !previewAllowed(grant.area, method, path)
  )
    throw denied();
  const user = await resolve(db, actor, grant.target, grant.area);
  if (user.tokenVersion !== grant.version) throw denied();
  return { id: user.id, email: user.email, papel: user.papel, verComoPor: actor.id, espelho: grant.area };
}
