'use client';
import { useState } from 'react';
import { AccountCenter } from '../account-center';
import { SaleReview } from '../sale-review';

import { poolCode } from '../../lib/pool-code';
import { modalityNames } from '../../lib/domain';

import { ManualSaleForm, ShareActions } from '../admin-finance-tools';
import { CancellationRequests } from '../admin-cancellations';
import { ShareSaleCell } from './share-sale-transfer';
import { money, dateTime, statusLabel, statusClass, fetchAdmin, SectionHeading, Panel, Empty, Table } from './shared';
import type { AdminCtx } from './shared';

export function SharesView({ ctx }: { ctx: AdminCtx }) {
  const [selected,setSelected]=useState('');
  const current=ctx.items.find(x=>x.id===selected);
  const { items, setAttachFor, load, notify, superAdmin } = ctx;
  const isFailed = (item: Record<string, any>) => item.status === 'cancelada' || (item.status === 'reservada' && item.expiraReservaEm && new Date(item.expiraReservaEm).getTime() <= Date.now());
  const failedCount = items.filter(isFailed).length;
  async function removeShare(item: Record<string, any>) {
    if (!window.confirm('Excluir o registro desta compra que não se concluiu? Ela não conta como venda.')) return;
    try { await fetchAdmin(`/api/v1/admin/cotas/${item.id}`, { method: 'DELETE' }); notify('success', 'Registro excluído.'); await load(); }
    catch (error) { notify('error', error instanceof Error ? error.message : 'Não foi possível excluir.'); }
  }
  async function removeCompletely(item: Record<string, any>) {
    const paid = item.pagamento?.status === 'confirmado';
    const text = `Apagar de vez esta cota de ${item.titularNome}? Some da lista, o estoque do bolão volta${paid ? ', o pagamento confirmado é apagado do financeiro e o saldo/cashback usado é devolvido' : ''}. Não dá para desfazer. Use só para venda de teste.`;
    if (!window.confirm(text)) return;
    try { await fetchAdmin(`/api/v1/admin/cotas/${item.id}/definitivo`, { method: 'DELETE' }); notify('success', 'Cota apagada.'); await load(); }
    catch (error) { notify('error', error instanceof Error ? error.message : 'Não foi possível apagar a cota.'); }
  }
  async function purge() {
    if (!window.confirm(`Excluir os registros das compras que falharam, venceram ou foram canceladas (${failedCount} nesta lista)? Pagamentos confirmados nunca são apagados.`)) return;
    try { const result = await fetchAdmin('/api/v1/admin/cotas/limpar-falhas', { method: 'POST' }); notify('success', `${result.excluidas} registro(s) excluído(s)${result.mantidas ? `; ${result.mantidas} mantido(s) por segurança` : ''}.`); await load(); }
    catch (error) { notify('error', error instanceof Error ? error.message : 'Não foi possível limpar.'); }
  }
  return <><SectionHeading title="Central de contas · Cotas, notas e recibos" />
    {current&&<AccountCenter item={current} ctx={ctx} close={()=>setSelected('')}/>}
    <p>Busque pelo nome, e-mail, código do bolão ou ID da cota. Abra a conta para ver documentos e gerenciar a venda.</p>
    {items.length===1&&<button className="admin-button admin-button-primary" onClick={()=>setSelected(items[0]!.id)}>Abrir conta · {items[0]!.titularNome}</button>}<CancellationRequests notify={notify} onChanged={load} /><div style={{ marginBottom: 16 }}><ManualSaleForm onDone={load} notify={notify} /></div>{(ctx.payload as Record<string, any>)?.resumo && <div className="admin-mini-stats"><span>Vendas pagas <strong>{(ctx.payload as Record<string, any>).resumo.vendas}</strong></span><span>Cotas pagas <strong>{(ctx.payload as Record<string, any>).resumo.cotas}</strong></span><span>Valor <strong>{money((ctx.payload as Record<string, any>).resumo.valor)}</strong></span></div>}<Panel title="Cotas e reservas" action={failedCount > 0 ? <button className="admin-button admin-button-small admin-button-ghost" onClick={() => void purge()}>Limpar compras que falharam ({failedCount})</button> : undefined}><Table minWidth={1320}><thead><tr><th>Titular</th><th>Bolão e concurso</th><th>Quantidade</th><th>Valor</th><th>Status</th><th>Venda de (afiliado)</th><th>Reserva</th><th>Pagamento</th><th>Ações</th></tr></thead><tbody>{items.map((item) => <tr key={item.id}><td><button className="admin-button admin-button-small admin-button-primary" onClick={()=>setSelected(item.id)}>Gerir conta</button><SaleReview kind="share" row={item}/><strong>{item.titularNome||item.comprador?.nome}</strong>{item.comprador?.nome!==item.titularNome&&item.pagamento?.origem!=='a_prazo'&&item.origemVenda!=='cortesia'&&<small>Comprador · {item.comprador?.nome}</small>}<small className="nowrap">{item.titularCpf}</small></td><td>{item.bolao?.concurso ? <strong>{modalityNames[item.bolao.concurso.modalidade] ?? item.bolao.concurso.modalidade} {item.bolao.concurso.numeroConcurso > 0 ? `#${item.bolao.concurso.numeroConcurso}` : '(a definir)'}</strong> : '—'}{item.bolao?.valorCota !== undefined && <span className="pool-price-tag">{money(item.bolao.valorCota)} <span>/ cota</span></span>}<small>{item.bolao?.grupo?.nome ? `${item.bolao.grupo.nome} · ` : ''}{poolCode(item.bolao?.id)}</small></td><td>{item.quantidade}</td><td className="td-nowrap">{money(item.valorPago)}</td><td><span className={statusClass(item.status)}>{statusLabel(item.status)}</span></td><td><ShareSaleCell item={item} onDone={load} notify={notify} /></td><td className="td-date">{dateTime(item.expiraReservaEm)}</td><td>{item.pagamento ? <span className={statusClass(item.pagamento.status)}>{statusLabel(item.pagamento.status)}</span> : '—'}</td><td><div className="admin-row-actions">{item.pagamento?.origem==='venda_bl'?null:item.pagamento?.origem==='a_prazo'?<button className="admin-button" onClick={()=>setSelected(item.id)}>Gerir venda a prazo</button>:<><ShareActions item={item} onDone={load} notify={notify} />{superAdmin && !isFailed(item) && <button className="admin-button admin-button-small admin-button-danger" onClick={() => void removeCompletely(item)}>Apagar cota</button>}{isFailed(item) && <button className="admin-button admin-button-small admin-button-ghost" onClick={() => void removeShare(item)}>Excluir registro</button>}</>}{item.bolao?.id && <button className="admin-button admin-button-small admin-button-ghost" onClick={() => setAttachFor({ pool: { id: item.bolao.id, modalidade: item.bolao.concurso?.modalidade, concurso: item.bolao.concurso?.numeroConcurso, status: item.bolao.status }, share: item })}>Anexos da cota</button>}</div></td></tr>)}</tbody></Table>{!items.length && <Empty title="Nenhuma cota encontrada" />}</Panel></>;
}
