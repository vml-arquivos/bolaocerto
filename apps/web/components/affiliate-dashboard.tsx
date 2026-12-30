'use client';
import { panelOrigin } from '../lib/panel-preview';
import { previewTab } from '../lib/panel-preview';

import { poolCode } from '../lib/pool-code';
import Link from 'next/link';
import { ShareMenu } from './share-menu';
import { useRouter, useSearchParams } from 'next/navigation';
import { AffiliateContract } from './legal-document';
import { FormEvent, useEffect, useMemo, useState } from 'react';
import { AffiliateSales } from './affiliate-sales';
import { StatementPanel } from './statement-panel';
import { AffiliateCrm } from './affiliate-crm';
import { AffiliatePanelBoard } from './affiliate-panel';
import { AffiliateQuotas } from './affiliate-quotas';
import { AffiliateMore, parseAffiliateTab, type AffiliateTab } from './affiliate-shell';
import { AffiliateContract as AffiliateSignedContract, AffiliateContractBanner } from './affiliate-contract';
import { PoolWizard } from './pool-wizard';
import { AffiliatePendingPools } from './affiliate-pending-pools';
import { GroupWhatsappField } from './community-link';
import { AffiliatePageSettings } from './affiliate-page-settings';
import { concursoNo } from '../lib/contest';
import { authenticatedFetch } from '../lib/client-api';
import { formatBRL as money } from '../lib/format';

type AffiliateData = { id?: string; comissaoPadraoPct?: number; codigoAfiliado?: string; statusAprovacao?: string; cadastrosAtribuidos?: number; participantes?: number; cotas?: number; volume?: string; comissaoPendente?: string; comissaoPaga?: string; totalComissoes?: number };
type Commission = { id: string; cotaId: string; valor: string; baseCalculo?: string | null; percentual?: string | null; status: string; criadoEm: string; repassadoEm?: string | null };
type Invite = { id: string; codigo: string; tipo: 'usuario' | 'afiliado'; status: string; expiraEm: string; caminho: string; grupoId?: string | null };
import { PushPrompt } from './push-prompt';
type Group = { id: string; nome: string; slug: string; descricao?: string | null; totalMembros?: number; capacidade?: number; capacidadeExtra?: number; _count?: { boloes?: number } };
type Member = { id: string; nome: string; email: string; entrouEm: string };
type Pool = { id: string; grupoId: string; grupo?: { id: string; nome: string; slug: string } | null; status: string; totalCotas: number | null; cotasIlimitadas?: boolean; cotasVendidas: number; cotasDisponiveis: number | null; valorCota: string; taxaAdministracaoPct: string; jogos?: Array<{ numeros: number[]; custo: string }>; precificacao?: { dezenasPrevistas?: number; jogosPrevistos?: number; costCents?: number } | null; concurso?: { modalidade: string; numeroConcurso: number; dataSorteio: string; cutoffAt: string; valorEstimadoPremio?: string | null; especial?: string | null; nomeEspecial?: string | null; numeroDefinido?: boolean } | null; aprovacao?: { solicitadaEm?: string | null; aprovadoEm?: string | null } | null };
type ReceivedPool = { bolaoId: string; status: string; modalidade: string; numeroConcurso: number; nomeEspecial?: string | null; valorCota: string; cotasIlimitadas: boolean; totalCotas: number | null; cotasVendidasTotal: number; cotasDisponiveis: number | null; encerraEm: string; recebidoDe: string; recebidoEm: string; minhasCotas: { pagas: number; reservadas: number }; linkVenda: string };
type Contest = { id: string; modalidade: string; numeroConcurso: number; dataSorteio: string; cutoffAt: string; valorEstimadoPremio?: string | null; status: string; especial?: string | null; nomeEspecial?: string | null; numeroDefinido?: boolean };
type Workspace = { afiliado: AffiliateData; grupos: Group[]; boloes: Pool[]; convites: Invite[] };

