type Fields = Record<string, unknown>;
export function matchesSheet(term: string, values: unknown[]) {
  const clean = (v: unknown) => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const key = clean(term);
  return !key || values.some(v => clean(v).includes(key));
}

export function sheetIssues(s: Fields, rows: Fields[], gameCount: number, now: number) {
  const issues: string[] = [];
  const active = !['cancelado', 'apurado'].includes(String(s.status));
  const cutoff = Date.parse(String(s.corte));
  const draw = Date.parse(String(s.sorteio));
  if (active && s.horaIncerta) issues.push('A importação indica meia-noite. Confira a hora do sorteio na fonte oficial antes de ajustar o limite.');
  if (active && s.conflitoCadastro) issues.push('O limite cadastrado conflita com o sorteio. A venda usa o limite de segurança.');
  else if (active && cutoff >= draw && (!s.horaIncerta || s.cortePosterior)) issues.push('Confira os horários. O limite do concurso coincide com o sorteio ou vem depois dele.');
  if (active && !gameCount) issues.push('Os números ainda não foram definidos.');
  if (active && s.registrado === false) issues.push(cutoff <= now
    ? 'Prazo encerrado sem confirmação de registro. Confira a situação na operação.'
    : 'Falta confirmar o registro do bolão.');
  if (s.status !== 'cancelado' && s.comprovantes === 0 && !s.comprovanteExterno) issues.push('Nenhum comprovante de aposta anexado ou vinculado.');
  if (s.status !== 'cancelado' && Number(s.comprovantes) > 0 && s.comprovantesVisiveis === 0) issues.push('Nenhum comprovante anexado está visível aos participantes.');
  const count = (test: (row: Fields) => boolean, title: string) => {
    const n = rows.filter(test).length;
    if (n) issues.push(title + ' (' + n + ').');
  };
  count(r => r.notaStatus === 'erro', 'Notas fiscais com erro');
  count(r => r.statusPagamento === 'confirmado' && r.notaStatus === null, 'Pagamentos confirmados sem nota vinculada');
  count(r => r.statusPagamento === 'confirmado' && ['cancelada','estornada'].includes(String(r.statusCota)), 'Pagamentos confirmados com cota cancelada ou estornada');
  count(r => r.statusCota === 'reservada (vencida)', 'Reservas vencidas');
  count(r => r.statusComissao === 'pendente', 'Comissões pendentes');
  return issues;
}

export function reviewGames(lines: number[][], sizes: number[], max: number, min: number) {
  const seen = new Map<string, number>();
  const warnings: string[] = [];
  lines.forEach((values, i) => {
    const name = 'Jogo ' + (i + 1);
    if (sizes.length && !sizes.includes(values.length)) warnings.push(name + ' com quantidade de números fora da tabela.');
    if (values.some(n => !Number.isInteger(n) || n < min || n > max)) warnings.push(name + ' com número inválido.');
    if (new Set(values).size !== values.length) warnings.push(name + ' com dezena repetida.');
    const key = [...values].sort((a, b) => a - b).join(',');
    if (seen.has(key)) warnings.push(name + ' repete o jogo ' + seen.get(key) + '.');
    else seen.set(key, i + 1);
  });
  return warnings;
}

export function bestDrawCount(games: { numeros: number[] }[], draws: number[][]) {
  return draws.reduce((best, draw) => {
    const hits = new Set(draw);
    return games.reduce((max, game) => Math.max(max, game.numeros.filter(n => hits.has(n)).length), best);
  }, 0);
}

const civilDate = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short' });
export function drawLabel(pool: Fields, format: (v: unknown) => string) {
  if (pool.horaIncerta) {
    const date = new Date(String(pool.sorteio));
    return (Number.isFinite(date.getTime()) ? civilDate.format(date) : 'Data a conferir') + ' · hora a confirmar';
  }
  if (pool.horarioCalendario) return format(pool.sorteio) + ' · calendário';
  return format(pool.sorteio) + (pool.projetado ? ' · previsão' : '');
}

export function proofLabel(pool: Fields) {
  const total = Number(pool.provas ?? pool.comprovantes);
  const visible = pool.comprovantesVisiveis;
  const link = pool.comprovanteExterno ? ' · Link externo cadastrado' : '';
  if (!Number.isFinite(total)) return 'Anexos a conferir' + link;
  if (!total) return 'Sem anexo de aposta' + link;
  return (typeof visible === 'number' ? 'Anexos visíveis aos cotistas · ' + visible + ' de ' + total : 'Anexos · ' + total) + link;
}

// Compara ocorrências individualmente. Uma linha do bilhete só cobre um jogo.
export function checkTicket(raw: string, games: Fields[]) {
  const key = (line: string) => {
    const tokens = line.trim().split(/[\s,;–-]+/);
    if (!tokens.every(t => /^\d{1,2}$/.test(t))) return '';
    const numbers = tokens.map(Number);
    if (new Set(numbers).size !== numbers.length) return '';
    return numbers.sort((a,b) => a-b).join(',');
  };
  const index = new Map<string, number[]>();
  const remaining = new Set<number>();
  games.forEach((game,i) => {
    remaining.add(i);
    const k = key(String(game.dezenas));
    if (!k) return;
    if (!index.has(k)) index.set(k, []);
    index.get(k)!.push(i);
  });
  const invalid: number[] = [], extra: number[] = [];
  raw.split(/\r?\n/).forEach((line,i) => {
    if (!line.trim()) return;
    const k = key(line);
    if (!k) { invalid.push(i+1); return; }
    const pos = index.get(k)?.pop();
    if (pos === undefined) extra.push(i+1);
    else remaining.delete(pos);
  });
  return { matched: games.length - remaining.size, missing: [...remaining].map(i => games[i]!.ordem ?? i+1), invalid, extra };
}
