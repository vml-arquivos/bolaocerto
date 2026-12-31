import {creditAccess} from '../access/credit-access';
import { checkPurchase } from './credit';
import { saleDeadline,paymentLimit } from '../pools/deadline';
import { cancellationInfo } from '../payments/cancellation-rules';
import { hasSaleProof } from '../attachments/proof';
import { approvedDocument } from '../legal/documents';
import { ConflictException, ForbiddenException, Injectable, NotFoundException, Optional, ServiceUnavailableException } from '@nestjs/common';
import { Prisma, StatusBolao, StatusCota, StatusPagamento } from '@prisma/client';
import { AuthUser, isValidCpf, normalizeCpf } from '../auth/auth.utils';
import { AuditService } from '../common/audit.service';
import { PrismaService } from '../common/prisma.service';
import { ResponsiblePlayService } from '../common/responsible-play.service';
import { evaluateReleaseGate } from '../pools/release-gate';
import { buildReceiptData, buildReceiptPdf, MODALITY_NAMES, receiptCode, receiptCodeMatches, ReceiptData } from './receipt';
import { ReserveShareDto } from './shares.dto';
import { remainingForPerson, saleWindowMessage } from '../pools/sales-rules';

import { joinAffiliateGroup, joinGroup } from '../common/affiliate-groups';
import { amountsForPool } from '../payments/payments.service';
import { recordCouponUse, resolveCoupon } from '../promotions/coupons';
import { minPayableCents, toCents as couponCents } from '../promotions/promo-math';
@Injectable()
export class SharesService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, @Optional() private readonly responsible?: ResponsiblePlayService) {}

  async reserve(dto: ReserveShareDto, user: AuthUser, requestMeta: { ip: string; userAgent?: string }) {
    if (process.env.PAYMENTS_ENABLED !== 'true') throw new ServiceUnavailableException('As reservas estão temporariamente indisponíveis. Tente novamente em instantes.');
    // Sem titular informado, usa o nome e o CPF do cadastro de quem compra (ninguém digita os mesmos dados duas vezes).
    let titularCpfRaw = dto.titularCpf;
    let titularNomeFinal = dto.titularNome?.trim();
    if (!titularCpfRaw || !titularNomeFinal) {
      const owner = await this.prisma.usuario.findUnique({ where: { id: user.id }, select: { nome: true, cpf: true } });
      if (!owner) throw new ConflictException('Cadastro do comprador não encontrado.');
      titularCpfRaw = titularCpfRaw || owner.cpf;
      titularNomeFinal = titularNomeFinal || owner.nome;
    }
    const titularCpf = normalizeCpf(titularCpfRaw);
    if (!isValidCpf(titularCpf)) throw new ConflictException('CPF do titular inválido.');
    if (dto.aceitoTermos !== true) throw new ConflictException('O aceite expresso do contrato é obrigatório.');
    const document = approvedDocument('participacao');
    const expectedHash = document.hash;
    if (dto.termoMandatoHash !== expectedHash) throw new ConflictException('Versão do termo de mandato inválida.');
    await this.responsible?.assertCanBuy(user.id, dto.bolaoId, dto.quantidade);
    const expirationMinutes = Number(process.env.SHARE_RESERVATION_MINUTES ?? 15);
    const expiresAt = new Date(Date.now() + expirationMinutes * 60_000);
    const affiliate = dto.codigoAfiliado
      ? await this.prisma.afiliado.findFirst({ where: { codigoAfiliado: dto.codigoAfiliado.trim(), statusAprovacao: 'aprovado' }, select: { id: true, usuarioId: true } })
      : null;
    // Cupom automático: a consulta é feita antes, fora da transação, e qualquer falha nela só significa "sem desconto"; nunca trava a compra.
    let autoCoupon = false;
    if (!dto.cupom?.trim()) {
      try {
        const preview = await this.prisma.bolao.findUnique({ where: { id: dto.bolaoId }, select: { valorCota: true, taxaAdministracaoPct: true, precificacao: true } });
        if (preview) {
          const base = amountsForPool(preview, dto.quantidade, 0);
          autoCoupon = Boolean(await resolveCoupon(this.prisma, { userId: user.id, grossCents: couponCents(base.gross), feeCents: couponCents(base.adminFee), minPayableCents: minPayableCents(process.env.CORA_MIN_AMOUNT), lock: false }));
        }
      } catch { autoCoupon = false; }
    }
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM boloes WHERE id = ${dto.bolaoId}::uuid FOR UPDATE`;
      await checkPurchase(tx,user.id);
      const pool = await tx.bolao.findUnique({ where: { id: dto.bolaoId }, include: { jogos: { orderBy: { ordem: 'asc' } }, grupo: { select: { id: true, tipo: true, afiliado: { select: { id: true, usuarioId: true, statusAprovacao: true } } } } } });
      if (!pool) throw new NotFoundException('Bolão não encontrado.');
      // Bolão de teste: só a equipe consegue comprar (para testar o caminho da compra).
      if (pool.teste && user.papel !== 'admin') throw new ConflictException('Este bolão não está à venda.');
      if (pool.comprovanteAntesVenda && !await hasSaleProof(tx, pool.id)) throw new ConflictException('Comprovante oficial ainda indisponível para esta venda.');
      const windowMessage = saleWindowMessage(pool);
      if (windowMessage) throw new ConflictException(windowMessage);
      if (pool.maxCotasPorPessoa !== null && pool.maxCotasPorPessoa !== undefined) {
        const now = new Date();
        const mine = await tx.cota.aggregate({ _sum: { quantidade: true }, where: { bolaoId: pool.id, compradorId: user.id, OR: [{ status: { in: [StatusCota.paga, StatusCota.registrada, StatusCota.apurada, StatusCota.premiada] } }, { status: StatusCota.reservada, expiraReservaEm: { gt: now } }] } });
        const left = remainingForPerson(pool.maxCotasPorPessoa, mine._sum.quantidade ?? 0) ?? 0;
        if (dto.quantidade > left) throw new ConflictException(left > 0 ? `Cada pessoa pode ter no máximo ${pool.maxCotasPorPessoa} cotas neste bolão. Você ainda pode pegar ${left}.` : `Cada pessoa pode ter no máximo ${pool.maxCotasPorPessoa} cotas neste bolão e você já atingiu o limite.`);
      }
      const contestDeadline = await tx.concurso.findUniqueOrThrow({ where: { id: pool.concursoId }, select: { cutoffAt: true, dataSorteio:true, fonteSincronizacao:true, especial:true, status: true, resultado: { select: { id: true } } } });
      const finalLimit=saleDeadline(pool,contestDeadline);
      if (finalLimit <= new Date() || contestDeadline.resultado || (contestDeadline.status && contestDeadline.status !== 'aberto')) throw new ConflictException('O prazo de compra deste concurso encerrou.');
      if (pool.status !== StatusBolao.aberto || (!pool.cotasIlimitadas && (pool.totalCotas === null || pool.cotasVendidas + dto.quantidade > pool.totalCotas))) throw new ConflictException('Cotas insuficientes ou bolão indisponível.');
      if (pool.premioMinimoLiberacao !== null && pool.premioMinimoLiberacao !== undefined) {
        const contest = await tx.concurso.findUnique({ where: { id: pool.concursoId }, select: { valorEstimadoPremio: true } });
        const gate = evaluateReleaseGate({ premioMinimoLiberacao: pool.premioMinimoLiberacao, liberadoEm: pool.liberadoEm, premioAtual: contest?.valorEstimadoPremio });
        if (!gate.liberado) throw new ConflictException(gate.mensagem ?? 'As cotas deste bolão ainda não foram liberadas.');
        if (!pool.liberadoEm) {
          await tx.bolao.update({ where: { id: pool.id }, data: { liberadoEm: new Date() } });
          await this.audit.record(tx, { entidade: 'bolao', entidadeId: pool.id, evento: 'bolao.liberado_por_premio', payloadDepois: { gatilho: gate.gatilho, premioAtual: gate.premioAtual } });
        }
      }
      // Comissão: o afiliado dono do grupo do bolão é o vendedor; senão vale o código de indicação. Nunca comissiona a própria compra.
      // Bolão assumido pela BL (intervenção do administrador): as cotas que sobraram são da BL, sem comissão de afiliado, e a pessoa entra no grupo oficial escolhido.
      const takenByBl = Boolean(pool.ofertaBlGrupoId);
      const groupAffiliate = !takenByBl && pool.grupo?.afiliado && pool.grupo.afiliado.statusAprovacao === 'aprovado' ? pool.grupo.afiliado : null;
      const seller = takenByBl ? null : groupAffiliate ?? affiliate;
      const referenceAffiliateId = seller && seller.usuarioId !== user.id ? seller.id : undefined;
      // Quem compra num bolão de afiliado (ou chegou pelo link dele) passa a fazer parte do grupo desse afiliado.
      if (takenByBl) await joinGroup(tx, pool.ofertaBlGrupoId as string, user.id);
      else if (pool.grupo?.tipo === 'afiliado' && groupAffiliate && groupAffiliate.usuarioId !== user.id) await joinGroup(tx, pool.grupo.id, user.id);
      else if (affiliate && affiliate.usuarioId !== user.id) await joinAffiliateGroup(tx, affiliate.id, user.id);
      // Compra direta (sem afiliado) num bolão do BL: a pessoa entra no grupo oficial do bolão.
      else if (!affiliate && pool.grupo?.tipo === 'oficial') await joinGroup(tx, pool.grupo.id, user.id);
      // Quem compra pelo afiliado passa a ser cliente dele (se ainda não tinha um afiliado de origem).
      if (referenceAffiliateId) await tx.usuario?.updateMany?.({ where: { id: user.id, papel: 'cotista', indicadoPorAfiliadoId: null }, data: { indicadoPorAfiliadoId: referenceAffiliateId } });
      // Cupom: o código digitado ou o automático a que a pessoa tem direito. O desconto sai da taxa; o custo dos jogos não muda.
      const baseAmounts = amountsForPool(pool, dto.quantidade, 0);
      const coupon = dto.cupom?.trim() || autoCoupon ? await resolveCoupon(tx, { userId: user.id, code: dto.cupom, grossCents: couponCents(baseAmounts.gross), feeCents: couponCents(baseAmounts.adminFee), minPayableCents: minPayableCents(process.env.CORA_MIN_AMOUNT) }) : null;
      if(Math.min(expiresAt.getTime(),finalLimit.getTime())<=Date.now())throw new ConflictException('O prazo da reserva encerrou.');
      const share = await tx.cota.create({
        data: {
          bolaoId: pool.id,
          compradorId: user.id,
          titularCpf,
          titularNome: titularNomeFinal,
          quantidade: dto.quantidade,
          afiliadoReferenciaId: referenceAffiliateId,
          status: StatusCota.reservada,
          expiraReservaEm: new Date(Math.min(expiresAt.getTime(), finalLimit.getTime())),
          mandato: { create: { usuarioId: user.id, textoHash: document.hash, textoSnapshot: document.texto, versao: document.versao, pedidoSnapshot: { bolaoId: pool.id, concursoId: pool.concursoId, quantidade: dto.quantidade, valorCota: pool.valorCota.toString(), taxaAdministracaoPct: pool.taxaAdministracaoPct.toString(), modeloOperacional: pool.modeloOperacional, numerosApostados: pool.numerosApostados, jogos: (pool.jogos ?? []).map(j => ({ ordem: j.ordem, numeros: j.numeros, custo: j.custo.toString() })), precificacao: pool.precificacao }, ipAceite: requestMeta.ip, userAgent: requestMeta.userAgent } },
        },
        include: { mandato: true },
      });
      if (coupon) {
        await recordCouponUse(tx, { cupomId: coupon.cupomId, cotaId: share.id, usuarioId: user.id, descontoCentavos: coupon.descontoCentavos, feeCents: couponCents(baseAmounts.adminFee) });
        await this.audit.record(tx, { entidade: 'cota', entidadeId: share.id, evento: 'cupom.aplicado', atorId: user.id, payloadDepois: { cupom: coupon.codigo, descontoCentavos: coupon.descontoCentavos, automatico: coupon.automatico } });
      }
      const updatedPool = await tx.bolao.update({ where: { id: pool.id }, data: { cotasVendidas: { increment: dto.quantidade } } });
      await this.audit.record(tx, { entidade: 'bolao', entidadeId: pool.id, evento: 'cota.reservada', atorId: user.id, payloadAntes: pool as unknown as Prisma.InputJsonValue, payloadDepois: updatedPool as unknown as Prisma.InputJsonValue });
      await this.audit.record(tx, { entidade: 'cota', entidadeId: share.id, evento: 'mandato.aceito', atorId: user.id, payloadDepois: { cotaId: share.id, termoHash: share.mandato?.textoHash, afiliadoId: referenceAffiliateId ?? null } });
      return { share, coupon };
    });
    return { id: result.share.id, bolaoId: result.share.bolaoId, status: result.share.status, quantidade: result.share.quantidade, expiraReservaEm: result.share.expiraReservaEm, ...(result.coupon ? { cupom: { codigo: result.coupon.codigo, descontoCentavos: result.coupon.descontoCentavos } } : {}) };
  }

  async listMine(user: AuthUser, onlyPrize = false) {
    const shares = await this.prisma.cota.findMany({
      where: { compradorId: user.id, origemVenda:{not:"prazo_excluido"}, ...(onlyPrize ? { status: StatusCota.premiada } : {}) },
      orderBy: { criadoEm: 'desc' },
      include: { pagamento: { include: { notaFiscal: true } }, bolao: { include: { concurso: { include: { resultado: { select: { numerosSorteados: true, numerosSegundoSorteio: true, apuradoEm: true } } } }, grupo: { select: { nome: true } }, jogos: { orderBy: { ordem: 'asc' } } } } },
    });
    const requests = await this.prisma.pedidoCancelamento.findMany({ where: { cotaId: { in: shares.map((share) => share.id) } }, orderBy: { criadoEm: 'desc' }, select: { cotaId: true, status: true, devolucao: true, resposta: true, criadoEm: true } });
    const latest = new Map<string, (typeof requests)[number]>();
    for (const row of requests) if (!latest.has(row.cotaId)) latest.set(row.cotaId, row);
    return shares.map((share) => ({
      ...this.toPrivate(share, true),
      cancelamento: { ...cancellationInfo(share), pedido: latest.get(share.id) ?? null },
      origemVenda: share.origemVenda,
      criadoEm: share.criadoEm,
      valorTotal: share.origemVenda==='cortesia' ? '0.00' : share.pagamento ? share.pagamento.valorBruto.toFixed(2) : (Number(share.bolao.valorCota) * share.quantidade).toFixed(2),
      bolao: {
        id: share.bolao.id,
        status: share.bolao.status,
        grupo: share.bolao.grupo.nome,
        valorCota: share.bolao.valorCota.toFixed(2),
        modalidade: share.bolao.concurso.modalidade,
        numeroConcurso: share.bolao.concurso.numeroConcurso,
        dataSorteio: share.bolao.concurso.dataSorteio,
        teveGanhador: share.bolao.teveGanhador,
        jogos: share.bolao.jogos.map((jogo) => ({ ordem: jogo.ordem, numeros: jogo.numeros })),
        // Resultado oficial do concurso, para o cotista ver os números sorteados no histórico.
        resultado: share.bolao.concurso.resultado ? { numerosSorteados: share.bolao.concurso.resultado.numerosSorteados, numerosSegundoSorteio: share.bolao.concurso.resultado.numerosSegundoSorteio ?? [], apuradoEm: share.bolao.concurso.resultado.apuradoEm } : null,
      },
      pagamento: share.pagamento ? {
        id: share.pagamento.id,
        status: share.pagamento.status,
        metodo: share.pagamento.metodo,
        qrCodePix: share.pagamento.qrCodePix,
        qrCodeUrl: share.pagamento.qrCodeUrl,
        linhaDigitavel: share.pagamento.linhaDigitavel,
        boletoUrl: share.pagamento.boletoUrl,
        vencimentoEm: share.pagamento.vencimentoEm,statusCota:share.status,
        prazoReservaEm:share.pagamento.status==='pendente'?paymentLimit(share,share.pagamento.vencimentoEm):null,
        notaFiscal: share.pagamento.notaFiscal && share.pagamento.notaFiscal.status !== 'cancelada' ? { status: share.pagamento.notaFiscal.status, numero: share.pagamento.notaFiscal.numero, pdfUrl: share.pagamento.notaFiscal.pdfUrl } : null,
      } : null,
    }));
  }

  async getPrivate(id: string, user: AuthUser) {
    const share = await this.prisma.cota.findUnique({ where: { id }, include: { pagamento: true, bolao: true } });
    if (!share) throw new NotFoundException('Cota não encontrada.');
    if (share.compradorId !== user.id && !['admin', 'operacao'].includes(user.papel)) throw new ForbiddenException('A cota não pertence ao usuário autenticado.');
    return this.toPrivate(share, true);
  }

  /** Recibo completo (valores, comissão, parte da plataforma). Só existe depois da confirmação do pagamento. */
  async getReceipt(id: string, user: AuthUser): Promise<ReceiptData> {
    const share = await this.prisma.cota.findUnique({
      where: { id },
      include: { comprador: { select: { email: true } }, pagamento: { include: { notaFiscal: true } }, comissao: true, afiliadoReferencia: { select: { codigoAfiliado: true } }, mandato: true, bolao: { include: { concurso: true, grupo: { select: { nome: true } }, jogos: { orderBy: { ordem: 'asc' } } } } },
    });
    if (!share) throw new NotFoundException('Cota não encontrada.');
    if (share.compradorId !== user.id && !['admin', 'operacao'].includes(user.papel)) throw new ForbiddenException('A cota não pertence ao usuário autenticado.');
    if (!share.pagamento || share.pagamento.status !== StatusPagamento.confirmado) throw new ConflictException('O recibo fica disponível assim que o pagamento for confirmado.');
    const receipt=buildReceiptData(share as never);
    if(share.pagamento.origem==='a_prazo'&&share.compradorId!==user.id&&!await creditAccess(this.prisma,user,'ver-recebiveis')){
      receipt.pagamento={...receipt.pagamento,metodo:'manual',metodoNome:'Venda confirmada',origem:'venda_bl',idCobranca:null};
    }
    return receipt;
  }

  async getReceiptPdf(id: string, user: AuthUser): Promise<{ filename: string; buffer: Buffer }> {
    const data = await this.getReceipt(id, user);
    const site = (process.env.WEB_ORIGIN ?? process.env.PUBLIC_API_URL ?? '').split(',')[0]!.trim().replace(/\/$/, '');
    const verifyUrl = site.startsWith('http') && !site.includes('localhost') ? `${site}/verificar-recibo?cota=${id}&codigo=${data.codigoVerificacao}` : null;
    return { filename: `recibo-${data.numero}.pdf`, buffer: await buildReceiptPdf(data, verifyUrl) };
  }

  /** Verificação pública de autenticidade: não expõe dados pessoais além do primeiro nome. */
  async verifyReceipt(id: string, code: string) {
    const share = await this.prisma.cota.findUnique({ where: { id }, include: { pagamento: true, bolao: { include: { concurso: true } } } }).catch(() => null);
    if (!share?.pagamento || share.pagamento.status !== StatusPagamento.confirmado) return { valido: false };
    const expected = receiptCode(share.id, share.pagamento.id, share.pagamento.valorBruto.toString());
    if (!receiptCodeMatches(expected, code ?? '')) return { valido: false };
    return {
      valido: true,
      numero: `BL-${share.id.slice(0, 8).toUpperCase()}`,
      titular: `${share.titularNome.trim().split(/\s+/)[0]} ***`,
      bolao: `${MODALITY_NAMES[share.bolao.concurso.modalidade] ?? share.bolao.concurso.modalidade} · concurso ${share.bolao.concurso.numeroConcurso}`,
      cotas: share.quantidade,
      valorPago: share.pagamento.valorBruto.toFixed(2),
      confirmadoEm: share.pagamento.confirmadoEm,
    };
  }

  async getPrize(id: string, user: AuthUser) {
    const share = await this.prisma.cota.findUnique({ where: { id }, include: { bolao: true } });
    if (!share) throw new NotFoundException('Cota não encontrada.');
    if (share.compradorId !== user.id && !['admin', 'operacao'].includes(user.papel)) throw new ForbiddenException('Prêmio acessível somente ao titular ou compliance autorizado.');
    if (share.status !== StatusCota.premiada) throw new NotFoundException('Esta cota ainda não possui prêmio apurado.');
    return { cotaId: share.id, faixaPremio: share.faixaPremio, valorPremio: share.valorPremio?.toFixed(2) ?? null, instrucoes: 'O prêmio deve ser resgatado diretamente na Caixa ou em lotérica, com o comprovante individual vinculado ao CPF do titular.' };
  }

  async expireReservations(onError?: (id: string) => void): Promise<number> {
    const expired = await this.prisma.cota.findMany({ where: { status: StatusCota.reservada, expiraReservaEm: { lt: new Date() } }, select: { id: true, bolaoId: true, quantidade: true, expiraReservaEm: true } });
    let count = 0;
    for (const share of expired) {
      try {
        const changed = await this.prisma.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM boloes WHERE id = ${share.bolaoId}::uuid FOR UPDATE`;
          const updated = await tx.cota.updateMany({ where: { id: share.id, status: StatusCota.reservada, expiraReservaEm: { lt: new Date() } }, data: { status: StatusCota.cancelada } });
          if (updated.count === 0) return false;
          await tx.bolao.update({ where: { id: share.bolaoId }, data: { cotasVendidas: { decrement: share.quantidade } } });
          await this.audit.record(tx, { entidade: 'cota', entidadeId: share.id, evento: 'cota.reservada.expirada', payloadDepois: {
            quantidade: share.quantidade,
            prazoReserva: share.expiraReservaEm?.toISOString() ?? null,
            atrasoSegundos: share.expiraReservaEm ? Math.max(0, Math.floor((Date.now() - share.expiraReservaEm.getTime()) / 1000)) : null,
          } });
          return true;
        });
        if (changed) count++;
      } catch (error) {
        if (!onError) throw error;
        onError(share.id);
      }
    }
    return count;
  }

  private toPrivate(share: { id: string; bolaoId: string; titularNome: string; titularCpf: string; status: StatusCota; quantidade: number; valorPago: Prisma.Decimal | null; comprovanteIndividualUrl: string | null; faixaPremio: string | null; valorPremio: Prisma.Decimal | null; expiraReservaEm: Date | null }, includeSensitive: boolean) {
    return {
      id: share.id,
      bolaoId: share.bolaoId,
      titularNome: share.titularNome,
      titularCpf: includeSensitive ? share.titularCpf : undefined,
      status: share.status,
      quantidade: share.quantidade,
      valorPago: share.valorPago?.toFixed(2) ?? null,
      comprovanteIndividualUrl: share.comprovanteIndividualUrl,
      ...(includeSensitive ? { faixaPremio: share.faixaPremio, valorPremio: share.valorPremio?.toFixed(2) ?? null, expiraReservaEm: share.expiraReservaEm } : {}),
    };
  }
}
