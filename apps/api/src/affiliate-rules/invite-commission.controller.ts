import { BadRequestException, Body, ConflictException, Controller, Get, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from '@nestjs/common';
import { Prisma, StatusComissao } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { CurrentUser, Roles } from '../auth/auth.decorators';
import { AuthUser } from '../auth/auth.utils';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { SuperAdminGuard } from '../auth/superadmin.guard';
import { isSuperAdmin } from '../admin/superadmin';
import { AuditService } from '../common/audit.service';
import { PrismaService } from '../common/prisma.service';
import { INVITE_COMMISSION_KEY, MAX_INVITE_PCT, normalizeInvitePct, readInviteCommissionPct } from './invite-commission';

export class InviteCommissionConfigDto {
  @Type(() => Number) @IsNumber() @Min(0) @Max(MAX_INVITE_PCT) pct!: number;
}
export class InviteCommissionQueryDto {
  @IsOptional() @IsIn(['pendente', 'paga', 'cancelada']) status?: 'pendente' | 'paga' | 'cancelada';
}
export class PayInviteCommissionDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(2000) @IsUUID('all', { each: true }) ids!: string[];
  @IsOptional() @IsString() @MaxLength(300) observacao?: string;
}
export class AffiliateInviterDto {
  /** Administrador que convidou (null = ninguém recebe comissão de convite deste afiliado). */
  @IsOptional() @ValidateIf((_, value) => value !== null) @IsUUID() convidadoPorUsuarioId?: string | null;
  /** Percentual só deste afiliado (null = usa o padrão do sistema). */
  @IsOptional() @ValidateIf((_, value) => value !== null) @Type(() => Number) @IsNumber() @Min(0) @Max(MAX_INVITE_PCT) comissaoConvitePct?: number | null;
}

/**
 * Comissão de quem convidou o afiliado. A conta principal vê todas, define o percentual e marca como pago.
 * Os outros administradores veem só as comissões deles.
 */
@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
export class InviteCommissionController {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  @Get('admin/comissoes-convite/config') @Roles('admin')
  async config(@CurrentUser() user: AuthUser) {
    const podeAlterar = isSuperAdmin(user);
    const admins = podeAlterar ? await this.prisma.usuario.findMany({ where: { papel: 'admin', desativadoEm: null }, select: { id: true, nome: true, email: true }, orderBy: { nome: 'asc' } }) : [];
    return { pct: await readInviteCommissionPct(this.prisma), maxPct: MAX_INVITE_PCT, podeAlterar, administradores: admins };
  }

  @Put('admin/comissoes-convite/config') @Roles('admin') @UseGuards(SuperAdminGuard)
  async saveConfig(@Body() dto: InviteCommissionConfigDto, @CurrentUser() user: AuthUser) {
    const before = await readInviteCommissionPct(this.prisma);
    const pct = normalizeInvitePct(dto.pct, before);
    const valor = JSON.stringify({ pct });
    await this.prisma.configuracaoSistema.upsert({ where: { chave: INVITE_COMMISSION_KEY }, create: { chave: INVITE_COMMISSION_KEY, valor }, update: { valor } });
    await this.audit.record(this.prisma, { entidade: 'configuracao', entidadeId: user.id, evento: 'afiliado.comissao_convite.alterada', atorId: user.id, payloadAntes: { pct: before }, payloadDepois: { pct } });
    return { pct };
  }

  @Get('admin/comissoes-convite') @Roles('admin')
  async list(@Query() query: InviteCommissionQueryDto, @CurrentUser() user: AuthUser) {
    const status = query.status ?? StatusComissao.pendente;
    const scope: Prisma.ComissaoConviteWhereInput = isSuperAdmin(user) ? {} : { usuarioId: user.id };
    const [rows, totals] = await Promise.all([
      this.prisma.comissaoConvite.findMany({
        where: { ...scope, status },
        orderBy: { criadoEm: 'desc' },
        take: 5000,
        include: {
          usuario: { select: { id: true, nome: true, chavePixRecebimento: true } },
          afiliado: { select: { id: true, codigoAfiliado: true, usuario: { select: { nome: true } } } },
          cota: { select: { id: true, quantidade: true, comprador: { select: { nome: true } }, bolao: { select: { id: true, concurso: { select: { modalidade: true, numeroConcurso: true } } } } } },
        },
      }),
      this.prisma.comissaoConvite.groupBy({ by: ['status'], where: scope, _sum: { valor: true }, _count: { _all: true } }),
    ]);
    const groups = new Map<string, { usuarioId: string; nome: string; chavePix: string | null; total: number; quantidade: number; itens: unknown[] }>();
    for (const row of rows) {
      const group = groups.get(row.usuarioId) ?? { usuarioId: row.usuarioId, nome: row.usuario.nome, chavePix: row.usuario.chavePixRecebimento, total: 0, quantidade: 0, itens: [] };
      group.total = Math.round((group.total + Number(row.valor)) * 100) / 100;
      group.quantidade += 1;
      group.itens.push({
        id: row.id,
        criadoEm: row.criadoEm,
        pagoEm: row.pagoEm,
        status: row.status,
        valor: row.valor.toFixed(2),
        baseCalculo: row.baseCalculo?.toFixed(2) ?? null,
        percentual: row.percentual?.toFixed(2) ?? null,
        observacao: row.observacao,
        afiliado: { id: row.afiliado.id, nome: row.afiliado.usuario.nome, codigo: row.afiliado.codigoAfiliado },
        comprador: row.cota.comprador?.nome ?? '—',
        cotas: row.cota.quantidade,
        bolao: { id: row.cota.bolao.id, modalidade: row.cota.bolao.concurso.modalidade, numeroConcurso: row.cota.bolao.concurso.numeroConcurso },
      });
      groups.set(row.usuarioId, group);
    }
    const resumo = Object.fromEntries((['pendente', 'paga', 'cancelada'] as const).map((key) => {
      const found = totals.find((item) => item.status === key);
      return [key, { total: Number(found?._sum.valor ?? 0).toFixed(2), quantidade: found?._count._all ?? 0 }];
    }));
    return { status, podePagar: isSuperAdmin(user), pct: await readInviteCommissionPct(this.prisma), resumo, convidadores: [...groups.values()].map((group) => ({ ...group, total: group.total.toFixed(2) })) };
  }

