import { OwnerOperations, LookupDto, WalletAdjustDto, LedgerFilter, ManageCreditDto, CreditDto, SettlementDto, GrantDto, privateWalletKinds } from './owner-operations';
import { isSuperAdmin } from '../admin/superadmin';
import { BadRequestException, Body, Controller, Get, NotFoundException, Put, Post, Query, UseGuards } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { IsEmail, IsInt, IsNumber, IsOptional, IsString, Length, Max, Min } from 'class-validator';
import { CurrentUser, Roles } from '../auth/auth.decorators';
import { AuthUser } from '../auth/auth.utils';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { AuditService } from '../common/audit.service';
import { PrismaService } from '../common/prisma.service';
import { addEntry, CASHBACK_PCT_KEY, KIND_LABELS, lockWallet, MAX_CASHBACK_PCT, parseCashbackPct, WALLET_KINDS, walletBalance } from './wallet';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function makeReferralCode(bytes: Buffer = randomBytes(8)): string {
  return Array.from(bytes).map((byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length]).join('');
}

export class CashbackConfigDto {
  @IsNumber() @Min(0) @Max(MAX_CASHBACK_PCT) percentual!: number;
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? '';

/** Carteira (crédito BL) e indicação de amigos, da própria conta. */
@Controller('usuarios/me')
@UseGuards(JwtAuthGuard)
export class WalletController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('carteira')
  async wallet(@CurrentUser() user: AuthUser) {
    const [balance, moves, setting, totals] = await Promise.all([
      walletBalance(this.prisma, user.id),
      this.prisma.carteiraMovimento.findMany({ where: { usuarioId: user.id }, orderBy: { criadoEm: 'desc' }, take: 60, select: { id: true, tipo: true, valorCentavos: true, descricao: true, criadoEm: true } }),
      this.prisma.configuracaoSistema.findUnique({ where: { chave: CASHBACK_PCT_KEY }, select: { valor: true } }),
      this.prisma.carteiraMovimento.groupBy({ by: ['tipo'], where: { usuarioId: user.id }, _sum: { valorCentavos: true } }),
    ]);
    const sum = (kind: string) => totals.find((row) => row.tipo === kind)?._sum.valorCentavos ?? 0;
    return {
      dividaCentavos:Math.max(0,-sum('compra_prazo')-sum('quitacao_prazo')-sum('estorno_prazo')),
      saldoCentavos: balance,
      saldo: balance / 100,
      cashbackPct: parseCashbackPct(setting?.valor),
      totalCashbackCentavos: sum(WALLET_KINDS.cashback) + sum(WALLET_KINDS.cashbackReversal),
      totalUsadoCentavos: -(sum(WALLET_KINDS.purchase) + sum(WALLET_KINDS.purchaseRefund)),
      movimentos: moves.map((move) => ({ id: move.id, tipo: move.tipo, nome: KIND_LABELS[move.tipo] ?? 'Movimento', valorCentavos: move.valorCentavos, descricao: move.descricao, em: move.criadoEm })),
    };
  }

  /** Link de indicação do cliente. O código é criado na primeira consulta. */
  @Get('indicacao')
  async referral(@CurrentUser() user: AuthUser) {
    let row = await this.prisma.usuario.findUnique({ where: { id: user.id }, select: { codigoIndicacao: true } });
    if (!row) throw new NotFoundException('Conta não encontrada.');
    for (let attempt = 0; !user.verComoPor && attempt < 5 && !row.codigoIndicacao; attempt += 1) {
      const code = makeReferralCode();
      try { row = await this.prisma.usuario.update({ where: { id: user.id }, data: { codigoIndicacao: code }, select: { codigoIndicacao: true } }); }
      catch { row = await this.prisma.usuario.findUnique({ where: { id: user.id }, select: { codigoIndicacao: true } }) ?? row; }
    }
    if (!row.codigoIndicacao) throw new BadRequestException('Não foi possível criar o seu link agora. Tente novamente.');
    const [indicados, setting, cashback] = await Promise.all([
      this.prisma.usuario.findMany({ where: { indicadoPorUsuarioId: user.id }, orderBy: { criadoEm: 'desc' }, take: 100, select: { id: true, nome: true, criadoEm: true, cotasCompradas: { where: { status: { in: ['paga', 'registrada', 'apurada', 'premiada'] } }, select: { id: true }, take: 1 } } }),
      this.prisma.configuracaoSistema.findUnique({ where: { chave: CASHBACK_PCT_KEY }, select: { valor: true } }),
      this.prisma.carteiraMovimento.aggregate({ where: { usuarioId: user.id, tipo: { in: [WALLET_KINDS.cashback, WALLET_KINDS.cashbackReversal] } }, _sum: { valorCentavos: true } }),
    ]);
    return {
      codigo: row.codigoIndicacao,
      caminho: `/r/${row.codigoIndicacao}`,
      cashbackPct: parseCashbackPct(setting?.valor),
      cashbackTotalCentavos: cashback._sum.valorCentavos ?? 0,
      indicados: indicados.map((item) => ({ id: item.id, nome: firstName(item.nome), desde: item.criadoEm, comprou: item.cotasCompradas.length > 0 })),
      totalIndicados: indicados.length,
      totalCompraram: indicados.filter((item) => item.cotasCompradas.length > 0).length,
    };
  }
}

