/**
 * Vendas pagas entre 01/12/2026 e 07/12/2026 que ficaram fora do banco na troca de servidor.
 *
 * A lista abaixo foi conferida contra o extrato da conta Cora (Pix recebidos), os recibos enviados pela Brevo
 * e as notas emitidas na Focus (nº 39 a 45). Ao iniciar, o sistema grava cada venda que ainda não existir:
 * cliente, cota no bolão certo, pagamento confirmado e a nota já emitida (para não emitir outra).
 *
 * Cada venda volta com o código original do pagamento (o mesmo da referência da nota na Focus).
 * A cobrança na Cora é consultada só para completar o registro; se a Cora não responder, a venda entra assim mesmo.
 * Rodar de novo nunca duplica: venda que já existe é pulada.
 *
 * Afiliado: a venda vai para o afiliado indicado, com a comissão calculada como numa venda normal
 * (percentual do afiliado sobre a taxa de administração, mais a comissão de convite de quem trouxe o afiliado).
 * Se o afiliado ainda não estiver aprovado, a venda fica direta e recebe o afiliado assim que ele for aprovado.
 */
import { randomBytes } from 'node:crypto';
import * as argon2 from 'argon2';
import { MetodoPagamento, Prisma, PrismaClient, StatusComissao, StatusCota, StatusNotaFiscal, StatusPagamento } from '@prisma/client';
import { amountsForPool } from '../payments/payments.service';
import { createInviteCommission } from '../affiliate-rules/invite-commission';
import { linkAffiliateClients } from '../shares/affiliate-client-linker';
import type { PrismaService } from '../common/prisma.service';
import type { FocusInfo, FocusNfseClient } from '../fiscal/nfse.focus';

export interface VendaPerdida {
  chave: string;
  /** Código original do pagamento (é a referência bl-<código> da nota na Focus). */
  pagamentoId: string;
  pagoEm: string; // horário de Brasília
  nome: string;
  cpf: string;
  email: string;
  valor: number;
  concurso: number;
  jogo: number[];
  nota: string | null;
  /** E-mail do afiliado que fez a venda (null = venda direta). */
  afiliadoEmail: string | null;
}

const JOGO_A = [3, 4, 7, 12, 19, 20, 40, 41, 51, 58];
const JOGO_B = [5, 18, 24, 35, 37, 44, 46, 54, 59];

