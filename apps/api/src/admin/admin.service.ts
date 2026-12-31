import { saleDeadline } from '../pools/deadline';
import { liveSales } from './live-sales';
import { boletoReview } from '../payments/boleto-review';
import { HistoryQueryDto } from './admin.dto';
import { readHistory, readPanel, requireOwner } from './history';
import { poolCodeRange, receiptRange } from '../pools/pool-code';
import { MODALITY_NAMES } from '../reports/pdf.util';
import { buildInsights } from './dashboard-insights';
import { buildCommissionStatement, statementRange } from './commission-statement';
import { assertCommissionCeiling, effectiveLimit, LEVEL_NAMES, levelKey, normalizeLevel, readRules } from '../affiliate-rules/affiliate-rules';
import { assertTicketMatchesPool } from '../pools/ticket-match';
import { onSaleContestWhere } from '../pools/pool-auto-close';
import { inviteCommissionTotals, readInviteCommissionPct } from '../affiliate-rules/invite-commission';
import { effectiveSaleWindow } from '../pools/sales-rules';
import { forgetAccess } from '../access/access.service';
import { canManage, assertCanGrantRole, assertCanManage, assertCanSeeAccount, assertOwnsAffiliate, hideSuperAdminWhere, isSuperAdmin } from './superadmin';
import { lockAdminActor } from './admin-users.service';
import { evaluateReleaseGate } from '../pools/release-gate';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { PapelUsuario, Prisma, StatusBolao, StatusComissao, StatusCota, StatusPagamento } from '@prisma/client';
import { randomBytes } from 'crypto';
import { calculateBrazilCutoff, ensureUpcomingContestsSoon, projectUpcomingUntil } from '@bolaocerto/shared-types';
import * as argon2 from 'argon2';
import { AuthUser, assertAdult, isValidCpf, normalizeCpf } from '../auth/auth.utils';
import { isValidNewPassword, NEW_PASSWORD_MESSAGE } from '../auth/password-policy';
import { hasProofFile } from '../attachments/proof';
import { AuditService } from '../common/audit.service';
import { PrismaService } from '../common/prisma.service';
import { escapeHtml, MailService, wrapEmailHtml } from '../common/mail.service';
import {
  AdminListQueryDto,
  CommissionStatementQueryDto,
  ApproveAffiliateDto,
  CreateGroupDto,
  CreateInviteDto,
  CreateManagedUserDto,
  CreateAffiliateDto,
  CreatePartnerLotteryDto,
  CreateRemittanceDto,
  DashboardQueryDto,
  OperationReceiptDto,
  PayRemittanceDto,
  UpdateAffiliateCommissionDto,
  UpdateGroupCapacityDto,
  UpdateAffiliateNetworkDto,
  UpdateSettingsDto,
  UpdateUserKycDto,
  UpdateUserRoleDto,
} from './admin.dto';

