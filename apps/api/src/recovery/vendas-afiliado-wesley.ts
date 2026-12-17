/**
 * Vendas do afiliado Wesley Batista Pereira que estão no sistema sem o afiliado.
 *
 * Conferidas uma a uma com os comprovantes de Pix que o Wesley mandou e com o extrato da conta Cora:
 * mesmo nome, mesmo dia, mesmo horário (diferença de 1 a 2 minutos entre o Pix e a confirmação) e R$ 36,00.
 * Cada venda é achada pelo e-mail de quem comprou, pelo dia (horário de Brasília) e pelo valor pago.
 * Se houver mais de uma compra que sirva, nada é feito e fica o aviso para a equipe conferir.
 */
import { Prisma, PrismaClient, StatusCota, StatusPagamento } from '@prisma/client';
import { ligarClientesAosAfiliados, ligarVendaAoAfiliado } from './vendas-dezembro-2026';

export interface VendaDoAfiliado { chave: string; dia: string; nome: string; email: string; valor: number; afiliadoEmail: string }

const WESLEY = 'wesleypb696@gmail.com';

export const VENDAS_WESLEY: VendaDoAfiliado[] = [
  { chave: 'wesley-01', dia: '2026-11-16', nome: 'Lucimar Machado de Oliveira Germano', email: 'lucimargermano3@gmail.com', valor: 36, afiliadoEmail: WESLEY },
  { chave: 'wesley-02', dia: '2026-11-16', nome: 'Helio Silva de Araujo Oliveira', email: 'heliosilva81@hotmail.com', valor: 36, afiliadoEmail: WESLEY },
  { chave: 'wesley-03', dia: '2026-11-16', nome: 'Alexandre Matos Maranes', email: 'alexandre.matos761@gmail.com', valor: 36, afiliadoEmail: WESLEY },
  { chave: 'wesley-04', dia: '2026-11-17', nome: 'Leandro Teles', email: 'leandrojt1@gmail.com', valor: 36, afiliadoEmail: WESLEY },
  { chave: 'wesley-05', dia: '2026-11-17', nome: 'Josebel Antonio de Freitas Costa', email: 'josebelacosta@gmail.com', valor: 36, afiliadoEmail: WESLEY },
  { chave: 'wesley-06', dia: '2026-11-23', nome: 'Milene Gomes da Silva', email: 'milenegmes@gmail.com', valor: 36, afiliadoEmail: WESLEY },
  { chave: 'wesley-07', dia: '2026-11-23', nome: 'Luiz Carlos Martins da Silva', email: 'carlosmartinsdasilval6@gmail.com', valor: 36, afiliadoEmail: WESLEY },
  { chave: 'wesley-08', dia: '2026-11-23', nome: 'Leonardo Chaves', email: 'leonardochavess@gmail.com', valor: 36, afiliadoEmail: WESLEY },
  { chave: 'wesley-09', dia: '2026-11-24', nome: 'Danielle Ribeiro de Sousa Martins', email: 'dani.rsousamartins@gmail.com', valor: 36, afiliadoEmail: WESLEY },
  { chave: 'wesley-10', dia: '2026-11-25', nome: 'André Martins Abdon', email: 'andremartinsabdon256@gmail.com', valor: 36, afiliadoEmail: WESLEY },
  { chave: 'wesley-11', dia: '2026-11-27', nome: 'Amarildo Cardoso Chaves', email: 'amarildocardosochaves@gmail.com', valor: 36, afiliadoEmail: WESLEY },
  { chave: 'wesley-12', dia: '2026-12-11', nome: 'Rogério Siqueira', email: 'rogeriominocarrosdf@gmail.com', valor: 36, afiliadoEmail: WESLEY },
  { chave: 'wesley-13', dia: '2026-12-11', nome: 'Carlos Henrique Lima Alves', email: 'carlinhosmoveis123.rr@gmail.com', valor: 36, afiliadoEmail: WESLEY },
  { chave: 'wesley-14', dia: '2026-12-11', nome: 'Fernanda Tolentino Caixeta', email: 'fertolentino@yahoo.com.br', valor: 36, afiliadoEmail: WESLEY },
  { chave: 'wesley-15', dia: '2026-12-16', nome: 'Elias André Ferreira de Souza', email: 'eliasandre.souza@gmail.com', valor: 36, afiliadoEmail: WESLEY },
];

const PAID: StatusCota[] = [StatusCota.paga, StatusCota.registrada, StatusCota.apurada, StatusCota.premiada];

