import { contestCutoff } from './deadline';
import { assertAffiliatePoolLimits } from '../affiliate-rules/affiliate-rules';
import { hasSaleProof } from '../attachments/proof';
import { StorageService } from '../attachments/storage.service';
import { assessPoolDeletion } from './pool-deletion';
import { approvedDocument } from '../legal/documents';
import { notifyModalityWatchers } from '../alerts/modality-alerts';
import { perQuotaPctQuota, splitPool, splitPoolByFee, splitPoolByQuota, splitPoolByTotalPct, totalPctQuota } from '../pricing/pricing.engine';
import { PricingService } from '../pricing/pricing.service';
import { ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { Prisma, StatusBolao, StatusCota } from '@prisma/client';
import { AuthUser } from '../auth/auth.utils';
import { AuditService } from '../common/audit.service';
import { PrismaService } from '../common/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { StatisticsService } from '../statistics/statistics.service';
import { getLotteryRule, validateGame } from '@bolaocerto/shared-types';
import { CreatePoolDto, DefinePoolNumbersDto, GenerateGamesDto, PoolGameDto, UpdatePoolDto } from './pools.dto';
import { evaluateReleaseGate } from './release-gate';
import { effectiveSaleWindow, parseSalesRules, saleWindow } from './sales-rules';
import { onSaleContestWhere } from './pool-auto-close';
import { POOL_PUBLIC_WHERE, POOL_SHOWCASE_WHERE } from './pool-controls.service';

@Injectable()
export class PoolsService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, @Optional() private readonly notifications?: NotificationsService, @Optional() private readonly pricing?: PricingService, @Optional() private readonly statistics?: StatisticsService, @Optional() private readonly storage?: StorageService) {}

  /** Dedicated storefront: history remains accessible without appearing for sale. */
  async listAvailable() {
    const pools = await this.prisma.bolao.findMany({
      where: { ...POOL_SHOWCASE_WHERE, status: StatusBolao.aberto, concurso: { status: 'aberto', cutoffAt: { gt: new Date() }, resultado: { is: null } },
        OR: [{ cotasIlimitadas: true }, { totalCotas: { gt: this.prisma.bolao.fields.cotasVendidas } }] },
      include: { concurso: true, grupo: true, jogos: { orderBy: { ordem: 'asc' } } },
      orderBy: [{ concurso: { cutoffAt: 'asc' } }, { criadoEm: 'desc' }], take: 100,
    });
    return pools.filter(p => (!p.vendaFimEm||p.vendaFimEm>new Date()) && contestCutoff(p.concurso)>new Date() && (p.cotasIlimitadas || (p.totalCotas !== null && p.cotasVendidas < p.totalCotas))).map(p => this.toPublic(p));
  }

  async listHistory() {
    const pools = await this.prisma.bolao.findMany({
      where: { ...POOL_SHOWCASE_WHERE, status: { in: [StatusBolao.aberto, StatusBolao.fechado, StatusBolao.registrado, StatusBolao.apurado] },
        OR: [{ concurso: { cutoffAt: { lte: new Date() } } }, { concurso: { resultado: { isNot: null } } }, { status: StatusBolao.apurado }] },
      include: { concurso: { include: { resultado: true } }, grupo: true, jogos: { orderBy: { ordem: 'asc' } } },
      orderBy: [{ concurso: { dataSorteio: 'desc' } }, { criadoEm: 'desc' }], take: 50,
    });
    return pools.map(p => this.toPublic(p));
  }

  /** Bolões cujo concurso já foi sorteado (com os números oficiais), do sorteio mais recente para o mais antigo. */
  async listDrawn() {
    const pools = await this.prisma.bolao.findMany({
      where: { ...POOL_SHOWCASE_WHERE, status: { in: [StatusBolao.aberto, StatusBolao.fechado, StatusBolao.registrado, StatusBolao.apurado] }, concurso: { resultado: { isNot: null } } },
      include: { concurso: { include: { resultado: true } }, grupo: true, jogos: { orderBy: { ordem: 'asc' } } },
      orderBy: [{ concurso: { dataSorteio: 'desc' } }, { criadoEm: 'desc' }], take: 12,
    });
    return pools.map((pool) => this.toPublic(pool));
  }

  async listPublic() {
    const pools = await this.prisma.bolao.findMany({
      where: { ...POOL_SHOWCASE_WHERE, status: { in: [StatusBolao.aberto, StatusBolao.fechado, StatusBolao.registrado, StatusBolao.apurado] } },
      include: { concurso: true, grupo: true, jogos: { orderBy: { ordem: 'asc' } } },
      orderBy: { criadoEm: 'desc' },
      take: 100,
    });
    return pools.map((pool) => this.toPublic(pool));
  }

  async getPublicById(id: string) {
    const pool = await this.prisma.bolao.findUnique({ where: { id }, include: { concurso: { include: { resultado: true } }, grupo: true, jogos: { orderBy: { ordem: 'asc' } }, anexos: { where: { removidoEm: null, cotaId: null, visivelParticipantes: true }, orderBy: { criadoEm: 'asc' } } } });
    if (!pool) throw new NotFoundException('Bolão não encontrado.');
    return this.toPublic(pool);
  }

  /** Página do grupo é área de venda: só bolão aberto de concurso que ainda não passou do horário limite. */
  async getGroupBySlug(slug: string) {
    const group = await this.prisma.grupo.findUnique({ where: { slug }, include: { _count: { select: { membros: true } }, boloes: { where: { ...POOL_PUBLIC_WHERE, status: StatusBolao.aberto, concurso: onSaleContestWhere() }, include: { concurso: true, grupo: true, jogos: { orderBy: { ordem: 'asc' } } }, orderBy: { criadoEm: 'desc' }, take: 50 }, boloesOfertados: { where: { ...POOL_PUBLIC_WHERE, status: StatusBolao.aberto, concurso: onSaleContestWhere() }, include: { concurso: true, grupo: true, jogos: { orderBy: { ordem: 'asc' } } }, orderBy: { criadoEm: 'desc' }, take: 50 } } });
    if (!group) throw new NotFoundException('Grupo não encontrado.');
    return { id: group.id, nome: group.nome, slug: group.slug, tipo: group.tipo, descricao: group.descricao, totalMembros: group._count?.membros ?? 0, boloes: [...group.boloes, ...(group.boloesOfertados ?? []).filter((pool) => !group.boloes.some((own) => own.id === pool.id))].sort((a, b) => b.criadoEm.getTime() - a.criadoEm.getTime()).map((pool) => this.toPublic(pool)) };
  }

  async quote(dto: CreatePoolDto) {
    const contest = await this.prisma.concurso.findUnique({ where: { id: dto.concursoId } });
    if (!contest || !this.pricing) throw new NotFoundException('Concurso ou precificador indisponível.');
    if (dto.cotasIlimitadas || !dto.totalCotas) throw new ConflictException('A precificação exige um total finito de cotas.');
    return this.pricing.quote(contest.modalidade, (dto.jogos?.length ? dto.jogos : [{ numeros: dto.numerosApostados }]).map(g => ({ ...('selecao' in g ? g.selecao : {}), numeros: g.numeros })), dto.totalCotas, dto.taxaAdministracaoPct);
  }

  /**
   * Gera os jogos do bolão e já diz quanto custa registrar cada um na CAIXA (tabela de preços vigente).
   * Cada jogo é distinto; os números são sorteados com regras de equilíbrio — não existe jogo "mais provável".
   */
  async generateGames(dto: GenerateGamesDto) {
    if (!this.statistics || !this.pricing) throw new ConflictException('Gerador de jogos indisponível.');
    const generated = await this.statistics.generateMany(dto.modalidade, { quantidade: dto.quantidade, dezenas: dto.dezenas, estrategia: dto.estrategia, fixos: dto.fixos, excluir: dto.excluir });
    const priced = await this.pricing.priceGames(dto.modalidade, generated.jogos.map((game) => ({ numeros: game.numbers })));
    const jogos = priced.jogos.map((game, index) => ({ ordem: game.ordem, numeros: game.numeros, quantidadeDezenas: game.quantidadeDezenas, custo: game.custoCentavos / 100, motivos: generated.jogos[index]?.reasons ?? [] }));
    return {
      modalidade: dto.modalidade, nome: generated.nome, estrategia: generated.estrategia, quantidade: jogos.length, dezenas: generated.dezenas,
      custoPorJogo: (priced.jogos[0]?.custoCentavos ?? 0) / 100, custoTotal: priced.custoTotalCentavos / 100, custoTotalCentavos: priced.custoTotalCentavos,
      jogos, aviso: generated.aviso,
    };
  }

  async create(dto: CreatePoolDto, user: AuthUser) {
    if (dto.cotasIlimitadas) throw new ConflictException('Novos bolões precisam de quantidade finita de cotas. Crie outro lote quando esgotar.');
    if (!['admin', 'afiliado'].includes(user.papel)) throw new ForbiddenException('Somente administradores e afiliados aprovados podem criar bolões.');
    const affiliate = user.papel === 'afiliado' ? await this.prisma.afiliado.findUnique({ where: { usuarioId: user.id } }) : null;
    if (user.papel === 'afiliado' && (!affiliate || affiliate.statusAprovacao !== 'aprovado')) throw new ForbiddenException('O afiliado precisa estar aprovado para criar bolões.');
    if (affiliate) await this.assertAffiliateContract(user.id, affiliate.comissaoPadraoPct.toFixed(2));
    const contest = await this.prisma.concurso.findUnique({ where: { id: dto.concursoId }, include: { config: true } });
    if (!contest) throw new NotFoundException('Concurso não encontrado.');
    if (contestCutoff(contest) <= new Date()) throw new ConflictException('O concurso já passou do cutoff.');
    const free = dto.precoLivre === true;
    const pendingNumbers = dto.numerosADefinir === true;
    // Modos de preço (total, por cota, manual) para quem não usa o valor livre do administrador, como o afiliado.
    const modal = !free && dto.modoPreco !== undefined;
    const planned = dto.dezenasPrevistas !== undefined && dto.jogosPrevistos !== undefined;
    if ((dto.dezenasPrevistas === undefined) !== (dto.jogosPrevistos === undefined)) throw new ConflictException('Informe a quantidade de números e a quantidade de jogos.');
    if (planned && !pendingNumbers) throw new ConflictException('A quantidade de números e de jogos só vale para bolão com números a definir.');
    if (pendingNumbers) {
      if (free && user.papel !== 'admin') throw new ForbiddenException('Somente o administrador cria bolão com números a definir.');
      if (!free && !modal) throw new ConflictException('Bolão com números a definir usa o valor livre da cota: informe o custo estimado do registro, o valor da cota e a taxa.');
      if (dto.precificacaoAutomatica) throw new ConflictException('Sem os números não dá para calcular o custo automático. Informe o custo estimado do registro.');
      if (!planned && (!free || !dto.custoRegistroCentavos || dto.custoRegistroCentavos <= 0)) throw new ConflictException(free ? 'Informe o custo estimado do registro dos jogos.' : 'Informe a quantidade de números e de jogos para calcular o custo estimado do registro.');
      if (dto.jogos?.length || dto.numerosApostados?.length) throw new ConflictException('Bolão com números a definir não leva jogos agora. Defina os números depois, no próprio bolão.');
    }
    if (free && user.papel !== 'admin') throw new ForbiddenException('O valor livre da cota é definido pelo administrador.');
    // No preço livre o administrador define a cota e a taxa; o teto da modalidade vale para o modelo antigo (taxa sobre o custo) e para afiliados.
    if (!free && dto.taxaAdministracaoPct > Math.min(Number(contest.config.taxaAdministracaoTetoPct), 35)) throw new ConflictException('Taxa de administração acima do teto da modalidade.');
    if (!dto.cotasIlimitadas && (dto.totalCotas === undefined || dto.totalCotas < contest.config.minCotasBolao || dto.totalCotas > contest.config.maxCotasBolao)) throw new ConflictException('Quantidade de cotas fora dos limites da modalidade.');
    if (dto.modeloOperacional === 'loterica_parceira' && !dto.lotericaParceiraId) throw new ConflictException('Bolão com lotérica parceira exige uma lotérica ativa.');
    if (dto.modeloOperacional === 'loterica_parceira') {
      const partner = await this.prisma.lotericaParceira.findFirst({ where: { id: dto.lotericaParceiraId, statusContrato: 'ativo' } });
      if (!partner) throw new NotFoundException('Lotérica parceira ativa não encontrada.');
    }
    const group = await this.prisma.grupo.findFirst({ where: { id: dto.grupoId, ...(affiliate ? { afiliadoId: affiliate.id } : {}) } });
    if (!group) throw new NotFoundException(affiliate ? 'Grupo não encontrado na sua área de afiliado.' : 'Grupo não encontrado.');
    if (affiliate && dto.totalCotas !== undefined) await this.assertWithinGroupCapacity(group.id, dto.totalCotas, contest.config.minCotasBolao);

    const quote = dto.precificacaoAutomatica && !free && !modal ? await this.quote(dto) : null;
    if (quote && dto.totalCotadoCentavos !== undefined && dto.totalCotadoCentavos !== quote.totalCents) throw new ConflictException('O preço mudou. Refaça a cotação antes de salvar.');
    // Bolão sem números: o custo do registro sai da tabela da CAIXA pela quantidade de números e de jogos.
    const plannedCost = pendingNumbers && planned ? await this.planCost(contest.modalidade, dto.dezenasPrevistas!, dto.jogosPrevistos!) : null;
    // Preço livre: custo do registro (tabela da CAIXA ou valor informado) é só referência; a cota é a do administrador e a sobra é a taxa de serviço.
    let costWarning: string | null = null;
    type CustomPricing = ReturnType<typeof splitPoolByQuota> & { modo?: 'livre'; modoPreco?: string; precoPct?: number; modalidade: string; jogos?: Array<Record<string, unknown>> };
    let freePricing: CustomPricing | null = null;
    let freeGames: Array<{ ordem: number; numeros: number[]; quantidadeDezenas: number; custo: number }> | null = null;
    if (free || modal) {
      if (!dto.totalCotas) throw new ConflictException(free ? 'O preço livre exige um total finito de cotas.' : 'Informe o total de cotas.');
      let costCents: number;
      if (plannedCost) {
        costCents = plannedCost.custoTotalCentavos;
      } else if (dto.precificacaoAutomatica) {
        if (!this.pricing) throw new NotFoundException('Precificador indisponível.');
        const priced = await this.pricing.priceGames(contest.modalidade, (dto.jogos?.length ? dto.jogos : [{ numeros: dto.numerosApostados }]).map((game) => ({ ...('selecao' in game ? (game as { selecao?: object }).selecao : {}), numeros: game.numeros })));
        costCents = priced.custoTotalCentavos;
        freeGames = priced.jogos.map((game) => ({ ordem: game.ordem, numeros: game.numeros, quantidadeDezenas: game.quantidadeDezenas, custo: game.custoCentavos / 100 }));
      } else if (modal) {
        throw new ConflictException('Informe os jogos ou a quantidade de números e de jogos para calcular o custo do registro.');
      } else {
        const typed = pendingNumbers ? [] : this.normalizeGames(dto.jogos, dto.numerosApostados);
        costCents = dto.custoRegistroCentavos ?? Math.round(typed.reduce((sum, game) => sum + (game.custo ?? 0), 0) * 100);
        costWarning = await this.officialCostWarning(contest.modalidade, dto, costCents, pendingNumbers);
      }
      let split: ReturnType<typeof splitPoolByQuota>;
      try {
        const quotaCents = Math.round(dto.valorCota * 100);
        const bps = Math.round((dto.modoPreco === 'total' || dto.modoPreco === 'por_cota' ? (dto.precoPct ?? dto.taxaAdministracaoPct) : 0) * 100);
        if (modal) {
          if (dto.modoPreco === 'total') split = splitPoolByTotalPct(costCents, dto.totalCotas, bps);
          else if (dto.modoPreco === 'por_cota') split = splitPoolByQuota(costCents, dto.totalCotas, perQuotaPctQuota(costCents, dto.totalCotas, bps));
          else {
            split = splitPoolByQuota(costCents, dto.totalCotas, quotaCents);
            // Cota digitada pelo afiliado: não pode passar do que o teto de taxa da modalidade permitiria sobre o total do registro.
            const cap = Math.min(Number(contest.config.taxaAdministracaoTetoPct), 35);
            if (user.papel !== 'admin' && quotaCents > totalPctQuota(costCents, dto.totalCotas, Math.round(cap * 100))) throw new ConflictException(`Taxa de administração acima do teto da modalidade: a cota de R$ ${(quotaCents / 100).toFixed(2).replace('.', ',')} passa de ${String(cap).replace('.', ',')}% sobre o registro.`);
          }
        } else {
          split = dto.taxaPorCotaCentavos !== undefined ? splitPoolByFee(costCents, dto.totalCotas, quotaCents, dto.taxaPorCotaCentavos) : splitPoolByQuota(costCents, dto.totalCotas, quotaCents);
          // O valor digitado na tela precisa bater com o que o servidor calcula pelo modo escolhido.
          if (dto.modoPreco === 'total' || dto.modoPreco === 'por_cota') {
            if (dto.precoPct === undefined) throw new ConflictException('Informe a porcentagem do modo de preço escolhido.');
            const expected = dto.modoPreco === 'total' ? totalPctQuota(costCents, dto.totalCotas, bps) : perQuotaPctQuota(costCents, dto.totalCotas, bps);
            if (expected !== quotaCents) throw new ConflictException(`O valor da cota mudou: pelo modo escolhido ela fica em R$ ${(expected / 100).toFixed(2).replace('.', ',')}. Confira os valores e salve de novo.`);
          }
        }
      } catch (error) { if (error instanceof ConflictException) throw error; throw new ConflictException(error instanceof Error ? error.message : 'Preço inválido.'); }
      if (dto.totalCotadoCentavos !== undefined && dto.totalCotadoCentavos !== split.totalCents) throw new ConflictException('O preço mudou. Confira os valores e salve de novo.');
      freePricing = {
        ...(free ? { modo: 'livre' as const } : {}),
        ...(dto.modoPreco ? { modoPreco: dto.modoPreco, ...(dto.modoPreco !== 'manual' ? { precoPct: dto.precoPct ?? dto.taxaAdministracaoPct } : {}) } : {}),
        modalidade: contest.modalidade,
        ...(pendingNumbers ? { numerosADefinir: true } : {}),
        ...(plannedCost ? { dezenasPrevistas: plannedCost.dezenas, jogosPrevistos: plannedCost.jogos, custoPorJogoCentavos: plannedCost.custoPorJogoCentavos } : {}),
        ...(freeGames ? { jogos: freeGames as unknown as Array<Record<string, unknown>> } : {}),
        ...split,
      } as CustomPricing;
      if (freeGames && !['megasena', 'lotofacil', 'quina', 'duplasena', 'lotomania'].includes(contest.modalidade)) throw new ConflictException('Matriz disponível para consulta; habilitação desta modalidade depende da apuração dos prognósticos adicionais.');
      if (freeGames && dto.modeloOperacional === 'loterica_parceira' && new Set(freeGames.map((game) => game.quantidadeDezenas)).size > 1) throw new ConflictException('Recibo de bolão Caixa exige jogos com a mesma quantidade de números. Separe os recibos.');
    }
    // Supplemental results are not yet supported by the settlement engine; never silently sell incomplete bets.
    if (quote && !['megasena', 'lotofacil', 'quina', 'duplasena', 'lotomania'].includes(contest.modalidade)) throw new ConflictException('Matriz disponível para consulta; habilitação desta modalidade depende da apuração dos prognósticos adicionais.');
    if (quote && dto.modeloOperacional === 'loterica_parceira' && new Set(quote.jogos.map(g => g.quantidadeDezenas)).size > 1) throw new ConflictException('Recibo de bolão Caixa exige jogos com a mesma quantidade de números. Separe os recibos.');
    const games = pendingNumbers ? [] : quote?.jogos ?? freeGames ?? this.normalizeGames(dto.jogos, dto.numerosApostados);
    if (dto.vendaAntecipada && user.papel !== 'admin') throw new ForbiddenException('Somente o administrador pode abrir pré-venda.');
    const rules = parseSalesRules(dto, { cutoffAt: contestCutoff(contest), totalCotas: dto.cotasIlimitadas ? null : dto.totalCotas ?? null });
    // Nível do afiliado (Bronze, Prata, Ouro, Diamante) ou limite manual autorizado: máximo de cotas e valor máximo da cota.
    if (affiliate) await assertAffiliatePoolLimits(this.prisma, affiliate.id, { totalCotas: dto.cotasIlimitadas ? null : dto.totalCotas ?? null, valorCota: freePricing ? freePricing.quotaCents / 100 : quote ? quote.quotaCents / 100 : dto.valorCota });
    const pool = await this.prisma.$transaction(async (tx) => {
      const created = await tx.bolao.create({
        data: {
          // O registro da lotérica não é pré-requisito: o bolão pode abrir a venda antes e o comprovante é anexado depois, no próprio bolão.
          comprovanteAntesVenda: false,
          vendaAntecipada: dto.vendaAntecipada === true || pendingNumbers,
          ...rules,
          concursoId: dto.concursoId,
          grupoId: dto.grupoId,
          criadoPor: user.id,
          tipoOrganizador: affiliate ? 'afiliado' : 'admin',
          numerosApostados: games[0]?.numeros ?? [],
          totalCotas: dto.cotasIlimitadas ? null : dto.totalCotas,
          cotasIlimitadas: dto.cotasIlimitadas === true,
          valorCota: new Prisma.Decimal(freePricing ? freePricing.quotaCents / 100 : quote ? quote.quotaCents / 100 : dto.valorCota),
          ...(freePricing ? { precificacao: freePricing as unknown as Prisma.InputJsonValue } : quote ? { precificacao: quote as unknown as Prisma.InputJsonValue } : {}),
          status: StatusBolao.rascunho,
          // Preço livre: a taxa guardada é a parte da cota que fica como serviço (a divisão real está no orçamento gravado).
          taxaAdministracaoPct: new Prisma.Decimal(freePricing ? Math.round(freePricing.feePerShare / freePricing.quotaCents * 10000) / 100 : dto.taxaAdministracaoPct),
          modeloOperacional: dto.modeloOperacional,
          lotericaParceiraId: dto.lotericaParceiraId,
          ...(dto.premioMinimoLiberacao !== undefined ? { premioMinimoLiberacao: new Prisma.Decimal(dto.premioMinimoLiberacao) } : {}),
        },
      });
      if (games.length) await tx.jogoBolao.createMany({ data: games.map((game) => ({ bolaoId: created.id, ordem: game.ordem, numeros: game.numeros, quantidadeDezenas: game.quantidadeDezenas, custo: new Prisma.Decimal(game.custo ?? 0), ...this.selectionData(dto.jogos, game.ordem), status: 'ativo' })) });
      if (dto.descricao !== undefined) await tx.grupo.update({ where: { id: dto.grupoId }, data: { descricao: dto.descricao } });
      if (costWarning) await this.audit.record(tx, { entidade: 'bolao', entidadeId: created.id, evento: 'bolao.custo_diferente_da_tabela', atorId: user.id, payloadDepois: { aviso: costWarning } as unknown as Prisma.InputJsonValue });
      await this.audit.record(tx, { entidade: 'bolao', entidadeId: created.id, evento: 'bolao.criado', atorId: user.id, payloadDepois: { ...created, jogos: games } as unknown as Prisma.InputJsonValue });
      return created;
    });
    return costWarning ? { ...(await this.getPublicById(pool.id)), avisos: [costWarning] } : this.getPublicById(pool.id);
  }

  async update(id: string, dto: UpdatePoolDto, user: AuthUser) {
    const pool = await this.prisma.bolao.findUnique({ where: { id }, include: { cotas: true, jogos: { orderBy: { ordem: 'asc' } }, concurso: { include: { config: true } } } });
    if (!pool) throw new NotFoundException('Bolão não encontrado.');
    await this.assertCanManagePool(pool, user);
    const editableStatuses: StatusBolao[] = [StatusBolao.rascunho, StatusBolao.aberto];
    if (!editableStatuses.includes(pool.status)) throw new ConflictException('Bolão não pode mais ser editado neste estado.');
    const hasPaid = pool.cotas.some((share) => ([StatusCota.reservada, StatusCota.paga, StatusCota.registrada, StatusCota.apurada, StatusCota.premiada] as StatusCota[]).includes(share.status));
    const sensitiveChanged = dto.premioMinimoLiberacao !== undefined || dto.numerosApostados !== undefined || dto.jogos !== undefined || dto.totalCotas !== undefined || dto.cotasIlimitadas !== undefined || dto.valorCota !== undefined || dto.taxaAdministracaoPct !== undefined;
    if (pool.precificacao && sensitiveChanged) throw new ConflictException('Bolão precificado possui orçamento imutável. Crie outro bolão para recalcular.');
    if (dto.taxaAdministracaoPct !== undefined && dto.taxaAdministracaoPct > Number(pool.concurso.config.taxaAdministracaoTetoPct)) throw new ConflictException('Taxa acima do teto da modalidade.');
    if (hasPaid && sensitiveChanged) throw new ConflictException('Campos sensíveis não podem ser alterados após confirmação de pagamento.');
    const nextUnlimited = dto.cotasIlimitadas ?? pool.cotasIlimitadas;
    const nextTotal = nextUnlimited ? null : (dto.totalCotas ?? pool.totalCotas);
    if (!nextUnlimited && (nextTotal === null || nextTotal === undefined || nextTotal < pool.concurso.config.minCotasBolao || nextTotal > pool.concurso.config.maxCotasBolao)) throw new ConflictException('Quantidade de cotas fora dos limites da modalidade.');
    if (!nextUnlimited && nextTotal !== null && nextTotal !== undefined && nextTotal < pool.cotasVendidas) throw new ConflictException('Total de cotas não pode ficar abaixo das cotas já vendidas.');
    if (user.papel === 'afiliado' && dto.totalCotas !== undefined && nextTotal) await this.assertWithinGroupCapacity(pool.grupoId, nextTotal, pool.concurso.config.minCotasBolao);
    if (user.papel === 'afiliado' && (dto.totalCotas !== undefined || dto.valorCota !== undefined)) {
      const affiliate = await this.prisma.afiliado.findUnique({ where: { usuarioId: user.id }, select: { id: true } });
      if (affiliate) await assertAffiliatePoolLimits(this.prisma, affiliate.id, { totalCotas: dto.totalCotas !== undefined ? nextTotal : null, valorCota: dto.valorCota ?? null });
    }

    if (dto.vendaAntecipada !== undefined && dto.vendaAntecipada !== pool.vendaAntecipada) {
      if (user.papel !== 'admin') throw new ForbiddenException('Somente o administrador pode ligar ou desligar a pré-venda.');
      if (hasPaid) throw new ConflictException('A pré-venda não pode mudar depois que houver reservas ou compras.');
    }
    const rules = parseSalesRules(dto, { cutoffAt: contestCutoff(pool.concurso), totalCotas: nextTotal ?? null, current: pool });
    const games = dto.jogos !== undefined || dto.numerosApostados !== undefined ? this.normalizeGames(dto.jogos, dto.numerosApostados ?? pool.numerosApostados) : null;
    const before = pool as unknown as Prisma.InputJsonValue;
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM boloes WHERE id = ${id}::uuid FOR UPDATE`;
      const current = await tx.bolao.findUniqueOrThrow({ where: { id }, include: { concurso: true } });
      if (!editableStatuses.includes(current.status) || contestCutoff(current.concurso) <= new Date()) throw new ConflictException('Bolão fechado para alterações.');
      if (sensitiveChanged && await tx.anexo.count({ where: { bolaoId: id, removidoEm: null, tipo: { in: ['comprovante_aposta', 'jogos_registrados'] } } })) throw new ConflictException('Este lote já possui comprovante de aposta. Crie um novo lote para outros jogos ou valores.');
      if (sensitiveChanged && await tx.cota.count({ where: { bolaoId: id, status: { notIn: [StatusCota.cancelada, StatusCota.estornada] } } })) throw new ConflictException('Há reservas ou compras; valores e jogos estão bloqueados.');
      const updated = await tx.bolao.update({ where: { id }, data: {
        ...(dto.numerosApostados !== undefined || games ? { numerosApostados: games![0]!.numeros } : {}),
        ...(dto.totalCotas !== undefined || dto.cotasIlimitadas !== undefined ? { totalCotas: nextTotal, cotasIlimitadas: nextUnlimited } : {}),
        ...(dto.valorCota !== undefined ? { valorCota: new Prisma.Decimal(dto.valorCota) } : {}),
        ...(dto.taxaAdministracaoPct !== undefined ? { taxaAdministracaoPct: new Prisma.Decimal(dto.taxaAdministracaoPct) } : {}),
        ...(dto.premioMinimoLiberacao !== undefined ? { premioMinimoLiberacao: dto.premioMinimoLiberacao === null ? null : new Prisma.Decimal(dto.premioMinimoLiberacao), liberadoEm: null } : {}),
        ...rules,
        ...(dto.vendaAntecipada !== undefined ? { vendaAntecipada: dto.vendaAntecipada } : {}),
        editadoPor: user.id,
        editadoEm: new Date(),
      } });
      if (games) {
        await tx.jogoBolao.deleteMany({ where: { bolaoId: id } });
        await tx.jogoBolao.createMany({ data: games.map((game) => ({ bolaoId: id, ordem: game.ordem, numeros: game.numeros, quantidadeDezenas: game.quantidadeDezenas, custo: new Prisma.Decimal(game.custo ?? 0), ...this.selectionData(dto.jogos, game.ordem), status: 'ativo' })) });
      }
      if (dto.descricao !== undefined) await tx.grupo.update({ where: { id: pool.grupoId }, data: { descricao: dto.descricao } });
      await this.audit.record(tx, { entidade: 'bolao', entidadeId: id, evento: 'bolao.editado', atorId: user.id, payloadAntes: before, payloadDepois: { ...updated, jogos: games ?? pool.jogos } as unknown as Prisma.InputJsonValue });
    });
    return this.getPublicById(id);
  }

  async publish(id: string, user: AuthUser) {
    const pool = await this.prisma.bolao.findUnique({ where: { id }, include: { concurso: true } });
    if (!pool) throw new NotFoundException('Bolão não encontrado.');
    await this.assertCanManagePool(pool, user);
    if (pool.status !== StatusBolao.rascunho) throw new ConflictException('Somente bolões em rascunho podem ser publicados.');
    if (contestCutoff(pool.concurso) <= new Date()) throw new ConflictException('O concurso já passou do cutoff.');
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM boloes WHERE id = ${id}::uuid FOR UPDATE`;
      const current = await tx.bolao.findUniqueOrThrow({ where: { id }, include: { concurso: { include: { resultado: true } } } });
      if (current.status !== 'rascunho' || current.concurso.status !== 'aberto' || current.concurso.resultado || contestCutoff(current.concurso) <= new Date()) throw new ConflictException('Bolão ou concurso indisponível para publicação.');
      if (current.comprovanteAntesVenda && !await hasSaleProof(tx, id)) throw new ConflictException('Envie o comprovante oficial visível aos participantes antes de publicar.');
      // Bolão de afiliado: o afiliado só PEDE a publicação; quem abre a venda é o admin.
      if (user.papel === 'afiliado') {
        const requested = await tx.bolao.update({ where: { id }, data: { aprovacaoSolicitadaEm: new Date(), editadoPor: user.id, editadoEm: new Date() } });
        await this.audit.record(tx, { entidade: 'bolao', entidadeId: id, evento: 'bolao.aprovacao_solicitada', atorId: user.id, payloadDepois: { aprovacaoSolicitadaEm: requested.aprovacaoSolicitadaEm } });
        const admins = await tx.usuario.findMany({ where: { papel: 'admin', desativadoEm: null }, select: { id: true } });
        if (admins.length) await tx.notificacao.createMany({ data: admins.map((admin) => ({ usuarioId: admin.id, canal: 'push', tipo: 'bolao.aprovacao_solicitada', payload: { titulo: 'Bolão aguardando aprovação', mensagem: 'Um afiliado pediu para abrir a venda de um bolão. Analise e libere.', link: '/admin?view=boloes' } })) });
        return { ...requested, aguardandoAprovacao: true };
      }
      const result = await tx.bolao.update({ where: { id }, data: { status: StatusBolao.aberto, editadoPor: user.id, editadoEm: new Date(), ...(current.tipoOrganizador === 'afiliado' ? { aprovadoEm: new Date(), aprovadoPor: user.id } : {}) } });
      await this.audit.record(tx, { entidade: 'bolao', entidadeId: id, evento: current.tipoOrganizador === 'afiliado' ? 'bolao.aprovado_e_publicado' : 'bolao.publicado', atorId: user.id, payloadDepois: result as unknown as Prisma.InputJsonValue });
      if (current.tipoOrganizador === 'afiliado' && current.criadoPor && current.criadoPor !== user.id) await tx.notificacao.create({ data: { usuarioId: current.criadoPor, canal: 'push', tipo: 'bolao.aprovado', payload: { titulo: 'Seu bolão foi aprovado', mensagem: 'A venda já está aberta. Copie o link de venda e envie aos seus cotistas.', link: '/afiliado' } } });
      return { ...result, aguardandoAprovacao: false };
    });
    if (updated.aguardandoAprovacao) return { id: updated.id, status: updated.status, aguardandoAprovacao: true };
    // "Avise-me quando abrir bolão": só bolão oficial recém-publicado; qualquer falha aqui é ignorada.
    void this.notifyNewPool(id, pool.concurso, user.id);
    return { id: updated.id, status: updated.status };
  }

  private async notifyNewPool(id: string, concurso: { modalidade: string; numeroConcurso: number }, actorId: string): Promise<void> {
    try {
      const row = await this.prisma.bolao.findUnique({ where: { id }, select: { valorCota: true, grupo: { select: { tipo: true } } } });
      if (!row?.grupo) return;
      const config = await this.prisma.configLoteria.findUnique({ where: { modalidade: concurso.modalidade }, select: { nomeExibicao: true } });
      await notifyModalityWatchers(this.prisma, { id, modalidade: concurso.modalidade, nomeModalidade: config?.nomeExibicao ?? concurso.modalidade, numeroConcurso: concurso.numeroConcurso, valorCota: row.valorCota, grupoTipo: row.grupo.tipo, criadoPor: actorId });
    } catch { /* aviso é extra: nunca atrapalha a publicação */ }
  }

  /** Libera manualmente as cotas de um bolão condicional (decisão do administrador). */
  async release(id: string, user: AuthUser) {
    const pool = await this.prisma.bolao.findUnique({ where: { id }, include: { concurso: true } });
    if (!pool) throw new NotFoundException('Bolão não encontrado.');
    if (pool.premioMinimoLiberacao === null) throw new ConflictException('Este bolão não é condicional: suas cotas já são vendidas normalmente.');
    if (pool.liberadoEm) throw new ConflictException('As cotas deste bolão já foram liberadas.');
    const released = await this.prisma.$transaction(async (tx) => {
      const result = await tx.bolao.update({ where: { id }, data: { liberadoEm: new Date(), editadoPor: user.id, editadoEm: new Date() } });
      await this.audit.record(tx, { entidade: 'bolao', entidadeId: id, evento: 'bolao.liberado_manualmente', atorId: user.id, payloadDepois: { gatilho: Number(pool.premioMinimoLiberacao), premioAtual: pool.concurso.valorEstimadoPremio === null ? null : Number(pool.concurso.valorEstimadoPremio) } });
      return result;
    });
    await this.notifications?.notifyPoolReleased(id);
    return { id: released.id, liberadoEm: released.liberadoEm };
  }

  /**
   * Intervenção da BL: oferece as cotas que sobraram de um bolão de afiliado num grupo oficial.
   * As próximas vendas são da BL (sem comissão de afiliado) e quem comprar entra nesse grupo. O que já foi vendido não muda.
   */
  async offerToBl(id: string, grupoId: string, user: AuthUser) {
    const pool = await this.prisma.bolao.findUnique({ where: { id }, include: { concurso: true, grupo: { select: { nome: true } } } });
    if (!pool) throw new NotFoundException('Bolão não encontrado.');
    if (pool.tipoOrganizador !== 'afiliado') throw new ConflictException('Este bolão já é da BL. A oferta em grupo oficial vale para bolões de afiliados.');
    if (pool.status !== StatusBolao.aberto) throw new ConflictException('Só dá para oferecer cotas de bolão aberto para venda.');
    if (contestCutoff(pool.concurso) <= new Date() || pool.concurso.status !== 'aberto') throw new ConflictException('O prazo de compra deste concurso já encerrou.');
    if (!pool.cotasIlimitadas && (pool.totalCotas ?? 0) - pool.cotasVendidas <= 0) throw new ConflictException('Este bolão não tem cotas livres.');
    const group = await this.prisma.grupo.findUnique({ where: { id: grupoId }, select: { id: true, nome: true, tipo: true } });
    if (!group) throw new NotFoundException('Grupo não encontrado.');
    if (group.tipo !== 'oficial') throw new ConflictException('Escolha um grupo oficial da BL.');
    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.bolao.update({ where: { id }, data: { ofertaBlGrupoId: group.id, ofertaBlEm: new Date(), ofertaBlPor: user.id, editadoPor: user.id, editadoEm: new Date() } });
      await this.audit.record(tx, { entidade: 'bolao', entidadeId: id, evento: 'bolao.oferta_bl', atorId: user.id, payloadAntes: { ofertaBlGrupoId: pool.ofertaBlGrupoId } as unknown as Prisma.InputJsonValue, payloadDepois: { ofertaBlGrupoId: group.id, grupo: group.nome, cotasLivres: pool.cotasIlimitadas ? null : (pool.totalCotas ?? 0) - pool.cotasVendidas } as unknown as Prisma.InputJsonValue });
      if (pool.criadoPor !== user.id) await tx.notificacao.create({ data: { usuarioId: pool.criadoPor, canal: 'push', tipo: 'bolao.oferta_bl', payload: { titulo: 'A BL assumiu as cotas que sobraram', mensagem: 'As cotas livres do seu bolão passaram a ser vendidas também nos grupos da BL. O que você já vendeu continua com você.', link: '/afiliado' } } });
      return result;
    });
    return { id: updated.id, ofertaBlGrupoId: updated.ofertaBlGrupoId, ofertaBlEm: updated.ofertaBlEm };
  }

  /** Devolve as cotas livres ao grupo do afiliado. */
  async withdrawBlOffer(id: string, user: AuthUser) {
    const pool = await this.prisma.bolao.findUnique({ where: { id } });
    if (!pool) throw new NotFoundException('Bolão não encontrado.');
    if (!pool.ofertaBlGrupoId) throw new ConflictException('Este bolão não está oferecido em grupo da BL.');
    await this.prisma.$transaction(async (tx) => {
      await tx.bolao.update({ where: { id }, data: { ofertaBlGrupoId: null, ofertaBlEm: null, ofertaBlPor: null, editadoPor: user.id, editadoEm: new Date() } });
      await this.audit.record(tx, { entidade: 'bolao', entidadeId: id, evento: 'bolao.oferta_bl_retirada', atorId: user.id, payloadAntes: { ofertaBlGrupoId: pool.ofertaBlGrupoId } as unknown as Prisma.InputJsonValue });
    });
    return { id, ofertaBlGrupoId: null };
  }

  async close(id: string, user: AuthUser) {
    const pool = await this.prisma.bolao.findUnique({ where: { id } });
    if (!pool) throw new NotFoundException('Bolão não encontrado.');
    await this.assertCanManagePool(pool, user);
    if (pool.status !== StatusBolao.aberto) throw new ConflictException('Somente bolões abertos podem ser fechados.');
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM boloes WHERE id = ${id}::uuid FOR UPDATE`;
      const current = await tx.bolao.findUniqueOrThrow({ where: { id } });
      if (current.status !== 'aberto') throw new ConflictException('Bolão já não está aberto.');
      const result = await tx.bolao.update({ where: { id }, data: { status: StatusBolao.fechado, editadoPor: user.id, editadoEm: new Date() } });
      await this.audit.record(tx, { entidade: 'bolao', entidadeId: id, evento: 'bolao.fechado', atorId: user.id, payloadDepois: result as unknown as Prisma.InputJsonValue });
      return result;
    });
    return { id: updated.id, status: updated.status };
  }

  async reopen(id: string, user: AuthUser) {
    if (user.papel !== 'admin') throw new ForbiddenException('Somente administradores podem reabrir a venda.');
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM boloes WHERE id = ${id}::uuid FOR UPDATE`;
      const current = await tx.bolao.findUnique({ where: { id }, include: { concurso: { include: { resultado: { select: { id: true } } } } } });
      if (!current) throw new NotFoundException('Bolão não encontrado.');
      if (current.status !== StatusBolao.fechado) throw new ConflictException('Só dá para reabrir a venda de um bolão fechado.');
      if (current.concurso.resultado || contestCutoff(current.concurso).getTime() <= Date.now() || current.concurso.status !== 'aberto') throw new ConflictException('O concurso deste bolão já passou do horário limite. Para vender de novo, use "Trocar concurso" ou transfira os cotistas para outro bolão.');
      const result = await tx.bolao.update({ where: { id }, data: { status: StatusBolao.aberto, editadoPor: user.id, editadoEm: new Date() } });
      await this.audit.record(tx, { entidade: 'bolao', entidadeId: id, evento: 'bolao.reaberto', atorId: user.id, payloadAntes: { status: current.status }, payloadDepois: { status: result.status } });
      return result;
    });
    return { id: updated.id, status: updated.status };
  }

  async duplicate(id: string, user: AuthUser) {
    const pool = await this.prisma.bolao.findUnique({ where: { id }, include: { concurso: { include: { resultado: true } }, jogos: { orderBy: { ordem: 'asc' } } } });
    if (!pool) throw new NotFoundException('Bolão não encontrado.');
    await this.assertCanManagePool(pool, user);
    if (pool.cotasIlimitadas) throw new ConflictException('Este bolão legado possui cotas ilimitadas. Crie um novo lote com quantidade finita.');
    if (contestCutoff(pool.concurso) <= new Date() || pool.concurso.status !== 'aberto' || pool.concurso.resultado) throw new ConflictException('O concurso encerrou. Crie um bolão para o próximo concurso.');
    if (user.papel === 'afiliado') {
      const affiliate = await this.prisma.afiliado.findUnique({ where: { usuarioId: user.id }, select: { id: true } });
      if (affiliate) await assertAffiliatePoolLimits(this.prisma, affiliate.id, { totalCotas: pool.totalCotas, valorCota: Number(pool.valorCota) });
    }
    const created = await this.prisma.$transaction(async (tx) => {
      const copy = await tx.bolao.create({ data: { comprovanteAntesVenda: pool.comprovanteAntesVenda, vendaAntecipada: pool.vendaAntecipada, vendaInicioEm: pool.vendaInicioEm, vendaFimEm: pool.vendaFimEm, maxCotasPorPessoa: pool.maxCotasPorPessoa, regrasVenda: pool.regrasVenda, concursoId: pool.concursoId, grupoId: pool.grupoId, criadoPor: user.id, tipoOrganizador: pool.tipoOrganizador, numerosApostados: pool.numerosApostados, totalCotas: pool.totalCotas, cotasIlimitadas: pool.cotasIlimitadas, valorCota: pool.valorCota, taxaAdministracaoPct: pool.taxaAdministracaoPct, modeloOperacional: pool.modeloOperacional, lotericaParceiraId: pool.lotericaParceiraId, premioMinimoLiberacao: pool.premioMinimoLiberacao, ...(pool.precificacao ? { precificacao: pool.precificacao } : {}), status: StatusBolao.rascunho } });
      if (pool.jogos.length) await tx.jogoBolao.createMany({ data: pool.jogos.map((game) => ({ bolaoId: copy.id, ordem: game.ordem, numeros: game.numeros, quantidadeDezenas: game.quantidadeDezenas, custo: game.custo, ...(game.selecao ? { selecao: game.selecao as Prisma.InputJsonValue } : {}), status: 'ativo' })) });
      await this.audit.record(tx, { entidade: 'bolao', entidadeId: copy.id, evento: 'bolao.duplicado', atorId: user.id, payloadDepois: { origemId: id, copiaId: copy.id } });
      return copy;
    });
    return this.getPublicById(created.id);
  }

  /**
   * Bolão de data festiva criado sem números: o administrador informa os jogos depois, com a venda já aberta.
   * Só vale enquanto os números ainda não existem e o concurso ainda não fechou. Quem já comprou é avisado.
   */
  async defineNumbers(id: string, dto: DefinePoolNumbersDto, user: AuthUser) {
    if (!['admin', 'afiliado'].includes(user.papel)) throw new ForbiddenException('Somente administradores e afiliados definem os números.');
    const pool = await this.prisma.bolao.findUnique({ where: { id }, include: { concurso: { include: { resultado: true } }, jogos: true } });
    if (!pool) throw new NotFoundException('Bolão não encontrado.');
    await this.assertCanManagePool(pool, user);
    if (pool.jogos.length > 0 || pool.numerosApostados.length > 0) throw new ConflictException('Os números deste bolão já foram definidos e não mudam depois de abertos à venda.');
    if (!(['rascunho', 'aberto', 'fechado'] as StatusBolao[]).includes(pool.status)) throw new ConflictException('Bolão não aceita mais a definição de números neste estado.');
    if (contestCutoff(pool.concurso) <= new Date() || pool.concurso.resultado) throw new ConflictException('O concurso já fechou; não dá mais para definir os números.');
    const games = this.normalizeGames(dto.jogos, []);
    const rule = getLotteryRule(pool.concurso.modalidade);
    if (rule) for (const game of games) { const check = validateGame(rule, game.numeros); if (!check.ok) throw new ConflictException(`Jogo ${game.ordem}: ${check.errors.join(' ')}`); }
    let pricedTotal: number | null = null;
    let costs = games.map(() => 0);
    if (this.pricing) {
      const priced = await this.pricing.priceGames(pool.concurso.modalidade, games.map((game) => ({ numeros: game.numeros })));
      costs = priced.jogos.map((game) => game.custoCentavos / 100);
      pricedTotal = priced.custoTotalCentavos;
    }
    const snapshot = (pool.precificacao ?? {}) as Record<string, unknown>;
    const declared = typeof snapshot.costCents === 'number' ? snapshot.costCents : null;
    // Bolão criado só com a quantidade de números e de jogos: os jogos informados precisam caber no que foi previsto.
    const plannedGames = typeof snapshot.jogosPrevistos === 'number' ? snapshot.jogosPrevistos : null;
    const plannedDezenas = typeof snapshot.dezenasPrevistas === 'number' ? snapshot.dezenasPrevistas : null;
    if (user.papel === 'afiliado' && pricedTotal !== null && declared !== null && pricedTotal > declared) throw new ConflictException(`O registro destes jogos custa R$ ${(pricedTotal / 100).toFixed(2).replace('.', ',')}, acima dos R$ ${(declared / 100).toFixed(2).replace('.', ',')} previstos na cota. Use jogos com a quantidade de números prevista.`);
    if (user.papel === 'afiliado' && plannedGames !== null && games.length !== plannedGames) throw new ConflictException(`Este bolão foi criado para ${plannedGames} ${plannedGames === 1 ? 'jogo' : 'jogos'}${plannedDezenas ? ` de ${plannedDezenas} números` : ''}. Informe exatamente essa quantidade.`);
    const planNote = plannedGames !== null && games.length !== plannedGames ? `Foram previstos ${plannedGames} ${plannedGames === 1 ? 'jogo' : 'jogos'}${plannedDezenas ? ` de ${plannedDezenas} números` : ''} e você informou ${games.length}.` : null;
    const costNote = pricedTotal !== null && declared !== null && pricedTotal > declared ? `O registro destes jogos custa R$ ${(pricedTotal / 100).toFixed(2).replace('.', ',')}, acima dos R$ ${(declared / 100).toFixed(2).replace('.', ',')} previstos na cota. Confira se a sobra da cota cobre a diferença.` : null;
    const aviso = [costNote, planNote].filter(Boolean).join(' ') || null;
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM boloes WHERE id = ${id}::uuid FOR UPDATE`;
      const current = await tx.bolao.findUniqueOrThrow({ where: { id }, include: { concurso: true } });
      if (current.numerosApostados.length > 0 || await tx.jogoBolao.count({ where: { bolaoId: id } })) throw new ConflictException('Os números já foram definidos.');
      if (contestCutoff(current.concurso) <= new Date()) throw new ConflictException('O concurso já fechou; não dá mais para definir os números.');
      await tx.jogoBolao.createMany({ data: games.map((game, index) => ({ bolaoId: id, ordem: game.ordem, numeros: game.numeros, quantidadeDezenas: game.quantidadeDezenas, custo: new Prisma.Decimal(costs[index] ?? 0), ...this.selectionData(dto.jogos, game.ordem), status: 'ativo' })) });
      await tx.bolao.update({ where: { id }, data: { numerosApostados: games[0]!.numeros, editadoPor: user.id, editadoEm: new Date() } });
      await this.audit.record(tx, { entidade: 'bolao', entidadeId: id, evento: 'bolao.numeros_definidos', atorId: user.id, payloadDepois: { jogos: games.map((game) => game.numeros), custoRegistroCentavos: pricedTotal } as unknown as Prisma.InputJsonValue });
      const buyers = await tx.cota.findMany({ where: { bolaoId: id, status: { in: [StatusCota.paga, StatusCota.registrada] } }, select: { compradorId: true }, distinct: ['compradorId'] });
      if (buyers.length) await tx.notificacao.createMany({ data: buyers.map((buyer) => ({ usuarioId: buyer.compradorId, canal: 'push', tipo: 'bolao.numeros_definidos', payload: { titulo: 'Os números do bolão foram definidos', mensagem: 'Já dá para ver os jogos do seu bolão na página dele.', link: `/boloes/${id}` } })) });
      // Bolão já enviado para a lotérica: ela é avisada de que os números chegaram.
      if (pool.lotericaParceiraId && pool.lotericaEnviadoEm) {
        const partner = await tx.lotericaParceira.findUnique({ where: { id: pool.lotericaParceiraId }, select: { usuarioOperacionalId: true, statusContrato: true } });
        if (partner?.usuarioOperacionalId && partner.statusContrato === 'ativo') await tx.notificacao.create({ data: { usuarioId: partner.usuarioOperacionalId, canal: 'push', tipo: 'loterica.numeros_definidos', payload: { titulo: 'Números prontos para registrar', mensagem: 'A equipe do BL definiu os números de um bolão que está com você. Já dá para registrar.', link: '/loterica' } } });
      }
    });
    return { ...(await this.getPublicById(id)), aviso };
  }

  /**
   * Passa um bolão sem venda real para outro concurso aberto da mesma modalidade (ex.: bolão de teste cujo sorteio já passou).
   * Recusa quando houve pagamento, cota ativa ou registro na lotérica. Volta para rascunho se estava fechado.
   */
  async moveToContest(id: string, contestId: string, user: AuthUser) {
    if (user.papel !== 'admin') throw new ForbiddenException('Somente administradores trocam o concurso.');
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM boloes WHERE id = ${id}::uuid FOR UPDATE`;
      const { pool, report } = await this.loadDeletionData(tx, id);
      if (!(['rascunho', 'aberto', 'fechado'] as StatusBolao[]).includes(pool.status)) throw new ConflictException('Este bolão não pode mais mudar de concurso.');
      if (!report.podeExcluir || report.resumo.registrado) throw new ConflictException(`Não dá para trocar o concurso: ${report.bloqueios.length ? report.bloqueios.join('; ') : 'o bolão já foi registrado na lotérica'}. Duplique o bolão para o novo concurso.`);
      const target = await tx.concurso.findUnique({ where: { id: contestId }, include: { resultado: true } });
      if (!target || target.modalidade !== pool.concurso.modalidade) throw new ConflictException('Escolha um concurso aberto da mesma modalidade.');
      if (target.id === pool.concursoId) throw new ConflictException('O bolão já está neste concurso.');
      if (target.status !== 'aberto' || target.resultado || contestCutoff(target) <= new Date()) throw new ConflictException('O concurso escolhido não está mais aberto para apostas.');
      // Cotas canceladas ou vencidas ficam no bolão (não contam como venda).
      const updated = await tx.bolao.update({ where: { id }, data: { concursoId: target.id, vendaInicioEm: null, vendaFimEm: null, ...(pool.status === 'fechado' ? { status: StatusBolao.rascunho } : {}), editadoPor: user.id, editadoEm: new Date() } });
      await this.audit.record(tx, { entidade: 'bolao', entidadeId: id, evento: 'bolao.concurso_trocado', atorId: user.id, payloadAntes: { concursoId: pool.concursoId, status: pool.status }, payloadDepois: { concursoId: target.id, status: updated.status } as unknown as Prisma.InputJsonValue });
      return { id, concursoId: target.id, status: updated.status };
    });
  }

  private async loadDeletionData(tx: Prisma.TransactionClient, id: string) {
    const pool = await tx.bolao.findUnique({ where: { id }, include: { concurso: { select: { numeroConcurso: true, modalidade: true } } } });
    if (!pool) throw new NotFoundException('Bolão não encontrado.');
    const shares = await tx.cota.findMany({ where: { bolaoId: id }, select: { id: true, status: true, expiraReservaEm: true, mandato: { select: { id: true } }, comissao: { select: { status: true } }, pagamento: { select: { id: true, status: true, notaFiscal: { select: { id: true, status: true } } } } } });
    const attachments = await tx.anexo.findMany({ where: { bolaoId: id }, select: { id: true, caminho: true } });
    const report = assessPoolDeletion({ status: pool.status, registradoEm: pool.registradoEm, comprovanteUrl: pool.comprovanteUrl, codigoBilhete: pool.codigoBilhete, anexos: attachments.length, cotas: shares.map((share) => ({ status: share.status, expiraReservaEm: share.expiraReservaEm, pagamento: share.pagamento ? { status: share.pagamento.status, notaFiscal: share.pagamento.notaFiscal } : null, comissao: share.comissao, temMandato: Boolean(share.mandato) })) });
    return { pool, shares, attachments, report };
  }

  /** Mostra ao administrador o que será apagado antes de confirmar a exclusão. */
  async previewRemoval(id: string, user: AuthUser) {
    if (user.papel !== 'admin') throw new ForbiddenException('Somente administradores podem excluir.');
    const { report } = await this.loadDeletionData(this.prisma as unknown as Prisma.TransactionClient, id);
    return { id, ...report };
  }

  /**
   * Exclusão definitiva. Só é recusada quando houve dinheiro de verdade (pagamento confirmado/estornado,
   * cota paga, nota emitida, comissão paga ou reserva ainda valendo). Bolão de teste, com reservas vencidas
   * ou anexos, é apagado por inteiro — com `forcar` quando houver algo a apagar além do próprio bolão.
   */
  async removeUnused(id: string, user: AuthUser, forcar = false) {
    if (user.papel !== 'admin') throw new ForbiddenException('Somente administradores podem excluir.');
    const removed = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM boloes WHERE id = ${id}::uuid FOR UPDATE`;
      const { pool, shares, attachments, report } = await this.loadDeletionData(tx, id);
      if (!report.podeExcluir) throw new ConflictException(`Não dá para excluir: ${report.bloqueios.join('; ')}. Houve movimento real, então o histórico fica guardado. Use "Cancelar bolão" quando as reservas e estornos estiverem resolvidos.`);
      if (report.exigeConfirmacao && !forcar) throw new ConflictException(`Confirme a exclusão: ${report.avisos.join('; ')}.`);
      const shareIds = shares.map((share) => share.id);
      const paymentIds = shares.flatMap((share) => (share.pagamento ? [share.pagamento.id] : []));
      if (paymentIds.length) await tx.notaFiscal.deleteMany({ where: { pagamentoId: { in: paymentIds } } });
      if (shareIds.length) {
        await tx.comissao.deleteMany({ where: { cotaId: { in: shareIds } } });
        await tx.mandato.deleteMany({ where: { cotaId: { in: shareIds } } });
        await tx.pagamento.deleteMany({ where: { cotaId: { in: shareIds } } });
      }
      await tx.anexo.deleteMany({ where: { bolaoId: id } });
      if (shareIds.length) await tx.cota.deleteMany({ where: { bolaoId: id } });
      await tx.comunicado.updateMany({ where: { bolaoId: id }, data: { bolaoId: null } });
      await this.audit.record(tx, { entidade: 'bolao', entidadeId: id, evento: 'bolao.excluido_sem_movimentacao', atorId: user.id, payloadAntes: { ...pool, apagado: report.resumo, avisos: report.avisos, forcado: forcar } as unknown as Prisma.InputJsonValue });
      await tx.bolao.delete({ where: { id } });
      return { id, excluido: true as const, apagado: report.resumo, arquivos: attachments.map((file) => file.caminho) };
    });
    // Arquivos saem do disco só depois que o banco confirmou a exclusão.
    if (this.storage) await Promise.all(removed.arquivos.map((key) => this.storage!.remove(key)));
    return { id: removed.id, excluido: removed.excluido, apagado: removed.apagado };
  }

  async cancel(id: string, user: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM boloes WHERE id = ${id}::uuid FOR UPDATE`;
      const pool = await tx.bolao.findUnique({ where: { id } });
      if (!pool) throw new NotFoundException('Bolão não encontrado.');
      await this.assertCanManagePool(pool, user);
      if (['registrado', 'apurado'].includes(pool.status)) throw new ConflictException('Bolão registrado não pode ser cancelado por esta operação.');
      if (await tx.cota.count({ where: { bolaoId: id, OR: [ { status: { notIn: [StatusCota.cancelada, StatusCota.estornada] } }, { pagamento: { status: { in: ['pendente', 'confirmado'] } } } ] } })) throw new ConflictException('Há reservas ou pagamentos ativos; resolva as reservas e os estornos antes de cancelar.');
      const cancelled = await tx.bolao.update({ where: { id }, data: { status: StatusBolao.cancelado } });
      await this.audit.record(tx, { entidade: 'bolao', entidadeId: id, evento: 'bolao.cancelado', atorId: user.id, payloadDepois: cancelled as unknown as Prisma.InputJsonValue });
      return { id, status: cancelled.status };
    });
  }

  /** O afiliado recusa/ajusta: admin devolve o bolão ao afiliado com um motivo. */
  async rejectApproval(id: string, reason: string, user: AuthUser) {
    const pool = await this.prisma.bolao.findUnique({ where: { id }, include: { grupo: { select: { nome: true } } } });
    if (!pool) throw new NotFoundException('Bolão não encontrado.');
    if (pool.status !== StatusBolao.rascunho || !pool.aprovacaoSolicitadaEm) throw new ConflictException('Este bolão não está aguardando aprovação.');
    await this.prisma.$transaction(async (tx) => {
      await tx.bolao.update({ where: { id }, data: { aprovacaoSolicitadaEm: null } });
      await this.audit.record(tx, { entidade: 'bolao', entidadeId: id, evento: 'bolao.aprovacao_recusada', atorId: user.id, payloadDepois: { motivo: reason } });
      await tx.notificacao.create({ data: { usuarioId: pool.criadoPor, canal: 'push', tipo: 'bolao.aprovacao_recusada', payload: { titulo: 'Bolão precisa de ajustes', mensagem: `O bolão "${pool.grupo?.nome ?? 'sem nome'}" não foi aprovado: ${reason}`, link: '/afiliado' } } });
    });
    return { id, aguardandoAprovacao: false };
  }

  /** Quantas pessoas o grupo conta (quem entrou pelo site + as que o admin autorizou). */
  async groupCapacity(groupId: string) {
    const [group, members] = await Promise.all([
      this.prisma.grupo.findUnique({ where: { id: groupId }, select: { capacidadeExtra: true } }),
      this.prisma.grupoMembro.count({ where: { grupoId: groupId } }),
    ]);
    return { membros: members, extra: group?.capacidadeExtra ?? 0, capacidade: members + (group?.capacidadeExtra ?? 0) };
  }

  /** Um bolão de afiliado não pode ter mais cotas do que o grupo tem pessoas. */
  private async assertWithinGroupCapacity(groupId: string, totalCotas: number, minCotas: number) {
    const { capacidade } = await this.groupCapacity(groupId);
    if (capacidade < minCotas) throw new ConflictException(`Seu grupo tem ${capacidade} ${capacidade === 1 ? 'pessoa' : 'pessoas'}. Para abrir um bolão são precisas pelo menos ${minCotas}. Convide mais gente para o grupo.`);
    if (totalCotas > capacidade) throw new ConflictException(`Seu grupo tem ${capacidade} ${capacidade === 1 ? 'pessoa' : 'pessoas'}, então o bolão pode ter no máximo ${capacidade} cotas.`);
  }

  async joinGroup(slug: string, user: AuthUser) {
    const group = await this.prisma.grupo.findUnique({ where: { slug }, select: { id: true, nome: true } });
    if (!group) throw new NotFoundException('Grupo não encontrado.');
    await this.prisma.grupoMembro.upsert({ where: { grupoId_usuarioId: { grupoId: group.id, usuarioId: user.id } }, create: { grupoId: group.id, usuarioId: user.id }, update: {} });
    return { grupo: group.nome, membro: true, totalMembros: await this.prisma.grupoMembro.count({ where: { grupoId: group.id } }) };
  }

  async leaveGroup(slug: string, user: AuthUser) {
    const group = await this.prisma.grupo.findUnique({ where: { slug }, select: { id: true } });
    if (!group) throw new NotFoundException('Grupo não encontrado.');
    await this.prisma.grupoMembro.deleteMany({ where: { grupoId: group.id, usuarioId: user.id } });
    return { membro: false, totalMembros: await this.prisma.grupoMembro.count({ where: { grupoId: group.id } }) };
  }

  async groupMembership(slug: string, userId?: string) {
    const group = await this.prisma.grupo.findUnique({ where: { slug }, select: { id: true } });
    if (!group) throw new NotFoundException('Grupo não encontrado.');
    const [total, mine] = await Promise.all([this.prisma.grupoMembro.count({ where: { grupoId: group.id } }), userId ? this.prisma.grupoMembro.findUnique({ where: { grupoId_usuarioId: { grupoId: group.id, usuarioId: userId } } }) : null]);
    return { totalMembros: total, membro: Boolean(mine) };
  }

  private async assertCanManagePool(pool: { criadoPor: string }, user: AuthUser): Promise<void> {
    if (user.papel === 'admin') return;
    if (user.papel !== 'afiliado' || pool.criadoPor !== user.id) throw new ForbiddenException('Você só pode operar seus próprios bolões.');
    const affiliate = await this.prisma.afiliado.findUnique({ where: { usuarioId: user.id }, select: { statusAprovacao: true, comissaoPadraoPct: true } });
    if (!affiliate || affiliate.statusAprovacao !== 'aprovado') throw new ForbiddenException('O afiliado precisa estar aprovado para operar bolões.');
    await this.assertAffiliateContract(user.id, affiliate.comissaoPadraoPct.toFixed(2));
  }

  private async assertAffiliateContract(userId: string, commission: string) {
    const doc = approvedDocument('afiliado', commission);
    const acceptance = await this.prisma.aceiteLegal.findUnique({ where: { usuarioId_tipo_hash: { usuarioId: userId, tipo: 'afiliado', hash: doc.hash } } });
    if (!acceptance) throw new ForbiddenException('Aceite o contrato vigente na área do afiliado antes de operar bolões.');
  }

  /**
   * Custo do registro digitado à mão x preço oficial dos jogos na tabela. Só avisa (o valor digitado continua valendo):
   * pode haver motivo, mas uma diferença não pode passar despercebida. Sem preço na tabela para esses jogos, não há o que conferir.
   */
  private async officialCostWarning(modalidade: string, dto: CreatePoolDto, costCents: number, pendingNumbers: boolean): Promise<string | null> {
    if (!this.pricing || pendingNumbers || !dto.jogos?.length) return null;
    try {
      const official = await this.pricing.priceGames(modalidade, dto.jogos.map((game) => ({ ...(game.selecao ?? {}), numeros: game.numeros })));
      if (official.custoTotalCentavos === costCents) return null;
      const money = (cents: number) => `R$ ${(cents / 100).toFixed(2).replace('.', ',')}`;
      return `O custo do registro informado (${money(costCents)}) é diferente do preço oficial desses ${dto.jogos.length} jogo(s) na tabela (${money(official.custoTotalCentavos)}). Confira antes de abrir a venda.`;
    } catch { return null; }
  }

  /** Guarda o que o jogo tem além das dezenas (Time do Coração, Mês de Sorte, trevos, colunas): a apuração precisa disso. */
  private selectionData(games: PoolGameDto[] | undefined, ordem: number): { selecao?: Prisma.InputJsonValue } {
    const raw = games?.find((game, index) => Number(game.ordem || index + 1) === ordem)?.selecao;
    return raw && typeof raw === 'object' && Object.keys(raw).length > 0 ? { selecao: raw as Prisma.InputJsonValue } : {};
  }

  /** Custo do registro de jogos sem números: quantidade de números e de jogos, pela tabela da CAIXA vigente. */
  private async planCost(modalidade: string, dezenas: number, jogos: number) {
    if (!this.pricing) throw new NotFoundException('Precificador indisponível.');
    return this.pricing.priceByDezenas(modalidade, dezenas, jogos);
  }

  private normalizeGames(games: PoolGameDto[] | undefined, legacyNumbers: number[]): Array<{ ordem: number; numeros: number[]; quantidadeDezenas: number; custo?: number }> {
    const source = games?.length ? games : [{ ordem: 1, numeros: legacyNumbers, quantidadeDezenas: legacyNumbers.length, custo: 0 }];
    const normalized = source
      .map((game, index) => {
        const numeros = [...new Set(game.numeros.map(Number))].sort((a, b) => a - b);
        return { ordem: Number(game.ordem || index + 1), numeros, quantidadeDezenas: Number(game.quantidadeDezenas ?? numeros.length), custo: Number(game.custo ?? 0) };
      })
      .sort((a, b) => a.ordem - b.ordem);
    if (normalized.some((game, index) => game.ordem !== index + 1)) throw new ConflictException('A ordem dos jogos deve ser sequencial, começando em 1.');
    if (normalized.some((game) => game.numeros.length === 0 || game.quantidadeDezenas !== game.numeros.length)) throw new ConflictException('Cada jogo precisa ter números válidos e quantidade de dezenas consistente.');
    if (normalized.some((game) => game.custo < 0)) throw new ConflictException('O custo dos jogos não pode ser negativo.');
    return normalized;
  }

  private toPublic(pool: any) {
    const jogos = Array.isArray(pool.jogos) ? pool.jogos.map((game: any) => ({ id: game.id, ordem: game.ordem, numeros: game.numeros, quantidadeDezenas: game.quantidadeDezenas, custo: Number(game.custo ?? 0).toFixed(2), status: game.status })) : [];
    const custoJogos = jogos.reduce((sum: number, game: { custo: string }) => sum + Number(game.custo), 0);
    const window = effectiveSaleWindow(pool, pool.concurso?contestCutoff(pool.concurso):null);
    const receitaPrevista = pool.cotasIlimitadas || pool.totalCotas === null ? null : Number(pool.valorCota) * pool.totalCotas;
    const taxaPrevista = receitaPrevista === null ? null : pool.precificacao ? Number(pool.precificacao.adminTotalCents) / 100 : receitaPrevista - receitaPrevista / (1 + Number(pool.taxaAdministracaoPct) / 100);
    return {
      id: pool.id,
      concursoId: pool.concursoId,
      grupoId: pool.grupoId,
      numerosApostados: pool.numerosApostados,
      jogos,
      quantidadeJogos: jogos.length || (pool.numerosApostados.length ? 1 : 0),
      numerosDefinidos: jogos.length > 0 || pool.numerosApostados.length > 0,
      totalCotas: pool.cotasIlimitadas ? null : pool.totalCotas,
      cotasIlimitadas: pool.cotasIlimitadas,
      cotasVendidas: pool.cotasVendidas,
      cotasDisponiveis: pool.cotasIlimitadas || pool.totalCotas === null ? null : Math.max(pool.totalCotas - pool.cotasVendidas, 0),
      valorCota: pool.valorCota.toFixed(2),
      taxaAdministracaoPct: pool.taxaAdministracaoPct.toFixed(2),
      modeloOperacional: pool.modeloOperacional,
      comprovanteAntesVenda: pool.comprovanteAntesVenda,
      regrasVenda: {
        antecipada: pool.vendaAntecipada === true,
        // Início automático (venda aberta desde que o bolão foi publicado) não vira data de início: evita bloquear por diferença de relógio.
        inicioEm: pool.vendaInicioEm ?? null,
        fimEm: window.fimEm,
        automatico: window.automatico,
        maxCotasPorPessoa: pool.maxCotasPorPessoa ?? null,
        texto: pool.regrasVenda ?? null,
        janela: saleWindow({ vendaInicioEm: pool.vendaInicioEm, vendaFimEm: window.fimEm }),
      },
      ofertaBl: pool.ofertaBlGrupoId ? { grupoId: pool.ofertaBlGrupoId, em: pool.ofertaBlEm ?? null } : null,
      status: pool.status,
      teveGanhador: pool.teveGanhador,
      resultado: pool.concurso?.resultado ? {
        numerosSorteados: pool.concurso.resultado.numerosSorteados,
        numerosSegundoSorteio: pool.concurso.resultado.numerosSegundoSorteio,
        atualizadoEm: pool.concurso.resultado.apuradoEm,
      } : null,
      transparencia: ['registrado', 'apurado'].includes(pool.status) ? {
        registradoEm: pool.registradoEm ?? null,
        codigoBilhete: pool.codigoBilhete ?? null,
        comprovanteUrl: pool.comprovanteUrl ?? null,
        apuradoEm: pool.apuradoEm ?? null,
        premioTotal: pool.premioTotal === null || pool.premioTotal === undefined ? null : Number(pool.premioTotal).toFixed(2),
        apuracao: pool.apuracao ?? null,
        /** Prazo legal para resgatar prêmios na CAIXA: 90 dias após o sorteio. */
        prazoResgateAte: pool.apuradoEm ? new Date(new Date(pool.apuradoEm).getTime() + 90 * 86_400_000).toISOString() : null,
        /** Só dados do arquivo; o conteúdo só abre para quem participa (login). */
        anexos: (pool.anexos ?? []).map((file: any) => ({ id: file.id, tipo: file.tipo, nome: file.nomeOriginal, mime: file.mime, tamanho: file.tamanho, sha256: file.sha256, enviadoEm: file.criadoEm })),
      } : null,
      aprovacao: pool.tipoOrganizador === 'afiliado' ? { solicitadaEm: pool.aprovacaoSolicitadaEm ?? null, aprovadoEm: pool.aprovadoEm ?? null } : null,
      liberacao: evaluateReleaseGate({ premioMinimoLiberacao: pool.premioMinimoLiberacao, liberadoEm: pool.liberadoEm, premioAtual: pool.concurso?.valorEstimadoPremio }),
      precificacao: pool.precificacao ?? null,
      financeiro: { custoJogos: custoJogos.toFixed(2), receitaPrevista: receitaPrevista === null ? null : receitaPrevista.toFixed(2), taxaAdministracaoPrevista: taxaPrevista === null ? null : taxaPrevista.toFixed(2), margemOperacionalPrevista: taxaPrevista === null ? null : (receitaPrevista! - custoJogos).toFixed(2) },
      concurso: pool.concurso ? {
        status: pool.concurso.status,
        modalidade: pool.concurso.modalidade,
        numeroConcurso: pool.concurso.numeroConcurso,
        dataSorteio: pool.concurso.dataSorteio,
        cutoffAt: contestCutoff(pool.concurso),
        valorEstimadoPremio: pool.concurso.valorEstimadoPremio?.toFixed(2) ?? null,
        acumulado: pool.concurso.acumulado,
        especial: pool.concurso.especial ?? null,
        nomeEspecial: pool.concurso.nomeEspecial ?? null,
        numeroDefinido: pool.concurso.numeroDefinido ?? true,
      } : undefined,
      grupo: pool.grupo ? { nome: pool.grupo.nome, slug: pool.grupo.slug, descricao: pool.grupo.descricao } : undefined,
    };
  }
}
