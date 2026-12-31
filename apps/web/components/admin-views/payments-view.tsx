'use client';
import { SaleReview } from '../sale-review';

import { poolCode } from '../../lib/pool-code';
import { modalityNames } from '../../lib/domain';
import { money, dateTime, statusLabel, statusClass, SectionHeading, Kpi, Panel, Empty, Table } from './shared';
import type { AdminCtx } from './shared';

/** Nome do bolão como o cliente vê: modalidade, concurso e grupo. */
function poolLabel(pool: any) {
  const contest = pool?.concurso;
  if (!contest) return '—';
  const name = `${modalityNames[contest.modalidade] ?? contest.modalidade}${contest.nomeEspecial ? ` ${contest.nomeEspecial}` : ''}`;
  return `${name} ${contest.numeroConcurso > 0 ? `#${contest.numeroConcurso}` : '(a definir)'}`;
}

export function PaymentsView({ ctx }: { ctx: AdminCtx }) {
  const { view, items } = ctx;
  const title = view === 'pagamentos' ? 'Pagamentos' : 'Recebimentos';
  // Totais do período e da busca (vêm da API, valem para todas as páginas da lista).
  const resumo = (ctx.payload as Record<string, any>)?.resumo as Record<string, { quantidade: number; valor: string; taxa: string; comissao: string }> | null | undefined;
  const count = (status: string) => resumo ? (resumo[status]?.quantidade ?? 0) : items.filter((item) => item.status === status).length;
  const hint = (status: string) => resumo?.[status] ? money(resumo[status]!.valor) : undefined;
  const ok = resumo?.confirmado;
  return <><SectionHeading title={title} /><div className="admin-kpi-grid admin-kpi-grid-four"><Kpi label="Confirmados" value={count('confirmado')} hint={hint('confirmado')} tone="green" /><Kpi label="Pendentes" value={count('pendente')} hint={hint('pendente')} tone="amber" /><Kpi label="Falhos" value={count('falhou')} tone="rose" /><Kpi label="Estornados" value={count('estornado')} hint={hint('estornado')} /></div>{ok && <div className="admin-mini-stats"><span>Vendas confirmadas <strong>{money(ok.valor)}</strong></span><span>Taxa de administração <strong>{money(ok.taxa)}</strong></span><span>Comissões <strong>{money(ok.comissao)}</strong></span></div>}<Panel title="Transações"><Table minWidth={1080}><thead><tr><th>Quem comprou</th><th>Bolão</th><th>Vendido por</th><th>Data</th><th>Valor</th><th>Taxa e comissão</th><th>Pagamento</th><th>Status</th></tr></thead><tbody>{items.map((item) => <tr key={item.id}><td><a className="admin-button admin-button-small" href={`/admin?view=cotas&busca=${item.cotaId}`}>Gerir conta</a><SaleReview kind="payment" row={item}/><strong>{item.cota?.titularNome ?? item.cota?.comprador?.nome ?? '—'}</strong>{item.cota?.comprador?.email && <small>{item.cota.comprador.email}</small>}</td><td><span>{poolLabel(item.cota?.bolao)}</span><small>{poolCode(item.cota?.bolaoId ?? item.cota?.bolao?.id)}</small>{item.cota?.bolao?.valorCota !== undefined && <span className="pool-price-tag">{money(item.cota.bolao.valorCota)} <span>/ cota</span></span>}{item.cota?.bolao?.grupo?.nome && <small>{item.cota.bolao.grupo.nome}</small>}<small>{item.cota?.quantidade ?? 1} {(item.cota?.quantidade ?? 1) === 1 ? 'cota' : 'cotas'}</small></td><td>{item.cota?.afiliadoReferencia ? <><span>{item.cota.afiliadoReferencia.usuario?.nome ?? 'Afiliado'}</span><small><code>{item.cota.afiliadoReferencia.codigoAfiliado}</code></small></> : <span className="status-chip">Venda direta</span>}</td><td className="td-nowrap">{dateTime(item.criadoEm)}{item.status === 'pendente' && item.vencimentoEm && <small>vence {dateTime(item.vencimentoEm)}</small>}</td><td className="td-nowrap"><strong>{money(item.valorBruto)}</strong></td><td className="td-nowrap"><span className="nowrap">Taxa {money(item.valorTaxaAdmin)}</span><small>Comissão {money(item.valorComissaoAfiliado)}</small></td><td className="td-nowrap"><span>{item.origem==='a_prazo'?'Crédito BL':statusLabel(item.metodo ?? 'pix')}</span><small><code>{item.pspTransactionId ?? item.id?.slice(0, 8)}</code></small></td><td><span className={statusClass(item.status)}>{statusLabel(item.status)}</span>{item.situacaoBoleto&&<small>{item.situacaoBoleto}</small>}{ctx.superAdmin&&<small><a href={'/admin?view=auditoria&registro='+item.id}>Histórico do pagamento</a></small>}</td></tr>)}</tbody></Table>{!items.length && <Empty title="Nenhum recebimento" />}</Panel></>;
}