import { ensureAffiliateGroup } from '../common/affiliate-groups';
import { legalDocument } from '../legal/documents';
import { formatCpf } from '../reports/export.util';
import { publicDoc, readDoc } from '../contracts/identity-document';
@Injectable()
export class AdminService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, @Optional() private readonly mail?: MailService) {}

  private pagination(query?: AdminListQueryDto) {
    const page = Math.max(1, Number(query?.page ?? 1));
    const pageSize = Math.min(100, Math.max(1, Number(query?.pageSize ?? 25)));
    return { page, pageSize, skip: (page - 1) * pageSize, take: pageSize };
  }

  /** Período de/até. Data sem hora (AAAA-MM-DD) vale o dia inteiro no horário de Brasília. */
  private dateRange(query?: { de?: string; ate?: string }) {
    const day = /^\d{4}-\d{2}-\d{2}$/;
    const from = query?.de ? new Date(day.test(query.de) ? `${query.de}T00:00:00.000-03:00` : query.de) : undefined;
    const to = query?.ate ? new Date(day.test(query.ate) ? `${query.ate}T23:59:59.999-03:00` : query.ate) : undefined;
    if (from && Number.isNaN(from.getTime())) return {};
    if (to && Number.isNaN(to.getTime())) return {};
    return { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) };
  }

  private periodStart(query?: DashboardQueryDto) {
    const now = new Date();
    if (query?.periodo === 'custom' && query.de) return new Date(query.de);
    if (query?.periodo === 'hoje') {
      return new Date(new Date(now.getTime()-10800000).toISOString().slice(0,10)+'T00:00:00-03:00');
    }
    if (query?.periodo === 'mes') return new Date(new Date(now.getTime()-10800000).toISOString().slice(0,7)+'-01T00:00:00-03:00');
    const days = query?.periodo === '7d' ? 7 : 30;
    return new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  }

  /** Gráficos e infográficos do Resumo: vendas por dia, modalidade, origem, bolões que mais venderam, funil, horários e clientes. */
  async live(query:DashboardQueryDto){
    return liveSales(this.prisma,this.periodStart(query),new Date());
  }

  async dashboardInsights(query: DashboardQueryDto = {}) {
    const start = this.periodStart(query);
    const end = query.periodo === 'custom' && query.ate ? new Date(query.ate) : new Date();
    end.setHours(23, 59, 59, 999);
    const SOLD_SHARES: StatusCota[] = [StatusCota.paga, StatusCota.registrada, StatusCota.apurada, StatusCota.premiada];
    const [payments, created] = await Promise.all([
      this.prisma.pagamento.findMany({
        where: { status: StatusPagamento.confirmado, confirmadoEm: { gte: start, lte: end } },
        select: { valorBruto: true, valorTaxaAdmin: true, valorComissaoAfiliado: true, confirmadoEm: true, cota: { select: { quantidade: true, afiliadoReferenciaId: true, compradorId: true, bolaoId: true, bolao: { select: { grupo: { select: { nome: true } }, concurso: { select: { modalidade: true, numeroConcurso: true } } } } } } },
      }),
      this.prisma.cota.groupBy({ by: ['status'], where: { criadoEm: { gte: start, lte: end } }, _count: { _all: true } }),
    ]);
    const rows = payments.filter((payment) => payment.cota).map((payment) => ({
      valorBruto: Number(payment.valorBruto), valorTaxaAdmin: Number(payment.valorTaxaAdmin), valorComissaoAfiliado: Number(payment.valorComissaoAfiliado), confirmadoEm: payment.confirmadoEm,
      quantidade: payment.cota!.quantidade, afiliado: Boolean(payment.cota!.afiliadoReferenciaId), compradorId: payment.cota!.compradorId, bolaoId: payment.cota!.bolaoId,
      bolaoNome: `${MODALITY_NAMES[payment.cota!.bolao.concurso.modalidade] ?? payment.cota!.bolao.concurso.modalidade} #${payment.cota!.bolao.concurso.numeroConcurso}${payment.cota!.bolao.grupo?.nome ? ` · ${payment.cota!.bolao.grupo.nome}` : ''}`,
      modalidade: payment.cota!.bolao.concurso.modalidade,
    }));
    const buyerIds = [...new Set(rows.map((row) => row.compradorId))];
    // Cliente recorrente: já tinha compra confirmada antes do período.
    const before = buyerIds.length ? await this.prisma.pagamento.findMany({ where: { status: StatusPagamento.confirmado, confirmadoEm: { lt: start }, cota: { compradorId: { in: buyerIds } } }, select: { cota: { select: { compradorId: true } } }, distinct: ['cotaId'] }) : [];
    const count = (statuses: string[]) => created.filter((row) => statuses.includes(row.status)).reduce((sum, row) => sum + row._count._all, 0);
    return {
      periodo: { inicio: start, fim: end },
      ...buildInsights(rows, {
        start, end,
        returningIds: new Set(before.map((row) => row.cota?.compradorId).filter((id): id is string => Boolean(id))),
        funnel: { iniciadas: created.reduce((sum, row) => sum + row._count._all, 0), pagas: count(SOLD_SHARES), pendentes: count([StatusCota.reservada]), desistencias: count(['cancelada', 'expirada', 'estornada']) },
      }),
    };
  }

  async dashboard(query: DashboardQueryDto = {}, user?: AuthUser) {
    const start = this.periodStart(query);
    const end = query.periodo === 'custom' && query.ate ? new Date(query.ate) : new Date();
    end.setHours(23, 59, 59, 999);
    const [
      usuarios,
      boloes,
      cotas,
      recebimentos,
      comissoesPendentes,
      comissoesPagas,
      afiliadosAtivos,
      openPoolStock,
      filaOperacional,
      proximosCutoffs,
      vendasPorDia,
    ] = await Promise.all([
      this.prisma.usuario.count(),
      this.prisma.bolao.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.cota.groupBy({ by: ['status'], _count: { _all: true }, _sum: { quantidade: true } }),
      this.prisma.pagamento.aggregate({
        where: { status: StatusPagamento.confirmado, confirmadoEm: { gte: start, lte: end } },
        _sum: { valorBruto: true, valorCustoBilhete: true, valorTaxaAdmin: true, valorComissaoAfiliado: true },
        _count: { _all: true },
      }),
      this.prisma.comissao.aggregate({ where: { status: StatusComissao.pendente }, _sum: { valor: true }, _count: { _all: true } }),
      this.prisma.comissao.aggregate({ where: { status: StatusComissao.paga }, _sum: { valor: true }, _count: { _all: true } }),
      this.prisma.afiliado.count({ where: { statusAprovacao: 'aprovado' } }),
      this.prisma.bolao.findMany({ where: { status: StatusBolao.aberto }, select: { totalCotas: true, cotasVendidas: true, cotasIlimitadas: true } }),
      this.prisma.bolao.count({ where: { status: { in: [StatusBolao.fechado] } } }),
      this.prisma.bolao.findMany({
        where: { status: { in: [StatusBolao.aberto, StatusBolao.fechado] }, concurso: { cutoffAt: { gte: new Date() } } },
        include: { concurso: true, _count: { select: { cotas: true } } },
        orderBy: { concurso: { cutoffAt: 'asc' } },
        take: 6,
      }),
      this.prisma.pagamento.findMany({
        where: { status: StatusPagamento.confirmado, confirmadoEm: { gte: start, lte: end } },
        select: { confirmadoEm: true, valorBruto: true, cota:{select:{origemVenda:true}} },
        orderBy: { confirmadoEm: 'asc' },
      }),
    ]);

    const poolCounts = Object.fromEntries(boloes.map((row) => [row.status, row._count._all]));
    const quantities = Object.fromEntries(cotas.map(row => [row.status, row._sum?.quantidade ?? row._count._all]));
    const shareCounts = Object.fromEntries(cotas.map((row) => [row.status, row._count._all]));
    const groupedSales = new Map<string, { data: string; valor: number; quantidade: number }>();
    for (const payment of vendasPorDia) {
      const key = payment.confirmadoEm ? new Date(+payment.confirmadoEm-10800000).toISOString().slice(0,10) : 'sem-data';
      const current = groupedSales.get(key) ?? { data: key, valor: 0, quantidade: 0 };
      current.valor += Number(payment.valorBruto);
      current.quantidade += 1;
      groupedSales.set(key, current);
    }

    if (user) {
      await this.audit.record(this.prisma, { entidade: 'financeiro', entidadeId: user.id, evento: 'dashboard.consultado', atorId: user.id, payloadDepois: { inicio: start.toISOString(), fim: end.toISOString() } });
    }

    return {
      periodo: { inicio: start, fim: end },
      kpis: {
        usuarios,
        boloesTotal: Object.values(poolCounts).reduce((sum, value) => sum + Number(value), 0),
        boloesRascunho: poolCounts.rascunho ?? 0,
        boloesAbertos: poolCounts.aberto ?? 0,
        boloesFechados: poolCounts.fechado ?? 0,
        boloesRegistrados: poolCounts.registrado ?? 0,
        boloesApurados: poolCounts.apurado ?? 0,
        cotasDisponiveis: openPoolStock.reduce((sum, pool) => sum + (pool.cotasIlimitadas ? 0 : Math.max((pool.totalCotas ?? 0) - pool.cotasVendidas, 0)), 0),
        cotasReservadas: shareCounts.reservada ?? 0,
        // Mantém os campos de contagem anteriores para os consumidores existentes.
        unidadesPagas: ['paga', 'registrada', 'apurada', 'premiada'].reduce((sum, key) => sum + (quantities[key] ?? 0), 0),
        unidadesReservadas: quantities.reservada ?? 0,
        unidadesPremiadas: quantities.premiada ?? 0,
        cotasPagas: shareCounts.paga ?? 0,
        cotasRegistradas: shareCounts.registrada ?? 0,
        cotasCanceladas: shareCounts.cancelada ?? 0,
        cotasPremiadas: shareCounts.premiada ?? 0,
        aReceberPrazo:vendasPorDia.reduce((sum,row)=>sum+(row.cota?.origemVenda==='a_prazo'?Number(row.valorBruto):0),0).toFixed(2),
        arrecadacao: Number(recebimentos._sum.valorBruto ?? 0).toFixed(2),
        custoJogos: Number(recebimentos._sum.valorCustoBilhete ?? 0).toFixed(2),
        taxasAdministrativas: Number(recebimentos._sum.valorTaxaAdmin ?? 0).toFixed(2),
        comissoesPendentes: Number(comissoesPendentes._sum.valor ?? 0).toFixed(2),
        comissoesPagas: Number(comissoesPagas._sum.valor ?? 0).toFixed(2),
        afiliadosAtivos,
        filaOperacional,
      },
      graficos: { recebimentos: [...groupedSales.values()] },
      proximosCutoffs: proximosCutoffs.map((pool) => ({ id: pool.id, modalidade: pool.concurso.modalidade, concurso: pool.concurso.numeroConcurso, cutoffAt: saleDeadline(pool,pool.concurso), cotas: pool._count.cotas })),
    };
  }

  /**
   * status=aberto: só concursos da CAIXA realmente abertos (prazo no futuro), do mais próximo ao mais distante, sem os de festa.
   * status=festas: só os concursos de festa (Mega da Virada etc.) ainda abertos.
   * status=historico: tudo que já fechou/apurou ou passou do prazo, do mais recente ao mais antigo.
   * Demais valores (ou vazio): filtro exato de status, do mais recente ao mais antigo.
   */
  async listContests(query: AdminListQueryDto = {}) {
    const { page, pageSize, skip, take } = this.pagination(query);
    const dateRange = this.dateRange({ de: query.de, ate: query.ate });
    const now = new Date();
    // Toda modalidade precisa de um concurso aberto: se a CAIXA ainda não publicou o seguinte, entra o concurso previsto.
    if (query.status === 'aberto' || query.status === 'bolao') await ensureUpcomingContestsSoon(this.prisma, calculateBrazilCutoff);
    if (query.status === 'aberto' && query.mes) return this.listContestsOfMonth(query.mes, query.modalidade, now, query.busca);
    const search = this.contestSearch(query.busca);
    const scope: Prisma.ConcursoWhereInput =
      query.status === 'aberto' ? { status: 'aberto', cutoffAt: { gt: now } }
      : query.status === 'festas' ? { status: 'aberto', cutoffAt: { gt: now }, especial: { not: null } }
      // Para criar bolão: todo concurso com venda aberta, inclusive festa (com ou sem número oficial) e concurso previsto.
      : query.status === 'bolao' ? { status: 'aberto', cutoffAt: { gt: now } }
      : query.status === 'historico' ? { OR: [{ status: { not: 'aberto' } }, { cutoffAt: { lte: now } }] }
      : query.status ? { status: query.status } : {};
    // A busca não pode apagar o filtro do escopo (ex.: histórico tem um OR próprio): os dois valem ao mesmo tempo.
    const { OR: scopeOr, ...scopeRest } = scope;
    const both = [...(scopeOr ? [{ OR: scopeOr }] : []), ...(search ? [{ OR: search }] : [])];
    const where: Prisma.ConcursoWhereInput = {
      ...scopeRest,
      ...(query.modalidade ? { modalidade: query.modalidade } : {}),
      ...(query.mes ? this.monthRange(query.mes) : Object.keys(dateRange).length ? { dataSorteio: dateRange } : {}),
      ...(both.length ? { AND: both } : {}),
    };
    const order: Prisma.SortOrder = query.status === 'aberto' || query.status === 'festas' || query.status === 'bolao' ? 'asc' : 'desc';
    const [items, total] = await Promise.all([
      this.prisma.concurso.findMany({ where, include: { config: true, _count: { select: { boloes: true } } }, orderBy: [{ dataSorteio: order }, { modalidade: 'asc' }], skip, take }),
      this.prisma.concurso.count({ where }),
    ]);
    return { items, pagination: { page, pageSize, total, pages: Math.ceil(total / pageSize) } };
  }

  /**
   * Concursos em aberto de um mês (AAAA-MM). Mostra os que já estão no sistema (CAIXA ou previstos) e completa o mês com os
   * sorteios previstos pelo calendário da modalidade, marcados como `previsto` e sem id (ainda não dá para criar bolão neles).
   */
  private matchesContestSearch(row: { modalidade: string; numeroConcurso: number }, raw?: string): boolean {
    const text = (raw ?? '').trim();
    if (!text) return true;
    const key = text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
    return (/^\d{1,9}$/.test(text) && row.numeroConcurso === Number(text)) || (key.length > 0 && row.modalidade.includes(key));
  }

  /** Busca de concurso: número, nome da festa ou modalidade. */
  private contestSearch(raw?: string): Prisma.ConcursoWhereInput[] | null {
    const text = (raw ?? '').trim();
    if (!text) return null;
    const key = text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
    const conditions: Prisma.ConcursoWhereInput[] = [{ nomeEspecial: { contains: text, mode: 'insensitive' } }];
    if (/^\d{1,9}$/.test(text)) conditions.push({ numeroConcurso: Number(text) });
    if (key) conditions.push({ modalidade: { contains: key } });
    return conditions;
  }

  private async listContestsOfMonth(mes: string, modalidade: string | undefined, now: Date, busca?: string) {
    const [year, month] = mes.split('-').map(Number) as [number, number];
    const start = new Date(`${mes}-01T00:00:00-03:00`);
    const next = new Date(`${month === 12 ? year + 1 : year}-${String(month === 12 ? 1 : month + 1).padStart(2, '0')}-01T00:00:00-03:00`);
    const search = this.contestSearch(busca);
    const where: Prisma.ConcursoWhereInput = { status: 'aberto', cutoffAt: { gt: now }, dataSorteio: { gte: start, lt: next }, ...(modalidade ? { modalidade } : {}), ...(search ? { OR: search } : {}) };
    const real = await this.prisma.concurso.findMany({ where, include: { config: true, _count: { select: { boloes: true } } }, orderBy: [{ dataSorteio: 'asc' }, { modalidade: 'asc' }] });
    const known = new Set((await this.prisma.concurso.findMany({ where: { numeroConcurso: { gt: 0 }, dataSorteio: { gte: start } }, select: { modalidade: true, numeroConcurso: true } })).map((row) => `${row.modalidade}:${row.numeroConcurso}`));
    const horizon = new Date(next.getTime() - 1);
    const projected = (await projectUpcomingUntil(this.prisma as never, calculateBrazilCutoff, horizon, now))
      .filter((row) => row.dataSorteio >= start && row.dataSorteio < next && (!modalidade || row.modalidade === modalidade) && !known.has(`${row.modalidade}:${row.numeroConcurso}`) && this.matchesContestSearch(row, busca))
      .map((row) => ({ id: `previsto-${row.modalidade}-${row.numeroConcurso}`, modalidade: row.modalidade, numeroConcurso: row.numeroConcurso, dataSorteio: row.dataSorteio, cutoffAt: row.cutoffAt, valorEstimadoPremio: null, status: 'aberto', fonteSincronizacao: 'projetado', sincronizadoEm: null, especial: null, nomeEspecial: null, numeroDefinido: true, previstoCalendario: true, _count: { boloes: 0 } }));
    const items = [...real, ...projected].sort((a, b) => a.dataSorteio.getTime() - b.dataSorteio.getTime() || a.modalidade.localeCompare(b.modalidade));
    return { items, pagination: { page: 1, pageSize: items.length || 1, total: items.length, pages: 1 } };
  }

  /** Sorteios dentro de um mês (AAAA-MM, horário de Brasília). */
  private monthRange(mes: string): { dataSorteio: { gte: Date; lt: Date } } {
    const [year, month] = mes.split('-').map(Number) as [number, number];
    return { dataSorteio: { gte: new Date(`${mes}-01T00:00:00-03:00`), lt: new Date(`${month === 12 ? year + 1 : year}-${String(month === 12 ? 1 : month + 1).padStart(2, '0')}-01T00:00:00-03:00`) } };
  }

  async listPools(query: AdminListQueryDto = {}) {
    const { page, pageSize, skip, take } = this.pagination(query);
    const codeRange = poolCodeRange(query.busca);
    const isUuidSearch = Boolean(query.busca && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(query.busca));
    // "andamento" = rascunho e abertos de concurso que ainda não passou do horário limite (a página de bolões abre assim);
    // "aberto" = à venda de verdade; "parados" = concurso já passou do horário limite e o bolão não foi registrado
    // (teste, venda fraca ou que não foi para frente): é onde se decide transferir, devolver, cancelar ou excluir.
    // "encerrados" = vendas fechadas, registrados, apurados e cancelados.
    const now = new Date();
    const onSale = onSaleContestWhere(now);
    const poolStatus: Prisma.BolaoWhereInput = query.status === 'andamento' ? { status: { in: [StatusBolao.rascunho, StatusBolao.aberto] }, concurso: onSale }
      : query.status === 'aberto' ? { status: StatusBolao.aberto, concurso: onSale }
      : query.status === 'parados' ? { status: { in: [StatusBolao.rascunho, StatusBolao.aberto, StatusBolao.fechado] }, concurso: { OR: [{ cutoffAt: { lte: now } }, { resultado: { isNot: null } }] } }
      : query.status === 'encerrados' ? { status: { in: [StatusBolao.fechado, StatusBolao.registrado, StatusBolao.apurado, StatusBolao.cancelado] } }
      : query.status === 'teste' ? { teste: true }
      : query.status === 'arquivados' ? {}
      : query.status && (Object.values(StatusBolao) as string[]).includes(query.status) ? { status: query.status as StatusBolao } : {};
    // Arquivados ficam só na aba deles (e aparecem na busca pelo código do bolão); "teste" mostra só os bolões de teste.
    const archiveWhere: Prisma.BolaoWhereInput = query.status === 'arquivados' ? { arquivadoEm: { not: null } } : isUuidSearch || codeRange ? {} : { arquivadoEm: null };
    const baseWhere: Prisma.BolaoWhereInput = {
      ...archiveWhere,
      ...(query.busca ? (codeRange ? { id: codeRange } : isUuidSearch ? { id: query.busca } : { OR: [{ grupo: { nome: { contains: query.busca.trim(), mode: 'insensitive' } } }, { concurso: { nomeEspecial: { contains: query.busca.trim(), mode: 'insensitive' } } }, ...(/^\d{1,9}$/.test(query.busca.trim()) ? [{ concurso: { numeroConcurso: Number(query.busca.trim()) } }] : [])] }) : {}),
      ...(query.modalidade || query.mes ? { concurso: { ...(query.modalidade ? { modalidade: query.modalidade } : {}), ...(query.mes ? this.monthRange(query.mes) : {}) } } : {}),
    };
    const where: Prisma.BolaoWhereInput = { AND: [poolStatus, baseWhere] };
    // Quantos bolões há em cada situação (com os mesmos filtros de busca, modalidade e mês), para as abas da tela.
    const statusCounts = this.prisma.bolao.groupBy({ by: ['status'], where: baseWhere, _count: { _all: true } }).then((rows) => Object.fromEntries(rows.map((row) => [row.status, row._count._all]))).catch(() => null);
    // Abas que dependem do horário limite do concurso (não dá para tirar só do status).
    const tabCounts = Promise.all([
      this.prisma.bolao.count({ where: { AND: [{ status: { in: [StatusBolao.rascunho, StatusBolao.aberto] }, concurso: onSale }, baseWhere] } }),
      this.prisma.bolao.count({ where: { AND: [{ status: StatusBolao.aberto, concurso: onSale }, baseWhere] } }),
      this.prisma.bolao.count({ where: { AND: [{ status: { in: [StatusBolao.rascunho, StatusBolao.aberto, StatusBolao.fechado] }, concurso: { OR: [{ cutoffAt: { lte: now } }, { resultado: { isNot: null } }] } }, baseWhere] } }),
      this.prisma.bolao.count({ where: { AND: [{ teste: true }, baseWhere] } }),
      this.prisma.bolao.count({ where: { AND: [{ arquivadoEm: { not: null } }, { ...baseWhere, arquivadoEm: undefined }] } }),
    ]).then(([andamento, aberto, parados, teste, arquivados]) => ({ andamento, aberto, parados, teste, arquivados })).catch(() => null);
    const [items, total] = await Promise.all([
      this.prisma.bolao.findMany({ where, include: { concurso: { include: { resultado: { select: { numerosSorteados: true, numerosSegundoSorteio: true, apuradoEm: true } } } }, grupo: true, criador: { select: { id: true, nome: true, email: true } }, ofertaBlGrupo: { select: { id: true, nome: true } }, lotericaParceira: { select: { id: true, razaoSocial: true } }, jogos: { orderBy: { ordem: 'asc' } }, cotas: { select: { status: true, quantidade: true, valorPago: true, expiraReservaEm: true } }, _count: { select: { anexos: { where: { removidoEm: null, tipo: { in: ['comprovante_aposta', 'jogos_registrados'] } } } } } }, orderBy: query.ordem === 'nome' ? [{ concurso: { modalidade: 'asc' } }, { concurso: { numeroConcurso: 'asc' } }, { criadoEm: 'desc' }] : { criadoEm: 'desc' }, skip, take }),
      this.prisma.bolao.count({ where }),
    ]);
    const interested = new Map<string, number>();
    try {
      const rows = await this.prisma.bolaoInteresse.groupBy({ by: ['bolaoId'], where: { bolaoId: { in: items.map((pool) => pool.id) } }, _count: { _all: true } });
      for (const row of rows) interested.set(row.bolaoId, row._count._all);
    } catch { /* contagem de "avise-me" é informativa */ }
    // Distribuição para afiliados: quem enviou o link e quantos afiliados já receberam o bolão.
    const distributed = new Map<string, { afiliados: number; links: number; enviadoPor: string[] }>();
    try {
      const ids = items.map((pool) => pool.id);
      const [links, receivers] = await Promise.all([
        this.prisma.distribuicaoBolao.findMany({ where: { bolaoId: { in: ids }, revogadoEm: null }, select: { bolaoId: true, criador: { select: { nome: true } } } }),
        this.prisma.bolaoAfiliado.groupBy({ by: ['bolaoId'], where: { bolaoId: { in: ids }, removidoEm: null }, _count: { _all: true } }),
      ]);
      for (const link of links) {
        const row = distributed.get(link.bolaoId) ?? { afiliados: 0, links: 0, enviadoPor: [] };
        row.links += 1;
        if (!row.enviadoPor.includes(link.criador.nome)) row.enviadoPor.push(link.criador.nome);
        distributed.set(link.bolaoId, row);
      }
      for (const receiver of receivers) {
        const row = distributed.get(receiver.bolaoId) ?? { afiliados: 0, links: 0, enviadoPor: [] };
        row.afiliados = receiver._count._all;
        distributed.set(receiver.bolaoId, row);
      }
    } catch { /* informativo */ }
    const [resumoStatus, resumoAbas] = await Promise.all([statusCounts, tabCounts]);
    return {
      resumoStatus,
      resumoAbas,
      items: items.map((pool) => ({
        ...pool,
        distribuicao: distributed.get(pool.id) ?? { afiliados: 0, links: 0, enviadoPor: [] },
        // Resultado oficial do concurso (sincronizado da CAIXA) com os acertos de cada jogo deste bolão.
        resultado: pool.concurso.resultado?.numerosSorteados?.length ? (() => {
          const drawn = new Set([...pool.concurso.resultado!.numerosSorteados, ...(pool.concurso.resultado!.numerosSegundoSorteio ?? [])]);
          const games = pool.jogos.length ? pool.jogos.map((game) => ({ ordem: game.ordem, numeros: game.numeros })) : pool.numerosApostados.length ? [{ ordem: 1, numeros: pool.numerosApostados }] : [];
          const acertos = games.map((game) => ({ ordem: game.ordem, acertos: game.numeros.filter((n) => drawn.has(n)).length }));
          return { numerosSorteados: pool.concurso.resultado!.numerosSorteados, numerosSegundoSorteio: pool.concurso.resultado!.numerosSegundoSorteio ?? [], apuradoEm: pool.concurso.resultado!.apuradoEm, melhorJogo: acertos.reduce((best, item) => Math.max(best, item.acertos), 0), acertos };
        })() : null,
        valorCota: pool.valorCota.toFixed(2),
        taxaAdministracaoPct: pool.taxaAdministracaoPct.toFixed(2),
        cotas: undefined,
        _count: undefined,
        origem: pool.tipoOrganizador === 'afiliado' ? 'afiliado' : 'equipe',
        janelaVenda: effectiveSaleWindow(pool, pool.concurso.cutoffAt),
        registro: { arquivos: pool._count.anexos, registrado: Boolean(pool.registradoEm) || ['registrado', 'apurado'].includes(pool.status) },
        premioMinimoLiberacao: pool.premioMinimoLiberacao === null ? null : pool.premioMinimoLiberacao.toFixed(2),
        liberacao: evaluateReleaseGate({ premioMinimoLiberacao: pool.premioMinimoLiberacao, liberadoEm: pool.liberadoEm, premioAtual: pool.concurso.valorEstimadoPremio }),
        indicadores: {
          interessados: interested.get(pool.id) ?? 0,
          jogos: pool.jogos.length || (pool.numerosApostados.length ? 1 : 0),
          reservadas: pool.cotas.filter((share) => share.status === StatusCota.reservada && (!share.expiraReservaEm || share.expiraReservaEm > new Date())).reduce((sum, share) => sum + share.quantidade, 0),
          pagas: pool.cotas.filter((share) => ([StatusCota.paga, StatusCota.registrada, StatusCota.apurada, StatusCota.premiada] as StatusCota[]).includes(share.status)).reduce((sum, share) => sum + share.quantidade, 0),
          cotasIlimitadas: pool.cotasIlimitadas,
          disponiveis: pool.cotasIlimitadas ? null : Math.max((pool.totalCotas ?? 0) - pool.cotasVendidas, 0),
          arrecadado: pool.cotas.filter((share) => share.status === StatusCota.paga || share.status === StatusCota.registrada || share.status === StatusCota.apurada || share.status === StatusCota.premiada).reduce((sum, share) => sum + Number(share.valorPago ?? 0), 0).toFixed(2),
          custoJogos: pool.jogos.reduce((sum, game) => sum + Number(game.custo), 0).toFixed(2),
          receitaPrevista: pool.cotasIlimitadas ? null : (pool.valorCota.toNumber() * (pool.totalCotas ?? 0)).toFixed(2),
          taxaPrevista: pool.cotasIlimitadas ? null : (pool.precificacao ? Number((pool.precificacao as Record<string, unknown>).adminTotalCents) / 100 : pool.valorCota.toNumber() * (pool.totalCotas ?? 0) * (1 - 1 / (1 + pool.taxaAdministracaoPct.toNumber() / 100))).toFixed(2),
        },
      })),
      pagination: { page, pageSize, total, pages: Math.ceil(total / pageSize) },
    };
  }

  async listShares(query: AdminListQueryDto = {}) {
    const { page, pageSize, skip, take } = this.pagination(query);
    const term = query.busca?.trim();
    const digits = term?.replace(/\D/g, '') ?? '';
    const period = this.dateRange({ de: query.de, ate: query.ate });
    const where: Prisma.CotaWhereInput = {
      ...(query.status ? { status: query.status as StatusCota } : {}),
      // Busca por quem comprou (nome, e-mail ou CPF) ou pelo afiliado que vendeu.
      ...(poolCodeRange(term) ? {bolaoId:poolCodeRange(term)!} : receiptRange(term)?{id:receiptRange(term)!}:term ? { OR: [
        ...(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(term)?[{id:term},{pagamento:{id:term}}]:[]),
        { titularNome: { contains: term, mode: 'insensitive' } },
        ...(digits.length >= 3 ? [{ titularCpf: { contains: digits } }] : []),
        { comprador: { nome: { contains: term, mode: 'insensitive' } } },
        { comprador: { email: { contains: term, mode: 'insensitive' } } },
        { afiliadoReferencia: { usuario: { nome: { contains: term, mode: 'insensitive' } } } },
        { afiliadoReferencia: { codigoAfiliado: { contains: term, mode: 'insensitive' } } },
      ] } : {}),
      ...(query.modalidade ? { bolao: { concurso: { modalidade: query.modalidade } } } : {}),
      ...(Object.keys(period).length ? { criadoEm: period } : {}),
    };
    where.AND=[...(where.AND ? [where.AND].flat() : []),{origemVenda:{not:"prazo_excluido"}}];
    const paidWhere: Prisma.CotaWhereInput = { AND: [where, { status: { in: [StatusCota.paga, StatusCota.registrada, StatusCota.apurada, StatusCota.premiada] } }] };
    const summary = this.prisma.cota.aggregate({ where: paidWhere, _count: { _all: true }, _sum: { quantidade: true, valorPago: true } })
      .then((row) => ({ vendas: row._count._all, cotas: row._sum.quantidade ?? 0, valor: (row._sum.valorPago ?? new Prisma.Decimal(0)).toFixed(2) })).catch(() => null);
    const [items, total] = await Promise.all([
      this.prisma.cota.findMany({ where, include: { comprador: { select: { id: true, nome: true, email: true } }, bolao: { include: { concurso: true, grupo: { select: { nome: true } } } }, afiliadoReferencia: { select: { id: true, codigoAfiliado: true, usuario: { select: { nome: true } } } }, pagamento: {include:{notaFiscal:{select:{id:true,status:true,numero:true,pdfUrl:true,xmlUrl:true}}}}, comissao: { select: { status: true, valor: true, loteRepasseId: true } } }, orderBy: { criadoEm: 'desc' }, skip, take }),
      this.prisma.cota.count({ where }),
    ]);
    const resumo = await summary;
    return { resumo, items: items.map((share) => ({ ...share, compradorId:share.compradorId, titularCpf: `${share.titularCpf.slice(0, 3)}.***.***-${share.titularCpf.slice(-2)}`, valorPago: share.valorPago?.toFixed(2) ?? null, pagamento: share.pagamento ? { ...share.pagamento, valorBruto: share.pagamento.valorBruto.toFixed(2), valorTaxaAdmin: share.pagamento.valorTaxaAdmin.toFixed(2), valorComissaoAfiliado: share.pagamento.valorComissaoAfiliado.toFixed(2), valorCustoBilhete: share.pagamento.valorCustoBilhete.toFixed(2) } : null, comissao: share.comissao ? { status: share.comissao.status, valor: share.comissao.valor.toFixed(2), emLote: Boolean(share.comissao.loteRepasseId) } : null })), pagination: { page, pageSize, total, pages: Math.ceil(total / pageSize) } };
  }

  async listPayments(query: AdminListQueryDto = {}) {
    const { page, pageSize, skip, take } = this.pagination(query);
    // Busca por quem comprou (nome, e-mail ou CPF), pelo afiliado que vendeu ou pelo código da transação.
    const term = query.busca?.trim();
    const digits = term?.replace(/\D/g, '') ?? '';
    const search: Prisma.PagamentoWhereInput = poolCodeRange(term)?{cota:{bolaoId:poolCodeRange(term)!}}:receiptRange(term)?{cotaId:receiptRange(term)!}:term ? { OR: [
      { cota: { comprador: { nome: { contains: term, mode: 'insensitive' } } } },
      { cota: { comprador: { email: { contains: term, mode: 'insensitive' } } } },
      { cota: { titularNome: { contains: term, mode: 'insensitive' } } },
      ...(digits.length >= 3 ? [{ cota: { comprador: { cpf: { contains: digits } } } }] : []),
      { cota: { afiliadoReferencia: { usuario: { nome: { contains: term, mode: 'insensitive' } } } } },
      { cota: { afiliadoReferencia: { codigoAfiliado: { contains: term, mode: 'insensitive' } } } },
      ...(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(term) ? [{id:term},{cotaId:term}] : []),
      { pspTransactionId: { contains: term } },
    ] } : {};
    const where: Prisma.PagamentoWhereInput = { ...(query.metodo ? {metodo:query.metodo} : {}), ...(query.status ? { status: query.status as StatusPagamento } : {}), ...(Object.keys(this.dateRange({ de: query.de, ate: query.ate })).length ? { criadoEm: this.dateRange({ de: query.de, ate: query.ate }) } : {}), ...search };
    // Totais do período e da busca, por situação (não dependem da página nem do filtro de status).
    where.AND=[...(where.AND ? [where.AND].flat() : []),{cota:{origemVenda:{not:'prazo_excluido'}}}];
    const summaryWhere: Prisma.PagamentoWhereInput = { ...where, status: undefined };
    const summary = this.prisma.pagamento.groupBy({ by: ['status'], where: summaryWhere, _count: { _all: true }, _sum: { valorBruto: true, valorTaxaAdmin: true, valorComissaoAfiliado: true } })
      .then((rows) => Object.fromEntries(rows.map((row) => [row.status, { quantidade: row._count._all, valor: (row._sum.valorBruto ?? new Prisma.Decimal(0)).toFixed(2), taxa: (row._sum.valorTaxaAdmin ?? new Prisma.Decimal(0)).toFixed(2), comissao: (row._sum.valorComissaoAfiliado ?? new Prisma.Decimal(0)).toFixed(2) }]))).catch(() => null);
    const orderBy: Prisma.PagamentoOrderByWithRelationInput[] = query.ordem === 'nome' ? [{ cota: { comprador: { nome: 'asc' } } }, { criadoEm: 'desc' }] : [{ criadoEm: 'desc' },{id:'desc'}];
    const [items, total] = await Promise.all([
      this.prisma.pagamento.findMany({ where, include: { cota: { include: { bolao: { include: { concurso: true, grupo: { select: { nome: true } } } }, comprador: { select: { nome: true, email: true } }, afiliadoReferencia: { select: { codigoAfiliado: true, usuario: { select: { nome: true } } } } } } }, orderBy, skip, take }),
      this.prisma.pagamento.count({ where }),
    ]);
    const resumo = await summary;
    const reviews = await boletoReview(this.prisma,items);
    return { resumo, items: items.map((payment) => ({ ...payment, ...reviews.get(payment.id), valorBruto: payment.valorBruto.toFixed(2), valorTaxaAdmin: payment.valorTaxaAdmin.toFixed(2), valorComissaoAfiliado: payment.valorComissaoAfiliado.toFixed(2), valorCustoBilhete: payment.valorCustoBilhete.toFixed(2) })), pagination: { page, pageSize, total, pages: Math.ceil(total / pageSize) } };
  }

  /** Quantos cotistas cada afiliado tem: indicados pelo link, quem comprou cota por ele e membros dos grupos dele (sem repetir). */
  private async affiliateClientCounts(affiliates: Array<{ id: string; usuarioId: string }>): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    if (!affiliates.length) return out;
    const ids = affiliates.map((affiliate) => affiliate.id);
    try {
      const [referred, buyers, members] = await Promise.all([
        this.prisma.usuario.findMany({ where: { indicadoPorAfiliadoId: { in: ids }, papel: 'cotista' }, select: { id: true, indicadoPorAfiliadoId: true } }),
        this.prisma.cota.findMany({ where: { afiliadoReferenciaId: { in: ids }, status: { notIn: [StatusCota.cancelada, StatusCota.estornada] }, comprador: { papel: 'cotista' } }, select: { afiliadoReferenciaId: true, compradorId: true }, distinct: ['afiliadoReferenciaId', 'compradorId'] }),
        this.prisma.grupoMembro.findMany({ where: { grupo: { afiliadoId: { in: ids } }, usuario: { papel: 'cotista' } }, select: { usuarioId: true, grupo: { select: { afiliadoId: true } } } }),
      ]);
      const sets = new Map<string, Set<string>>(ids.map((id) => [id, new Set<string>()]));
      for (const row of referred) if (row.indicadoPorAfiliadoId) sets.get(row.indicadoPorAfiliadoId)?.add(row.id);
      for (const row of buyers) if (row.afiliadoReferenciaId) sets.get(row.afiliadoReferenciaId)?.add(row.compradorId);
      for (const row of members) if (row.grupo.afiliadoId) sets.get(row.grupo.afiliadoId)?.add(row.usuarioId);
      for (const [id, set] of sets) out.set(id, set.size);
    } catch {
      // Sem os dados auxiliares (ex.: testes), fica a contagem de indicados.
    }
    return out;
  }

  async listAffiliates(query: AdminListQueryDto = {}, actor?: AuthUser) {
    const { page, pageSize, skip, take } = this.pagination(query);
    // Sem filtro, quem deixou de ser afiliado (inativo) não aparece; continua visível com o filtro "Inativo".
    // Todo administrador vê todos os afiliados.
    const where: Prisma.AfiliadoWhereInput = { ...(actor&&!isSuperAdmin(actor)?{AND:[{usuario:{papel:{in:['cotista','afiliado']}}}]}:{}), ...(query.status ? { statusAprovacao: query.status } : { statusAprovacao: { not: 'inativo' } }), ...(query.busca ? { OR: [{ codigoAfiliado: { contains: query.busca, mode: 'insensitive' } }, { usuario: { nome: { contains: query.busca, mode: 'insensitive' } } }, { usuario: { email: { contains: query.busca, mode: 'insensitive' } } }] } : {}) };
    const [items, total] = await Promise.all([
      this.prisma.afiliado.findMany({ where, include: { usuario: { select: { id: true, nome: true, email: true, papel: true } }, parentAfiliado: { include: { usuario: { select: { id: true, nome: true, email: true } } } }, comissoes: { select: { valor: true, status: true } }, _count: { select: { cotasReferenciadas: true, indicados: true, usuariosIndicados: true, grupos: true } } }, orderBy: [{ usuario: { nome: 'asc' } }, { criadoEm: 'desc' }], skip, take }),
      this.prisma.afiliado.count({ where }),
    ]);
    // Contrato vigente de cada afiliado (depende do percentual): mostra quem já aceitou e quando.
    const currentHash = new Map(items.map((affiliate) => [affiliate.usuarioId, legalDocument('afiliado', affiliate.comissaoPadraoPct.toFixed(2)).hash]));
    const acceptances = items.length ? await this.prisma.aceiteLegal.findMany({ where: { tipo: 'afiliado', usuarioId: { in: items.map((affiliate) => affiliate.usuarioId) }, hash: { in: [...currentHash.values()] } }, select: { usuarioId: true, hash: true, aceitoEm: true } }) : [];
    const acceptedAt = (userId: string) => acceptances.find((row) => row.usuarioId === userId && row.hash === currentHash.get(userId))?.aceitoEm ?? null;
    // Nível de cada afiliado (Bronze, Prata, Ouro, Diamante) e limite manual autorizado, para a lista do painel.
    const levelRows = items.length ? await this.prisma.configuracaoSistema?.findMany?.({ where: { chave: { in: items.map((affiliate) => levelKey(affiliate.id)) } } }).catch(() => []) ?? [] : [];
    const rules = await readRules(this.prisma);
    // Clientes (cotistas) de cada afiliado: indicados pelo link, quem comprou cota pelo afiliado e quem está nos grupos dele.
    const clientCount = await this.affiliateClientCounts(items.map((affiliate) => ({ id: affiliate.id, usuarioId: affiliate.usuarioId })));
    // Contrato assinado eletronicamente (o mais recente que não foi cancelado).
    const contractRows = items.length ? await this.prisma.contrato?.findMany?.({ where: { afiliadoId: { in: items.map((affiliate) => affiliate.id) }, tipo: 'afiliado', status: { in: ['aguardando', 'assinado'] } }, select: { afiliadoId: true, status: true, numero: true, assinadoEm: true, criadoEm: true }, orderBy: { criadoEm: 'desc' } }).catch(() => []) ?? [] : [];
    const contractOf = (id: string) => { const rows = contractRows.filter((row) => row.afiliadoId === id); const row = rows.find((item) => item.status === 'assinado') ?? rows[0]; return row ? { status: row.status, numero: row.numero, assinadoEm: row.assinadoEm } : null; };
    const levelOf = (id: string) => { const row = levelRows.find((item) => item.chave === levelKey(id)); let raw: unknown = null; try { raw = row ? JSON.parse(row.valor) : null; } catch { raw = null; } const level = normalizeLevel(raw); const limit = effectiveLimit(rules, level); return { nivel: level.nivel, nomeNivel: LEVEL_NAMES[level.nivel], manual: level.manual, maxCotas: limit.maxCotas, maxValorCota: limit.maxValorCota, origem: limit.origem }; };
    return { items: items.map((affiliate) => ({ ...affiliate, nivel: levelOf(affiliate.id), contratoAceitoEm: acceptedAt(affiliate.usuarioId), contrato: contractOf(affiliate.id), comissaoPadraoPct: affiliate.comissaoPadraoPct.toFixed(2), comissoes: undefined, indicadores: { cotas: affiliate._count.cotasReferenciadas, indicados: affiliate._count.indicados, usuariosIndicados: affiliate._count.usuariosIndicados, clientes: clientCount.get(affiliate.id) ?? affiliate._count.usuariosIndicados, grupos: affiliate._count.grupos, pendente: affiliate.comissoes.filter((row) => row.status === StatusComissao.pendente).reduce((sum, row) => sum + Number(row.valor), 0).toFixed(2), paga: affiliate.comissoes.filter((row) => row.status === StatusComissao.paga).reduce((sum, row) => sum + Number(row.valor), 0).toFixed(2) } })), pagination: { page, pageSize, total, pages: Math.ceil(total / pageSize) } };
  }

  /** Ficha completa do afiliado: dados pessoais, vendas, clientes, comissões, contratos e documento de identidade. */
  async affiliateProfile(id: string, actor?: AuthUser) {
    const affiliate = await this.prisma.afiliado.findUnique({
      where: { id },
      include: {
        usuario: { select: { id: true, nome: true, email: true, cpf: true, telefone: true, dataNascimento: true, papel: true, statusKyc: true, chavePixRecebimento: true, criadoEm: true, desativadoEm: true, enderecoCep: true, enderecoLogradouro: true, enderecoNumero: true, enderecoComplemento: true, enderecoBairro: true, enderecoCidade: true, enderecoUf: true } },
        parentAfiliado: { select: { id: true, codigoAfiliado: true, usuario: { select: { nome: true } } } },
        convidadoPor: { select: { id: true, nome: true, email: true, papel: true } },
        indicados: { select: { id: true, codigoAfiliado: true, statusAprovacao: true, usuario: { select: { nome: true } } }, take: 50 },
        grupos: { select: { id: true, nome: true, slug: true, _count: { select: { membros: true } } }, take: 50 },
      },
    });
    if (!affiliate) throw new NotFoundException('Afiliado não encontrado.');
    if(actor) assertCanManage(actor,affiliate.usuario);
    const paidStatus = [StatusCota.paga, StatusCota.registrada, StatusCota.apurada, StatusCota.premiada];
    const [sales, commissions, commissionTotals, contracts, clientCount, levelRow, rules, acceptance] = await Promise.all([
      this.prisma.cota.findMany({ where: { afiliadoReferenciaId: id, status: { in: paidStatus } }, select: { compradorId: true, valorPago: true, quantidade: true, criadoEm: true, comprador: { select: { nome: true, email: true } } }, orderBy: { criadoEm: 'desc' }, take: 5000 }),
      this.prisma.comissao.findMany({ where: { afiliadoId: id }, include: { cota: { select: { titularNome: true, comprador: { select: { nome: true } }, bolao: { select: { concurso: { select: { modalidade: true, numeroConcurso: true } } } } } } }, orderBy: { criadoEm: 'desc' }, take: 15 }),
      this.prisma.comissao.groupBy({ by: ['status'], where: { afiliadoId: id }, _sum: { valor: true }, _count: { _all: true } }),
      this.prisma.contrato?.findMany?.({ where: { afiliadoId: id }, select: { id: true, numero: true, tipo: true, titulo: true, status: true, criadoEm: true, assinadoEm: true, empresaAssinadaEm: true, canceladoEm: true }, orderBy: { criadoEm: 'desc' } }).catch(() => []) ?? [],
      this.affiliateClientCounts([{ id: affiliate.id, usuarioId: affiliate.usuarioId }]),
      this.prisma.configuracaoSistema?.findUnique?.({ where: { chave: levelKey(id) } }).catch(() => null) ?? null,
      readRules(this.prisma),
      this.prisma.aceiteLegal.findFirst({ where: { tipo: 'afiliado', usuarioId: affiliate.usuarioId, hash: legalDocument('afiliado', affiliate.comissaoPadraoPct.toFixed(2)).hash }, select: { aceitoEm: true } }).catch(() => null),
    ]);
    let rawLevel: unknown = null;
    try { rawLevel = levelRow ? JSON.parse(levelRow.valor) : null; } catch { rawLevel = null; }
    const level = normalizeLevel(rawLevel);
    const limit = effectiveLimit(rules, level);
    const byBuyer = new Map<string, { nome: string; email: string | null; cotas: number; valor: number; ultima: Date }>();
    let revenue = 0; let shares = 0;
    for (const sale of sales) {
      const value = Number(sale.valorPago ?? 0);
      revenue += value; shares += sale.quantidade ?? 1;
      const row = byBuyer.get(sale.compradorId) ?? { nome: sale.comprador?.nome ?? '—', email: sale.comprador?.email ?? null, cotas: 0, valor: 0, ultima: sale.criadoEm };
      row.cotas += sale.quantidade ?? 1; row.valor += value; if (sale.criadoEm > row.ultima) row.ultima = sale.criadoEm;
      byBuyer.set(sale.compradorId, row);
    }
    const total = (status: StatusComissao) => commissionTotals.find((row) => row.status === status);
    const u = affiliate.usuario;
    const extra = (affiliate.dadosContrato ?? {}) as Record<string, string | null>;
    const doc = publicDoc(readDoc(affiliate.documentoIdentidade));
    return {
      id: affiliate.id, codigoAfiliado: affiliate.codigoAfiliado, statusAprovacao: affiliate.statusAprovacao, comissaoPadraoPct: affiliate.comissaoPadraoPct.toFixed(2),
      criadoEm: affiliate.criadoEm, aprovadoEm: affiliate.aprovadoEm, chavePixRepasse: affiliate.chavePixRepasse,
      nivel: { nivel: level.nivel, nomeNivel: LEVEL_NAMES[level.nivel], manual: level.manual, maxCotas: limit.maxCotas, maxValorCota: limit.maxValorCota },
      usuario: {
        id: u.id, nome: u.nome, email: u.email, cpf: formatCpf(u.cpf), telefone: u.telefone, dataNascimento: u.dataNascimento, statusKyc: u.statusKyc, criadoEm: u.criadoEm, desativadoEm: u.desativadoEm, chavePix: u.chavePixRecebimento,
        endereco: [u.enderecoLogradouro && `${u.enderecoLogradouro}${u.enderecoNumero ? `, ${u.enderecoNumero}` : ''}${u.enderecoComplemento ? ` - ${u.enderecoComplemento}` : ''}`, u.enderecoBairro, u.enderecoCidade && `${u.enderecoCidade}${u.enderecoUf ? `/${u.enderecoUf}` : ''}`, u.enderecoCep && `CEP ${u.enderecoCep.replace(/^(\d{5})(\d{3})$/, '$1-$2')}`].filter(Boolean).join(' · ') || null,
        cidade: u.enderecoCidade ? `${u.enderecoCidade}${u.enderecoUf ? `/${u.enderecoUf}` : ''}` : null,
      },
      dadosContrato: { rg: extra.rg ?? null, rgOrgao: [extra.rgOrgao, extra.rgUf].filter(Boolean).join('/') || null, nacionalidade: extra.nacionalidade ?? null, estadoCivil: extra.estadoCivil ?? null, profissao: extra.profissao ?? null },
      // Administrador que convidou: recebe a comissão de convite sobre as vendas deste afiliado.
      convite: { convidadoPor: affiliate.convidadoPor && (!actor||canManage(actor,affiliate.convidadoPor)) ? { id: affiliate.convidadoPor.id, nome: affiliate.convidadoPor.nome, contaPrincipal: isSuperAdmin(affiliate.convidadoPor) } : null, comissaoConvitePct: affiliate.comissaoConvitePct?.toFixed(2) ?? null, pctPadrao: await readInviteCommissionPct(this.prisma) },
      indicadoPor: affiliate.parentAfiliado ? { id: affiliate.parentAfiliado.id, nome: affiliate.parentAfiliado.usuario?.nome ?? affiliate.parentAfiliado.codigoAfiliado, codigo: affiliate.parentAfiliado.codigoAfiliado } : null,
      indicados: affiliate.indicados.map((item) => ({ id: item.id, nome: item.usuario?.nome ?? item.codigoAfiliado, codigo: item.codigoAfiliado, status: item.statusAprovacao })),
      grupos: affiliate.grupos.map((group) => ({ id: group.id, nome: group.nome, slug: group.slug, membros: group._count.membros })),
      indicadores: {
        clientes: clientCount.get(affiliate.id) ?? 0, compradores: byBuyer.size, cotas: shares, vendido: revenue.toFixed(2), ticketMedio: byBuyer.size ? (revenue / byBuyer.size).toFixed(2) : '0.00',
        pendente: Number(total(StatusComissao.pendente)?._sum.valor ?? 0).toFixed(2), paga: Number(total(StatusComissao.paga)?._sum.valor ?? 0).toFixed(2),
        comissoes: commissionTotals.reduce((sum, row) => sum + row._count._all, 0), ultimaVenda: sales[0]?.criadoEm ?? null,
      },
      maioresClientes: [...byBuyer.entries()].sort((a, b) => b[1].valor - a[1].valor).slice(0, 10).map(([userId, row]) => ({ id: userId, nome: row.nome, email: row.email, cotas: row.cotas, valor: row.valor.toFixed(2), ultima: row.ultima })),
      comissoes: commissions.map((row) => ({ id: row.id, valor: row.valor.toFixed(2), percentual: row.percentual?.toFixed(2) ?? null, status: row.status, criadoEm: row.criadoEm, pagoEm: row.pagoEm ?? null, cliente: row.cota?.comprador?.nome ?? row.cota?.titularNome ?? '—', bolao: row.cota?.bolao?.concurso ? `${MODALITY_NAMES[row.cota.bolao.concurso.modalidade] ?? row.cota.bolao.concurso.modalidade} ${row.cota.bolao.concurso.numeroConcurso}` : null })),
      contratos: contracts,
      contratoAceitoEm: acceptance?.aceitoEm ?? null,
      documento: doc,
    };
  }

  async listCommissions(query: AdminListQueryDto = {}) {
    const { page, pageSize, skip, take } = this.pagination(query);
    const where: Prisma.ComissaoWhereInput = { ...(query.status ? { status: query.status as StatusComissao } : {}), ...(query.busca ? { OR: [{ afiliado: { codigoAfiliado: { contains: query.busca, mode: 'insensitive' } } }, { afiliado: { usuario: { nome: { contains: query.busca, mode: 'insensitive' } } } }, { cota: { comprador: { nome: { contains: query.busca, mode: 'insensitive' } } } }] } : {}), ...(Object.keys(this.dateRange({ de: query.de, ate: query.ate })).length ? { criadoEm: this.dateRange({ de: query.de, ate: query.ate }) } : {}) };
    // Organizada por afiliado (A-Z) e, dentro de cada um, das mais recentes para as mais antigas.
    const [items, total] = await Promise.all([
      this.prisma.comissao.findMany({ where, include: { afiliado: { include: { usuario: { select: { nome: true, email: true } } } }, cota: { include: { bolao: { include: { concurso: true, grupo: { select: { nome: true } } } }, comprador: { select: { nome: true } } } }, loteRepasse: true }, orderBy: [{ afiliado: { usuario: { nome: 'asc' } } }, { criadoEm: 'desc' }], skip, take }),
      this.prisma.comissao.count({ where }),
    ]);
    return { items: items.map((commission) => ({ ...commission, valor: commission.valor.toFixed(2), baseCalculo: commission.baseCalculo?.toFixed(2) ?? null, percentual: commission.percentual?.toFixed(2) ?? null, loteRepasse: commission.loteRepasse ? { id: commission.loteRepasse.id, codigo: commission.loteRepasse.codigo, status: commission.loteRepasse.status } : null })), pagination: { page, pageSize, total, pages: Math.ceil(total / pageSize) } };
  }

  /** Comissões agrupadas por afiliado (total a receber + extrato de cada cota), com filtro por afiliado, mês e período. */
  async commissionStatement(query: CommissionStatementQueryDto = {}) {
    const status = (query.status ?? 'pendente') as StatusComissao;
    const range = statementRange(query);
    const byPayment = status === StatusComissao.paga && query.data === 'pagamento';
    const dateWhere: Prisma.ComissaoWhereInput = range.gte || range.lt ? (byPayment ? { pagoEm: range } : { criadoEm: range }) : {};
    const where: Prisma.ComissaoWhereInput = {
      status,
      ...(query.afiliadoId ? { afiliadoId: query.afiliadoId } : {}),
      ...dateWhere,
      ...(query.busca ? { OR: [{ afiliado: { codigoAfiliado: { contains: query.busca, mode: 'insensitive' } } }, { afiliado: { usuario: { nome: { contains: query.busca, mode: 'insensitive' } } } }, { cota: { comprador: { nome: { contains: query.busca, mode: 'insensitive' } } } }, { cota: { titularNome: { contains: query.busca, mode: 'insensitive' } } }] } : {}),
    };
    const [rows, totalsByStatus, affiliates] = await Promise.all([
      this.prisma.comissao.findMany({ where, include: { afiliado: { include: { usuario: { select: { nome: true } } } }, cota: { include: { bolao: { include: { concurso: true, grupo: { select: { nome: true } } } }, comprador: { select: { nome: true } } } }, loteRepasse: { select: { id: true, codigo: true, status: true } } }, orderBy: { criadoEm: 'desc' }, take: 10000 }),
      this.prisma.comissao.groupBy({ by: ['status'], _sum: { valor: true }, _count: { _all: true } }),
      this.prisma.afiliado.findMany({ where: { comissoes: { some: {} } }, select: { id: true, codigoAfiliado: true, usuario: { select: { nome: true } } } }),
    ]);
    const statement = buildCommissionStatement(rows.map((row) => ({
      id: row.id, afiliadoId: row.afiliadoId, afiliadoNome: row.afiliado.usuario?.nome ?? row.afiliado.codigoAfiliado, afiliadoCodigo: row.afiliado.codigoAfiliado, chavePix: row.afiliado.chavePixRepasse ?? null,
      valor: Number(row.valor), baseCalculo: row.baseCalculo === null ? null : Number(row.baseCalculo), percentual: row.percentual === null ? null : Number(row.percentual),
      status: row.status, criadoEm: row.criadoEm, pagoEm: row.pagoEm ?? row.repassadoEm ?? null, lote: row.loteRepasse ?? null,
      comprador: row.cota?.comprador?.nome ?? row.cota?.titularNome ?? '—', cotaId: row.cotaId,
      bolao: row.cota?.bolao ? { modalidade: row.cota.bolao.concurso?.modalidade ?? '', numeroConcurso: row.cota.bolao.concurso?.numeroConcurso ?? 0, valorCota: Number(row.cota.bolao.valorCota).toFixed(2) } : null,
      grupo: row.cota?.bolao?.grupo?.nome ?? null,
    })));
    const resumo = Object.fromEntries(['pendente', 'paga', 'cancelada'].map((key) => {
      const found = totalsByStatus.find((item) => item.status === key);
      return [key, { total: Number(found?._sum.valor ?? 0).toFixed(2), quantidade: found?._count._all ?? 0 }];
    }));
    return { status, filtros: { afiliadoId: query.afiliadoId ?? null, mes: query.mes ?? null, de: query.de ?? null, ate: query.ate ?? null, data: byPayment ? 'pagamento' : 'venda' }, resumo, ...statement, opcoesAfiliados: affiliates.map((item) => ({ id: item.id, nome: item.usuario?.nome ?? item.codigoAfiliado, codigo: item.codigoAfiliado })).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')), limitado: rows.length >= 10000 };
  }

  async listRemittances(query: AdminListQueryDto = {}) {
    const { page, pageSize, skip, take } = this.pagination(query);
    const where: Prisma.RepasseLoteWhereInput = query.status ? { status: query.status } : {};
    const [items, total] = await Promise.all([
      this.prisma.repasseLote.findMany({ where, include: { comissoes: { include: { afiliado: { include: { usuario: { select: { nome: true, email: true } } } } } }, criador: { select: { nome: true } } }, orderBy: { criadoEm: 'desc' }, skip, take }),
      this.prisma.repasseLote.count({ where }),
    ]);
    return { items: items.map((batch) => ({ ...batch, valorTotal: batch.valorTotal.toFixed(2), comissoes: batch.comissoes.map((commission) => ({ id: commission.id, valor: commission.valor.toFixed(2), status: commission.status, afiliado: commission.afiliado.usuario.nome, chavePix: commission.afiliado.chavePixRepasse })) })), pagination: { page, pageSize, total, pages: Math.ceil(total / pageSize) } };
  }

  async createRemittance(dto: CreateRemittanceDto, user: AuthUser) {
    const commissions = await this.prisma.comissao.findMany({ where: { id: { in: dto.comissaoIds }, status: StatusComissao.pendente, loteRepasseId: null }, include: { afiliado: { include: { usuario: true } } } });
    if (commissions.length !== dto.comissaoIds.length) throw new ConflictException('Uma ou mais comissões não estão pendentes ou já pertencem a outro lote.');
    const total = commissions.reduce((sum, commission) => sum + Number(commission.valor), 0);
    const code = `REP-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
    const batch = await this.prisma.$transaction(async (tx) => {
      const created = await tx.repasseLote.create({ data: { codigo: code, status: 'rascunho', dataRepasse: dto.dataRepasse ? new Date(dto.dataRepasse) : undefined, valorTotal: new Prisma.Decimal(total), referencia: dto.referencia, comprovanteUrl: dto.comprovanteUrl, observacao: dto.observacao, criadoPor: user.id }, include: { comissoes: true } });
      await tx.comissao.updateMany({ where: { id: { in: dto.comissaoIds }, status: StatusComissao.pendente }, data: { loteRepasseId: created.id } });
      await this.audit.record(tx, { entidade: 'repasse', entidadeId: created.id, evento: 'repasse.lote.criado', atorId: user.id, payloadDepois: { codigo: code, comissaoIds: dto.comissaoIds, valorTotal: total } });
      return created;
    });
    return { ...batch, valorTotal: batch.valorTotal.toFixed(2) };
  }

  async payRemittance(id: string, dto: PayRemittanceDto, user: AuthUser) {
    const current = await this.prisma.repasseLote.findUnique({ where: { id }, include: { comissoes: true } });
    if (!current) throw new NotFoundException('Lote de repasse não encontrado.');
    if (current.status === 'pago') throw new ConflictException('Este lote já foi marcado como pago.');
    const now = dto.dataRepasse ? new Date(dto.dataRepasse) : new Date();
    const result = await this.prisma.$transaction(async (tx) => {
      const batch = await tx.repasseLote.update({ where: { id }, data: { status: 'pago', dataRepasse: now, referencia: dto.referencia ?? current.referencia, comprovanteUrl: dto.comprovanteUrl ?? current.comprovanteUrl, observacao: dto.observacao ?? current.observacao } });
      await tx.comissao.updateMany({ where: { loteRepasseId: id, status: StatusComissao.pendente }, data: { status: StatusComissao.paga, repassadoEm: now, pagoPor: user.id, pagoEm: now } });
      await this.audit.record(tx, { entidade: 'repasse', entidadeId: id, evento: 'repasse.lote.pago', atorId: user.id, payloadAntes: current as unknown as Prisma.InputJsonValue, payloadDepois: batch as unknown as Prisma.InputJsonValue });
      return batch;
    });
    // Avisa cada afiliado do valor que acabou de receber (não atrapalha o pagamento se falhar).
    try {
      const totals = new Map<string, number>();
      for (const commission of current.comissoes) if (commission.status === StatusComissao.pendente) totals.set(commission.afiliadoId, (totals.get(commission.afiliadoId) ?? 0) + Number(commission.valor));
      const owners = await this.prisma.afiliado.findMany({ where: { id: { in: [...totals.keys()] } }, select: { id: true, usuarioId: true } });
      if (owners.length) await this.prisma.notificacao.createMany({ data: owners.map((owner) => ({ usuarioId: owner.usuarioId, canal: 'push', tipo: 'comissao.paga', payload: { titulo: 'Comissão paga', mensagem: `Enviamos ${(totals.get(owner.id) ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} de comissão para a sua chave Pix.`, link: '/afiliado' } })) });
    } catch { /* aviso é complemento */ }
    return { ...result, valorTotal: result.valorTotal.toFixed(2) };
  }

  private makeCode(prefix: string): string {
    return `${prefix}-${randomBytes(6).toString('hex').toUpperCase()}`;
  }

  private async requireApprovedAffiliate(user: AuthUser) {
    const affiliate = await this.prisma.afiliado.findUnique({ where: { usuarioId: user.id } });
    if (!affiliate || affiliate.statusAprovacao !== 'aprovado') throw new ForbiddenException('A área de afiliado exige um cadastro aprovado.');
    return affiliate;
  }

  async createManagedUser(dto: CreateManagedUserDto, actor: AuthUser) {
    const cpf = normalizeCpf(dto.cpf);
    if (!isValidCpf(cpf)) throw new ConflictException('CPF inválido.');
    if (!isValidNewPassword(dto.senha)) throw new ConflictException(NEW_PASSWORD_MESSAGE);
    let dataNascimento: Date | null = null;
    if (dto.dataNascimento) {
      dataNascimento = new Date(dto.dataNascimento);
      if (Number.isNaN(dataNascimento.getTime())) throw new ConflictException('Data de nascimento inválida.');
      assertAdult(dataNascimento);
    }
    const email = dto.email.trim().toLowerCase();
    const papel = dto.papel ?? 'cotista';
    const parent = dto.parentAfiliadoId ? await this.prisma.afiliado.findFirst({ where: { id: dto.parentAfiliadoId, statusAprovacao: 'aprovado' } }) : null;
    if (dto.parentAfiliadoId && !parent) throw new NotFoundException('Afiliado-pai aprovado não encontrado.');
    const existing = await this.prisma.usuario.findFirst({ where: { OR: [{ cpf }, { email }] }, select: { id: true } });
    if (existing) throw new ConflictException('CPF ou e-mail já cadastrado.');
    if (papel === 'afiliado') await assertCommissionCeiling(this.prisma, dto.comissaoPadraoPct);
    const passwordHash = await argon2.hash(dto.senha, { type: argon2.argon2id });
    const created = await this.prisma.$transaction(async (tx) => {
      const user = await tx.usuario.create({ data: { nome: dto.nome.trim(), cpf, email, telefone: dto.telefone?.trim() || undefined, dataNascimento, senhaHash: passwordHash, papel } });
      const affiliate = papel === 'afiliado'
        ? await tx.afiliado.create({ data: { usuarioId: user.id, codigoAfiliado: this.makeCode('BL'), statusAprovacao: 'aprovado', comissaoPadraoPct: new Prisma.Decimal(dto.comissaoPadraoPct ?? 10), parentAfiliadoId: parent?.id, aprovadoPor: actor.id, aprovadoEm: new Date(), ...(actor.papel === 'admin' ? { convidadoPorUsuarioId: actor.id } : {}) } })
        : null;
      if (affiliate) await ensureAffiliateGroup(tx, affiliate, user.nome, actor.id);
      await this.audit.record(tx, { entidade: 'usuario', entidadeId: user.id, evento: 'usuario.criado.admin', atorId: actor.id, payloadDepois: { id: user.id, email: user.email, papel: user.papel, afiliadoId: affiliate?.id ?? null, parentAfiliadoId: parent?.id ?? null } });
      return { user, affiliate };
    });
    return { usuario: { id: created.user.id, nome: created.user.nome, cpf: formatCpf(created.user.cpf), email: created.user.email, papel: created.user.papel, criadoEm: created.user.criadoEm }, afiliado: created.affiliate ? { id: created.affiliate.id, codigoAfiliado: created.affiliate.codigoAfiliado, statusAprovacao: created.affiliate.statusAprovacao, parentAfiliadoId: created.affiliate.parentAfiliadoId } : null };
  }

  async createInvite(dto: CreateInviteDto, actor: AuthUser) {
    // O afiliado só vende: manda o link dos bolões ativos no painel dele. Não gera convite de cadastro (nem de cliente,
    // nem de afiliado). Convites são só da equipe do BL.
    if (actor.papel === 'afiliado') throw new ForbiddenException('Afiliado não gera convites. Mande o link dos bolões do seu painel: quem compra por ele fica ligado a você.');
    const staffInvite = dto.tipo === 'operacao' || dto.tipo === 'admin';
    if (staffInvite) {
      // Link de cadastro da equipe: só administrador gera, e só para papéis abaixo do próprio (administrador, só o superadmin).
      if (actor.papel !== 'admin') throw new ForbiddenException('Só um administrador gera link de cadastro da equipe.');
      assertCanGrantRole(actor, dto.tipo);
      // Link de administrador dá acesso total: só vale para um e-mail definido, para não servir a quem o encontrar.
      if (dto.tipo === 'admin' && !dto.emailDestino?.trim()) throw new ConflictException('Informe o e-mail da pessoa: o link de administrador só funciona para esse e-mail.');
      if (dto.afiliadoOrigemId || dto.grupoId || (dto.comissaoPct !== undefined && dto.comissaoPct !== null)) throw new ConflictException('Link da equipe não leva afiliado, grupo nem comissão.');
    }
    if (dto.tipo === 'afiliado' && (dto.comissaoPct === undefined || dto.comissaoPct === null || Number.isNaN(Number(dto.comissaoPct)))) throw new ConflictException('Defina a comissão (%) do afiliado antes de gerar o convite.');
    if (dto.tipo === 'afiliado') await assertCommissionCeiling(this.prisma, dto.comissaoPct);
    const requestedOrigin = dto.afiliadoOrigemId ? await this.prisma.afiliado.findFirst({ where: { id: dto.afiliadoOrigemId, statusAprovacao: 'aprovado' } }) : null;
    if (dto.afiliadoOrigemId && !requestedOrigin) throw new NotFoundException('Afiliado de origem não encontrado ou não aprovado.');
    const origin = requestedOrigin;
    if (dto.grupoId) {
      if (dto.tipo === 'afiliado') throw new ConflictException('Convite de grupo é só para clientes.');
      const group = await this.prisma.grupo.findUnique({ where: { id: dto.grupoId }, select: { id: true, afiliadoId: true } });
      if (!group) throw new NotFoundException('Grupo não encontrado.');
      if (origin && group.afiliadoId !== origin.id) throw new ForbiddenException('Este grupo não é seu.');
    }
    // Link da equipe vale menos por padrão (7 dias) e nunca passa de 30 dias.
    const expiresAt = dto.expiraEm ? new Date(dto.expiraEm) : new Date(Date.now() + (staffInvite ? 7 : 30) * 24 * 60 * 60 * 1000);
    if (Number.isNaN(expiresAt.getTime()) || expiresAt <= new Date()) throw new ConflictException('A validade do convite precisa estar no futuro.');
    if (staffInvite && expiresAt.getTime() > Date.now() + 30 * 24 * 60 * 60 * 1000) throw new ConflictException('O link da equipe vale no máximo 30 dias.');
    const invite = await this.prisma.$transaction(async (tx) => {
      const created = await tx.convite.create({ data: { codigo: this.makeCode(dto.tipo === 'afiliado' ? 'AF' : dto.tipo === 'operacao' ? 'OP' : dto.tipo === 'admin' ? 'ADM' : 'USR'), tipo: dto.tipo, criadoPorUsuarioId: actor.id, afiliadoOrigemId: origin?.id, grupoId: dto.grupoId, emailDestino: dto.emailDestino?.trim().toLowerCase() || undefined, comissaoPct: dto.tipo === 'afiliado' ? new Prisma.Decimal(dto.comissaoPct!) : undefined, expiraEm: expiresAt } });
      await this.audit.record(tx, { entidade: 'convite', entidadeId: created.id, evento: 'convite.criado', atorId: actor.id, payloadDepois: { codigo: created.codigo, tipo: created.tipo, afiliadoOrigemId: created.afiliadoOrigemId, grupoId: created.grupoId, comissaoPct: created.comissaoPct?.toString() ?? null, expiraEm: created.expiraEm } });
      return created;
    });
    // Convite com e-mail: já sai por e-mail, com o link (o link também continua disponível para copiar).
    let emailEnviado = false;
    if (staffInvite && invite.emailDestino && this.mail?.isConfigured()) {
      const link = `${this.mail.publicUrl()}/r/${invite.codigo}`;
      const role = invite.tipo === 'admin' ? 'administrador' : 'equipe de operação';
      emailEnviado = await this.mail.send({
        to: invite.emailDestino,
        subject: 'Convite para a equipe do BL — Bolão Livre',
        text: `Olá!\n\nA administração do BL convidou você para a ${role === 'administrador' ? 'administração' : role} do BL — Bolão Livre.\n\nFaça o seu cadastro por este link (vale até ${invite.expiraEm.toLocaleDateString('pt-BR')} e só pode ser usado uma vez):\n${link}\n\nUse o mesmo e-mail que recebeu este convite. Se você não esperava este convite, ignore esta mensagem.`,
        html: wrapEmailHtml('Convite para a equipe', `<p>A administração do BL convidou você para ${role === 'administrador' ? 'a administração' : 'a equipe de operação'} do BL — Bolão Livre.</p><p><a href="${escapeHtml(link)}">Fazer o meu cadastro</a></p><p>O link vale até ${invite.expiraEm.toLocaleDateString('pt-BR')} e só pode ser usado uma vez. Se você não esperava este convite, ignore esta mensagem.</p>`),
      }).catch(() => false);
    } else if (invite.emailDestino && this.mail?.isConfigured()) {
      const link = `${this.mail.publicUrl()}/r/${invite.codigo}`;
      const who = 'A equipe do BL';
      const commissionLine = invite.tipo === 'afiliado' && invite.comissaoPct ? ` Sua comissão: ${Number(invite.comissaoPct)}% sobre a taxa de administração das vendas, conforme o contrato que você lê e aceita no cadastro.` : '';
      emailEnviado = await this.mail.send({
        to: invite.emailDestino,
        subject: invite.tipo === 'afiliado' ? 'Convite para ser afiliado do BL — Bolão Livre' : 'Você foi convidado para o BL — Bolão Livre',
        text: `Olá!\n\n${who} convidou você ${invite.tipo === 'afiliado' ? 'para ser afiliado do BL — Bolão Livre. Complete seu cadastro, monte seu grupo e venda cotas pelo seu link' : 'para criar sua conta no BL — Bolão Livre e participar de bolões'}.${commissionLine}\n\nCrie sua conta por este link (vale até ${invite.expiraEm.toLocaleDateString('pt-BR')}):\n${link}\n\nPlataforma independente, não oficial da CAIXA. Jogue com responsabilidade (18+).`,
        html: wrapEmailHtml(invite.tipo === 'afiliado' ? 'Convite para ser afiliado' : 'Você foi convidado', `<p>${escapeHtml(who)} convidou você ${invite.tipo === 'afiliado' ? 'para ser afiliado do BL — Bolão Livre. Complete seu cadastro, monte seu grupo e venda cotas pelo seu link.' : 'para criar sua conta no BL — Bolão Livre e participar de bolões.'}${escapeHtml(commissionLine)}</p><p style="color:#646b86">O convite vale até ${invite.expiraEm.toLocaleDateString('pt-BR')}.</p>`, { label: invite.tipo === 'afiliado' ? 'Completar meu cadastro' : 'Criar minha conta', url: link }),
      }).catch(() => false);
    }
    return { id: invite.id, codigo: invite.codigo, tipo: invite.tipo, status: invite.status, grupoId: invite.grupoId, expiraEm: invite.expiraEm, caminho: `/r/${invite.codigo}`, emailDestino: invite.emailDestino, emailEnviado };
  }

  async listInvites(query: AdminListQueryDto = {}, actor: AuthUser) {
    const { page, pageSize, skip, take } = this.pagination(query);
    const where: Prisma.ConviteWhereInput = {
      ...(actor.papel === 'afiliado' ? { afiliadoOrigemId: (await this.requireApprovedAffiliate(actor)).id } : {}),
      ...(query.status ? { status: query.status as any } : {}),
      ...(query.tipo ? { tipo: query.tipo as any } : {}),
      // Quem não é o superadmin não vê link de administrador gerado por outra pessoa.
      ...(isSuperAdmin(actor) ? {} : { NOT: { tipo: 'admin' as any, criadoPorUsuarioId: { not: actor.id } } }),
      ...(query.busca ? { OR: [{ codigo: { contains: query.busca, mode: 'insensitive' } }, { emailDestino: { contains: query.busca, mode: 'insensitive' } }] } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.convite.findMany({ where, include: { afiliadoOrigem: { include: { usuario: { select: { nome: true, email: true } } } }, usadoPorUsuario: { select: { nome: true, email: true } } }, orderBy: { criadoEm: 'desc' }, skip, take }),
      this.prisma.convite.count({ where }),
    ]);
    return { items: items.map((invite) => ({ id: invite.id, codigo: invite.codigo, tipo: invite.tipo, status: invite.status, caminho: invite.status === 'ativo' && invite.expiraEm > new Date() ? `/r/${invite.codigo}` : null, emailDestino: invite.emailDestino, comissaoPct: invite.comissaoPct ? Number(invite.comissaoPct) : null, expiraEm: invite.expiraEm, usadoEm: invite.usadoEm, afiliadoOrigem: invite.afiliadoOrigem ? { id: invite.afiliadoOrigem.id, codigo: invite.afiliadoOrigem.codigoAfiliado, nome: invite.afiliadoOrigem.usuario.nome } : null, usadoPor: invite.usadoPorUsuario })), pagination: { page, pageSize, total, pages: Math.ceil(total / pageSize) } };
  }

  /** Cancela um link ainda não usado (cadastro de equipe, afiliado ou cliente). */
  async revokeInvite(id: string, actor: AuthUser) {
    const invite = await this.prisma.convite.findUnique({ where: { id } });
    if (!invite) throw new NotFoundException('Convite não encontrado.');
    if (invite.tipo === 'admin' && !isSuperAdmin(actor) && invite.criadoPorUsuarioId !== actor.id) throw new ForbiddenException('Você não tem permissão sobre este convite.');
    if (invite.status !== 'ativo') throw new ConflictException('Só dá para cancelar um convite que ainda não foi usado.');
    await this.prisma.$transaction(async (tx) => {
      await tx.convite.update({ where: { id }, data: { status: 'revogado' } });
      await this.audit.record(tx, { entidade: 'convite', entidadeId: id, evento: 'convite.revogado', atorId: actor.id, payloadDepois: { codigo: invite.codigo, tipo: invite.tipo } });
    });
    return { id, status: 'revogado' };
  }

  async affiliateNetwork(actor: AuthUser) {
    const root = await this.requireApprovedAffiliate(actor);
    const nodes: Array<Record<string, unknown>> = [];
    let frontier = [root.id];
    for (let depth = 1; depth <= 10 && frontier.length; depth += 1) {
      const children = await this.prisma.afiliado.findMany({ where: { parentAfiliadoId: { in: frontier } }, include: { usuario: { select: { id: true, nome: true, email: true, criadoEm: true } }, _count: { select: { indicados: true, usuariosIndicados: true, grupos: true, cotasReferenciadas: true } } }, orderBy: { criadoEm: 'asc' } });
      nodes.push(...children.map((child) => ({ id: child.id, parentAfiliadoId: child.parentAfiliadoId, codigoAfiliado: child.codigoAfiliado, statusAprovacao: child.statusAprovacao, depth, usuario: child.usuario, indicadores: child._count })));
      frontier = children.map((child) => child.id);
    }
    const own = await this.prisma.afiliado.findUniqueOrThrow({ where: { id: root.id }, include: { usuario: { select: { id: true, nome: true, email: true } }, _count: { select: { indicados: true, usuariosIndicados: true, grupos: true, cotasReferenciadas: true } } } });
    return { raiz: { id: own.id, codigoAfiliado: own.codigoAfiliado, usuario: own.usuario, indicadores: own._count }, descendentes: nodes, totalDescendentes: nodes.length };
  }

  async affiliateWorkspace(actor: AuthUser) {
    const affiliate = await this.requireApprovedAffiliate(actor);
    // Afiliado aprovado sempre tem um grupo (onde entram os cotistas dele), inclusive os cadastrados antes desta regra.
    if (!actor.verComoPor && !(await this.prisma.grupo.count({ where: { afiliadoId: affiliate.id } }))) {
      const owner = await this.prisma.usuario.findUnique({ where: { id: actor.id }, select: { nome: true } });
      await this.prisma.$transaction((tx) => ensureAffiliateGroup(tx, affiliate, owner?.nome ?? 'Afiliado', actor.id));
    }
    const [groups, pools, invites] = await Promise.all([
      this.prisma.grupo.findMany({ where: { afiliadoId: affiliate.id }, orderBy: { criadoEm: 'desc' }, include: { _count: { select: { boloes: true, membros: true } } } }),
      // Bolão de concurso que já passou do horário limite (ou já sorteado) sai da lista do afiliado na hora.
      this.prisma.bolao.findMany({ where: { criadoPor: actor.id, status: { not: StatusBolao.cancelado }, concurso: onSaleContestWhere() }, include: { concurso: true, grupo: true, jogos: { orderBy: { ordem: 'asc' } } }, orderBy: { criadoEm: 'desc' }, take: 100 }),
      this.prisma.convite.findMany({ where: { afiliadoOrigemId: affiliate.id }, orderBy: { criadoEm: 'desc' }, take: 100 }),
    ]);
    return { afiliado: { id: affiliate.id, codigoAfiliado: affiliate.codigoAfiliado, statusAprovacao: affiliate.statusAprovacao, comissaoPadraoPct: Number(affiliate.comissaoPadraoPct) }, grupos: groups.map((group) => ({ ...group, totalMembros: group._count.membros, capacidade: group._count.membros + group.capacidadeExtra })), boloes: pools.map((pool) => this.toPublicPool(pool)), convites: invites.map((invite) => ({ id: invite.id, codigo: invite.codigo, tipo: invite.tipo, status: invite.status, grupoId: invite.grupoId, expiraEm: invite.expiraEm, caminho: `/r/${invite.codigo}` })) };
  }

  async createGroup(dto: CreateGroupDto, actor: AuthUser) {
    const affiliate = actor.papel === 'afiliado' ? await this.requireApprovedAffiliate(actor) : null;
    const affiliateId = affiliate?.id ?? dto.afiliadoId;
    if (actor.papel === 'admin' && dto.afiliadoId) {
      const target = await this.prisma.afiliado.findFirst({ where: { id: dto.afiliadoId, statusAprovacao: 'aprovado' } });
      if (!target) throw new NotFoundException('Afiliado aprovado não encontrado.');
    }
    const slug = dto.slug.trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '').replace(/-+/g, '-');
    if (!slug) throw new ConflictException('Slug do grupo inválido.');
    const exists = await this.prisma.grupo.findUnique({ where: { slug } });
    if (exists) throw new ConflictException('Slug de grupo já utilizado.');
    const group = await this.prisma.$transaction(async (tx) => {
      const created = await tx.grupo.create({ data: { nome: dto.nome.trim(), slug, descricao: dto.descricao?.trim() || undefined, tipo: affiliateId ? 'afiliado' : 'oficial', afiliadoId: affiliateId, criadoPor: actor.id } });
      await this.audit.record(tx, { entidade: 'grupo', entidadeId: created.id, evento: 'grupo.criado', atorId: actor.id, payloadDepois: created as unknown as Prisma.InputJsonValue });
      return created;
    });
    return group;
  }

  async listGroups(query: AdminListQueryDto = {}, actor: AuthUser) {
    const { page, pageSize, skip, take } = this.pagination(query);
    const where: Prisma.GrupoWhereInput = actor.papel === 'afiliado' ? { afiliadoId: (await this.requireApprovedAffiliate(actor)).id } : { ...(query.busca ? { OR: [{ nome: { contains: query.busca, mode: 'insensitive' } }, { slug: { contains: query.busca, mode: 'insensitive' } }] } : {}) };
    const [items, total] = await Promise.all([this.prisma.grupo.findMany({ where, include: { afiliado: { include: { usuario: { select: { nome: true } } } }, criador: { select: { nome: true } }, _count: { select: { boloes: true, membros: true } } }, orderBy: [{ nome: 'asc' }, { criadoEm: 'desc' }], skip, take }), this.prisma.grupo.count({ where })]);
    return { items: items.map((group) => ({ ...group, totalMembros: group._count.membros, capacidade: group._count.membros + group.capacidadeExtra })), pagination: { page, pageSize, total, pages: Math.ceil(total / pageSize) } };
  }

  /** Quem está no grupo (nome e e-mail mascarado). O afiliado só vê os próprios grupos; o admin vê todos. */
  async listGroupMembers(groupId: string, actor: AuthUser) {
    const group = await this.prisma.grupo.findUnique({ where: { id: groupId }, select: { id: true, nome: true, afiliadoId: true, capacidadeExtra: true } });
    if (!group) throw new NotFoundException('Grupo não encontrado.');
    if (actor.papel === 'afiliado') {
      const affiliate = await this.requireApprovedAffiliate(actor);
      if (group.afiliadoId !== affiliate.id) throw new ForbiddenException('Este grupo não é seu.');
    }
    const members = await this.prisma.grupoMembro.findMany({ where: { grupoId: groupId }, include: { usuario: { select: { nome: true, email: true } } }, orderBy: { criadoEm: 'desc' }, take: 1000 });
    const mask = (email: string) => { const [user, domain] = email.split('@'); return `${(user ?? '').slice(0, 2)}***@${domain ?? ''}`; };
    return { grupo: { id: group.id, nome: group.nome, capacidadeExtra: group.capacidadeExtra }, totalMembros: members.length, capacidade: members.length + group.capacidadeExtra, membros: members.map((member) => ({ id: member.id, usuarioId: member.usuarioId, nome: member.usuario.nome, email: mask(member.usuario.email), entrouEm: member.criadoEm })) };
  }

  /** Só o admin: autoriza pessoas a mais na conta do grupo (limita as cotas dos bolões do afiliado). */
  async updateGroupCapacity(groupId: string, dto: UpdateGroupCapacityDto, actor: AuthUser) {
    const group = await this.prisma.grupo.findUnique({ where: { id: groupId } });
    if (!group) throw new NotFoundException('Grupo não encontrado.');
    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.grupo.update({ where: { id: groupId }, data: { capacidadeExtra: dto.capacidadeExtra } });
      await this.audit.record(tx, { entidade: 'grupo', entidadeId: groupId, evento: 'grupo.capacidade_alterada', atorId: actor.id, payloadAntes: { capacidadeExtra: group.capacidadeExtra }, payloadDepois: { capacidadeExtra: result.capacidadeExtra } });
      return result;
    });
    const members = await this.prisma.grupoMembro.count({ where: { grupoId: groupId } });
    return { id: updated.id, capacidadeExtra: updated.capacidadeExtra, totalMembros: members, capacidade: members + updated.capacidadeExtra };
  }

  /** Só o admin tira alguém do grupo. */
  async removeGroupMember(groupId: string, userId: string, actor: AuthUser) {
    const removed = await this.prisma.$transaction(async (tx) => {
      const result = await tx.grupoMembro.deleteMany({ where: { grupoId: groupId, usuarioId: userId } });
      if (result.count) await this.audit.record(tx, { entidade: 'grupo', entidadeId: groupId, evento: 'grupo.membro_removido', atorId: actor.id, payloadDepois: { usuarioId: userId } });
      return result.count;
    });
    if (!removed) throw new NotFoundException('Essa pessoa não está no grupo.');
    return { removido: true };
  }

  /**
   * Excluir grupo (somente superadmin). As pessoas continuam cadastradas: só saem do grupo.
   * Grupo oficial e grupo com bolões (histórico de vendas) não podem ser apagados.
   */
  async deleteGroup(groupId: string, actor: AuthUser) {
    if (!isSuperAdmin(actor)) throw new ForbiddenException('Só o superadmin pode excluir grupos.');
    try {
      return await this.prisma.$transaction(async (tx) => {
        await lockAdminActor(tx, actor.id);
        const group = await tx.grupo.findUnique({ where: { id: groupId }, select: { id: true, nome: true, slug: true, tipo: true, _count: { select: { boloes: true, membros: true } } } });
        if (!group) throw new NotFoundException('Grupo não encontrado.');
        if (group.tipo === 'oficial') throw new ConflictException('O grupo oficial do BL não pode ser excluído.');
        if (group._count.boloes > 0) throw new ConflictException(`Este grupo tem ${group._count.boloes} ${group._count.boloes === 1 ? 'bolão' : 'bolões'} e não pode ser apagado, para preservar o histórico de vendas.`);
        await tx.grupo.delete({ where: { id: groupId } });
        await this.audit.record(tx, { entidade: 'grupo', entidadeId: groupId, evento: 'grupo.excluido', atorId: actor.id, payloadAntes: { nome: group.nome, slug: group.slug, pessoas: group._count.membros } });
        return { id: groupId, excluido: true, pessoasDesvinculadas: group._count.membros };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') throw new ConflictException('Este grupo ainda tem registros ligados a ele e não pode ser apagado.');
      throw error;
    }
  }

  private toPublicPool(pool: any) {
    const games = Array.isArray(pool.jogos) ? pool.jogos.map((game: any) => ({ id: game.id, ordem: game.ordem, numeros: game.numeros, quantidadeDezenas: game.quantidadeDezenas, custo: Number(game.custo ?? 0).toFixed(2), status: game.status, selecao: game.selecao ?? null })) : [];
    return { id: pool.id, limiteVenda:pool.concurso?.cutoffAt ? saleDeadline(pool,pool.concurso) : null, concursoId: pool.concursoId, grupoId: pool.grupoId, totalCotas: pool.cotasIlimitadas ? null : pool.totalCotas, cotasIlimitadas: pool.cotasIlimitadas, cotasVendidas: pool.cotasVendidas, cotasDisponiveis: pool.cotasIlimitadas ? null : Math.max((pool.totalCotas ?? 0) - pool.cotasVendidas, 0), valorCota: pool.valorCota?.toFixed?.(2) ?? String(pool.valorCota), taxaAdministracaoPct: pool.taxaAdministracaoPct?.toFixed?.(2) ?? String(pool.taxaAdministracaoPct), status: pool.status, tipoOrganizador: pool.tipoOrganizador, jogos: games, precificacao: pool.precificacao ?? null, aprovacao: pool.tipoOrganizador === 'afiliado' ? { solicitadaEm: pool.aprovacaoSolicitadaEm ?? null, aprovadoEm: pool.aprovadoEm ?? null } : null, concurso: pool.concurso ? { modalidade: pool.concurso.modalidade, numeroConcurso: pool.concurso.numeroConcurso, dataSorteio: pool.concurso.dataSorteio, cutoffAt: pool.concurso.cutoffAt, valorEstimadoPremio: pool.concurso.valorEstimadoPremio?.toFixed?.(2) ?? null, especial: pool.concurso.especial ?? null, nomeEspecial: pool.concurso.nomeEspecial ?? null, numeroDefinido: pool.concurso.numeroDefinido ?? true } : null, grupo: pool.grupo ? { id: pool.grupo.id, nome: pool.grupo.nome, slug: pool.grupo.slug, descricao: pool.grupo.descricao ?? null } : null, liberacao: evaluateReleaseGate({ premioMinimoLiberacao: pool.premioMinimoLiberacao, liberadoEm: pool.liberadoEm, premioAtual: pool.concurso?.valorEstimadoPremio }), regrasVenda: { antecipada: pool.vendaAntecipada === true, inicioEm: pool.vendaInicioEm ?? null, fimEm: pool.vendaFimEm ?? null, maxCotasPorPessoa: pool.maxCotasPorPessoa ?? null, texto: pool.regrasVenda ?? null }, ofertaBl: pool.ofertaBlGrupoId ? { grupoId: pool.ofertaBlGrupoId, em: pool.ofertaBlEm ?? null } : null };
  }

  async listUsers(query: AdminListQueryDto, actor: AuthUser) {
    const { page, pageSize, skip, take } = this.pagination(query);
    const search: Prisma.UsuarioWhereInput = query.busca ? { OR: [{ nome: { contains: query.busca, mode: 'insensitive' } }, { email: { contains: query.busca, mode: 'insensitive' } }, { cpf: { contains: query.busca } }] } : {};
    const roleFilter: Prisma.UsuarioWhereInput = query.papel === 'equipe' ? { papel: { in: ['admin', 'operacao'] } } : query.papel ? { papel: query.papel as PapelUsuario } : {};
    // Administrador vê todas as contas do mesmo nível e abaixo; a conta principal (superadmin) não aparece para os demais.
    const visibility: Prisma.UsuarioWhereInput = hideSuperAdminWhere(actor);
    const where: Prisma.UsuarioWhereInput = { AND: [visibility,...(actor.papel==='operacao'?[{OR:[{id:actor.id},{papel:{in:[PapelUsuario.cotista,PapelUsuario.afiliado]}}]}]:[])], ...search, ...roleFilter, ...(query.status === 'inativo' ? { desativadoEm: { not: null } } : query.status === 'todos' ? {} : { desativadoEm: null }) };
    const [items, total] = await Promise.all([
      this.prisma.usuario.findMany({ where, select: { id: true, nome: true, cpf: true, email: true, telefone: true, papel: true, statusKyc: true, desativadoEm: true, criadoEm: true, afiliado: { select: { id: true, codigoAfiliado: true, statusAprovacao: true, parentAfiliadoId: true } }, _count: { select: { cotasCompradas: true, auditorias: true } } }, orderBy: [{ nome: 'asc' }, { criadoEm: 'desc' }], skip, take }),
      this.prisma.usuario.count({ where }),
    ]);
    return { items: items.map((item) => ({ ...item, podeAbrirFicha:canManage(actor,item), cpf: formatCpf(item.cpf) })), pagination: { page, pageSize, total, pages: Math.ceil(total / pageSize) } };
  }

  async updateUserRole(id: string, dto: UpdateUserRoleDto, user: AuthUser) {
    if (id === user.id && dto.papel !== 'admin') throw new ConflictException('O administrador não pode remover o próprio acesso.');
    const target = await this.prisma.usuario.findUnique({ where: { id }, select: { id: true, nome: true, email: true, papel: true } });
    if (!target) throw new NotFoundException('Usuário não encontrado.');
    assertCanManage(user, target);
    await assertCanSeeAccount(this.prisma, user, target);
    if (id !== user.id) assertCanGrantRole(user, dto.papel);
    const updated = await this.prisma.$transaction(async (tx) => {
      await lockAdminActor(tx, user.id);
      const result = await tx.usuario.update({ where: { id }, data: { papel: dto.papel, tokenVersion: { increment: 1 } } });
      const affiliate = await tx.afiliado.findUnique({ where: { usuarioId: id } });
      if (dto.papel === 'afiliado' && !affiliate) {
        const createdAffiliate = await tx.afiliado.create({ data: { usuarioId: id, codigoAfiliado: this.makeCode('BL'), statusAprovacao: 'aprovado', aprovadoPor: user.id, aprovadoEm: new Date(), ...(user.papel === 'admin' ? { convidadoPorUsuarioId: user.id } : {}) } });
        await ensureAffiliateGroup(tx, createdAffiliate, target.nome, user.id);
      } else if (dto.papel === 'afiliado' && affiliate && affiliate.statusAprovacao !== 'aprovado') {
        // Voltou a ser afiliado (estava inativo, pendente ou recusado): o administrador acabou de aprovar.
        await tx.afiliado.update({ where: { id: affiliate.id }, data: { statusAprovacao: 'aprovado', aprovadoPor: user.id, aprovadoEm: new Date(), ...(!affiliate.convidadoPorUsuarioId && user.papel === 'admin' ? { convidadoPorUsuarioId: user.id } : {}) } });
        await ensureAffiliateGroup(tx, affiliate, target.nome, user.id);
      } else if (dto.papel !== 'afiliado' && affiliate && affiliate.statusAprovacao !== 'inativo') {
        await tx.afiliado.update({ where: { id: affiliate.id }, data: { statusAprovacao: 'inativo' } });
      }
      await this.audit.record(tx, { entidade: 'usuario', entidadeId: id, evento: 'usuario.papel.alterado', atorId: user.id, payloadAntes: target as unknown as Prisma.InputJsonValue, payloadDepois: { id: result.id, papel: result.papel } });
      return result;
    });
    // Perfil novo = acesso por função volta ao padrão do novo perfil (a conta principal personaliza de novo, se quiser).
    if (target.papel !== dto.papel) {
      try { await this.prisma.configuracaoSistema.deleteMany({ where: { chave: `acesso.usuario.${id}` } }); } catch { /* sem personalização */ }
      forgetAccess(id);
    }
    return { id: updated.id, papel: updated.papel };
  }

  async updateUserKyc(id: string, dto: UpdateUserKycDto, user: AuthUser) {
    const target = await this.prisma.usuario.findUnique({ where: { id } });
    if (!target) throw new NotFoundException('Usuário não encontrado.');
    assertCanManage(user, target);
    await assertCanSeeAccount(this.prisma, user, target);
    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.usuario.update({ where: { id }, data: { statusKyc: dto.statusKyc } });
      await this.audit.record(tx, { entidade: 'usuario', entidadeId: id, evento: 'usuario.kyc.alterado', atorId: user.id, payloadAntes: target as unknown as Prisma.InputJsonValue, payloadDepois: result as unknown as Prisma.InputJsonValue });
      return result;
    });
    return { id: updated.id, statusKyc: updated.statusKyc };
  }

  async listOperations(query: AdminListQueryDto = {}) {
    // Inclui rascunho: o comprovante é enviado logo depois de registrar o jogo, antes de abrir as vendas.
    // Bolão já registrado há mais de uma semana sai da lista, para não esconder os pendentes mais distantes.
    const recent = new Date(Date.now() - 7 * 86_400_000);
    const where: Prisma.BolaoWhereInput = query.status
      ? { status: query.status as StatusBolao, ...(query.modalidade ? { concurso: { modalidade: query.modalidade } } : {}) }
      : { OR: [{ status: { in: [StatusBolao.rascunho, StatusBolao.aberto, StatusBolao.fechado] } }, { status: StatusBolao.registrado, concurso: { cutoffAt: { gte: recent } } }], ...(query.modalidade ? { concurso: { modalidade: query.modalidade } } : {}) };
    const items = await this.prisma.bolao.findMany({ where, include: { concurso: true, grupo: { select: { nome: true } }, lotericaParceira: true, jogos: { orderBy: { ordem: 'asc' } }, cotas: { where: { status: { in: [StatusCota.paga, StatusCota.registrada] } }, select: { quantidade: true, valorPago: true } }, _count: { select: { anexos: { where: { removidoEm: null, tipo: { in: ['comprovante_aposta', 'jogos_registrados'] } } } } } }, orderBy: [{ concurso: { cutoffAt: 'asc' } }, { criadoEm: 'desc' }], take: 300 });
    return items.map((pool) => ({ id: pool.id, modalidade: pool.concurso.modalidade, concurso: pool.concurso.numeroConcurso, nomeEspecial: pool.concurso.nomeEspecial ?? null, grupo: pool.grupo?.nome ?? null, jogos: pool.jogos.length || (pool.numerosApostados.length ? 1 : 0), cotasPagas: pool.cotas.reduce((sum, share) => sum + share.quantidade, 0), arrecadacao: pool.cotas.reduce((sum, share) => sum + Number(share.valorPago ?? 0), 0).toFixed(2), cutoffAt: saleDeadline(pool,pool.concurso), parceiro: pool.lotericaParceira?.razaoSocial ?? null, status: pool.status, comprovanteUrl: pool.comprovanteUrl, arquivos: pool._count.anexos, semComprovante: ['rascunho', 'aberto', 'fechado'].includes(pool.status) && pool._count.anexos === 0 && !pool.comprovanteUrl, semNumeros: ['rascunho', 'aberto', 'fechado'].includes(pool.status) && pool.jogos.length === 0 && !pool.numerosApostados.length }));
  }

  async listPartners(query: AdminListQueryDto = {}) {
    const { page, pageSize, skip, take } = this.pagination(query);
    const where: Prisma.LotericaParceiraWhereInput = query.busca ? { OR: [{ razaoSocial: { contains: query.busca, mode: 'insensitive' } }, { cnpj: { contains: query.busca } }] } : {};
    const [items, total] = await Promise.all([this.prisma.lotericaParceira.findMany({ where, include: { usuarioOperacional: { select: { nome: true, email: true } }, _count: { select: { boloes: true } } }, orderBy: { criadoEm: 'desc' }, skip, take }), this.prisma.lotericaParceira.count({ where })]);
    return { items: items.map((partner) => ({ ...partner, percentualRepasse: partner.percentualRepasse.toFixed(2) })), pagination: { page, pageSize, total, pages: Math.ceil(total / pageSize) } };
  }

  async listAudits(query: HistoryQueryDto, actor: AuthUser) {
    requireOwner(actor);
    return readHistory(this.prisma, query, this.pagination(query), this.dateRange(query));
  }

  async readPanel(id: string, query: AdminListQueryDto, actor: AuthUser) {
    requireOwner(actor);
    const result = await readPanel(this.prisma, id, query, this.pagination(query));
    await this.audit.record(this.prisma, { entidade: 'usuario', entidadeId: id, evento: 'painel.consultado', atorId: actor.id,
      payloadDepois: { painel: query.modalidade ?? 'conta', nome: result.user.nome, pagina: query.page ?? 1 } });
    return result;
  }

  async createPartner(dto: CreatePartnerLotteryDto, user: AuthUser) {
    const exists = await this.prisma.lotericaParceira.findUnique({ where: { cnpj: dto.cnpj.replace(/\D/g, '') } });
    if (exists) throw new ConflictException('CNPJ já cadastrado.');
    const partner = await this.prisma.lotericaParceira.create({ data: { razaoSocial: dto.razaoSocial, cnpj: dto.cnpj.replace(/\D/g, ''), codigoCaixa: dto.codigoCaixa, cidade: dto.cidade, uf: dto.uf.toUpperCase(), percentualRepasse: new Prisma.Decimal(dto.percentualRepasse), usuarioOperacionalId: dto.usuarioOperacionalId } });
    await this.audit.record(this.prisma, { entidade: 'loterica_parceira', entidadeId: partner.id, evento: 'loterica.criada', atorId: user.id, payloadDepois: partner as unknown as Prisma.InputJsonValue });
    return partner;
  }

  async requestAffiliate(user: AuthUser, dto: CreateAffiliateDto) {
    const existing = await this.prisma.afiliado.findUnique({ where: { usuarioId: user.id } });
    if (existing) throw new ConflictException('Solicitação de afiliado já existe.');
    const affiliate = await this.prisma.afiliado.create({ data: { usuarioId: user.id, codigoAfiliado: `af-${user.id.slice(0, 8)}` } });
    await this.audit.record(this.prisma, { entidade: 'afiliado', entidadeId: affiliate.id, evento: 'afiliado.solicitado', atorId: user.id, payloadDepois: { contato: dto.emailContato ?? null } });
    return affiliate;
  }

  async approveAffiliate(id: string, dto: ApproveAffiliateDto, user: AuthUser) {
    const affiliate = await this.prisma.afiliado.findUnique({ where: { id }, include: { usuario: true } });
    if (!affiliate) throw new NotFoundException('Afiliado não encontrado.');
    assertOwnsAffiliate(user, affiliate.aprovadoPor);
    await assertCommissionCeiling(this.prisma, dto.comissaoPadraoPct);
    const result = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.afiliado.update({ where: { id }, data: { statusAprovacao: 'aprovado', comissaoPadraoPct: new Prisma.Decimal(dto.comissaoPadraoPct), aprovadoPor: user.id, aprovadoEm: new Date(), ...(!affiliate.convidadoPorUsuarioId && user.papel === 'admin' ? { convidadoPorUsuarioId: user.id } : {}) } });
      await tx.usuario.update({ where: { id: affiliate.usuarioId }, data: { papel: 'afiliado' } });
      await ensureAffiliateGroup(tx, updated, affiliate.usuario.nome, user.id);
      await tx.notificacao.create({ data: { usuarioId: affiliate.usuarioId, canal: 'push', tipo: 'afiliado.aprovado', payload: { titulo: 'Seu cadastro de afiliado foi aprovado', mensagem: 'Seu grupo já está pronto. Crie seu bolão e envie o link de venda aos seus cotistas.', link: '/afiliado' } } });
      await this.audit.record(tx, { entidade: 'afiliado', entidadeId: id, evento: 'afiliado.aprovado', atorId: user.id, payloadAntes: affiliate as unknown as Prisma.InputJsonValue, payloadDepois: { ...updated, usuarioPapel: 'afiliado' } as unknown as Prisma.InputJsonValue });
      return updated;
    });
    return result;
  }

  async updateAffiliateNetwork(id: string, dto: UpdateAffiliateNetworkDto, user: AuthUser) {
    const target = await this.prisma.afiliado.findUnique({ where: { id }, select: { id: true, parentAfiliadoId: true, aprovadoPor: true } });
    if (!target) throw new NotFoundException('Afiliado não encontrado.');
    assertOwnsAffiliate(user, target.aprovadoPor);
    if (dto.parentAfiliadoId === id) throw new ConflictException('Um afiliado não pode ser pai de si mesmo.');
    if (dto.parentAfiliadoId) {
      const parent = await this.prisma.afiliado.findFirst({ where: { id: dto.parentAfiliadoId, statusAprovacao: 'aprovado' }, select: { id: true, parentAfiliadoId: true } });
      if (!parent) throw new NotFoundException('Afiliado-pai aprovado não encontrado.');
      let cursor = parent.parentAfiliadoId;
      for (let depth = 0; cursor && depth < 100; depth += 1) {
        if (cursor === id) throw new ConflictException('A alteração criaria um ciclo na rede de afiliados.');
        const ancestor = await this.prisma.afiliado.findUnique({ where: { id: cursor }, select: { parentAfiliadoId: true } });
        cursor = ancestor?.parentAfiliadoId ?? null;
      }
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.afiliado.update({ where: { id }, data: { parentAfiliadoId: dto.parentAfiliadoId ?? null } });
      await this.audit.record(tx, { entidade: 'afiliado', entidadeId: id, evento: 'afiliado.rede.alterada', atorId: user.id, payloadAntes: target as unknown as Prisma.InputJsonValue, payloadDepois: result as unknown as Prisma.InputJsonValue });
      return result;
    });
    return { id: updated.id, parentAfiliadoId: updated.parentAfiliadoId };
  }

  async updateAffiliateCommission(id: string, dto: UpdateAffiliateCommissionDto, user: AuthUser) {
    const affiliate = await this.prisma.afiliado.findUnique({ where: { id } });
    if (!affiliate) throw new NotFoundException('Afiliado não encontrado.');
    assertOwnsAffiliate(user, affiliate.aprovadoPor);
    await assertCommissionCeiling(this.prisma, dto.comissaoPadraoPct);
    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.afiliado.update({ where: { id }, data: { comissaoPadraoPct: new Prisma.Decimal(dto.comissaoPadraoPct) } });
      await this.audit.record(tx, { entidade: 'afiliado', entidadeId: id, evento: 'afiliado.comissao.alterada', atorId: user.id, payloadAntes: affiliate as unknown as Prisma.InputJsonValue, payloadDepois: result as unknown as Prisma.InputJsonValue });
      // Percentual novo = contrato novo: o afiliado é avisado e precisa aceitar de novo para seguir criando bolões.
      if (Number(affiliate.comissaoPadraoPct) !== Number(result.comissaoPadraoPct)) {
        await tx.notificacao.create({ data: { usuarioId: affiliate.usuarioId, canal: 'push', tipo: 'afiliado.comissao_alterada', payload: { titulo: 'Sua comissão foi atualizada', mensagem: `Sua comissão agora é ${Number(result.comissaoPadraoPct)}%. Leia e aceite o novo contrato para continuar criando bolões.`, link: '/afiliado' } } });
      }
      return result;
    });
    return updated;
  }

  async affiliateDashboard(user: AuthUser) {
    const affiliate = await this.prisma.afiliado.findUnique({ where: { usuarioId: user.id }, include: { _count: { select: { cotasReferenciadas: true, usuariosIndicados: true, comissoes: true } } } });
    if (!affiliate) throw new NotFoundException('Usuário ainda não possui cadastro de afiliado.');
    const [volume, participants, commissionSums] = await Promise.all([
      this.prisma.cota.aggregate({ where: { afiliadoReferenciaId: affiliate.id, status: { in: [StatusCota.paga, StatusCota.registrada, StatusCota.apurada, StatusCota.premiada] } }, _sum: { valorPago: true } }),
      this.prisma.cota.findMany({ where: { afiliadoReferenciaId: affiliate.id }, select: { compradorId: true }, distinct: ['compradorId'] }),
      // Somas feitas no banco, sem carregar todas as comissões do afiliado.
      this.prisma.comissao.groupBy({ by: ['status'], where: { afiliadoId: affiliate.id }, _sum: { valor: true } }),
    ]);
    const sumOf = (status: StatusComissao) => Number(commissionSums.find((row) => row.status === status)?._sum.valor ?? 0);
    const pending = sumOf(StatusComissao.pendente);
    const paid = sumOf(StatusComissao.paga);
    return { codigoAfiliado: affiliate.codigoAfiliado, statusAprovacao: affiliate.statusAprovacao, cadastrosAtribuidos: affiliate._count.usuariosIndicados, participantes: participants.length, cotas: affiliate._count.cotasReferenciadas, volume: Number(volume._sum.valorPago ?? 0).toFixed(2), comissaoPendente: pending.toFixed(2), comissaoPaga: paid.toFixed(2), totalComissoes: affiliate._count.comissoes };
  }

  /**
   * Painel do afiliado: cada bolão dele com quem comprou, quem já pagou, quanto foi vendido e quantas cotas faltam,
   * mais os totais (receita de comissão, clientes e grupos). O comprador aparece só pelo nome (sem CPF/e-mail).
   */
  async affiliatePanel(user: AuthUser) {
    const affiliate = await this.requireApprovedAffiliate(user);
    const paidStatuses: StatusCota[] = [StatusCota.paga, StatusCota.registrada, StatusCota.apurada, StatusCota.premiada];
    const [pools, groupCount, memberCount, referred, commissionSums] = await Promise.all([
      // Bolões que ele criou + bolões (inclusive da administração) em que vendeu pelo link dele.
      this.prisma.bolao.findMany({ where: { OR: [{ criadoPor: user.id }, { cotas: { some: { afiliadoReferenciaId: affiliate.id } } }] }, orderBy: { criadoEm: 'desc' }, take: 100, select: { id: true, criadoPor: true, status: true, valorCota: true, totalCotas: true, cotasIlimitadas: true, cotasVendidas: true, criadoEm: true, grupo: { select: { nome: true } }, concurso: { select: { modalidade: true, numeroConcurso: true, dataSorteio: true } } } }),
      this.prisma.grupo.count({ where: { afiliadoId: affiliate.id } }),
      this.prisma.grupoMembro.findMany({ where: { grupo: { afiliadoId: affiliate.id } }, select: { usuarioId: true }, distinct: ['usuarioId'] }),
      this.prisma.usuario.findMany({ where: { indicadoPorAfiliadoId: affiliate.id }, select: { id: true } }),
      this.prisma.comissao.groupBy({ by: ['status'], where: { afiliadoId: affiliate.id }, _sum: { valor: true } }),
    ]);
    const poolIds = pools.map((pool) => pool.id);
    const shares = poolIds.length
      ? await this.prisma.cota.findMany({ where: { bolaoId: { in: poolIds }, status: { notIn: [StatusCota.cancelada, StatusCota.estornada] }, OR: [{ afiliadoReferenciaId: affiliate.id }, { bolao: { criadoPor: user.id } }] }, select: { bolaoId: true, compradorId: true, quantidade: true, valorPago: true, status: true, criadoEm: true, titularNome: true }, orderBy: { criadoEm: 'desc' }, take: 5000 })
      : [];
    const firstName = (name: string | null) => { const [first = '', ...rest] = String(name ?? '').trim().split(/\s+/); return `${first}${rest.length ? ` ${rest[rest.length - 1]!.charAt(0).toUpperCase()}.` : ''}`.trim() || 'Cotista'; };
    const items = pools.map((pool) => {
      const mine = shares.filter((share) => share.bolaoId === pool.id);
      const paid = mine.filter((share) => paidStatuses.includes(share.status));
      const reserved = mine.filter((share) => share.status === StatusCota.reservada);
      const sum = (list: typeof mine, key: 'quantidade') => list.reduce((total, share) => total + share[key], 0);
      const revenue = paid.reduce((total, share) => total + Number(share.valorPago ?? Number(pool.valorCota) * share.quantidade), 0);
      const buyers = new Map<string, { nome: string; cotasPagas: number; cotasReservadas: number; valorPago: number }>();
      for (const share of mine) {
        const entry = buyers.get(share.compradorId) ?? { nome: firstName(share.titularNome), cotasPagas: 0, cotasReservadas: 0, valorPago: 0 };
        if (paidStatuses.includes(share.status)) { entry.cotasPagas += share.quantidade; entry.valorPago += Number(share.valorPago ?? Number(pool.valorCota) * share.quantidade); }
        else if (share.status === StatusCota.reservada) entry.cotasReservadas += share.quantidade;
        buyers.set(share.compradorId, entry);
      }
      const total = pool.cotasIlimitadas ? null : pool.totalCotas ?? 0;
      return {
        bolaoId: pool.id, proprio: pool.criadoPor === user.id, grupo: pool.grupo?.nome ?? null, modalidade: pool.concurso?.modalidade ?? null, concurso: pool.concurso?.numeroConcurso ?? null, sorteio: pool.concurso?.dataSorteio ?? null, status: pool.status,
        totalCotas: total, cotasVendidas: sum(paid, 'quantidade'), cotasReservadas: sum(reserved, 'quantidade'), cotasRestantes: total === null ? null : Math.max(total - pool.cotasVendidas, 0),
        valorVendido: revenue.toFixed(2), compradores: buyers.size, pagantes: [...buyers.values()].filter((buyer) => buyer.cotasPagas > 0).length,
        quemComprou: [...buyers.values()].sort((a, b) => b.valorPago - a.valorPago || b.cotasReservadas - a.cotasReservadas).slice(0, 50).map((buyer) => ({ nome: buyer.nome, cotasPagas: buyer.cotasPagas, cotasReservadas: buyer.cotasReservadas, valorPago: buyer.valorPago.toFixed(2), pagou: buyer.cotasPagas > 0 })),
        link: `/r/${affiliate.codigoAfiliado}?bolao=${pool.id}`,
      };
    });
    const sumOf = (status: StatusComissao) => Number(commissionSums.find((row) => row.status === status)?._sum.valor ?? 0);
    const clientIds = new Set<string>([...memberCount.map((member) => member.usuarioId), ...referred.map((client) => client.id), ...shares.map((share) => share.compradorId)]);
    const payingIds = new Set(shares.filter((share) => paidStatuses.includes(share.status)).map((share) => share.compradorId));
    return {
      codigoAfiliado: affiliate.codigoAfiliado,
      totais: {
        boloes: items.length, boloesAbertos: items.filter((item) => item.status === 'aberto').length,
        cotasVendidas: items.reduce((total, item) => total + item.cotasVendidas, 0), cotasReservadas: items.reduce((total, item) => total + item.cotasReservadas, 0),
        cotasRestantes: items.reduce((total, item) => total + (item.cotasRestantes ?? 0), 0),
        valorVendido: items.reduce((total, item) => total + Number(item.valorVendido), 0).toFixed(2),
        clientes: clientIds.size, clientesPagantes: payingIds.size, grupos: groupCount,
        comissaoPendente: sumOf(StatusComissao.pendente).toFixed(2), comissaoPaga: sumOf(StatusComissao.paga).toFixed(2),
      },
      boloes: items,
    };
  }

  /** Vendas do afiliado por bolão: quantas cotas foram vendidas pelo link dele (e quantas ainda estão reservadas). */
  async affiliateSalesByPool(user: AuthUser) {
    const affiliate = await this.prisma.afiliado.findUnique({ where: { usuarioId: user.id }, select: { id: true, codigoAfiliado: true } });
    if (!affiliate) throw new NotFoundException('Usuário ainda não possui cadastro de afiliado.');
    const rows = await this.prisma.cota.groupBy({
      by: ['bolaoId', 'status'],
      where: { afiliadoReferenciaId: affiliate.id, status: { notIn: [StatusCota.cancelada, StatusCota.estornada] } },
      _sum: { quantidade: true, valorPago: true },
      _count: { _all: true },
    });
    const poolIds = [...new Set(rows.map((row) => row.bolaoId))];
    const pools = poolIds.length ? await this.prisma.bolao.findMany({ where: { id: { in: poolIds } }, select: { id: true, status: true, valorCota: true, criadoEm: true, grupo: { select: { nome: true } }, concurso: { select: { modalidade: true, numeroConcurso: true, dataSorteio: true } } } }) : [];
    const soldStatuses: StatusCota[] = [StatusCota.paga, StatusCota.registrada, StatusCota.apurada, StatusCota.premiada];
    const items = pools.map((pool) => {
      const mine = rows.filter((row) => row.bolaoId === pool.id);
      const sold = mine.filter((row) => soldStatuses.includes(row.status));
      const reserved = mine.filter((row) => row.status === StatusCota.reservada);
      return {
        bolaoId: pool.id, grupo: pool.grupo?.nome ?? null, modalidade: pool.concurso?.modalidade ?? null, concurso: pool.concurso?.numeroConcurso ?? null, sorteio: pool.concurso?.dataSorteio ?? null, status: pool.status,
        cotasVendidas: sold.reduce((total, row) => total + Number(row._sum.quantidade ?? 0), 0),
        cotasReservadas: reserved.reduce((total, row) => total + Number(row._sum.quantidade ?? 0), 0),
        valorVendido: sold.reduce((total, row) => total + Number(row._sum.valorPago ?? 0), 0).toFixed(2),
        link: `/r/${affiliate.codigoAfiliado}?bolao=${pool.id}`,
      };
    }).sort((a, b) => b.cotasVendidas - a.cotasVendidas || b.cotasReservadas - a.cotasReservadas);
    return { codigoAfiliado: affiliate.codigoAfiliado, totalCotasVendidas: items.reduce((total, item) => total + item.cotasVendidas, 0), items };
  }

  /**
   * Cotas vindas do link do afiliado, uma a uma (as 200 mais recentes), com a comissão de cada uma.
   * O afiliado vê só o primeiro nome e a inicial do sobrenome do comprador: CPF, e-mail e telefone não saem daqui.
   */
  async affiliateQuotas(user: AuthUser, status?: string) {
    const affiliate = await this.prisma.afiliado.findUnique({ where: { usuarioId: user.id }, select: { id: true } });
    if (!affiliate) throw new NotFoundException('Usuário ainda não possui cadastro de afiliado.');
    const filter = status && (Object.values(StatusCota) as string[]).includes(status) ? { status: status as StatusCota } : {};
    const [rows, total] = await Promise.all([
      this.prisma.cota.findMany({
        where: { afiliadoReferenciaId: affiliate.id, ...filter },
        orderBy: { criadoEm: 'desc' },
        take: 200,
        select: {
          id: true, quantidade: true, valorPago: true, status: true, criadoEm: true, titularNome: true,
          bolao: { select: { id: true, valorCota: true, concurso: { select: { modalidade: true, numeroConcurso: true, dataSorteio: true } } } },
          comissao: { select: { valor: true, status: true } },
        },
      }),
      this.prisma.cota.count({ where: { afiliadoReferenciaId: affiliate.id, ...filter } }),
    ]);
    const items = rows.map((cota) => {
      const [first = '', ...rest] = String(cota.titularNome ?? '').trim().split(/\s+/);
      const initial = rest.length ? ` ${rest[rest.length - 1]!.charAt(0).toUpperCase()}.` : '';
      return {
        id: cota.id,
        comprador: `${first}${initial}`.trim() || 'Cotista',
        bolaoId: cota.bolao.id,
        modalidade: cota.bolao.concurso?.modalidade ?? null,
        concurso: cota.bolao.concurso?.numeroConcurso ?? null,
        sorteio: cota.bolao.concurso?.dataSorteio ?? null,
        quantidade: cota.quantidade,
        // Cota ainda não paga não tem valorPago: mostra o valor a pagar (valor da cota × quantidade).
        valor: Number(cota.valorPago ?? Number(cota.bolao.valorCota) * cota.quantidade).toFixed(2),
        status: cota.status,
        criadoEm: cota.criadoEm,
        comissao: cota.comissao ? { valor: Number(cota.comissao.valor).toFixed(2), status: cota.comissao.status } : null,
      };
    });
    return { total, items };
  }

  async affiliateCommissions(user: AuthUser) {
    const affiliate = await this.prisma.afiliado.findUnique({ where: { usuarioId: user.id } });
    if (!affiliate) throw new NotFoundException('Afiliado não encontrado.');
    const commissions = await this.prisma.comissao.findMany({ where: { afiliadoId: affiliate.id }, orderBy: { criadoEm: 'desc' }, take: 500, select: { id: true, cotaId: true, valor: true, baseCalculo: true, percentual: true, status: true, repassadoEm: true, loteRepasseId: true, criadoEm: true } });
    return commissions.map((commission) => ({ ...commission, valor: commission.valor.toFixed(2), baseCalculo: commission.baseCalculo?.toFixed(2) ?? null, percentual: commission.percentual?.toFixed(2) ?? null }));
  }

  async financialReconciliation(user: AuthUser) {
    // A soma é feita no banco: não traz todos os pagamentos para a memória.
    const sums = await this.prisma.pagamento.aggregate({ where: { status: StatusPagamento.confirmado }, _sum: { valorBruto: true, valorTaxaAdmin: true, valorCustoBilhete: true, valorComissaoAfiliado: true } });
    const totals = { gross: Number(sums._sum.valorBruto ?? 0), fees: Number(sums._sum.valorTaxaAdmin ?? 0), cost: Number(sums._sum.valorCustoBilhete ?? 0), commissions: Number(sums._sum.valorComissaoAfiliado ?? 0) };
    await this.audit.record(this.prisma, { entidade: 'financeiro', entidadeId: user.id, evento: 'financeiro.consultado', atorId: user.id, payloadDepois: totals });
    const pagamentosSemCota = await this.prisma.pagamento.count({ where: { status: StatusPagamento.confirmado, cota: { status: { in: [StatusCota.cancelada, StatusCota.estornada] } } } });
    const cotasPagasSemPagamento = await this.prisma.cota.count({ where: { NOT:{origemVenda:'cortesia',valorPago:0,pagamento:null}, status: { in: [StatusCota.paga, StatusCota.registrada, StatusCota.apurada, StatusCota.premiada] }, OR: [{ pagamento: null }, { pagamento: { status: { not: StatusPagamento.confirmado } } }] } });
    // Arrecadação = custo dos bilhetes + taxa de administração; a comissão do afiliado sai da taxa.
    const fechaArrecadacao = Math.abs(totals.gross - totals.cost - totals.fees) < 0.01;
    const invite = await inviteCommissionTotals(this.prisma, { cota: { pagamento: { status: StatusPagamento.confirmado } } });
    const inviteTotal = invite.pendente + invite.paga;
    const comissaoDentroDaTaxa = totals.commissions + inviteTotal <= totals.fees + 0.01;
    return {
      valorArrecadado: totals.gross.toFixed(2),
      taxaAdministracao: totals.fees.toFixed(2),
      custoBilhetes: totals.cost.toFixed(2),
      comissoes: totals.commissions.toFixed(2),
      comissoesConvite: inviteTotal.toFixed(2),
      resultadoLiquidoPlataforma: (totals.fees - totals.commissions - inviteTotal).toFixed(2),
      pagamentosSemCota,
      cotasPagasSemPagamento,
      conciliado: fechaArrecadacao && comissaoDentroDaTaxa && pagamentosSemCota === 0 && cotasPagasSemPagamento === 0,
    };
  }

  async updateSettings(dto: UpdateSettingsDto, user: AuthUser) {
    await assertCommissionCeiling(this.prisma, dto.comissaoPadraoPct);
    const changes = { prazoReservaMinutos: dto.prazoReservaMinutos, comissaoPadraoPct: dto.comissaoPadraoPct, pagamentosHabilitados: dto.pagamentosHabilitados };
    await this.audit.record(this.prisma, { entidade: 'configuracao', entidadeId: user.id, evento: 'configuracao.atualizada', atorId: user.id, payloadDepois: changes });
    return { ...changes, observacao: 'Variáveis operacionais sensíveis continuam administradas pelo ambiente de produção.' };
  }

  async registerOperationReceipt(id: string, dto: OperationReceiptDto, user: AuthUser) {
    const pool = await this.prisma.bolao.findUnique({ where: { id }, include: { cotas: true } });
    if (!pool) throw new NotFoundException('Bolão não encontrado.');
    if (([StatusBolao.fechado, StatusBolao.registrado] as StatusBolao[]).includes(pool.status) === false) throw new ConflictException('O bolão precisa estar fechado ou registrado para receber comprovante.');
    if (!dto.comprovanteUrl && !pool.comprovanteUrl && !(await hasProofFile(this.prisma, id))) throw new BadRequestException('Envie o arquivo do comprovante (ou informe o link) antes de marcar como apostado.');
    const proofGames = await this.prisma.jogoBolao.findMany({ where: { bolaoId: id }, orderBy: { ordem: 'asc' }, select: { ordem: true, numeros: true } });
    const proofContest = await this.prisma.concurso.findUnique({ where: { id: pool.concursoId }, select: { modalidade: true } });
    assertTicketMatchesPool(proofGames, dto.jogosConferidos, proofContest?.modalidade);
    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.bolao.update({ where: { id }, data: { ...(dto.comprovanteUrl ? { comprovanteUrl: dto.comprovanteUrl } : {}), ...(dto.codigoBilhete ? { codigoBilhete: dto.codigoBilhete.trim() } : {}), status: StatusBolao.registrado, registradoEm: pool.registradoEm ?? new Date() } });
      await tx.cota.updateMany({ where: { bolaoId: id, status: StatusCota.paga }, data: { status: StatusCota.registrada, ...(dto.comprovanteUrl ? { comprovanteIndividualUrl: dto.comprovanteUrl } : {}) } });
      await this.audit.record(tx, { entidade: 'bolao', entidadeId: id, evento: 'bolao.comprovante.vinculado', atorId: user.id, payloadAntes: pool as unknown as Prisma.InputJsonValue, payloadDepois: { ...result, hashArquivo: dto.hashArquivo ?? null, observacao: dto.observacao ?? null } as unknown as Prisma.InputJsonValue });
      return result;
    });
    return { id: updated.id, status: updated.status, comprovanteUrl: updated.comprovanteUrl };
  }
}
