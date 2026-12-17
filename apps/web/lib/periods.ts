/** Períodos prontos para filtros de vendas, extratos e relatórios (dias no horário de Brasília). */
export const PERIOD_OPTIONS: Array<[string, string]> = [['', 'Todo o período'], ['hoje', 'Hoje'], ['ontem', 'Ontem'], ['7d', 'Últimos 7 dias'], ['semana', 'Esta semana'], ['mes', 'Este mês'], ['mes_passado', 'Mês passado'], ['30d', 'Últimos 30 dias'], ['datas', 'Escolher datas']];

/** Dia em Brasília (AAAA-MM-DD), sem depender do fuso do computador. */
export function brasiliaDay(offsetDays = 0): string {
  return new Date(Date.now() - 3 * 3600_000 + offsetDays * 86_400_000).toISOString().slice(0, 10);
}

/** De/até do período escolhido (datas inteiras; a API conta o dia todo no horário de Brasília). */
export function periodRange(kind: string, from: string, to: string): { de?: string; ate?: string } {
  const today = brasiliaDay();
  if (kind === 'hoje') return { de: today, ate: today };
  if (kind === 'ontem') { const day = brasiliaDay(-1); return { de: day, ate: day }; }
  if (kind === '7d') return { de: brasiliaDay(-6), ate: today };
  if (kind === '30d') return { de: brasiliaDay(-29), ate: today };
  if (kind === 'semana') { const weekday = new Date(`${today}T12:00:00Z`).getUTCDay(); return { de: brasiliaDay(-((weekday + 6) % 7)), ate: today }; }
  if (kind === 'mes') return { de: `${today.slice(0, 7)}-01`, ate: today };
  if (kind === 'mes_passado') {
    const [year, month] = today.split('-').map(Number) as [number, number];
    const prevYear = month === 1 ? year - 1 : year; const prevMonth = month === 1 ? 12 : month - 1;
    const last = new Date(Date.UTC(prevYear, prevMonth, 0)).getUTCDate();
    const mm = String(prevMonth).padStart(2, '0');
    return { de: `${prevYear}-${mm}-01`, ate: `${prevYear}-${mm}-${String(last).padStart(2, '0')}` };
  }
  if (kind === 'datas') {
    if (from && to && from > to) return { de: to, ate: from };
    return { ...(from ? { de: from } : {}), ...(to ? { ate: to } : {}) };
  }
  return {};
}
