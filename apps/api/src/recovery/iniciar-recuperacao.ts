import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { PrismaClient } from '@prisma/client';
import { FocusNfseClient, focusFetch } from '../fiscal/nfse.focus';
import { CoraProvider } from '../payments/payment.provider';
import { CobrancaCora, atribuirAfiliados, recuperarVendas } from './vendas-dezembro-2026';
import { atribuirVendasDoAfiliado, garantirRecibos } from './vendas-afiliado-wesley';
import { reenviarAvisosParados } from './avisos-parados';

interface CoraFatura {
  id?: string; code?: string; total_amount?: number; total_paid?: number; occurrence_date?: string; created_at?: string;
  customer?: { name?: string; email?: string; document?: { identity?: string } };
  payments?: { finalized_at?: string }[];
}

/** Cobranças pagas na Cora entre 30/11 e 10/12/2026 (null se a Cora não responder). */
async function cobrancasCora(config: ConfigService): Promise<CobrancaCora[] | null> {
  if (!config.get<string>('CORA_CLIENT_ID', '')) return null;
  const cora = new CoraProvider(config);
  const ids: string[] = [];
  for (let pagina = 1; pagina <= 20; pagina++) {
    const res = await cora.request('GET', `/v2/invoices?state=PAID&start=2026-11-30&end=2026-12-10&page=${pagina}&perPage=100`);
    if (res.status >= 300) return null;
    const itens = (JSON.parse(res.body) as { items?: { id?: string }[] }).items ?? [];
    ids.push(...itens.map((i) => i.id).filter((i): i is string => Boolean(i)));
    if (itens.length < 100) break;
  }
  const lista: CobrancaCora[] = [];
  for (const id of new Set(ids)) {
    const res = await cora.request('GET', `/v2/invoices/${id}`);
    if (res.status >= 300) continue;
    const f = JSON.parse(res.body) as CoraFatura;
    const pago = f.payments?.find((p) => p.finalized_at)?.finalized_at ?? f.occurrence_date ?? f.created_at;
    lista.push({ id, codigo: String(f.code ?? ''), valor: (f.total_paid || f.total_amount || 0) / 100, pagoEm: pago ? new Date(pago) : null, nome: f.customer?.name ?? '', cpf: (f.customer?.document?.identity ?? '').replace(/\D/g, ''), email: (f.customer?.email ?? '').toLowerCase() });
  }
  return lista;
}

/** Ao iniciar, grava as vendas de dezembro/2026 que ficaram fora do banco (só as que ainda não existem). */
export function agendarRecuperacaoVendas(prisma: PrismaClient, config: ConfigService): void {
  if (config.get<string>('RECUPERACAO_VENDAS', 'sim') === 'nao' || process.env.NODE_ENV === 'test') return;
  const logger = new Logger('RecuperacaoVendas');
  const token = config.get<string>('NFSE_FOCUS_TOKEN', '').trim();
  const focus = token ? new FocusNfseClient(focusFetch(token, config.get<string>('NFSE_FOCUS_ENV', 'homologacao') === 'producao' ? 'producao' : 'homologacao', 20_000, config.get<string>('NFSE_FOCUS_BASE_URL', '').trim())) : null;
  let rodando = false;
  let avisosConferidos = false;
  const rodar = async () => {
    if (rodando) return;
    rodando = true;
    try {
      const r = await recuperarVendas(prisma, { cobrancas: () => cobrancasCora(config), focus, log: (m) => logger.log(m) });
      if (r.gravadas || r.erros) logger.log(`Recuperação de vendas: ${r.gravadas} gravadas, ${r.jaExistiam} já existiam, ${r.erros} com erro.`);
      // Afiliado: liga as vendas ao afiliado assim que ele estiver aprovado (confere de novo a cada 30 minutos).
      const a = await atribuirAfiliados(prisma, (m) => logger.log(m));
      if (a.atribuidas || a.erros) logger.log(`Afiliados das vendas recuperadas: ${a.atribuidas} ligadas, ${a.aguardando} aguardando aprovação do afiliado, ${a.erros} com erro.`);
      // Vendas do Wesley que já estavam no sistema sem o afiliado (conferidas com os comprovantes de Pix).
      const w = await atribuirVendasDoAfiliado(prisma, (m) => logger.log(m));
      if (w.ligadas || w.conferir || w.erros) logger.log(`Vendas do afiliado conferidas: ${w.ligadas} ligadas, ${w.jaLigadas} já estavam certas, ${w.conferir} para conferir, ${w.erros} com erro.`);
      // Recibos e avisos: o que ficou parado volta para a fila; quem nunca recebeu o recibo recebe agora (uma vez só).
      if (!avisosConferidos) {
        avisosConferidos = true;
        await reenviarAvisosParados(prisma, (m) => logger.log(m));
        await garantirRecibos(prisma, (m) => logger.log(m));
      }
    } catch (e) {
      logger.warn(`Recuperação de vendas não rodou: ${e instanceof Error ? e.message : e}`);
    } finally {
      rodando = false;
    }
  };
  setTimeout(() => void rodar(), 20_000).unref();
  setInterval(() => void rodar(), 30 * 60_000).unref();
}