export const VENDAS_DEZEMBRO_2026: VendaPerdida[] = [
  { chave: 'dez26-01', pagamentoId: '5f5ec44c-671b-4998-9425-351834818b0c', pagoEm: '2026-12-01T13:25:00-03:00', nome: 'Ricardo André Felis Reis', cpf: '11788724755', email: 'ricardim89@hotmail.com', valor: 27.22, concurso: 3100, jogo: JOGO_B, nota: '39', afiliadoEmail: null }, // compra do próprio Ricardo: o sistema nunca comissiona a própria compra
  { chave: 'dez26-02', pagamentoId: 'ff2c8411-c7d5-4cc1-ba08-1d624cea5625', pagoEm: '2026-12-04T11:07:00-03:00', nome: 'Vanessa Caroline Batista Pereira', cpf: '05574697165', email: 'vanessacarol0212@gmail.com', valor: 36, concurso: 3100, jogo: JOGO_A, nota: '40', afiliadoEmail: 'wesleypb696@gmail.com' },
  { chave: 'dez26-03', pagamentoId: '99bf6ddd-7c60-4bc1-a3ea-b0358efe83ee', pagoEm: '2026-12-04T12:17:00-03:00', nome: 'Adeildo Ferreira Oliveira', cpf: '98274457153', email: 'piscuila810@gmail.com', valor: 36, concurso: 3100, jogo: JOGO_A, nota: '41', afiliadoEmail: 'wesleypb696@gmail.com' },
  { chave: 'dez26-04', pagamentoId: '9ab4a354-4f4b-40e2-81ad-2e2435346407', pagoEm: '2026-12-04T16:56:00-03:00', nome: 'Maycon Douglas Batista Pereira', cpf: '04367843190', email: 'md226961@gmail.com', valor: 36, concurso: 3100, jogo: JOGO_A, nota: '42', afiliadoEmail: 'wesleypb696@gmail.com' },
  { chave: 'dez26-05', pagamentoId: '15a8bd25-842d-40e3-a850-1647f5760b4b', pagoEm: '2026-12-04T18:49:00-03:00', nome: 'Valdomiro Emidio Pereira Neto', cpf: '78143276104', email: 'emidiodudu@gmail.com', valor: 36, concurso: 3100, jogo: JOGO_A, nota: '43', afiliadoEmail: 'wesleypb696@gmail.com' },
  { chave: 'dez26-06', pagamentoId: '6a9b567e-b58a-4a55-a52c-00c691a679fc', pagoEm: '2026-12-04T22:10:00-03:00', nome: 'Guilherme Henrique Silva Cortez', cpf: '06708785102', email: 'kelennsilva30@gmail.com', valor: 36, concurso: 3100, jogo: JOGO_A, nota: '44', afiliadoEmail: 'wesleypb696@gmail.com' },
  { chave: 'dez26-07', pagamentoId: 'c61d95de-38a1-4b3b-a7b8-8a32d9f92ab4', pagoEm: '2026-12-06T15:52:00-03:00', nome: 'Daniele Stefanie Batista Pereira', cpf: '03762854190', email: 'dani.bilu91@gmail.com', valor: 36, concurso: 3100, jogo: JOGO_A, nota: '45', afiliadoEmail: 'wesleypb696@gmail.com' },
  { chave: 'dez26-08', pagamentoId: '78b6e123-85f6-446f-9177-a43bb56dc080', pagoEm: '2026-12-07T21:37:00-03:00', nome: 'Anenilcon Marques da Silva', cpf: '79154573149', email: 'nilson101272@gmail.com', valor: 36, concurso: 3100, jogo: JOGO_A, nota: null, afiliadoEmail: 'wesleypb696@gmail.com' },
];

/** Cobrança paga na Cora, já resumida. */
export interface CobrancaCora { id: string; codigo: string; valor: number; pagoEm: Date | null; nome: string; cpf: string; email: string }

