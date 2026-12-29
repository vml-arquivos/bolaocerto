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
  if (active && cutoff >= draw) issues.push('Confira os horários. O limite do concurso coincide com o sorteio ou vem depois dele.');
  if (active && !gameCount) issues.push('Os números ainda não foram definidos.');
  if (active && s.registrado === false) issues.push(cutoff <= now
    ? 'Prazo encerrado sem confirmação de registro. Confira a situação na operação.'
    : 'Falta confirmar o registro do bolão.');
  if (s.status !== 'cancelado' && s.comprovantes === 0 && !s.comprovanteExterno) issues.push('Nenhum comprovante de aposta anexado ou vinculado.');
  if (Number(s.comprovantes) > 0 && s.comprovantesVisiveis === 0 && !s.comprovanteExterno) issues.push('Nenhum comprovante anexado está visível aos participantes.');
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