  @Post('admin/comissoes-convite/pagar') @Roles('admin') @UseGuards(SuperAdminGuard)
  async pay(@Body() dto: PayInviteCommissionDto, @CurrentUser() user: AuthUser) {
    const ids = [...new Set(dto.ids)];
    const now = new Date();
    const result = await this.prisma.$transaction(async (tx) => {
      const found = await tx.comissaoConvite.findMany({ where: { id: { in: ids }, status: StatusComissao.pendente }, select: { id: true, valor: true, usuarioId: true } });
      if (!found.length) throw new ConflictException('Nenhuma comissão a pagar entre as escolhidas. Atualize a página.');
      await tx.comissaoConvite.updateMany({ where: { id: { in: found.map((item) => item.id) }, status: StatusComissao.pendente }, data: { status: StatusComissao.paga, pagoEm: now, pagoPor: user.id, ...(dto.observacao?.trim() ? { observacao: dto.observacao.trim() } : {}) } });
      const total = Math.round(found.reduce((sum, item) => sum + Number(item.valor), 0) * 100) / 100;
      await this.audit.record(tx, { entidade: 'comissao_convite', entidadeId: found[0]!.id, evento: 'comissao_convite.paga', atorId: user.id, payloadDepois: { ids: found.map((item) => item.id), total: total.toFixed(2) } });
      for (const usuarioId of new Set(found.map((item) => item.usuarioId))) {
        const value = found.filter((item) => item.usuarioId === usuarioId).reduce((sum, item) => sum + Number(item.valor), 0);
        await tx.notificacao.create({ data: { usuarioId, canal: 'push', tipo: 'comissao_convite.paga', payload: { titulo: 'Comissão de convite paga', mensagem: `Foi pago ${value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} de comissão sobre as vendas dos afiliados que você convidou.`, link: '/admin?view=comissoes' } } });
      }
      return { pagas: found.length, total: total.toFixed(2) };
    });
    return result;
  }

  /** Quem convidou o afiliado e o percentual só dele. Só a conta principal muda. */
  @Put('admin/afiliados/:id/convite') @Roles('admin') @UseGuards(SuperAdminGuard)
  async setInviter(@Param('id', ParseUUIDPipe) id: string, @Body() dto: AffiliateInviterDto, @CurrentUser() user: AuthUser) {
    const affiliate = await this.prisma.afiliado.findUnique({ where: { id }, select: { id: true, usuarioId: true, convidadoPorUsuarioId: true, comissaoConvitePct: true } });
    if (!affiliate) throw new NotFoundException('Afiliado não encontrado.');
    const data: Prisma.AfiliadoUncheckedUpdateInput = {};
    if (dto.convidadoPorUsuarioId !== undefined) {
      if (dto.convidadoPorUsuarioId) {
        const admin = await this.prisma.usuario.findFirst({ where: { id: dto.convidadoPorUsuarioId, papel: 'admin', desativadoEm: null }, select: { id: true } });
        if (!admin) throw new BadRequestException('Escolha um administrador ativo.');
        if (admin.id === affiliate.usuarioId) throw new BadRequestException('O afiliado não pode ser o próprio convidador.');
      }
      data.convidadoPorUsuarioId = dto.convidadoPorUsuarioId;
    }
    if (dto.comissaoConvitePct !== undefined) data.comissaoConvitePct = dto.comissaoConvitePct === null ? null : new Prisma.Decimal(normalizeInvitePct(dto.comissaoConvitePct, 0));
    const updated = await this.prisma.afiliado.update({ where: { id }, data, select: { id: true, convidadoPorUsuarioId: true, comissaoConvitePct: true } });
    await this.audit.record(this.prisma, { entidade: 'afiliado', entidadeId: id, evento: 'afiliado.convite_alterado', atorId: user.id, payloadAntes: { convidadoPorUsuarioId: affiliate.convidadoPorUsuarioId, comissaoConvitePct: affiliate.comissaoConvitePct?.toFixed(2) ?? null }, payloadDepois: { convidadoPorUsuarioId: updated.convidadoPorUsuarioId, comissaoConvitePct: updated.comissaoConvitePct?.toFixed(2) ?? null } });
    return { id: updated.id, convidadoPorUsuarioId: updated.convidadoPorUsuarioId, comissaoConvitePct: updated.comissaoConvitePct?.toFixed(2) ?? null };
  }
}