export async function atribuirVendasDoAfiliado(prisma: PrismaClient, log: (msg: string) => void, vendas: VendaDoAfiliado[] = VENDAS_WESLEY) {
  const r = { ligadas: 0, jaLigadas: 0, aguardando: 0, conferir: 0, erros: 0 };
  for (const v of vendas) {
    try {
      const inicio = new Date(`${v.dia}T00:00:00.000-03:00`);
      const fim = new Date(`${v.dia}T23:59:59.999-03:00`);
      const candidatos = await prisma.pagamento.findMany({
        where: { status: StatusPagamento.confirmado, cota: { comprador: { email: v.email.toLowerCase() }, status: { in: PAID }, criadoEm: { gte: inicio, lte: fim } } },
        include: { cota: { include: { comissao: true, bolao: true } } },
      });
      const doValor = candidatos.filter((p) => Math.abs(Number(p.valorBruto) - v.valor) < 0.005);
      if (!doValor.length) { r.conferir++; log(`Venda de ${v.nome} (${v.dia}) não encontrada no sistema: conferir.`); continue; }
      if (doValor.every((p) => p.cota?.afiliadoReferenciaId)) { r.jaLigadas++; continue; }
      const livres = doValor.filter((p) => !p.cota?.afiliadoReferenciaId);
      if (livres.length > 1) { r.conferir++; log(`Venda de ${v.nome} (${v.dia}): ${livres.length} compras iguais no dia, nada feito. Conferir no painel.`); continue; }
      const feito = await ligarVendaAoAfiliado(prisma, livres[0]!, v.afiliadoEmail, v.chave, 'Venda do afiliado conferida com o comprovante de Pix');
      if (feito.resultado === 'ligada') { r.ligadas++; log(`Venda de ${v.nome} ligada ao afiliado ${feito.afiliado} (comissão R$ ${feito.comissao!.toFixed(2)})`); }
      else if (feito.resultado === 'aguardando') r.aguardando++;
      else r.jaLigadas++;
    } catch (e) {
      r.erros++;
      log(`Venda ${v.chave} (${v.nome}) não ligada: ${e instanceof Error ? e.message : e}`);
    }
  }
  if (r.ligadas) await ligarClientesAosAfiliados(prisma, log);
  return r;
}

/**
 * Recibo de cada venda da lista: quem nunca recebeu o aviso "Pagamento confirmado" (com o recibo na conta e por e-mail)
 * recebe agora, igual a uma compra normal. Quem já recebeu, ou tem o envio na fila, não recebe de novo.
 */
export async function garantirRecibos(prisma: PrismaClient, log: (msg: string) => void, vendas: VendaDoAfiliado[] = VENDAS_WESLEY, agora = new Date()) {
  let criados = 0;
  for (const v of vendas) {
    try {
      const pagamentos = await prisma.pagamento.findMany({
        where: { status: StatusPagamento.confirmado, cota: { comprador: { email: v.email.toLowerCase() }, status: { in: PAID }, criadoEm: { gte: new Date(`${v.dia}T00:00:00.000-03:00`), lte: new Date(`${v.dia}T23:59:59.999-03:00`) } } },
        include: { cota: { include: { bolao: { include: { jogos: { orderBy: { ordem: 'asc' } } } } } } },
      });
      for (const pagamento of pagamentos.filter((p) => Math.abs(Number(p.valorBruto) - v.valor) < 0.005)) {
        const cota = pagamento.cota!;
        const avisos = await prisma.notificacao.findMany({ where: { usuarioId: cota.compradorId, tipo: 'pagamento.confirmado', payload: { path: ['cotaId'], equals: cota.id } }, select: { enviadoEm: true, criadoEm: true } });
        const enviado = avisos.some((a) => a.enviadoEm);
        const naFila = avisos.some((a) => !a.enviadoEm && a.criadoEm > new Date(agora.getTime() - 6 * 86_400_000));
        if (enviado || naFila) continue;
        const valor = Number(pagamento.valorBruto).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
        const jogos = (cota.bolao.jogos ?? []).map((g) => ({ ordem: g.ordem, numeros: g.numeros }));
        await prisma.notificacao.create({ data: { usuarioId: cota.compradorId, canal: 'push', tipo: 'pagamento.confirmado', payload: { titulo: 'Pagamento confirmado', mensagem: `Recebemos ${valor}. Consulte o recibo interno e os arquivos disponíveis na sua conta. A confirmação do pagamento não substitui o comprovante oficial de registro da aposta.`, link: '/minha-conta', cotaId: cota.id, jogos, valorJogo: pagamento.valorCustoBilhete.toFixed(2), taxaAdministracao: pagamento.valorTaxaAdmin.toFixed(2) } as Prisma.InputJsonValue } });
        criados++;
        log(`Recibo enviado para ${v.nome} (compra de ${v.dia.split('-').reverse().join('/')})`);
      }
    } catch (e) {
      log(`Recibo de ${v.nome} não enviado: ${e instanceof Error ? e.message : e}`);
    }
  }
  return criados;
}