export interface FontesRecuperacao {
  /** Cobranças pagas na Cora no período (null = Cora indisponível). */
  cobrancas: () => Promise<CobrancaCora[] | null>;
  focus: FocusNfseClient | null;
  log: (msg: string) => void;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const mesmoJogo = (a: number[], b: number[]) => a.length === b.length && [...a].sort((x, y) => x - y).every((n, i) => n === [...b].sort((x, y) => x - y)[i]);

function casarCobranca(v: VendaPerdida, cobrancas: CobrancaCora[], usadas: Set<string>): CobrancaCora | undefined {
  const quando = new Date(v.pagoEm).getTime();
  const perto = cobrancas.filter((c) => !usadas.has(c.id) && Math.abs(c.valor - v.valor) < 0.005 && (!c.pagoEm || Math.abs(c.pagoEm.getTime() - quando) < 36 * 3_600_000));
  return perto.find((c) => c.codigo === v.pagamentoId) ?? perto.find((c) => c.cpf === v.cpf) ?? perto.find((c) => c.email && c.email === v.email.toLowerCase()) ?? (perto.length === 1 ? perto[0] : undefined);
}

async function notaFocus(focus: FocusNfseClient | null, pagamentoId: string): Promise<FocusInfo | 'sem_nota' | null> {
  if (!focus || !UUID.test(pagamentoId)) return null;
  try { return await focus.get(`bl-${pagamentoId}`); } catch (e) { return /HTTP 404/.test(e instanceof Error ? e.message : String(e)) ? 'sem_nota' : null; }
}

export async function recuperarVendas(prisma: PrismaClient, fontes: FontesRecuperacao, vendas: VendaPerdida[] = VENDAS_DEZEMBRO_2026) {
  const r = { gravadas: 0, jaExistiam: 0, erros: 0 };
  let cobrancas: CobrancaCora[] | null = null;
  const usadas = new Set<string>();

  for (const v of vendas) {
    try {
      const bolao = (await prisma.bolao.findMany({ where: { concurso: { numeroConcurso: v.concurso } }, include: { concurso: true } })).find((b) => mesmoJogo(b.numerosApostados, v.jogo));
      if (!bolao) throw new Error(`bolão do jogo ${v.jogo.join(' ')} não encontrado`);
      let q = 0;
      for (let n = 1; n <= 20 && !q; n++) if (Math.abs(amountsForPool(bolao, n, 0).gross - v.valor) < 0.005) q = n;
      if (!q) throw new Error(`R$ ${v.valor.toFixed(2)} não corresponde às cotas deste bolão`);

      // Já existe? (gravada antes, pela ferramenta manual ou por uma compra normal registrada)
      const jaTem = await prisma.cota.findFirst({ where: { bolaoId: bolao.id, status: StatusCota.paga, OR: [{ titularCpf: v.cpf }, { comprador: { cpf: v.cpf } }, { comprador: { email: v.email.toLowerCase() } }], criadoEm: { gte: new Date(new Date(v.pagoEm).getTime() - 3 * 86_400_000), lte: new Date(new Date(v.pagoEm).getTime() + 3 * 86_400_000) } }, select: { id: true } })
        ?? await prisma.pagamento.findFirst({ where: { id: v.pagamentoId }, select: { id: true } });
      if (jaTem) { r.jaExistiam++; continue; }

      if (cobrancas === null) cobrancas = (await fontes.cobrancas().catch(() => null)) ?? [];
      const cobranca = casarCobranca(v, cobrancas, usadas);
      if (cobranca) usadas.add(cobranca.id);
      if (cobranca && await prisma.pagamento.findFirst({ where: { OR: [{ pspProvedor: 'cora', pspTransactionId: cobranca.id }, ...(UUID.test(cobranca.codigo) ? [{ id: cobranca.codigo }] : [])] }, select: { id: true } })) { r.jaExistiam++; continue; }

      const pagamentoId = v.pagamentoId;
      const nota = await notaFocus(fontes.focus, pagamentoId);
      const quando = new Date(v.pagoEm);
      const valores = amountsForPool(bolao, q, 0);
      const cpf = (cobranca?.cpf && cobranca.cpf.length === 11 ? cobranca.cpf : v.cpf);
      const nome = (cobranca?.nome || v.nome).slice(0, 150);
      const emailDesejado = (cobranca?.email || v.email).toLowerCase();

      await prisma.$transaction(async (tx) => {
        let usuario = await tx.usuario.findUnique({ where: { cpf } }) ?? await tx.usuario.findUnique({ where: { email: emailDesejado } });
        if (!usuario) {
          usuario = await tx.usuario.create({ data: { nome, cpf, email: emailDesejado, senhaHash: await argon2.hash(randomBytes(24).toString('hex'), { type: argon2.argon2id }), criadoEm: quando } });
        }
        const cota = await tx.cota.create({ data: { bolaoId: bolao.id, compradorId: usuario.id, titularCpf: cpf, titularNome: nome, quantidade: q, valorPago: new Prisma.Decimal(valores.gross), status: StatusCota.paga, origemVenda: 'recuperada', reservadaEm: quando, criadoEm: quando } });
        const pagamento = await tx.pagamento.create({ data: {
          id: pagamentoId, cotaId: cota.id, metodo: MetodoPagamento.pix, status: StatusPagamento.confirmado,
          valorBruto: new Prisma.Decimal(valores.gross), valorTaxaAdmin: new Prisma.Decimal(valores.adminFee), valorComissaoAfiliado: new Prisma.Decimal(0), valorCustoBilhete: new Prisma.Decimal(valores.cost),
          pspProvedor: 'cora', pspTransactionId: cobranca?.id ?? null, origem: 'gateway', formaBaixa: 'recuperacao',
          observacao: `Venda recuperada após a troca de servidor (Pix de ${quando.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })}, conferido no extrato)`, confirmadoEm: quando, criadoEm: quando,
        } });
        const info = nota && nota !== 'sem_nota' ? nota : null;
        if (v.nota || info) {
          // Nota já emitida e enviada ao cliente: registra para o sistema não emitir outra.
          // Nota que deu erro na Focus: fica registrada com o erro, para reemitir pelo painel (como as demais).
          const emitida = Boolean(v.nota) || info?.status === 'emitida';
          await tx.notaFiscal.create({ data: {
            pagamentoId: pagamento.id, origem: 'focus', provedorId: `bl-${pagamento.id}`, valor: new Prisma.Decimal(valores.adminFee),
            status: emitida ? StatusNotaFiscal.emitida : ((info?.status ?? StatusNotaFiscal.erro) as StatusNotaFiscal), numero: info?.numero ?? v.nota, pdfUrl: info?.pdf ?? null, xmlUrl: info?.xml ?? null,
            erro: emitida ? null : (info?.erro ?? null), emitidaEm: emitida ? quando : null, observacao: 'Nota da venda recuperada após a troca de servidor',
          } });
        }
        await tx.bolao.update({ where: { id: bolao.id }, data: { cotasVendidas: { increment: q } } });
        await tx.auditoriaEvento.create({ data: { entidade: 'cota', entidadeId: cota.id, evento: 'cota.recuperada', payloadDepois: { chave: v.chave, coraId: cobranca?.id ?? null, pagamentoId: pagamento.id, valor: valores.gross, quantidade: q, nota: v.nota } } });
      });
      r.gravadas++;
      fontes.log(`Venda recuperada: ${nome} R$ ${valores.gross.toFixed(2)} (${q} cota)${cobranca ? '' : ' — sem cobrança da Cora, dados do extrato'}`);
    } catch (e) {
      r.erros++;
      fontes.log(`Venda ${v.chave} (${v.nome}) não recuperada: ${e instanceof Error ? e.message : e}`);
    }
  }
  return r;
}

/** Liga cada venda recuperada ao afiliado que a fez, com a comissão (só se ainda não tiver afiliado nem comissão). */
type PagamentoComCota = Prisma.PagamentoGetPayload<{ include: { cota: { include: { comissao: true; bolao: true } } } }>;

/**
 * Liga uma venda paga ao afiliado que a fez, com a comissão calculada como numa venda normal.
 * Só mexe em venda paga, sem afiliado, sem comissão e que a equipe não transferiu à mão pelo painel.
 */
export async function ligarVendaAoAfiliado(prisma: PrismaClient, pagamento: PagamentoComCota, afiliadoEmail: string, chave: string, observacao: string): Promise<{ resultado: 'ligada' | 'aguardando' | 'pulada'; afiliado?: string; comissao?: number }> {
  const cota = pagamento.cota;
  if (!cota || cota.afiliadoReferenciaId || cota.comissao) return { resultado: 'pulada' };
  if (pagamento.status !== StatusPagamento.confirmado || !([StatusCota.paga, StatusCota.registrada, StatusCota.apurada, StatusCota.premiada] as StatusCota[]).includes(cota.status)) return { resultado: 'pulada' };
  // Se a equipe já mexeu na venda pelo painel ("Transferir venda"), a escolha dela vale.
  if (await prisma.auditoriaEvento.findFirst({ where: { entidade: 'cota', entidadeId: cota.id, evento: 'cota.venda_transferida' }, select: { id: true } })) return { resultado: 'pulada' };
  const afiliado = await prisma.afiliado.findFirst({ where: { statusAprovacao: 'aprovado', usuario: { email: afiliadoEmail.toLowerCase() } }, select: { id: true, usuarioId: true, comissaoPadraoPct: true, usuario: { select: { nome: true } } } });
  if (!afiliado) return { resultado: 'aguardando' };
  // Regra do sistema: o afiliado nunca ganha comissão da própria compra.
  if (afiliado.usuarioId === cota.compradorId) return { resultado: 'pulada' };
  const pct = Number(afiliado.comissaoPadraoPct);
  const valores = amountsForPool(cota.bolao, cota.quantidade, pct);
  const base = Number(pagamento.valorTaxaAdmin);
  const comissao = Math.round(base * pct) / 100; // mesma conta da venda normal: taxa de administração × percentual
  let ligou = false;
  await prisma.$transaction(async (tx) => {
    const livre = await tx.cota.updateMany({ where: { id: cota.id, afiliadoReferenciaId: null }, data: { afiliadoReferenciaId: afiliado.id } });
    if (!livre.count) return;
    ligou = true;
    await tx.pagamento.update({ where: { id: pagamento.id }, data: { valorComissaoAfiliado: new Prisma.Decimal(comissao) } });
    if (comissao > 0) {
      await tx.comissao.create({ data: { afiliadoId: afiliado.id, cotaId: cota.id, valor: new Prisma.Decimal(comissao), baseCalculo: pagamento.valorTaxaAdmin, percentual: new Prisma.Decimal(pct), status: StatusComissao.pendente, observacao, criadoEm: pagamento.confirmadoEm ?? new Date() } });
    }
    await createInviteCommission(tx, { cotaId: cota.id, afiliadoId: afiliado.id, base });
    // O bolão aparece na lista de bolões do afiliado (se o envio se perdeu, volta aqui).
    const enviado = await tx.bolaoAfiliado.findUnique({ where: { bolaoId_afiliadoId: { bolaoId: cota.bolaoId, afiliadoId: afiliado.id } }, select: { id: true } });
    if (!enviado) await tx.bolaoAfiliado.create({ data: { bolaoId: cota.bolaoId, afiliadoId: afiliado.id, enviadoPor: cota.bolao.criadoPor, aceitoEm: pagamento.confirmadoEm ?? new Date() } });
    await tx.auditoriaEvento.create({ data: { entidade: 'cota', entidadeId: cota.id, evento: 'cota.afiliado_recuperado', payloadDepois: { chave, afiliadoId: afiliado.id, comissao, percentual: pct, conferencia: valores.affiliateCommission } } });
  });
  return ligou ? { resultado: 'ligada', afiliado: afiliado.usuario.nome, comissao } : { resultado: 'pulada' };
}

/** Quem comprou pelo afiliado vira cliente dele e entra no grupo dele (mesma regra das compras normais). */
export async function ligarClientesAosAfiliados(prisma: PrismaClient, log: (msg: string) => void) {
  const l = await linkAffiliateClients(prisma as unknown as PrismaService).catch(() => null);
  if (l && (l.clientes || l.membros)) log(`Clientes ligados aos afiliados: ${l.clientes} · entradas em grupos: ${l.membros}`);
}

/** Liga cada venda recuperada ao afiliado que a fez, com a comissão (só se ainda não tiver afiliado nem comissão). */
export async function atribuirAfiliados(prisma: PrismaClient, log: (msg: string) => void, vendas: VendaPerdida[] = VENDAS_DEZEMBRO_2026) {
  const r = { atribuidas: 0, aguardando: 0, erros: 0 };
  for (const v of vendas) {
    if (!v.afiliadoEmail) continue;
    try {
      const pagamento = await prisma.pagamento.findUnique({ where: { id: v.pagamentoId }, include: { cota: { include: { comissao: true, bolao: true } } } });
      if (!pagamento || pagamento.cota?.origemVenda !== 'recuperada') continue;
      const feito = await ligarVendaAoAfiliado(prisma, pagamento, v.afiliadoEmail, v.chave, 'Venda recuperada após a troca de servidor');
      if (feito.resultado === 'aguardando') r.aguardando++;
      if (feito.resultado === 'ligada') { r.atribuidas++; log(`Venda de ${v.nome} ligada ao afiliado ${feito.afiliado} (comissão R$ ${feito.comissao!.toFixed(2)})`); }
    } catch (e) {
      r.erros++;
      log(`Afiliado da venda ${v.chave} não ligado: ${e instanceof Error ? e.message : e}`);
    }
  }
  if (r.atribuidas) await ligarClientesAosAfiliados(prisma, log);
  return r;
}
