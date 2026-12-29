'use client';

import { poolCode } from '../../lib/pool-code';
import { useCallback, useEffect, useState } from 'react';
import { modalityNames } from '../../lib/domain';
import { money, fetchAdmin, Panel } from './shared';

type Item = { nivel: 'erro' | 'aviso' | 'ok'; titulo: string; detalhe?: string; acao?: 'corrigir_contador' };
type Check = {
  ok: boolean;
  resumo: {
    totalCotas: number | null; contador: number; cotasPagas: number; cotasReservadas: number; compradores: number;
    valorCotas: string; valorPagamentos: string; taxaAdministracao: string;
    notasEmitidas: number; notasComErro: number; notasPendentes: number; vendasSemNota: number;
    vendasDeAfiliado: number; comissoes: string; comissoesPagas: string;
  };
  itens: Item[];
};

const CHIP: Record<Item['nivel'], string> = { erro: 'status-chip status-danger', aviso: 'status-chip status-warning', ok: 'status-chip status-success' };
const LABEL: Record<Item['nivel'], string> = { erro: 'Corrigir', aviso: 'Atenção', ok: 'Certo' };

/** Conferência do bolão: cotas, pagamentos, notas e comissões, com o que não bate. */
export function PoolCheckPanel({ pool, onClose, onDone, notify }: { pool: Record<string, any>; onClose: () => void; onDone: () => Promise<void> | void; notify: (type: 'success' | 'error', text: string) => void }) {
  const [data, setData] = useState<Check | null>(null);
  const [loading, setLoading] = useState(true);
  const [fixing, setFixing] = useState(false);
  const load = useCallback(async () => {
    setLoading(true);
    try { setData(await fetchAdmin(`/api/v1/admin/boloes/${pool.id}/conferencia`)); }
    catch (error) { notify('error', error instanceof Error ? error.message : 'Não foi possível conferir o bolão.'); }
    finally { setLoading(false); }
  }, [pool.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [load]);

  async function fixCounter() {
    setFixing(true);
    try {
      const result = await fetchAdmin(`/api/v1/admin/boloes/${pool.id}/conferencia/corrigir-contador`, { method: 'POST' });
      notify('success', result?.alterado ? `Contador acertado: ${result.cotasVendidas} cota(s).` : 'O contador já estava certo.');
      await load(); await onDone();
    } catch (error) { notify('error', error instanceof Error ? error.message : 'Não foi possível acertar o contador.'); }
    finally { setFixing(false); }
  }

  const name = `${modalityNames[pool.concurso?.modalidade] ?? pool.concurso?.modalidade ?? 'Bolão'}${pool.concurso?.nomeEspecial ? ` · ${pool.concurso.nomeEspecial}` : ''} · ${money(pool.valorCota)} a cota`;
  const r = data?.resumo;
  return <Panel title="Conferência do bolão" description={poolCode(pool.id) + ' · ' + name} action={<div style={{ display: 'flex', gap: 8 }}><button type="button" className="admin-button admin-button-small admin-button-ghost" disabled={loading} onClick={() => void load()}>Conferir de novo</button><button type="button" className="admin-button admin-button-small admin-button-ghost" onClick={onClose}>Fechar</button></div>}>
    {loading && !data ? <p className="admin-note">Conferindo…</p> : r && <>
      <div className="admin-mini-stats">
        <span>Cotas pagas <strong>{r.cotasPagas}{r.totalCotas !== null ? ` de ${r.totalCotas}` : ''}</strong></span>
        <span>Reservadas <strong>{r.cotasReservadas}</strong></span>
        <span>Compradores <strong>{r.compradores}</strong></span>
        <span>Recebido <strong>{money(r.valorPagamentos)}</strong></span>
        <span>Taxa de administração <strong>{money(r.taxaAdministracao)}</strong></span>
        <span>Notas emitidas <strong>{r.notasEmitidas}</strong></span>
        <span>Vendas de afiliado <strong>{r.vendasDeAfiliado}</strong></span>
        <span>Comissões <strong>{money(r.comissoes)}</strong>{Number(r.comissoesPagas) > 0 ? ` (pagas ${money(r.comissoesPagas)})` : ''}</span>
      </div>
      <ul style={{ listStyle: 'none', padding: 0, margin: '12px 0 0', display: 'grid', gap: 8 }}>
        {data!.itens.map((item, index) => <li key={index} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', flexWrap: 'wrap' }}>
          <span className={CHIP[item.nivel]}>{LABEL[item.nivel]}</span>
          <div style={{ flex: '1 1 240px' }}><strong>{item.titulo}</strong>{item.detalhe && <small style={{ display: 'block' }}>{item.detalhe}</small>}</div>
          {item.acao === 'corrigir_contador' && <button type="button" className="admin-button admin-button-small admin-button-primary" disabled={fixing} onClick={() => void fixCounter()}>{fixing ? 'Acertando…' : 'Acertar contador'}</button>}
        </li>)}
      </ul>
    </>}
  </Panel>;
}