/** Administração da carteira: percentual de cashback, ajustes/reembolsos em crédito e visão geral. */
@Controller('admin/carteira')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class WalletAdminController {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly ops:OwnerOperations) {}

  @Get()
  async overview(@CurrentUser() actor:AuthUser,@Query('email') email?: string) {
    const privateView = isSuperAdmin(actor) && !actor.verComoPor && !actor.espelho;
    if (privateView) await this.ops.owner(actor);
    const visible = privateView ? {} : {tipo:{notIn:privateWalletKinds}};
    const [setting, totals, recent] = await Promise.all([
      this.prisma.configuracaoSistema.findUnique({ where: { chave: CASHBACK_PCT_KEY }, select: { valor: true } }),
      this.prisma.carteiraMovimento.groupBy({ by: ['tipo'], _sum: { valorCentavos: true }, _count: { _all: true } }),
      this.prisma.carteiraMovimento.findMany({ where: { ...visible, ...(email ? {usuario:{email:email.toLowerCase().trim()}} : {}) }, orderBy: { criadoEm: 'desc' }, take: 50, select: { id: true, tipo: true, valorCentavos: true, descricao: true, criadoEm: true, usuario: { select: { nome: true, email: true } } } }),
    ]);
    const all = totals.reduce((sum, row) => sum + (row._sum.valorCentavos ?? 0), 0);
    return {
      cashbackPct: parseCashbackPct(setting?.valor),
      saldoEmAbertoCentavos: all,
      porTipo: totals.filter(row=>privateView || !privateWalletKinds.some(k=>k===row.tipo)).map((row) => ({ tipo: row.tipo, nome: KIND_LABELS[row.tipo] ?? row.tipo, movimentos: row._count._all, totalCentavos: row._sum.valorCentavos ?? 0 })),
      recentes: recent.map((move) => ({ id: move.id, nome: KIND_LABELS[move.tipo] ?? move.tipo, valorCentavos: move.valorCentavos, descricao: move.descricao, em: move.criadoEm, cliente: move.usuario.nome, email: move.usuario.email })),
    };
  }

  @Put('cashback')
  async setCashback(@Body() dto: CashbackConfigDto, @CurrentUser() admin: AuthUser) {
    const value = String(parseCashbackPct(String(dto.percentual)));
    await this.prisma.configuracaoSistema.upsert({ where: { chave: CASHBACK_PCT_KEY }, create: { chave: CASHBACK_PCT_KEY, valor: value }, update: { valor: value } });
    await this.audit.record(this.prisma, { entidade: 'configuracao', entidadeId: admin.id, evento: 'carteira.cashback_alterado', atorId: admin.id, payloadDepois: { percentual: Number(value) } });
    return { cashbackPct: Number(value) };
  }

  @Post('ajuste')
  adjust(@Body() dto:WalletAdjustDto,@CurrentUser() actor:AuthUser) {
    return this.ops.adjust(actor,dto);
  }

  @Post('privado/consultar')
  lookup(@Body() dto:LookupDto,@CurrentUser() actor:AuthUser) {
    return this.ops.lookup(actor,dto);
  }

  @Post('privado/cortesia')
  grant(@Body() dto:GrantDto,@CurrentUser() actor:AuthUser) {
    return this.ops.grant(actor,dto);
  }

  @Post('privado/prazo')
  credit(@Body() dto:CreditDto,@CurrentUser() actor:AuthUser) {
    return this.ops.grant(actor,Object.assign(new CreditDto(),dto));
  }
  @Post('privado/gerir')
  manage(@Body() dto:ManageCreditDto,@CurrentUser() actor:AuthUser){
    return this.ops.manage(actor,dto);
  }
  @Post('privado/quitar')
  settle(@Body() dto:SettlementDto,@CurrentUser() actor:AuthUser) {
    return this.ops.settle(actor,dto);
  }

  @Get('privado/relatorio')
  ledger(@Query() filter:LedgerFilter,@CurrentUser() actor:AuthUser) {
    return this.ops.ledger(actor,filter);
  }
}
