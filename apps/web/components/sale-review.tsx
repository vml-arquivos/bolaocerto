'use client';
import { useEffect, useState } from 'react';
import { ReviewDialog } from './review-dialog';
import css from './review.module.css';
import { poolCode } from '../lib/pool-code';
import { DocActions } from './doc-actions';
import { fetchAdmin, money, dateTime, type RecordValue as Rec } from './admin-views/shared';
import { useIsSuperAdmin } from './staff-gate';
function Fields({ items }: { items: Record<string, unknown> }) {
  return (
    <dl className={css.fields}>
      {Object.entries(items)
        .filter(([, v]) => v != null && v !== '' && typeof v !== 'object')
        .map(([key, v]) => (
          <div key={key}>
            <dt>{key}</dt>
            <dd>{String(v)}</dd>
          </div>
        ))}
    </dl>
  );
}
function Receipt({ id }: { id: string }) {
  const [data, set] = useState<Rec | null>(null),
    [error, fail] = useState('');
  useEffect(() => {
    let active = true;
    void fetchAdmin('/api/v1/cotas/' + id + '/recibo', { cache: 'no-store' })
      .then((r) => {
        if (active) set(r);
      })
      .catch((e) => {
        if (active) fail(e.message);
      });
    return () => {
      active = false;
    };
  }, [id]);
  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p role="status">Conferindo recibo…</p>;
  const { bolao: b, valores: v, pagamento: p } = data;
  return (
    <>
      <h3>Recibo {data.numero}</h3>
      <Fields
        items={{
          Titular: data.participante.nome,
          Bolão: poolCode(b.id),
          Concurso: b.modalidade + ' #' + b.concurso,
          Cotas: b.quantidadeCotas,
          'Total pago': money(v.valorPago),
          'Aplicado em jogos': money(v.aplicadoNasApostas),
          'Taxa de administração': money(v.taxaAdministracao),
          'Pago em': dateTime(p.confirmadoEm),
          Forma: p.metodoNome,
          'Nota fiscal': data.notaFiscal?.status,
          Bilhete: b.bilhete?.codigo ?? 'Sem número informado',
        }}
      />
      <details>
        <summary>Conferir jogos e dezenas ({b.jogos.length})</summary>
        {b.jogos.map((g: Rec) => (
          <p key={g.ordem}>
            Jogo {g.ordem} · {g.numeros.map((n: number) => String(n).padStart(2, '0')).join(' ')}
          </p>
        ))}
      </details>
      <p>Documento em PDF</p>
      <DocActions share={false} path={'/api/v1/cotas/' + id + '/recibo?formato=pdf'} name={'recibo-' + data.numero + '.pdf'} />
    </>
  );
}
export function SaleReview({
  row,
  kind = 'report',
}: {
  row: Rec;
  kind?: 'share' | 'payment' | 'report' | 'receipt' | 'invoice';
}) {
  const [open, set] = useState(false);
  const admin = useIsSuperAdmin();
  const c = kind === 'share' ? row : (row.cota ?? {});
  const p = kind === 'payment' ? row : (c.pagamento ?? {});
  const b = c.bolao ?? {};
  const cid = c.id ?? row.cotaId,
    pid = p.id ?? row.pagamentoId,
    bid = c.bolaoId ?? row.bolaoId ?? b.id;
  const status =
    p.status ??
    row.statusPagamento ??
    (kind === 'receipt' ? 'confirmado' : kind === 'invoice' ? undefined : row.status);
  const slip=(p.metodo??row.metodo)==='boleto';
  const due=p.vencimentoEm??row.vencimento;
  const deadline=c.expiraReservaEm??row.reservaAte;
  const amount = p.valorBruto ?? row.valorNota ?? row.valorBruto ?? row.valorTotal ?? row.valor;
  const name = (p.origem==='a_prazo'||c.origemVenda==='cortesia')?c.titularNome:c.comprador?.nome ?? row.comprador;
  return (
    <>
      <button className="admin-button admin-button-small" type="button" onClick={() => set(true)}>
        {kind === 'receipt' ? 'Ver recibo' : 'Ver detalhes'}
      </button>
      {open && (
        <ReviewDialog
          title={
            kind === 'receipt' ? 'Conferir recibo' : kind === 'invoice' ? 'Detalhes da nota' : 'Detalhes da venda'
          }
          close={() => set(false)}
        >
          {kind !== 'receipt' && (
            <Fields
              items={{
                Comprador: name,
                Titular: c.titularNome ?? row.participante,
                'E-mail': c.comprador?.email ?? row.email,
                Bolão: poolCode(bid),
                Concurso: b.concurso?.numeroConcurso ?? row.concurso,
                Grupo: b.grupo?.nome ?? row.grupo,
                Quantidade: c.quantidade ?? row.quantidade,
                'Situação da cota': c.status ?? row.statusCota,
                Pagamento: status,
                Forma: p.metodo ?? row.metodo,
                Valor: amount == null ? undefined : money(amount),
                'Reserva até': deadline ? dateTime(deadline) : undefined,
                'Vencimento do boleto': slip&&due?dateTime(due):undefined,
                'Conferência do boleto': row.situacaoBoleto,
                'Expiração registrada': row.expiradaEm?dateTime(row.expiradaEm):undefined,
                'Provedor': p.pspProvedor??row.provedor,
                'Data de criação': row.criadoEm ? dateTime(row.criadoEm) : undefined,
                'Pago em':
                  (p.confirmadoEm ?? row.pagoEm ?? row.confirmadoEm)
                    ? dateTime(p.confirmadoEm ?? row.pagoEm ?? row.confirmadoEm)
                    : undefined,
                Afiliado: c.afiliadoReferencia?.usuario?.nome ?? row.afiliadoNome,
                'Número fiscal': row.numero ?? row.numeroNota,
                'Status fiscal': kind === 'invoice' ? row.status : (row.notaStatus ?? row.notaFiscal),
                'ID da cota': cid,
                'ID do pagamento': pid,
                Transação: p.pspTransactionId ?? row.cobranca,
              }}
            />
          )}
          {slip&&status!=='confirmado'&&status!=='estornado'&&<p>Confira a baixa no provedor pelo ID da transação antes de emitir outra cobrança. A expiração da reserva, sozinha, não comprova rejeição pelo banco.</p>}
          {admin && pid && (
            <a className="admin-button" href={'/admin?view=auditoria&registro=' + pid}>
              Histórico do pagamento
            </a>
          )}
          {status === 'confirmado' && cid ? (
            <Receipt id={cid} />
          ) : (
            kind !== 'invoice' && <p>O recibo fica disponível quando o pagamento é confirmado.</p>
          )}
        </ReviewDialog>
      )}
    </>
  );
}
