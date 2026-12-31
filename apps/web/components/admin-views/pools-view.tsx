'use client';

import { useCanOpen } from '../staff-gate';
import { OwnerOperations } from '../owner-operations';
import { PoolDetail } from '../admin-crm-tools';
import { poolCode } from '../../lib/pool-code';
import Link from 'next/link';
import { Fragment, useCallback, useState } from 'react';
import { PoolWizard as SimplePoolWizard } from '../pool-wizard';
import { RowMenu } from '../admin-row-menu';
import { PoolResultCard } from '../pool-games-result';
import { modalityNames } from '../../lib/domain';
import { money, dateTime, statusLabel, statusClass, poolForAttachments, fetchAdmin, SectionHeading, Panel, Empty, Table } from './shared';
import { PoolTransferPanel } from './pool-transfer-panel';
import { PoolDistributionPanel } from './pool-distribution-panel';
import { PoolCheckPanel } from './pool-check-panel';
import { ShareMenu } from '../share-menu';
import type { AdminCtx } from './shared';

const POOL_TABS: ReadonlyArray<readonly [string, string, readonly string[] | null]> = [
  ['andamento', 'Em andamento', ['rascunho', 'aberto']],
  ['aberto', 'Abertos', ['aberto']],
  ['parados', 'Para resolver', []],
  ['rascunho', 'Rascunhos', ['rascunho']],
  ['fechado', 'Vendas encerradas', ['fechado']],
  ['registrado', 'Registrados', ['registrado']],
  ['apurado', 'Apurados', ['apurado']],
  ['cancelado', 'Cancelados', ['cancelado']],
  ['teste', 'Teste', []],
  ['arquivados', 'Arquivados', []],
  ['', 'Todos', null],
];

