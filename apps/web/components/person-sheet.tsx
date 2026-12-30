'use client';
import { useState, useEffect } from 'react';
import { DocActions } from './doc-actions';
import { AdminDrawer } from './admin-drawer';
import { api } from './admin-ui';
import css from './monitor.module.css';

type Sheet = {
  name: string;
  role: string;
  issued: string;
  sections: { title: string; rows: [string, string][] }[];
};
export function SheetActions({ id }: { id: string }) {
  if (!id) return null;
  return (
    <div className={css.tools}>
      <strong>Ficha em PDF</strong>
      <DocActions path={'/api/v1/admin/fichas/' + id + '/pdf'} name={'ficha-' + id + '.pdf'} share={false} />
    </div>
  );
}
export function PersonSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const [data, set] = useState<Sheet | null>(null),
    [error, fail] = useState('');
  useEffect(() => {
    let active = true;
    api<Sheet>('/api/v1/admin/fichas/' + id, { cache: 'no-store' })
      .then((s) => {
        if (active) set(s);
      })
      .catch((e) => {
        if (active) fail(e.message || 'Falha ao consultar ficha.');
      });
    return () => {
      active = false;
    };
  }, [id]);
  return (
    <AdminDrawer
      title={data ? 'Ficha de ' + data.name : 'Ficha cadastral'}
      size="page"
      subtitle={data?.role}
      onClose={onClose}
    >
      {error ? (
        <p role="alert">{error}</p>
      ) : !data ? (
        <p role="status">Consultando cadastro…</p>
      ) : (
        <>
          <SheetActions id={id} />
          {data.sections.map((part) => (
            <section key={part.title} className={css.panel}>
              <h2>{part.title}</h2>
              {part.rows.map(([field, value], i) => (
                <div key={i} className={css.result}>
                  <div>
                    <strong>{field}</strong>
                  </div>
                  <span style={{ flex: '2 1 260px', minWidth: 0 }}>{value}</span>
                </div>
              ))}
            </section>
          ))}
        </>
      )}
    </AdminDrawer>
  );
}