const modalityLabels: Record<string, string> = { megasena: 'Mega-Sena', lotofacil: 'Lotofácil', quina: 'Quina', lotomania: 'Lotomania', duplasena: 'Dupla Sena', timemania: 'Timemania', diadesorte: 'Dia de Sorte', supersete: 'Super Sete', loteca: 'Loteca' };
const modalityMinimums: Record<string, number> = { megasena: 6, lotofacil: 15, quina: 5, lotomania: 50, duplasena: 6, timemania: 10, diadesorte: 7, supersete: 7, loteca: 1 };

async function authFetch(path: string, options?: RequestInit) {
  const response = await authenticatedFetch(path, options);
  if (response.status === 401) { window.location.href = '/afiliado/entrar'; throw new Error('Sessão expirada.'); }
  return response;
}

async function load(path: string, options?: RequestInit) {
  const response = await authFetch(path, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(Array.isArray(data.message) ? data.message.join(' ') : data.message || 'Não foi possível concluir a operação.');
  return data;
}

function date(value: unknown) { const parsed = new Date(String(value)); return Number.isNaN(parsed.getTime()) ? '—' : parsed.toLocaleDateString('pt-BR'); }
function statusText(value: unknown) { return String(value ?? '—').replaceAll('_', ' '); }

export function AffiliateDashboard() {
  const [data, setData] = useState<AffiliateData | null>(null);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [members, setMembers] = useState<{ groupId: string; list: Member[] } | null>(null);
  const [commissions, setCommissions] = useState<Commission[]>([]);
  const [contests, setContests] = useState<Contest[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [copied, setCopied] = useState('');
  const [busy, setBusy] = useState(false);
  const [editingPool, setEditingPool] = useState<Pool | null>(null);
  const router = useRouter();
  const tab = parseAffiliateTab(useSearchParams().get('aba'));
  const setTab = (next: AffiliateTab) => router.push(previewTab(next === 'visao' ? '/afiliado' : `/afiliado?aba=${next}`), { scroll: true });
  // Bolão criado sem números: o afiliado informa os jogos depois, antes do fechamento.
  const [definingPool, setDefiningPool] = useState<Pool | null>(null);
  const [numbersText, setNumbersText] = useState('');
  const [received, setReceived] = useState<ReceivedPool[]>([]);
  const [groupForm, setGroupForm] = useState({ nome: '', slug: '', descricao: '' });

  async function refresh() {
    const [dashboard, rows, currentWorkspace, openContests] = await Promise.all([
      load('/api/v1/afiliados/me/dashboard'),
      load('/api/v1/afiliados/me/comissoes'),
      load('/api/v1/afiliados/me/workspace'),
      fetch('/api/v1/concursos?status=aberto').then((response) => response.ok ? response.json() : []),
    ]);
    setData(dashboard); setCommissions(rows); setWorkspace(currentWorkspace); setContests(Array.isArray(openContests) ? openContests : openContests.items ?? []);
  }

  // Bolões que a equipe do BL enviou por link: falha aqui não derruba o resto do painel.
  const [receivedVersion, setReceivedVersion] = useState(0);
  useEffect(() => { load('/api/v1/afiliados/me/boloes-recebidos').then((result) => setReceived(Array.isArray(result.items) ? result.items : [])).catch(() => setReceived([])); }, [receivedVersion]);
  useEffect(() => { refresh().catch((reason) => setError(reason instanceof Error ? reason.message : 'Falha ao carregar.')); }, []);

  const openContests = useMemo(() => contests.filter((contest) => new Date(contest.cutoffAt).getTime() > Date.now()), [contests]);
  async function copyText(value: string, label: string) { if (!value) return; await navigator.clipboard.writeText(value); setCopied(label); window.setTimeout(() => setCopied(''), 2200); }
  const noNumbers = (pool: Pool) => !(pool.jogos?.length) && ['rascunho', 'aberto', 'fechado'].includes(pool.status);
  async function submitNumbers() {
    if (!definingPool) return;
    const jogos = numbersText.trim().split(/\n+/).filter(Boolean).map((line, index) => ({ ordem: index + 1, numeros: line.trim().split(/[\s,;]+/).map(Number) }));
    if (!jogos.length || jogos.some((game) => game.numeros.some((n) => !Number.isInteger(n)))) { setError('Digite um jogo por linha, só com números.'); return; }
    await mutate(`/api/v1/afiliados/me/boloes/${definingPool.id}/numeros`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jogos }) }, 'Números definidos. Quem já comprou foi avisado.');
    setDefiningPool(null); setNumbersText('');
  }
  async function mutate(path: string, options: RequestInit, success: string) { setBusy(true); setNotice(''); try { await load(path, options); setNotice(success); await refresh(); } catch (reason) { setError(reason instanceof Error ? reason.message : 'Falha ao concluir.'); } finally { setBusy(false); } }

  async function showMembers(groupId: string) {
    if (members?.groupId === groupId) { setMembers(null); return; }
    try { const result = await load(`/api/v1/afiliados/me/grupos/${groupId}/membros`); setMembers({ groupId, list: result.membros ?? [] }); } catch (reason) { setError(reason instanceof Error ? reason.message : 'Falha ao carregar membros.'); }
  }
  async function createGroup(event: FormEvent) { event.preventDefault(); await mutate('/api/v1/afiliados/me/grupos', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(groupForm) }, 'Grupo criado e vinculado ao seu workspace.'); setGroupForm({ nome: '', slug: '', descricao: '' }); }

  if (error && !data) return <div className="affiliate-error"><strong>Acesso de afiliado indisponível</strong><p>{error}</p><Link className="button button-primary" href="/">Voltar à vitrine</Link></div>;
  if (!data || !workspace) return <div className="affiliate-loading">Carregando seu workspace…</div>;

  const ownPools = workspace.boloes;
  // Bolões ativos no painel (recebidos da equipe e próprios abertos): é o que o afiliado manda para vender.
  const sellLinks = [
    ...received.filter((pool) => pool.status === 'aberto').map((pool) => ({ key: `recebido-${pool.bolaoId}`, path: pool.linkVenda, title: `${modalityLabels[pool.modalidade] ?? pool.modalidade}${pool.nomeEspecial ? ` · ${pool.nomeEspecial}` : ''}${pool.numeroConcurso > 0 ? ` #${pool.numeroConcurso}` : ''}`, detail: `${money(pool.valorCota)} por cota · bolão do BL` })),
    ...(data?.codigoAfiliado ? ownPools.filter((pool) => pool.status === 'aberto').map((pool) => ({ key: `bolao-${pool.id}`, path: `/r/${data.codigoAfiliado}?bolao=${pool.id}`, title: `${modalityLabels[pool.concurso?.modalidade ?? ''] ?? pool.concurso?.modalidade ?? 'Bolão'}${pool.concurso?.nomeEspecial ? ` · ${pool.concurso.nomeEspecial}` : ''}${pool.concurso?.numeroConcurso ? ` #${pool.concurso.numeroConcurso}` : ''}`, detail: `${money(pool.valorCota)} por cota · seu bolão` })) : []),
  ];
  return <div className="affiliate-page"><PushPrompt audience="afiliado" /><AffiliateContract />
    {tab === 'visao' && <div className="affiliate-heading"><div><h1>Meu painel</h1></div><span className={`affiliate-status ${data.statusAprovacao}`}>{statusText(data.statusAprovacao)}</span></div>}
    {tab !== 'visao' && data.statusAprovacao && data.statusAprovacao !== 'aprovado' && <div className="form-message form-error" role="status">Seu cadastro de afiliado está {statusText(data.statusAprovacao)}. Algumas ações só liberam depois da aprovação da administração.</div>}
    {(error || notice) && <div className={`form-message ${error ? 'form-error' : 'form-success'}`} role="status">{error || notice}</div>}

    {tab === 'visao' && <AffiliateContractBanner />}
    {tab === 'visao' && <AffiliatePendingPools owner={data?.id} compact onOpen={() => setTab('boloes')} />}
    {tab === 'visao' && <>
      {/* O afiliado só vende: manda o link dos bolões ativos no painel dele. Não gera convite de cadastro nem traz afiliados. */}
      <section className="affiliate-table-card affiliate-sell-links" id="links-de-venda"><div className="affiliate-card-heading"><div><h2>Links dos seus bolões</h2><p>Mande o link do bolão para quem vai comprar. Quem compra pelo seu link fica ligado a você e entra no seu grupo. Sua comissão é {data.comissaoPadraoPct ?? workspace.afiliado.comissaoPadraoPct ?? 0}% da taxa de administração de cada cota paga, definida pela administração do BL no seu contrato.</p></div></div>
        {sellLinks.length ? <div className="affiliate-invite-list">{sellLinks.map((item) => <div key={item.key}><div><strong>{item.title}</strong><small>{item.detail}</small></div><div className="affiliate-sell-actions"><button className="text-link" onClick={() => copyText(`${panelOrigin()}${item.path}`, item.key)}>{copied === item.key ? 'Link copiado!' : 'Copiar link'}</button><ShareMenu variant="site" title={item.title} text={`${item.title} — participe pelo Bolão Livre:`} url={`${panelOrigin()}${item.path}`} /><a className="text-link" href={`https://wa.me/?text=${encodeURIComponent(`${item.title} no Bolão Livre: ${typeof window !== 'undefined' ? panelOrigin() : ''}${item.path}`)}`} target="_blank" rel="noopener noreferrer">WhatsApp</a></div></div>)}</div>
          : <div className="affiliate-empty"><strong>Nenhum bolão ativo no seu painel.</strong><p>Aceite os bolões que a equipe enviou ou crie um bolão na aba Bolões. O link de venda aparece aqui.</p></div>}
      </section>
      <div className="affiliate-kpis"><article><span>Cadastros atribuídos</span><strong>{data.cadastrosAtribuidos ?? 0}</strong></article><article><span>Pessoas nos grupos</span><strong>{workspace.grupos.reduce((sum, group) => sum + (group.totalMembros ?? 0), 0)}</strong></article><article><span>Grupos próprios</span><strong>{workspace.grupos.length}</strong></article><article><span>Bolões à venda</span><strong>{ownPools.filter((pool) => pool.status === 'aberto').length}</strong></article><article><span>Receita gerada (vendas pagas)</span><strong>{money(data.volume)}</strong></article><article><span>Meu lucro (comissões)</span><strong>{money(String(Number(data.comissaoPendente ?? 0) + Number(data.comissaoPaga ?? 0)))}</strong></article><article><span>A receber</span><strong>{money(data.comissaoPendente)}</strong></article><article><span>Já recebido</span><strong>{money(data.comissaoPaga)}</strong></article></div>
      <section className="affiliate-table-card affiliate-shortcuts"><div className="affiliate-card-heading"><div><h2>Atalhos da operação</h2></div></div><div className="affiliate-action-grid"><button onClick={() => setTab('grupos')}><strong>Criar grupo</strong><small>Organize os seus clientes.</small></button><button onClick={() => setTab('clientes')}><strong>Meus clientes</strong><small>Funil de vendas e quem chamar agora.</small></button><button onClick={() => setTab('boloes')}><strong>Criar bolão</strong><small>Escolha concurso e cotas.</small></button><button onClick={() => setTab('comissoes')}><strong>Conferir comissões</strong><small>Base, percentual e status.</small></button></div></section>
    </>}

    {tab === 'grupos' && <div className="affiliate-workspace-grid"><section className="affiliate-table-card"><div className="affiliate-card-heading"><div><h2>Criar grupo próprio</h2></div></div><form className="affiliate-form" onSubmit={createGroup}><label>Nome do grupo<input required minLength={2} value={groupForm.nome} onChange={(event) => setGroupForm({ ...groupForm, nome: event.target.value })} /></label><label>Slug público<input required minLength={3} pattern="[a-zA-Z0-9-]+" value={groupForm.slug} onChange={(event) => setGroupForm({ ...groupForm, slug: event.target.value })} placeholder="meu-grupo" /></label><label>Descrição<textarea value={groupForm.descricao} onChange={(event) => setGroupForm({ ...groupForm, descricao: event.target.value })} /></label><button className="button button-primary" disabled={busy}>Criar grupo</button></form></section><section className="affiliate-table-card"><div className="affiliate-card-heading"><div><h2>Meus grupos</h2></div></div>{workspace.grupos.length ? <div className="affiliate-list-cards">{workspace.grupos.map((group) => <article key={group.id}><strong>{group.nome}</strong><small>/{group.slug} · {group._count?.boloes ?? 0} bolões</small><span><strong>{group.totalMembros ?? 0}</strong> {(group.totalMembros ?? 0) === 1 ? 'pessoa' : 'pessoas'} · bolões de até <strong>{group.capacidade ?? 0}</strong> cotas</span><small>{group.descricao || 'Sem descrição'}</small><GroupWhatsappField groupId={group.id} /><div className="affiliate-row-actions"><button onClick={() => copyText(`${panelOrigin()}/grupos/${group.slug}`, `g-${group.id}`)}>{copied === `g-${group.id}` ? 'Link copiado' : 'Copiar página do grupo'}</button><ShareMenu variant="site" title={group.nome} text={`Grupo ${group.nome} no Bolão Livre. Entre e participe dos bolões:`} url={`${panelOrigin()}/grupos/${group.slug}`} /><button onClick={() => void showMembers(group.id)}>{members?.groupId === group.id ? 'Ocultar pessoas' : 'Ver pessoas'}</button></div>{members?.groupId === group.id && (members.list.length ? <ul className="group-members">{members.list.map((member) => <li key={member.id}><span>{member.nome}</span><small>{member.email} · desde {date(member.entrouEm)}</small></li>)}</ul> : <small>Ninguém entrou neste grupo ainda.</small>)}</article>)}</div> : <div className="affiliate-empty"><strong>Nenhum grupo próprio.</strong><p>Crie seu primeiro grupo para separar comunidades e bolões.</p></div>}</section></div>}

    {tab === 'boloes' && definingPool && <section className="affiliate-table-card"><div className="affiliate-card-heading"><div><h2>Definir os números do bolão</h2><p>Um jogo por linha, separados por espaço.{definingPool.precificacao?.jogosPrevistos ? ` Este bolão foi criado para ${definingPool.precificacao.jogosPrevistos} ${definingPool.precificacao.jogosPrevistos === 1 ? 'jogo' : 'jogos'}${definingPool.precificacao.dezenasPrevistas ? ` de ${definingPool.precificacao.dezenasPrevistas} números` : ''}.` : ''}</p></div></div><textarea rows={6} value={numbersText} onChange={(event) => setNumbersText(event.target.value)} placeholder="Ex.: 04 12 23 35 44 58 60 01 02" style={{ width: '100%' }} /><div className="affiliate-row-actions" style={{ marginTop: 12 }}><button className="button button-primary" disabled={busy} onClick={() => void submitNumbers()}>{busy ? 'Salvando…' : 'Salvar números'}</button><button onClick={() => { setDefiningPool(null); setNumbersText(''); }}>Cancelar</button></div></section>}
    {tab === 'boloes' && <AffiliatePendingPools onAccepted={() => setReceivedVersion((value) => value + 1)} />}
    {tab === 'boloes' && <section className="affiliate-table-card" id="boloes-recebidos"><div className="affiliate-card-heading"><div><h2>Bolões recebidos da BL</h2><p>Bolões que a equipe enviou para você vender. As cotas são as mesmas para todos os afiliados: quando acabarem, a venda encerra para todos.</p></div></div>{received.length ? <div className="affiliate-list-cards">{received.map((pool) => <article key={pool.bolaoId}><div className="pool-card-topline"><strong>{modalityLabels[pool.modalidade] ?? pool.modalidade} · {pool.nomeEspecial ? `${pool.nomeEspecial} · ` : ''}{pool.numeroConcurso > 0 ? `#${pool.numeroConcurso}` : 'número a definir'}</strong><span className={`affiliate-status ${pool.status}`}>{statusText(pool.status)}</span></div><strong>{money(pool.valorCota)} por cota · {pool.cotasIlimitadas ? 'cotas ilimitadas' : `${pool.cotasDisponiveis ?? 0} livres de ${pool.totalCotas ?? 0}`}</strong><small>Você vendeu {pool.minhasCotas.pagas} cota(s){pool.minhasCotas.reservadas ? ` · ${pool.minhasCotas.reservadas} aguardando pagamento` : ''} · Enviado por {pool.recebidoDe} em {date(pool.recebidoEm)}</small><div className="affiliate-row-actions">{pool.status === 'aberto' && <button onClick={() => void copyText(`${panelOrigin()}${pool.linkVenda}`, `recebido-${pool.bolaoId}`)}>{copied === `recebido-${pool.bolaoId}` ? 'Link copiado!' : 'Copiar link de venda'}</button>}{pool.status === 'aberto' && <ShareMenu variant="site" title="Bolão no Bolão Livre" text={`Bolão com cota de ${money(pool.valorCota)}. Participe pelo meu link:`} url={`${panelOrigin()}${pool.linkVenda}`} />}<a className="button button-secondary" href={`/boloes/${pool.bolaoId}`}>Ver o bolão</a></div></article>)}</div> : <div className="affiliate-empty"><strong>Nenhum bolão recebido ainda.</strong><p>Quando a equipe do BL enviar um link de bolão, abra o link logado como afiliado e ele aparece aqui.</p></div>}</section>}
    {tab === 'boloes' && <div className="affiliate-workspace-grid"><section className="affiliate-table-card"><PoolWizard contests={openContests} groups={workspace.grupos} groupId={workspace.grupos[0]?.id ?? null} role="affiliate" editPool={editingPool} onCancelEdit={() => setEditingPool(null)} onSuccess={async () => { setEditingPool(null); await refresh(); }} /></section><section className="affiliate-table-card"><div className="affiliate-card-heading"><div><h2>Meus bolões</h2></div></div>{ownPools.length ? <div className="affiliate-list-cards">{ownPools.map((pool) => <article key={pool.id}><span className="bl-pool-code">{poolCode(pool.id)}</span><div className="pool-card-topline"><strong>{modalityLabels[pool.concurso?.modalidade ?? ''] ?? pool.concurso?.modalidade ?? 'Loteria'} · {pool.concurso?.nomeEspecial ? `${pool.concurso.nomeEspecial} · ` : ''}{concursoNo(pool.concurso?.numeroConcurso) === 'a definir' ? 'número a definir' : `#${pool.concurso?.numeroConcurso ?? '—'}`}</strong><span className={`affiliate-status ${pool.status}`}>{pool.status === 'rascunho' && pool.aprovacao?.solicitadaEm ? 'aguardando aprovação' : statusText(pool.status)}</span></div><strong>{pool.cotasIlimitadas ? 'Cotas ilimitadas' : `${pool.totalCotas ?? 0} cotas`} · {money(pool.valorCota)}</strong><small>{pool.cotasIlimitadas ? 'Disponibilidade sob demanda' : `${pool.cotasDisponiveis ?? 0} disponíveis`} · {noNumbers(pool) ? `números a definir${pool.precificacao?.jogosPrevistos ? ` (${pool.precificacao.jogosPrevistos} ${pool.precificacao.jogosPrevistos === 1 ? 'jogo' : 'jogos'}${pool.precificacao.dezenasPrevistas ? ` de ${pool.precificacao.dezenasPrevistas} números` : ''})` : ''}` : `${pool.jogos?.length ?? 0} jogo(s)`} · Grupo {pool.grupo?.nome ?? '—'}</small><div className="affiliate-row-actions">{pool.status === 'aberto' && <button onClick={() => void copyText(`${panelOrigin()}/r/${data.codigoAfiliado}?bolao=${pool.id}`, `bolao-${pool.id}`)}>{copied === `bolao-${pool.id}` ? 'Link copiado!' : 'Copiar link de venda'}</button>}{pool.status === 'aberto' && <ShareMenu variant="site" title="Bolão no Bolão Livre" text={`Bolão com cota de ${money(pool.valorCota)}. Participe pelo meu link:`} url={`${panelOrigin()}/r/${data.codigoAfiliado}?bolao=${pool.id}`} />}{['rascunho', 'aberto'].includes(pool.status) && <button onClick={() => setEditingPool(pool)}>Editar</button>}{noNumbers(pool) && <button onClick={() => { setDefiningPool(pool); setNumbersText(''); }}>Definir números</button>}{pool.status === 'rascunho' && !pool.aprovacao?.solicitadaEm && <button onClick={() => void mutate(`/api/v1/afiliados/me/boloes/${pool.id}/publicar`, { method: 'POST' }, 'Pedido enviado. A administração do BL vai analisar e liberar a venda.')}>Pedir aprovação</button>}{pool.status === 'rascunho' && pool.aprovacao?.solicitadaEm && <small>Enviado para a administração em {date(pool.aprovacao.solicitadaEm)}.</small>}{pool.status === 'aberto' && <button onClick={() => void mutate(`/api/v1/afiliados/me/boloes/${pool.id}/fechar`, { method: 'POST' }, 'Bolão fechado.')}>Fechar</button>}<button onClick={() => void mutate(`/api/v1/afiliados/me/boloes/${pool.id}/duplicar`, { method: 'POST' }, 'Bolão duplicado como rascunho.')}>Duplicar</button>{!['registrado', 'apurado', 'cancelado'].includes(pool.status) && <button onClick={() => { if (window.confirm('Cancelar este bolão?')) void mutate(`/api/v1/afiliados/me/boloes/${pool.id}`, { method: 'DELETE' }, 'Bolão cancelado.') }}>Cancelar</button>}</div></article>)}</div> : <div className="affiliate-empty"><strong>Nenhum bolão próprio.</strong><p>Crie um grupo e escolha um concurso para montar o primeiro.</p></div>}</section></div>}

    {tab === 'visao' && <AffiliatePanelBoard />}
    {tab === 'clientes' && <AffiliateCrm />}
    {tab === 'cotas' && <AffiliateQuotas />}
    {tab === 'vendas' && <AffiliateSales />}
    {tab === 'vendas' && <StatementPanel endpoint="/api/v1/afiliados/me/extrato" fetcher={authenticatedFetch} title="Extrato das minhas vendas" variant="affiliate" />}
    {tab === 'mais' && <AffiliateMore pending={money(data.comissaoPendente)} status={data.statusAprovacao} />}
    {tab === 'pagina' && <AffiliatePageSettings />}
    {tab === 'contrato' && <AffiliateSignedContract />}
    {tab === 'comissoes' && <section className="affiliate-table-card"><div className="affiliate-card-heading"><div><h2>Minhas comissões</h2></div></div><div className="affiliate-kpis compact"><article><span>Pendente</span><strong>{money(data.comissaoPendente)}</strong></article><article><span>Pago</span><strong>{money(data.comissaoPaga)}</strong></article><article><span>Total de registros</span><strong>{commissions.length}</strong></article></div>{commissions.length ? <div className="affiliate-table-scroll"><table><thead><tr><th>Comissão</th><th>Cota</th><th>Base</th><th>Percentual</th><th>Valor</th><th>Status</th><th>Data</th></tr></thead><tbody>{commissions.map((commission) => <tr key={commission.id}><td>{commission.id.slice(0, 8)}</td><td>{commission.cotaId.slice(0, 8)}</td><td className="td-nowrap">{money(commission.baseCalculo)}</td><td>{commission.percentual ?? '—'}%</td><td><strong>{money(commission.valor)}</strong></td><td><span className="affiliate-status">{statusText(commission.status)}</span></td><td>{date(commission.repassadoEm ?? commission.criadoEm)}</td></tr>)}</tbody></table></div> : <div className="affiliate-empty"><strong>Nenhuma comissão confirmada ainda.</strong><p>Quando uma cota do seu link for paga, ela aparecerá aqui.</p></div>}</section>}
  </div>;
}
