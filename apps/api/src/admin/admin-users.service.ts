import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { AuthUser, assertAdult } from '../auth/auth.utils';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { MailService } from '../common/mail.service';
import { IsDateString, IsEmail, IsString, Length, MaxLength, ValidateIf } from 'class-validator';
import { formatCpf } from '../reports/export.util';
import { assertCanManage, assertCanSeeAccount, isSuperAdmin } from './superadmin';

export class EditManagedUserDto {
  @IsString() @Length(2, 150) nome!: string;
  @IsEmail() @MaxLength(180) email!: string;
  @ValidateIf((_o, v) => v !== undefined) @IsString() @MaxLength(20) telefone?: string;
  @ValidateIf((_o, v) => v !== undefined) @IsDateString({ strict: true }) dataNascimento?: string;
}
/** Serializes account administration, including mutually revoking administrators. */
/** O bloqueio usa $executeRaw: a função devolve "void", que o $queryRaw do Prisma não consegue ler (erro 500). */
export async function lockAdminActor(tx: Prisma.TransactionClient, actorId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(28471, 1)`;
  const actor = await tx.usuario.findUnique({ where: { id: actorId }, select: { papel: true, desativadoEm: true } });
  if (!actor || actor.papel !== 'admin' || actor.desativadoEm) throw new ForbiddenException('Acesso administrativo indisponível.');
}
const view = { id: true, nome: true, email: true, cpf: true, telefone: true, dataNascimento: true, papel: true, statusKyc: true, desativadoEm: true, criadoEm: true, atualizadoEm: true } as const;
/** Vínculos descartáveis: saem junto com a conta. Os demais impedem a exclusão. */
const DISPOSABLE_RELATIONS = new Set(['tokensSenha', 'notificacoes', 'pushInscricoes', 'bolaoInteresses', 'gruposMembro', 'crmNotas', 'auditorias', 'convitesCriados', 'convitesUsados']);
const RELATION_LABELS: Record<string, string> = { cotasCompradas: 'participações em bolões', mandatos: 'contratos de participação', aceitesLegais: 'contratos aceitos', boloesCriados: 'bolões criados', boloesEditados: 'bolões editados', gruposCriados: 'grupos criados', kycDocumentos: 'documentos de identificação', documentosRevisados: 'documentos revisados', lotericasOperadas: 'lotéricas operadas', afiliadosAprovados: 'afiliados aprovados por ela', afiliadosConvidados: 'afiliados convidados por ela', comissoesConvite: 'comissões de convite', mensagensLoterica: 'mensagens com lotéricas', convitesCriados: 'convites criados', convitesUsados: 'convites usados', repassesCriados: 'repasses', comissoesPagas: 'comissões pagas', crmNotasEscritas: 'notas de atendimento', anexosEnviados: 'anexos enviados' };
@Injectable()
export class AdminUsersService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly mail: MailService) {}
  async detail(id: string, actor: AuthUser) {
    if (actor.papel !== 'admin') throw new ForbiddenException();
    const user = await this.prisma.usuario.findUnique({ where: { id }, select: { ...view, _count: { select: { cotasCompradas: true, boloesCriados: true } } } });
    if (!user) throw new NotFoundException('Usuário não encontrado.');
    assertCanManage(actor, user);
    await assertCanSeeAccount(this.prisma, actor, user);
    return { ...user, cpf: formatCpf(user.cpf) };
  }
  async edit(id: string, dto: EditManagedUserDto, actor: AuthUser) {
    const nome = dto.nome.trim(); const email = dto.email.trim().toLowerCase();
    if (nome.length < 2) throw new BadRequestException('Informe o nome completo.');
    const birth = dto.dataNascimento ? new Date(dto.dataNascimento) : undefined;
    if (birth) assertAdult(birth);
    try {
      return await this.prisma.$transaction(async tx => {
        await lockAdminActor(tx, actor.id);
        await tx.$queryRaw`SELECT id FROM usuarios WHERE id = ${id}::uuid FOR UPDATE`;
        const before = await tx.usuario.findUnique({ where: { id }, select: view });
        if (!before) throw new NotFoundException('Usuário não encontrado.');
        assertCanManage(actor, before);
        await assertCanSeeAccount(tx, actor, before);
        const emailChanged = before.email !== email;
        const updated = await tx.usuario.update({ where: { id }, data: { nome, email, ...(dto.telefone !== undefined ? { telefone: dto.telefone.trim() || null } : {}), ...(birth ? { dataNascimento: birth } : {}), ...(emailChanged ? { tokenVersion: { increment: 1 } } : {}) }, select: view });
        if (emailChanged) await tx.tokenSenha.updateMany({ where: { usuarioId: id, usadoEm: null }, data: { usadoEm: new Date() } });
        await this.audit.record(tx, { entidade: 'usuario', entidadeId: id, evento: 'usuario.cadastro_editado', atorId: actor.id, payloadAntes: { nome: before.nome, email: before.email, telefone: before.telefone, dataNascimento: before.dataNascimento?.toISOString() }, payloadDepois: { nome, email, telefone: updated.telefone, dataNascimento: updated.dataNascimento?.toISOString() } });
        return { ...updated, cpf: formatCpf(updated.cpf), sessoesEncerradas: emailChanged };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException('E-mail já cadastrado em outra conta.');
      throw error;
    }
  }
  async setActive(id: string, active: boolean, actor: AuthUser) {
    if (!active && id === actor.id) throw new ConflictException('Você não pode remover seu próprio acesso.');
    return this.prisma.$transaction(async tx => {
      await lockAdminActor(tx, actor.id);
      await tx.$queryRaw`SELECT id FROM usuarios WHERE id = ${id}::uuid FOR UPDATE`;
      const target = await tx.usuario.findUnique({ where: { id }, select: { id: true, email: true, papel: true, desativadoEm: true } });
      if (!target) throw new NotFoundException('Usuário não encontrado.');
      assertCanManage(actor, target);
      await assertCanSeeAccount(tx, actor, target);
      if (active === !target.desativadoEm) return { id, ativo: active };
      await tx.usuario.update({ where: { id }, data: { desativadoEm: active ? null : new Date(), tokenVersion: { increment: 1 } } });
      await tx.tokenSenha.updateMany({ where: { usuarioId: id, usadoEm: null }, data: { usadoEm: new Date() } });
      await this.audit.record(tx, { entidade: 'usuario', entidadeId: id, evento: active ? 'usuario.reativado' : 'usuario.acesso_removido', atorId: actor.id, payloadDepois: { ativo: active, historicoPreservado: true } });
      return { id, ativo: active };
    });
  }
  /**
   * Exclusão definitiva: só para conta sem movimentação. Avisos, push, links de senha, interesses, participação em grupos,
   * notas sobre a pessoa e convites saem junto; qualquer vínculo financeiro ou legal (cotas, contratos, bolões, repasses…)
   * bloqueia, inclusive vínculos novos criados no futuro. Nesse caso a tela explica o que impede a exclusão.
   * O superadmin pode apagar também afiliado (e os grupos dele, se não tiverem bolões) e contratos aceitos sem movimentação.
   */
  async deleteEmpty(id: string, actor: AuthUser) {
    if (id === actor.id) throw new ConflictException('Você não pode excluir a própria conta.');
    const superAdmin = isSuperAdmin(actor);
    try {
      return await this.prisma.$transaction(async tx => {
        await lockAdminActor(tx, actor.id);
        await tx.$queryRaw`SELECT id FROM usuarios WHERE id = ${id}::uuid FOR UPDATE`;
        const target = await tx.usuario.findUnique({ where: { id }, include: { _count: true, afiliado: { select: { id: true, _count: { select: { comissoes: true, cotasReferenciadas: true } } } } } });
        if (!target) throw new NotFoundException('Usuário não encontrado.');
        assertCanManage(actor, target);
        await assertCanSeeAccount(tx, actor, target);
        if (isSuperAdmin(target)) throw new ConflictException('A conta principal do sistema não pode ser excluída.');
        const disposable = superAdmin ? new Set([...DISPOSABLE_RELATIONS, 'aceitesLegais', 'gruposCriados']) : DISPOSABLE_RELATIONS;
        const blockers = Object.entries(target._count).filter(([name, count]) => !disposable.has(name) && count > 0).map(([name, count]) => `${count} ${RELATION_LABELS[name] ?? name}`);
        let groupIdsToDelete: string[] = [];
        if (target.afiliado && !superAdmin) blockers.push('cadastro de afiliado');
        if (superAdmin) {
          if (target.afiliado) {
            if (target.afiliado._count.comissoes > 0) blockers.push(`${target.afiliado._count.comissoes} comissões`);
            if (target.afiliado._count.cotasReferenciadas > 0) blockers.push(`${target.afiliado._count.cotasReferenciadas} vendas atribuídas`);
          }
          // Grupos do afiliado ou criados pela pessoa: saem junto se não tiverem bolões. O grupo oficial nunca é apagado.
          const groups = await tx.grupo.findMany({ where: { OR: [...(target.afiliado ? [{ afiliadoId: target.afiliado.id }] : []), { criadoPor: id }] }, select: { id: true, tipo: true, _count: { select: { boloes: true } } } });
          const own = groups.filter((group) => group.tipo !== 'oficial');
          const withPools = own.filter((group) => group._count.boloes > 0).length;
          if (withPools > 0) blockers.push(`${withPools} ${withPools === 1 ? 'grupo com bolões' : 'grupos com bolões'}`);
          groupIdsToDelete = own.map((group) => group.id);
        }
        if (blockers.length) throw new ConflictException(`Esta conta tem histórico vinculado (${blockers.join(', ')}) e não pode ser apagada. Use "Remover acesso": a pessoa deixa de entrar e o histórico fica preservado.`);
        if (groupIdsToDelete.length) await tx.grupo.deleteMany({ where: { id: { in: groupIdsToDelete } } });
        await tx.convite.deleteMany({ where: { criadoPorUsuarioId: id } });
        if (superAdmin) await tx.aceiteLegal.deleteMany({ where: { usuarioId: id } });
        await tx.notificacao.deleteMany({ where: { usuarioId: id } });
        await tx.usuario.delete({ where: { id } });
        await this.audit.record(tx, { entidade: 'usuario', entidadeId: id, evento: 'usuario.vazio_excluido', atorId: actor.id, payloadDepois: { excluido: true, email: target.email, papel: target.papel, superadmin: superAdmin, gruposRemovidos: groupIdsToDelete.length } });
        return { id, excluido: true };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      // Um vínculo que o sistema ainda não conhecia: explica em vez de dar erro genérico.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') throw new ConflictException('Esta conta ainda tem registros ligados a ela e não pode ser apagada. Use "Remover acesso": o histórico fica preservado.');
      throw error;
    }
  }
  async sendReset(id: string, actor: AuthUser) {
    if (!this.mail.isConfigured()) throw new ServiceUnavailableException('SMTP não configurado. Nenhum e-mail foi enviado.');
    const token = randomBytes(32).toString('base64url');
    const hash = createHash('sha256').update(token).digest('hex');
    const expiraEm = new Date(Date.now() + 60 * 60_000);
    const user = await this.prisma.$transaction(async tx => {
      await lockAdminActor(tx, actor.id);
      await tx.$queryRaw`SELECT id FROM usuarios WHERE id = ${id}::uuid FOR UPDATE`;
      const target = await tx.usuario.findUnique({ where: { id }, select: { id: true, nome: true, email: true, papel: true, desativadoEm: true } });
      if (!target) throw new NotFoundException('Usuário não encontrado.');
      assertCanManage(actor, target);
      await assertCanSeeAccount(tx, actor, target);
      if (target.desativadoEm) throw new ConflictException('Reative a conta antes de solicitar uma nova senha.');
      if (await tx.tokenSenha.count({ where: { usuarioId: id, criadoEm: { gt: new Date(Date.now() - 3_600_000) } } }) >= 3) throw new ConflictException('Limite de 3 solicitações por hora. Aguarde antes de reenviar.');
      await tx.tokenSenha.updateMany({ where: { usuarioId: id, usadoEm: null }, data: { usadoEm: new Date() } });
      await tx.tokenSenha.create({ data: { usuarioId: id, tokenHash: hash, expiraEm } });
      await this.audit.record(tx, { entidade: 'usuario', entidadeId: id, evento: 'usuario.redefinicao_solicitada_admin', atorId: actor.id });
      return target;
    });
    let sent = false;
    try { sent = await this.mail.send({ to: user.email, subject: 'Redefinição de senha — Bolão Livre', text: `Olá, ${user.nome}.\n\nO suporte solicitou uma redefinição de senha para sua conta. Use este link pessoal em até 1 hora:\n${this.mail.publicUrl()}/redefinir-senha?token=${encodeURIComponent(token)}\n\nSe você não reconhece a solicitação, ignore o link e procure o suporte. Sua senha atual não foi alterada.` }); } catch { /* Report failure without exposing token or SMTP credentials. */ }
    if (!sent) {
      await this.prisma.tokenSenha.updateMany({ where: { tokenHash: hash, usadoEm: null }, data: { usadoEm: new Date() } });
      await this.audit.record(this.prisma, { entidade: 'usuario', entidadeId: id, evento: 'usuario.redefinicao_email_falhou', atorId: actor.id });
      throw new ServiceUnavailableException('O envio falhou. Confira o SMTP e tente novamente.');
    }
    await this.audit.record(this.prisma, { entidade: 'usuario', entidadeId: id, evento: 'usuario.redefinicao_email_enviado', atorId: actor.id });
    return { enviado: true, expiraEm, mensagem: 'E-mail aceito pelo servidor de envio. Confira também a pasta de spam do destinatário.' };
  }
}
