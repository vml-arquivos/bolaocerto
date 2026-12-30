// Vocabulário fechado. A consulta gera filtros, nunca comandos ou consultas ao banco.
export function interpretQuestion(input: string) {
  const text = input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
  const numbers = text.match(/\d+/g) ?? [];
  if (
    numbers.some((n) => n.length > 8 || n.length < 2) ||
    /\b(com registro|registrados?|resolvid[oa]s?|sem pendencias?|nao urgentes?|pagos?|pagas?)\b/.test(text)
  )
    return null;
  if (
    !text ||
    numbers.length > 1 ||
    /\b(nao|exceto|hoje|amanha|ontem|cancelar|pagar|alterar|excluir|apostar|registrar|prever|quanto|valor|cpf|telefone|email)\b/.test(
      text,
    )
  )
    return null;
  const keys = [
    [/capacidade|excesso de cotas/,'capacidade'],
    [/contador|ocupacao/,'ocupacao'],
    [/rateio|premiacao/,'rateio'],
    [/transferencia/,'transferencia'],
    [/duplicidade|repetida/,'duplicidade'],
    [/restrit|invisiv|visibilidade|ocult/, 'visibilidade'],
    [/sem comprovante|falta.*comprovante/, 'prova'],
    [/sem registro|registro|registrado/, 'registro'],
    [/horarios?|conflito|limites?/, 'horario'],
    [/hora a confirmar|hora incerta/, 'hora'],
    [/reserva/, 'vencidas'],
    [/fiscal|fiscais|notas?/, 'fiscal'],
    [/pagamento|divergenc/, 'divergencias'],
    [/sem jogos?/, 'jogos'],
  ] as const;
  const matches = keys.filter(([pattern]) => pattern.test(text));
  if (matches.length > 1) return null;
  const key = matches[0]?.[1] ?? '';
  const urgent = /urgen|prioridade|primeiro|critico/.test(text);
  const mine = /\b(minhas?|meus?|comigo)\b/.test(text);
  const contest = numbers[0] ?? '';
  if (!key && !urgent && !mine && !contest && !/pendencia/.test(text)) return null;
  if (contest && !/(concurso|#|pendencia)/.test(text) && text !== contest) return null;
  return { key, urgent, mine, contest };
}
export function answerQuestion<T extends { key: string; priority: number; p: Record<string, unknown> }>(
  jobs: T[],
  input: string,
) {
  const query = interpretQuestion(input);
  if (!query) return null;
  const found = jobs
    .filter(
      (j) =>
        (!query.mine || j.p.minha) &&
        (!query.urgent || j.priority === 0) &&
        (!query.key || query.key === j.key) &&
        (!query.contest || String(j.p.concurso) === query.contest),
    )
    .sort((a, b) => a.priority - b.priority || Number(!!b.p.temVenda) - Number(!!a.p.temVenda));
  return {
    query,
    found,
    pools: new Set(found.map((j) => j.p.id)).size,
    paid: new Set(found.filter((j) => j.p.temVenda).map((j) => j.p.id)).size,
  };
}
