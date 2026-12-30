import { validUncollected } from '../shares/credit';
import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, StatusBolao, StatusComissao, StatusCota, StatusNotaFiscal, StatusPagamento } from '@prisma/client';
import { AuthUser } from '../auth/auth.utils';
import { AuditService } from '../common/audit.service';
import { PrismaService } from '../common/prisma.service';

/** Bolões que podem aparecer em qualquer lugar do site (fora os de teste e os arquivados). */
export const POOL_PUBLIC_WHERE: Prisma.BolaoWhereInput = { teste: false, arquivadoEm: null };
/** Bolões que entram nas listas e na vitrine do site (além disso, não estão ocultos). */
export const POOL_SHOWCASE_WHERE: Prisma.BolaoWhereInput = { teste: false, arquivadoEm: null, ocultoVitrine: false };

const PAID: StatusCota[] = [StatusCota.paga, StatusCota.registrada, StatusCota.apurada, StatusCota.premiada];
const ENDED: StatusBolao[] = [StatusBolao.fechado, StatusBolao.registrado, StatusBolao.apurado, StatusBolao.cancelado];
const round2 = (value: number) => Math.round(value * 100) / 100;

export type Conferencia = {
  bolaoId: string;
  ok: boolean;
  resumo: {
    totalCotas: number | null; contador: number; cotasPagas: number; cotasReservadas: number; compradores: number;
    valorCotas: string; valorPagamentos: string; taxaAdministracao: string;
    notasEmitidas: number; notasComErro: number; notasPendentes: number; vendasSemNota: number;
    vendasDeAfiliado: number; comissoes: string; comissoesPagas: string;
  };
  itens: Array<{ nivel: 'erro' | 'aviso' | 'ok'; titulo: string; detalhe?: string; acao?: 'corrigir_contador' }>;
};