export function PoolsView({ ctx }: { ctx: AdminCtx }) {
  const { items, busy, showPoolForm, setShowPoolForm, editingPool, setEditingPool, contests, groupId, setAttachFor, load, execute, notify } = ctx;
  const canSell=useCanOpen()('vender-prazo')||ctx.superAdmin;
  const [grantPool,setGrantPool] = useState<{id:string;price:number}|null>(null);
  const [sheet, setSheet] = useState<string | null>(null);
  const closeSheet = useCallback(() => setSheet(null), []);
  const sheetPool = items.find(item => item.id === sheet);
  const [definingPool, setDefiningPool] = useState<Record<string, any> | null>(null);
  const [sharingPool, setSharingPool] = useState<Record<string, any> | null>(null);
  const [numbersText, setNumbersText] = useState('');
  const [movingPool, setMovingPool] = useState<Record<string, any> | null>(null);
  const [moveTo, setMoveTo] = useState('');
  async function submitMove() {
    if (!movingPool || !moveTo) { notify('error', 'Escolha o novo concurso.'); return; }
    try {
      await fetchAdmin(`/api/v1/admin/boloes/${movingPool.id}/trocar-concurso`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ concursoId: moveTo }) });
      notify('success', 'Concurso trocado. Revise o bolão e publique de novo, se precisar.');
      setMovingPool(null); setMoveTo(''); await load();
    } catch (error) { notify('error', error instanceof Error ? error.message : 'Não foi possível trocar o concurso.'); }
  }
  const [definingBusy, setDefiningBusy] = useState(false);
  async function submitNumbers() {
    if (!definingPool) return;
    const jogos = numbersText.trim().split(/\n+/).filter(Boolean).map((line, index) => ({ ordem: index + 1, numeros: line.trim().split(/[\s,;]+/).map(Number) }));
    if (!jogos.length || jogos.some((game) => game.numeros.some((n) => !Number.isInteger(n)))) { notify('error', 'Digite um jogo por linha, só com números.'); return; }
    setDefiningBusy(true);
    try {
      const result = await fetchAdmin(`/api/v1/admin/boloes/${definingPool.id}/numeros`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jogos }) });
      notify('success', result?.aviso ? `Números definidos. ${result.aviso}` : 'Números definidos. Quem já comprou foi avisado.');
      setDefiningPool(null); setNumbersText(''); await load();
    } catch (error) { notify('error', error instanceof Error ? error.message : 'Não foi possível definir os números.'); }
    finally { setDefiningBusy(false); }
  }
  const noNumbers = (item: Record<string, any>) => !(item.jogos?.length) && !(item.numerosApostados?.length) && ['rascunho', 'aberto', 'fechado'].includes(item.status);
  const openRecord = sheetPool && !noNumbers(sheetPool) && ['aberto', 'fechado', 'registrado', 'apurado'].includes(sheetPool.status)
    ? () => { closeSheet(); setAttachFor({ pool: poolForAttachments(sheetPool) }); }
    : undefined;
  async function removePool(item: Record<string, any>) {
    try {
      const preview = await fetchAdmin(`/api/v1/admin/boloes/${item.id}/exclusao`);
      if (!preview.podeExcluir) { notify('error', `Não dá para excluir: ${(preview.bloqueios ?? []).join('; ')}. Houve movimento real, então o histórico fica guardado.`); return; }
      const lines = (preview.avisos ?? []) as string[];
      const text = lines.length ? `Excluir este bolão de vez?\n\nSerá apagado:\n- ${lines.join('\n- ')}\n\nNão dá para desfazer.` : 'Excluir este bolão de vez? Não dá para desfazer.';
      if (!window.confirm(text)) return;
      await execute(`/api/v1/admin/boloes/${item.id}/sem-movimentacao${lines.length ? '?forcar=true' : ''}`, { method: 'DELETE' }, 'Bolão excluído.');
    } catch (error) { notify('error', error instanceof Error ? error.message : 'Não foi possível excluir.'); }
  }
  // Teste, vitrine e arquivo.
  const [checking, setChecking] = useState<Record<string, any> | null>(null);
  const control = (item: Record<string, any>, body: Record<string, boolean>, done: string) => execute(`/api/v1/admin/boloes/${item.id}/controle`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, done);
  /** Link de venda no site (o painel fica no endereço admin.; o site é o mesmo endereço sem ele). */
  const saleLink = (item: Record<string, any>) => {
    const { protocol, hostname, port } = window.location;
    const host = hostname.startsWith('admin.') ? hostname.slice(6) : hostname;
    return `${protocol}//${host}${port ? `:${port}` : ''}/boloes/${item.id}`;
  };
  async function copyLink(item: Record<string, any>) {
    const link = saleLink(item);
    try { await navigator.clipboard.writeText(link); notify('success', 'Link de venda copiado.'); }
    catch { window.prompt('Copie o link de venda:', link); }
  }
  const staffItems = items.filter((item) => item.origem !== 'afiliado');
  const affiliateItems = items.filter((item) => item.origem === 'afiliado');
  const sumOf = (list: Array<Record<string, any>>, key: 'pagas' | 'disponiveis' | 'arrecadado') => list.reduce((sum, item) => sum + Number(item.indicadores?.[key] ?? 0), 0);
  const tableHead = <thead><tr><th>Bolão</th><th>Jogos e registro</th><th>Cotas</th><th>Valores</th><th>Venda</th><th>Status</th><th className="th-actions">Ações</th></tr></thead>;
  const [offering, setOffering] = useState<Record<string, any> | null>(null);
  const [transferring, setTransferring] = useState<Record<string, any> | null>(null);
  const [distributing, setDistributing] = useState<Record<string, any> | null>(null);
  // Enviar os jogos do bolão para a lotérica parceira registrar.
  const [sendingToLottery, setSendingToLottery] = useState<Record<string, any> | null>(null);
  const [lotteries, setLotteries] = useState<Array<Record<string, any>>>([]);
  const [lotteryId, setLotteryId] = useState('');
  async function openLottery(item: Record<string, any>) {
    try {
      const data = await fetchAdmin('/api/v1/admin/lotericas/painel');
      const active = ((data?.items ?? []) as Array<Record<string, any>>).filter((row) => row.statusContrato === 'ativo' && row.acesso);
      if (!active.length) { notify('error', 'Não há lotérica ativa com acesso. Cadastre em Operação → Lotéricas.'); return; }
      setLotteries(active); setLotteryId(String(item.lotericaParceira?.id ?? active[0]?.id ?? '')); setSendingToLottery(item);
    } catch (error) { notify('error', error instanceof Error ? error.message : 'Não foi possível abrir as lotéricas.'); }
  }
  async function submitLottery(remove = false) {
    if (!sendingToLottery) return;
    try {
      await fetchAdmin(`/api/v1/admin/lotericas/boloes/${sendingToLottery.id}/enviar`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ lotericaId: remove ? null : lotteryId }) });
      notify('success', remove ? 'Bolão retirado da lotérica.' : 'Jogos enviados. A lotérica foi avisada.');
      setSendingToLottery(null); await load();
    } catch (error) { notify('error', error instanceof Error ? error.message : 'Não foi possível enviar.'); }
  }
  const [officialGroups, setOfficialGroups] = useState<Array<Record<string, any>>>([]);
  const [offerGroupId, setOfferGroupId] = useState('');
  async function openOffer(item: Record<string, any>) {
    try {
      const data = await fetchAdmin('/api/v1/admin/grupos?page=1&pageSize=100');
      const official = ((data?.items ?? []) as Array<Record<string, any>>).filter((group) => group.tipo === 'oficial');
      if (!official.length) { notify('error', 'Não há grupo oficial da BL cadastrado.'); return; }
      setOfficialGroups(official); setOfferGroupId(String(official[0]?.id ?? '')); setOffering(item);
    } catch (error) { notify('error', error instanceof Error ? error.message : 'Não foi possível abrir os grupos.'); }
  }
  async function submitOffer() {
    if (!offering || !offerGroupId) return;
    try {
      await fetchAdmin(`/api/v1/admin/boloes/${offering.id}/oferta-bl`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ grupoId: offerGroupId }) });
      notify('success', 'As cotas livres agora também são vendidas no grupo da BL.');
      setOffering(null); await load();
    } catch (error) { notify('error', error instanceof Error ? error.message : 'Não foi possível oferecer as cotas.'); }
  }
  // Abas de situação: cada clique mostra só aquele grupo de bolões, com a quantidade de cada um.
  const statusTotals = (ctx.payload as Record<string, any>)?.resumoStatus as Record<string, number> | null | undefined;
  // "Em andamento", "Abertos" e "Para resolver" dependem do horário limite do concurso: a contagem vem pronta da API.
  const tabTotals = (ctx.payload as Record<string, any>)?.resumoAbas as Record<string, number> | null | undefined;
  const countFor = (statuses: readonly string[] | null, key?: string) => key && tabTotals && typeof tabTotals[key] === 'number' ? tabTotals[key] : key === 'parados' ? null : !statusTotals ? null : (statuses ?? Object.keys(statusTotals)).reduce((sum, name) => sum + (statusTotals[name] ?? 0), 0);
  const contestPassed = (item: Record<string, any>) => Boolean(item.resultado?.numerosSorteados?.length) || (item.concurso?.cutoffAt ? new Date(item.concurso.cutoffAt).getTime() <= Date.now() : false);
  const renderRow = (item: Record<string, any>) => {
    const isDraft = item.status === 'rascunho';
    const pendingApproval = isDraft && Boolean(item.aprovacao?.solicitadaEm);
    const publishLabel = pendingApproval ? 'Aprovar e abrir venda' : 'Publicar';
    const publishDone = pendingApproval ? 'Bolão aprovado e aberto para venda.' : 'Bolão publicado.';
    return <Fragment key={item.id}><tr>
      <td className="cell-wrap" data-label="Bolão"><button type="button" className="admin-link-button bl-pool-code" onClick={() => setSheet(item.id)}>Ficha · {poolCode(item.id)}</button><strong>{modalityNames[item.concurso?.modalidade] ?? item.concurso?.modalidade ?? '—'}</strong><span className="pool-price-tag">{money(item.valorCota)} <span>/ cota</span></span><small>{item.concurso?.nomeEspecial ? `${item.concurso.nomeEspecial} · ` : ''}{item.concurso ? (item.concurso.numeroConcurso > 0 ? `#${item.concurso.numeroConcurso}` : 'número a definir') : '—'}</small><small>{item.criador?.nome ?? '—'} · {dateTime(item.criadoEm)}</small>{item.origem === 'afiliado' && item.grupo?.nome ? <small>grupo {item.grupo.nome}</small> : null}{item.distribuicao && (item.distribuicao.afiliados > 0 || item.distribuicao.links > 0) ? <small>enviado {item.distribuicao.enviadoPor?.length ? `por ${item.distribuicao.enviadoPor.join(', ')} ` : ''}· {item.distribuicao.afiliados} afiliado(s) com o bolão</small> : null}</td>
      <td className="cell-wrap" data-label="Jogos e registro">{noNumbers(item) ? <strong>Números a definir</strong> : <strong>{item.indicadores?.jogos ?? item.jogos?.length ?? 0} jogo(s){item.jogos?.[0]?.quantidadeDezenas ? ` de ${item.jogos[0].quantidadeDezenas}` : ''}</strong>}{item.registro?.registrado ? <span className="status-chip status-success">Registrado</span> : <span className="status-chip status-warning">Aguardando registro</span>}<small>{item.registro?.arquivos ? `${item.registro.arquivos} arquivo(s)` : 'sem comprovante'}</small></td>
      <td className="cell-wrap" data-label="Cotas"><strong>{item.cotasIlimitadas ? 'Ilimitadas' : `${item.indicadores?.disponiveis ?? 0} livres`}</strong><small>{item.cotasIlimitadas ? 'sem estoque máximo' : `${item.totalCotas ?? 0} no total`}</small><small>{item.indicadores?.pagas ?? 0} pagas · {item.indicadores?.reservadas ?? 0} reservadas</small></td>
      <td className="cell-wrap" data-label="Valores"><strong>{money(item.valorCota)} <span className="muted">/ cota</span></strong><small>prevista {money(item.indicadores?.receitaPrevista)}</small></td>
      <td className="cell-wrap" data-label="Venda"><strong>até {dateTime(item.limiteVenda ?? item.janelaVenda?.fimEm ?? item.concurso?.cutoffAt)}</strong><small>desde {dateTime(item.janelaVenda?.inicioEm ?? item.criadoEm)}</small></td>
      <td className="cell-wrap" data-label="Status"><span className={statusClass(item.status)}>{isDraft && pendingApproval ? 'Aguardando aprovação' : statusLabel(item.status)}</span>{item.teste && <span className="status-chip status-info">Teste</span>}{item.arquivadoEm && <span className="status-chip status-info">Arquivado</span>}{item.ocultoVitrine && !item.teste && !item.arquivadoEm && <small>fora da vitrine · vende pelo link</small>}{item.aprovacao?.aprovadoEm && <small>aprovado pela administração</small>}{item.ofertaBlGrupo && <small>cotas livres na BL · {item.ofertaBlGrupo.nome}</small>}{item.lotericaParceira && item.lotericaEnviadoEm && <small>lotérica {item.lotericaParceira.razaoSocial} · {item.lotericaVistoEm ? 'já abriu' : 'ainda não abriu'}</small>}{item.liberacao?.condicional && <small>{item.liberacao.liberado ? 'cotas liberadas' : `libera com prêmio de ${money(item.liberacao.gatilho)}`}{!item.liberacao.liberado && Number(item.indicadores?.interessados) > 0 ? ` · ${item.indicadores.interessados} pediram aviso` : ''}</small>}</td>
      <td className="td-actions"><div className="row-actions-main">
        <a className="admin-button admin-button-small" href={`/admin?view=cotas&busca=${poolCode(item.id)}`}>Gerir cotas</a>
        {canSell && item.status==='aberto' && !item.arquivadoEm && <button type="button" className="admin-button admin-button-small" onClick={()=>setGrantPool({id:item.id,price:Number(item.valorCota)})}>{ctx.superAdmin?'Cortesia ou a prazo':'Vender a prazo'}</button>}
        {isDraft
          ? <button type="button" className="admin-button admin-button-small admin-button-primary" onClick={() => execute(`/api/v1/admin/boloes/${item.id}/publicar`, { method: 'POST' }, publishDone)}>{publishLabel}</button>
          : noNumbers(item)
            ? <button type="button" className="admin-button admin-button-small admin-button-primary" onClick={() => { setDefiningPool(item); setNumbersText(''); }}>Definir números</button>
            : item.status !== 'cancelado'
              ? <button type="button" className="admin-button admin-button-small" onClick={() => setAttachFor({ pool: poolForAttachments(item) })}>Registro</button>
              : null}
        {item.status === 'aberto' && !item.arquivadoEm && <button type="button" className="admin-button admin-button-small share-trigger" onClick={() => setSharingPool(item)} title="Enviar o link de venda por WhatsApp, Instagram, e-mail e outros"><span aria-hidden="true">↗</span> Compartilhar</button>}
        <RowMenu items={[
          { label: 'Fechar bolão', hint: 'Encerra a venda agora', hidden: item.status !== 'aberto', onClick: () => { void execute(`/api/v1/admin/boloes/${item.id}/fechar`, { method: 'POST' }, 'Bolão fechado.'); } },
          { label: 'Reabrir venda', hint: 'Concurso ainda aberto', hidden: item.status !== 'fechado' || contestPassed(item), onClick: () => { void execute(`/api/v1/admin/boloes/${item.id}/reabrir`, { method: 'POST' }, 'Venda reaberta.'); } },
          { label: item.lotericaEnviadoEm ? 'Trocar lotérica' : 'Enviar para lotérica', hint: 'A lotérica registra e manda o comprovante', hidden: !['rascunho', 'aberto', 'fechado'].includes(item.status), onClick: () => { void openLottery(item); } },
          { label: 'Ver página do bolão', href: `/boloes/${item.id}`, hidden: false },
          { label: 'Copiar link de venda', hint: item.teste ? 'Bolão de teste: só a equipe compra' : 'Para enviar aos clientes', hidden: item.status === 'cancelado' || Boolean(item.arquivadoEm), onClick: () => { void copyLink(item); } },
          { label: 'Compartilhar link de venda', hint: 'WhatsApp, Instagram, e-mail e outros', hidden: item.status === 'cancelado' || Boolean(item.arquivadoEm), onClick: () => setSharingPool(item) },
          { label: 'Conferir bolão', hint: 'Cotas, pagamentos, notas e comissões', onClick: () => setChecking(item) },
          { label: item.ocultoVitrine ? 'Mostrar na vitrine' : 'Tirar da vitrine', hint: item.ocultoVitrine ? 'Volta para a página principal' : 'Some do site; o link continua vendendo', hidden: Boolean(item.teste) || Boolean(item.arquivadoEm) || item.status === 'cancelado', onClick: () => { void control(item, { vitrine: Boolean(item.ocultoVitrine) }, item.ocultoVitrine ? 'O bolão voltou para a vitrine.' : 'Bolão fora da vitrine. O link continua vendendo.'); } },
          { label: item.teste ? 'Tirar marca de teste' : 'Marcar como teste', hint: item.teste ? 'Volta a aparecer no site' : 'Some do site; só a equipe compra', hidden: Boolean(item.arquivadoEm) || (!item.teste && Number(item.indicadores?.pagas) > 0), onClick: () => { void control(item, { teste: !item.teste }, item.teste ? 'Marca de teste retirada.' : 'Bolão marcado como teste.'); } },
          { label: item.arquivadoEm ? 'Desarquivar' : 'Arquivar', hint: item.arquivadoEm ? 'Volta para as listas' : 'Sai das listas; fica no histórico', hidden: !item.arquivadoEm && item.status === 'aberto' && !contestPassed(item) && !item.teste, onClick: () => { void control(item, { arquivado: !item.arquivadoEm }, item.arquivadoEm ? 'Bolão desarquivado.' : 'Bolão arquivado.'); } },
          { label: 'Comprovantes', onClick: () => setAttachFor({ pool: poolForAttachments(item) }), hint: 'Enviar ou ver os arquivos' },
          { label: 'Controle de cotas', onClick: () => setSheet(item.id) },
          { label: 'Editar', onClick: () => setEditingPool(item), hidden: !['rascunho', 'aberto'].includes(item.status) },
          { label: 'Trocar concurso', hint: 'Bolão sem venda paga', hidden: !['rascunho', 'aberto', 'fechado'].includes(item.status), onClick: () => { setMovingPool(item); setMoveTo(''); } },
          { label: 'Liberar cotas agora', hidden: !(item.liberacao?.condicional && !item.liberacao.liberado && ['aberto', 'rascunho'].includes(item.status)), onClick: () => { if (window.confirm('Liberar as cotas deste bolão agora, sem esperar o prêmio atingir o gatilho?')) void execute(`/api/v1/admin/boloes/${item.id}/liberar`, { method: 'POST' }, 'Cotas liberadas.'); } },
          { label: 'Oferecer cotas livres nos grupos da BL', hint: 'Bolão de afiliado', hidden: !(item.origem === 'afiliado' && item.status === 'aberto' && !item.ofertaBlGrupo), onClick: () => { void openOffer(item); } },
          { label: 'Enviar para afiliados', hint: 'Link para o afiliado vender', hidden: item.origem === 'afiliado' || !['aberto', 'fechado', 'registrado', 'apurado'].includes(item.status) || !(item.status === 'aberto' || item.distribuicao?.afiliados || item.distribuicao?.links), onClick: () => setDistributing(item) },
          { label: 'Transferir cotistas ou devolver', hint: 'Outro bolão com o mesmo valor', hidden: !['aberto', 'fechado'].includes(item.status) || !(Number(item.indicadores?.pagas) > 0), onClick: () => setTransferring(item) },
          { label: 'Devolver cotas ao afiliado', hidden: !item.ofertaBlGrupo, onClick: () => { if (window.confirm('Voltar a vender as cotas livres só pelo grupo do afiliado?')) void execute(`/api/v1/admin/boloes/${item.id}/oferta-bl`, { method: 'DELETE' }, 'As cotas livres voltaram para o grupo do afiliado.'); } },
          { label: 'Novo lote (duplicar)', onClick: () => execute(`/api/v1/admin/boloes/${item.id}/duplicar`, { method: 'POST' }, 'Novo lote criado como rascunho. Revise os jogos e publique.') },
          { label: 'Recusar pedido', hidden: !pendingApproval, onClick: () => { const motivo = window.prompt('Por que não aprovar? O afiliado vai receber este recado.'); if (motivo && motivo.trim().length >= 3) void execute(`/api/v1/admin/boloes/${item.id}/recusar`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ motivo: motivo.trim() }) }, 'Pedido recusado. O afiliado foi avisado.'); } },
          { label: 'Cancelar bolão', danger: true, hidden: ['registrado', 'apurado', 'cancelado'].includes(item.status), onClick: () => { if (window.confirm('Cancelar este bolão?')) void execute(`/api/v1/admin/boloes/${item.id}`, { method: 'DELETE' }, 'Bolão cancelado.'); } },
          { label: 'Excluir bolão', danger: true, disabled: busy, hint: 'Só se não houve venda paga', onClick: () => { void removePool(item); } },
        ]} />
      </div></td>
    </tr>{item.resultado?.numerosSorteados?.length > 0 && <tr className="pool-result-row"><td colSpan={7} data-label="Resultado">
      {(() => { const games = (item.jogos?.length ? item.jogos : item.numerosApostados?.length ? [{ ordem: 1, numeros: item.numerosApostados }] : []).map((game: { ordem: number; numeros: number[] }) => ({ ordem: game.ordem, numeros: game.numeros })); return <PoolResultCard
        title={`Resultado do concurso ${item.concurso?.numeroConcurso ?? ''} · CAIXA`}
        subtitle={`Sorteados: ${item.resultado.numerosSorteados.map((n: number) => String(n).padStart(2, '0')).join(' · ')}`}
        details={[`${games.length} ${games.length === 1 ? 'jogo' : 'jogos'}`]}
        drawn={item.resultado.numerosSorteados} second={item.resultado.numerosSegundoSorteio ?? []}
        games={games} open={games.length <= 1} moreHref={`/boloes/${item.id}`} />; })()}
    </td></tr>}</Fragment>;
  };
  return <>{canSell && grantPool && <OwnerOperations poolId={grantPool.id} unitPrice={grantPool.price} onClose={()=>setGrantPool(null)} onChanged={()=>void load()}/>}{sheet && <PoolDetail key={sheet} id={sheet} notify={notify} onClose={closeSheet} onRegister={openRecord} onChanged={() => void load()} />}<SectionHeading title="Bolões" action={<button className={`admin-cta${showPoolForm ? ' is-open' : ''}`} aria-expanded={showPoolForm} onClick={() => setShowPoolForm(value => !value)}><span className="admin-cta-icon" aria-hidden="true">{showPoolForm ? '×' : '+'}</span>{showPoolForm ? 'Recolher formulário' : 'Novo bolão'}</button>} /><nav className="pool-status-tabs report-tabs" aria-label="Situação dos bolões">{POOL_TABS.map(([key, text, statuses]) => { const count = countFor(statuses, key); const current = (ctx.statusFilter ?? '') === key; return <button key={key || 'todos'} type="button" className={`report-tab ${current ? 'is-current' : ''}`} aria-pressed={current} onClick={() => ctx.setStatusFilter?.(key)}>{text}{count !== null && <span className="pool-tab-count">{count}</span>}</button>; })}</nav>{ctx.statusFilter === 'teste' && <p className="admin-note">Bolões de teste não aparecem no site, não vão para afiliados e só a equipe consegue comprar. Para usar de verdade, tire a marca de teste.</p>}{ctx.statusFilter === 'arquivados' && <p className="admin-note">Bolões arquivados saem das listas do site e do painel. Quem comprou continua vendo a cota e o comprovante na conta.</p>}{ctx.statusFilter === 'parados' && <p className="admin-note">Bolões cujo concurso já passou do horário limite e que não foram registrados: teste, venda fraca ou que não foi para frente. Em cada um, use <strong>Mais</strong> para transferir os cotistas para outro bolão (pode ser de outro concurso), devolver o dinheiro, cancelar ou excluir.</p>}{(showPoolForm || editingPool) && <Panel title={editingPool ? "Editar bolão" : "Criar bolão"}><SimplePoolWizard contests={contests} groupId={groupId} editPool={editingPool} onCancelEdit={() => setEditingPool(null)} onContestCreated={async () => { await load(true); }} onSuccess={async (created) => { setEditingPool(null); setShowPoolForm(false); await load(); if (created?.id) setAttachFor({ pool: poolForAttachments(created) }); }} /></Panel>}{movingPool && <Panel title="Trocar o concurso do bolão"><label className="admin-field"><span>Novo concurso ({modalityNames[movingPool.concurso?.modalidade] ?? movingPool.concurso?.modalidade})</span><select value={moveTo} onChange={(event) => setMoveTo(event.target.value)}><option value="">Selecione</option>{contests.filter((contest) => contest.modalidade === movingPool.concurso?.modalidade && contest.id !== movingPool.concursoId).map((contest) => <option key={contest.id} value={contest.id}>{contest.nomeEspecial ? `${contest.nomeEspecial} · ` : ''}{contest.numeroConcurso > 0 ? `#${contest.numeroConcurso}` : 'número a definir'} · {dateTime(contest.dataSorteio)}{contest.fonteSincronizacao === 'projetado' ? ' (previsto)' : ''}</option>)}</select></label><div className="wizard-actions" style={{ marginTop: 12, display: 'flex', gap: 8 }}><button type="button" className="admin-button admin-button-primary" disabled={!moveTo} onClick={() => void submitMove()}>Trocar concurso</button><button type="button" className="admin-button admin-button-ghost" onClick={() => { setMovingPool(null); setMoveTo(''); }}>Cancelar</button></div></Panel>}{definingPool && <Panel title="Definir os números do bolão"><textarea rows={6} value={numbersText} onChange={(event) => setNumbersText(event.target.value)} placeholder="Ex.: 04 12 23 35 44 58" style={{ width: '100%' }} /><div className="wizard-actions" style={{ marginTop: 12, display: 'flex', gap: 8 }}><button type="button" className="admin-button admin-button-primary" disabled={definingBusy} onClick={() => void submitNumbers()}>{definingBusy ? 'Salvando…' : 'Salvar números'}</button><button type="button" className="admin-button admin-button-ghost" onClick={() => { setDefiningPool(null); setNumbersText(''); }}>Cancelar</button></div></Panel>}{sharingPool && <ShareMenu variant="admin" open onClose={() => setSharingPool(null)} title={`Bolão ${modalityNames[sharingPool.concurso?.modalidade] ?? sharingPool.concurso?.modalidade ?? ''}${sharingPool.concurso?.numeroConcurso > 0 ? ` · concurso ${sharingPool.concurso.numeroConcurso}` : ''}`.trim()} text={`Participe do bolão${sharingPool.valorCota ? ` com cota de ${money(sharingPool.valorCota)}` : ''} no Bolão Livre:`} url={saleLink(sharingPool)} />}{checking && <PoolCheckPanel key={checking.id} pool={checking} onClose={() => setChecking(null)} onDone={load} notify={notify} />}{distributing && <PoolDistributionPanel key={distributing.id} pool={distributing} onClose={() => setDistributing(null)} onDone={load} notify={notify} />}{sendingToLottery && <Panel title="Enviar os jogos para a lotérica registrar" description="A lotérica vê os jogos na área dela, registra na CAIXA e envia o comprovante, que vai direto para cada cotista."><label className="admin-field"><span>Lotérica</span><select value={lotteryId} onChange={(event) => setLotteryId(event.target.value)}>{lotteries.map((row) => <option key={row.id} value={row.id}>{row.razaoSocial} · {row.cidade}/{row.uf}</option>)}</select></label><div className="wizard-actions" style={{ marginTop: 12, display: 'flex', gap: 8, flexWrap: 'wrap' }}><button type="button" className="admin-button admin-button-primary" disabled={!lotteryId} onClick={() => void submitLottery()}>Enviar jogos</button>{sendingToLottery.lotericaEnviadoEm && <button type="button" className="admin-button admin-button-ghost" onClick={() => void submitLottery(true)}>Tirar da lotérica</button>}<button type="button" className="admin-button admin-button-ghost" onClick={() => setSendingToLottery(null)}>Cancelar</button></div></Panel>}{transferring && <PoolTransferPanel key={transferring.id} pool={transferring} onClose={() => setTransferring(null)} onDone={load} notify={notify} />}{offering && <Panel title="Oferecer as cotas livres nos grupos da BL"><label className="admin-field"><span>Grupo da BL</span><select value={offerGroupId} onChange={(event) => setOfferGroupId(event.target.value)}>{officialGroups.map((group) => <option key={group.id} value={group.id}>{group.nome}</option>)}</select></label><div className="wizard-actions" style={{ marginTop: 12, display: 'flex', gap: 8 }}><button type="button" className="admin-button admin-button-primary" onClick={() => void submitOffer()}>Oferecer cotas</button><button type="button" className="admin-button admin-button-ghost" onClick={() => setOffering(null)}>Cancelar</button></div></Panel>}<Panel className="admin-pools-compact" title={`Bolões da equipe · criados pelos administradores`}>{staffItems.length ? <><div className="admin-mini-stats"><span>Bolões <strong>{staffItems.length}</strong></span><span>Cotas pagas <strong>{sumOf(staffItems, 'pagas')}</strong></span><span>Cotas livres <strong>{sumOf(staffItems, 'disponiveis')}</strong></span><span>Arrecadado <strong>{money(sumOf(staffItems, 'arrecadado'))}</strong></span></div><Table minWidth={1040}>{tableHead}<tbody>{staffItems.map(renderRow)}</tbody></Table></> : <Empty title="Nenhum bolão da equipe" />}</Panel><Panel className="admin-pools-compact" title={`Bolões de afiliados`}>{affiliateItems.length ? <><div className="admin-mini-stats"><span>Bolões <strong>{affiliateItems.length}</strong></span><span>Cotas pagas <strong>{sumOf(affiliateItems, 'pagas')}</strong></span><span>Cotas livres <strong>{sumOf(affiliateItems, 'disponiveis')}</strong></span><span>Arrecadado <strong>{money(sumOf(affiliateItems, 'arrecadado'))}</strong></span></div><Table minWidth={1040}>{tableHead}<tbody>{affiliateItems.map(renderRow)}</tbody></Table></> : <Empty title="Nenhum bolão de afiliado" />}</Panel></>;
}