@Injectable()
export class PoolControlsService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  private assertAdmin(user: AuthUser) {
    if (user.papel !== 'admin') throw new ForbiddenException('Somente administradores podem mudar o bolão.');
  }

  /** Teste, vitrine e arquivo. Cada mudança fica no histórico. */
  async update(id: string, input: { teste?: boolean; vitrine?: boolean; arquivado?: boolean }, user: AuthUser) {
    this.assertAdmin(user);
    return this.prisma.$transaction(async (tx) => {
      const pool = await tx.bolao.findUnique({ where: { id }, include: { concurso: { select: { cutoffAt: true, resultado: { select: { id: true } } } } } });
      if (!pool) throw new NotFoundException('Bolão não encontrado.');
      const data: Prisma.BolaoUpdateInput = {};
      if (input.teste !== undefined && input.teste !== pool.teste) {
        if (input.teste) {
          const paid = await tx.pagamento.count({ where: { cota: { bolaoId: id }, status: StatusPagamento.confirmado } });
          if (paid) throw new ConflictException('Este bolão já tem venda paga. Não dá para marcar como teste.');
          const sent = await tx.bolaoAfiliado.count({ where: { bolaoId: id, removidoEm: null } });
          if (sent) throw new ConflictException('Este bolão está com afiliados. Tire dos afiliados antes de marcar como teste.');
        }
        data.teste = input.teste;
      }
      if (input.vitrine !== undefined && input.vitrine === pool.ocultoVitrine) data.ocultoVitrine = !input.vitrine;
      if (input.arquivado !== undefined && input.arquivado !== Boolean(pool.arquivadoEm)) {
        if (input.arquivado) {
          const contestOver = pool.concurso.cutoffAt <= new Date() || Boolean(pool.concurso.resultado);
          if (!ENDED.includes(pool.status) && !contestOver && !pool.teste && pool.status !== StatusBolao.rascunho) {
            throw new ConflictException('O bolão ainda está vendendo. Feche a venda antes de arquivar.');
          }
          data.arquivadoEm = new Date();
        } else data.arquivadoEm = null;
      }
      if (!Object.keys(data).length) return this.state(pool);
      const updated = await tx.bolao.update({ where: { id }, data });
      await this.audit.record(tx, {
        entidade: 'bolao', entidadeId: id, evento: 'bolao.controle', atorId: user.id,
        payloadAntes: { teste: pool.teste, vitrine: !pool.ocultoVitrine, arquivado: Boolean(pool.arquivadoEm) },
        payloadDepois: { teste: updated.teste, vitrine: !updated.ocultoVitrine, arquivado: Boolean(updated.arquivadoEm) },
      });
      return this.state(updated);
    });
  }

  private state(pool: { id: string; teste: boolean; ocultoVitrine: boolean; arquivadoEm: Date | null }) {
    return { id: pool.id, teste: pool.teste, vitrine: !pool.ocultoVitrine, arquivadoEm: pool.arquivadoEm };
  }

  /** Confere o bolão inteiro: contador de cotas, pagamentos, notas e comissões. Só lê. */
  async check(id: string, user: AuthUser): Promise<Conferencia> {
    this.assertAdmin(user);
    const pool = await this.prisma.bolao.findUnique({ where: { id }, include: { concurso: { select: { cutoffAt: true, resultado: { select: { id: true } } } }, _count: { select: { anexos: true } } } });
    if (!pool) throw new NotFoundException('Bolão não encontrado.');
    const shares = await this.prisma.cota.findMany({
      where: { bolaoId: id },
      select: { id: true, status: true, quantidade: true, valorPago: true, origemVenda:true, titularNome: true, compradorId: true, afiliadoReferenciaId: true, expiraReservaEm: true,
        pagamento: { select: { id: true, status: true, valorBruto: true, valorTaxaAdmin: true, valorComissaoAfiliado: true, notaFiscal: { select: { status: true, numero: true } } } },
        comissao: { select: { status: true, valor: true } } },
    });
    const itens: Conferencia['itens'] = [];
    const now = new Date();
    const paid = shares.filter((share) => PAID.includes(share.status));
    const reserved = shares.filter((share) => share.status === StatusCota.reservada);
    const qty = (list: typeof shares) => list.reduce((sum, share) => sum + share.quantidade, 0);
    const cotasPagas = qty(paid);
    const cotasReservadas = qty(reserved);
    const expected = cotasPagas + cotasReservadas;

    // 1) Contador de cotas vendidas do bolão (é ele que o site usa para mostrar as cotas livres).
    if (pool.cotasVendidas !== expected) itens.push({ nivel: 'erro', titulo: 'Contador de cotas diferente das vendas', detalhe: `O bolão marca ${pool.cotasVendidas} cota(s), mas há ${cotasPagas} paga(s)${cotasReservadas ? ` e ${cotasReservadas} reservada(s)` : ''}.`, acao: 'corrigir_contador' });
    if (!pool.cotasIlimitadas && pool.totalCotas !== null && expected > pool.totalCotas) itens.push({ nivel: 'erro', titulo: 'Mais cotas vendidas do que o total do bolão', detalhe: `${expected} de ${pool.totalCotas}.` });

    // 2) Pagamentos.
    const paidWithoutPayment = paid.filter((share) => !validUncollected(share.origemVenda,share.valorPago,share.pagamento) && share.pagamento?.status !== StatusPagamento.confirmado);
    if (paidWithoutPayment.length) itens.push({ nivel: 'erro', titulo: 'Cota paga sem pagamento confirmado', detalhe: paidWithoutPayment.slice(0, 5).map((share) => share.titularNome).join(', ') });
    const orphanPayments = shares.filter((share) => share.pagamento?.status === StatusPagamento.confirmado && !PAID.includes(share.status));
    if (orphanPayments.length) itens.push({ nivel: 'erro', titulo: 'Pagamento confirmado em cota que não está paga', detalhe: orphanPayments.slice(0, 5).map((share) => `${share.titularNome} (${share.status})`).join(', ') });
    const valorCotas = round2(paid.reduce((sum, share) => sum + Number(share.valorPago ?? 0), 0));
    const confirmed = paid.filter((share) => share.pagamento?.status === StatusPagamento.confirmado);
    const valorPagamentos = round2(confirmed.reduce((sum, share) => sum + Number(share.pagamento!.valorBruto), 0));
    const taxa = round2(confirmed.reduce((sum, share) => sum + Number(share.pagamento!.valorTaxaAdmin), 0));
    if (Math.abs(valorCotas - valorPagamentos) >= 0.01) itens.push({ nivel: 'aviso', titulo: 'Valor das cotas diferente do valor recebido', detalhe: `Cotas: R$ ${valorCotas.toFixed(2)} · recebido: R$ ${valorPagamentos.toFixed(2)} (pode ser desconto de cupom ou saldo usado).` });

    // 3) Notas fiscais (só das vendas com taxa de administração).
    const billable = confirmed.filter((share) => Number(share.pagamento!.valorTaxaAdmin) > 0);
    const notaOf = (share: (typeof shares)[number]) => share.pagamento?.notaFiscal ?? null;
    const notasEmitidas = billable.filter((share) => notaOf(share)?.status === StatusNotaFiscal.emitida).length;
    const comErro = billable.filter((share) => notaOf(share)?.status === StatusNotaFiscal.erro);
    const pendentes = billable.filter((share) => notaOf(share) && ([StatusNotaFiscal.aguardando, StatusNotaFiscal.aguardando_certificado] as StatusNotaFiscal[]).includes(notaOf(share)!.status));
    const semNota = billable.filter((share) => !notaOf(share));
    if (comErro.length) itens.push({ nivel: 'erro', titulo: `${comErro.length} nota(s) com erro`, detalhe: `${comErro.slice(0, 5).map((share) => share.titularNome).join(', ')}. Reemita em Notas fiscais.` });
    if (semNota.length) itens.push({ nivel: 'aviso', titulo: `${semNota.length} venda(s) ainda sem nota`, detalhe: semNota.slice(0, 5).map((share) => share.titularNome).join(', ') });
    if (pendentes.length) itens.push({ nivel: 'aviso', titulo: `${pendentes.length} nota(s) aguardando a emissão`, detalhe: pendentes.slice(0, 5).map((share) => share.titularNome).join(', ') });

    // 4) Comissões das vendas de afiliado.
    const affiliateSales = confirmed.filter((share) => share.afiliadoReferenciaId);
    const missing = affiliateSales.filter((share) => Number(share.pagamento!.valorComissaoAfiliado) > 0 && !share.comissao);
    if (missing.length) itens.push({ nivel: 'erro', titulo: 'Venda de afiliado sem comissão', detalhe: missing.slice(0, 5).map((share) => share.titularNome).join(', ') });
    const differs = affiliateSales.filter((share) => share.comissao && share.comissao.status !== StatusComissao.cancelada && Math.abs(Number(share.comissao.valor) - Number(share.pagamento!.valorComissaoAfiliado)) >= 0.01);
    if (differs.length) itens.push({ nivel: 'aviso', titulo: 'Comissão diferente do valor da venda', detalhe: differs.slice(0, 5).map((share) => share.titularNome).join(', ') });
    const activeCommissions = affiliateSales.filter((share) => share.comissao && share.comissao.status !== StatusComissao.cancelada);
    const comissoes = round2(activeCommissions.reduce((sum, share) => sum + Number(share.comissao!.valor), 0));
    const comissoesPagas = round2(activeCommissions.filter((share) => share.comissao!.status === StatusComissao.paga).reduce((sum, share) => sum + Number(share.comissao!.valor), 0));

    // 5) Situação do bolão.
    const expiredReservations = reserved.filter((share) => share.expiraReservaEm && share.expiraReservaEm <= now);
    if (expiredReservations.length) itens.push({ nivel: 'aviso', titulo: `${qty(expiredReservations)} cota(s) em reserva vencida`, detalhe: 'Saem sozinhas e voltam para a venda. Também dá para limpar em Cotas.' });
    const contestOver = pool.concurso.cutoffAt <= now || Boolean(pool.concurso.resultado);
    if (pool.status === StatusBolao.aberto && contestOver) itens.push({ nivel: 'aviso', titulo: 'O prazo do concurso passou e o bolão ainda está aberto', detalhe: cotasPagas ? 'Registre o jogo e feche o bolão.' : 'Sem vendas: dá para excluir ou arquivar.' });
    if (cotasPagas && contestOver && !pool.registradoEm && !['registrado', 'apurado'].includes(pool.status)) itens.push({ nivel: 'erro', titulo: 'Jogo ainda não registrado', detalhe: 'Há cotas pagas e o prazo do concurso já passou.' });
    if (pool.teste && cotasPagas) itens.push({ nivel: 'aviso', titulo: 'Bolão de teste com cotas pagas', detalhe: 'Confira se são compras de teste.' });

    const ok = !itens.some((item) => item.nivel === 'erro');
    if (!itens.length) itens.push({ nivel: 'ok', titulo: 'Tudo certo', detalhe: 'Cotas, pagamentos, notas e comissões batem.' });
    return {
      bolaoId: id, ok,
      resumo: {
        totalCotas: pool.cotasIlimitadas ? null : pool.totalCotas, contador: pool.cotasVendidas, cotasPagas, cotasReservadas,
        compradores: new Set(paid.map((share) => share.compradorId)).size,
        valorCotas: valorCotas.toFixed(2), valorPagamentos: valorPagamentos.toFixed(2), taxaAdministracao: taxa.toFixed(2),
        notasEmitidas, notasComErro: comErro.length, notasPendentes: pendentes.length, vendasSemNota: semNota.length,
        vendasDeAfiliado: affiliateSales.length, comissoes: comissoes.toFixed(2), comissoesPagas: comissoesPagas.toFixed(2),
      },
      itens,
    };
  }

  /** Acerta o contador de cotas vendidas pelas cotas que existem de verdade (pagas + reservadas). */
  async fixCounter(id: string, user: AuthUser) {
    this.assertAdmin(user);
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM boloes WHERE id = ${id}::uuid FOR UPDATE`;
      const pool = await tx.bolao.findUnique({ where: { id }, select: { id: true, cotasVendidas: true } });
      if (!pool) throw new NotFoundException('Bolão não encontrado.');
      const sum = await tx.cota.aggregate({ _sum: { quantidade: true }, where: { bolaoId: id, status: { in: [...PAID, StatusCota.reservada] } } });
      const value = sum._sum.quantidade ?? 0;
      if (value === pool.cotasVendidas) return { id, cotasVendidas: value, alterado: false };
      await tx.bolao.update({ where: { id }, data: { cotasVendidas: value } });
      await this.audit.record(tx, { entidade: 'bolao', entidadeId: id, evento: 'bolao.contador_corrigido', atorId: user.id, payloadAntes: { cotasVendidas: pool.cotasVendidas }, payloadDepois: { cotasVendidas: value } });
      return { id, cotasVendidas: value, alterado: true };
    });
  }
}
