type RecordData = Record<string, unknown>;
export const actions = [
  ['ocupacao','Contador de cotas'],
  ['capacidade','Acima da capacidade'],
  ['rateio','Rateio de prêmio'],
  ['transferencia','Transferência incompleta'],
  ['duplicidade','Referência repetida'],
  ['divergencias', 'Conferir pagamentos'],
  ['vencidas', 'Reservas vencidas'],
  ['fiscal', 'Notas fiscais'],
  ['jogos', 'Sem jogos'],
  ['registro', 'Registro pendente'],
  ['prova', 'Sem comprovante'],
  ['visibilidade', 'Comprovante restrito'],
  ['hora', 'Hora a confirmar'],
  ['horario', 'Conflito de horários'],
] as const;
export function classify(pool: RecordData, now: number) {
  const reasons: { key: string; label: string; priority: number }[] = [];
  const add = (key: string, label: string, priority: number) => reasons.push({ key, label, priority });
  if (pool.contadorDivergente) add('ocupacao','Contador diferente das cotas pagas e reservadas',0);
  if (pool.capacidadeExcedida) add('capacidade','Cotas acima do limite do bolão',0);
  if (pool.rateioPendente) add('rateio','Rateio incompleto ou diferente do prêmio apurado',0);
  if (Number(pool.transferenciasIncompletas)>0) add('transferencia','Transferências com histórico incompleto · '+pool.transferenciasIncompletas+' venda(s)',1);
  if (Number(pool.referenciasRepetidas)>0) add('duplicidade','Referência de pagamento repetida no bolão',0);
  const live = !['cancelado', 'apurado'].includes(String(pool.status));
  const sold = Number(pool.cotasPagas) > 0;
  const cutoff = Date.parse(String(pool.corte));
  const draw = Date.parse(String(pool.sorteio));
  if (Number(pool.divergencias) > 0) add('divergencias', 'Conferir pagamento (' + pool.divergencias + ')', 0);
  if (live && pool.conflitoCadastro) add('horario','Conferir limite cadastrado',1);
  else if (live && pool.horaIncerta && !pool.cortePosterior)
    add('hora', 'Confirmar hora do sorteio', 1);
  else if (live && cutoff >= draw) add('horario', 'Revisar horários', 1);
  if (pool.status !== 'cancelado' && sold && Number(pool.provas) > 0 && pool.comprovantesVisiveis === 0)
    add('visibilidade', 'Comprovante restrito à equipe', 1);
  if (live && pool.jogosCadastrados === 0) add('jogos', 'Sem jogos', sold ? 0 : 2);
  if (live && pool.registrado === false) {
    const expired = cutoff <= now,
      soon = cutoff - now <= 86400000;
    add(
      'registro',
      expired ? 'Limite passado sem registro' : soon ? 'Registro em até 24 h' : 'Registro pendente',
      expired && sold ? 0 : soon && sold ? 1 : 2,
    );
  }
  if (pool.status !== 'cancelado' && pool.provas === 0 && !pool.comprovanteExterno)
    add('prova', 'Sem comprovante', pool.registrado && sold ? 1 : 2);
  if (Number(pool.notasErro) > 0 || Number(pool.semNota) > 0)
    add('fiscal', 'Notas a conferir (' + (Number(pool.notasErro || 0) + Number(pool.semNota || 0)) + ')', 1);
  if (Number(pool.vencidas) > 0) add('vencidas', 'Reservas vencidas (' + pool.vencidas + ')', 1);
  return reasons.sort((a, b) => a.priority - b.priority);
}
export function matchesParticipant(r: RecordData, key: string) {
  switch (key) {
    case 'transferencia':
      return r.transferenciaIncompleta === true;
    case 'divergencias':
      return Boolean(r.divergencia);
    case 'fiscal':
      return r.notaStatus === 'erro' || (r.statusPagamento === 'confirmado' && r.notaStatus === null);
    case 'vencidas':
      return r.statusCota === 'reservada (vencida)';
    case 'pagas':
      return r.statusPagamento === 'confirmado';
    case 'aguardando':
      return String(r.statusCota).startsWith('reservada');
    case 'canceladas':
      return ['cancelada', 'estornada'].includes(String(r.statusCota));
    default:
      return true;
  }
}
export function encodeSelection(ids: string[]) {
  if (!ids.length || ids.length > 300 || ids.some((x) => !/^([a-f0-9]{8})-([a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(x)))
    return '';
  const hex = ids.join('').replaceAll('-', '');
  let binary = '';
  for (let i = 0; i < hex.length; i += 2) binary += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16));
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}
export function moneySum(rows: RecordData[], key: string) {
  return rows.reduce((total, r) => total + Math.round(Number(r[key] ?? 0) * 100), 0) / 100;
}
export function lookupFields(r: RecordData) {
  return [
    r.comprador,
    r.participante,
    r.cpf,
    r.email,
    r.telefone,
    r.afiliado,
    r.afiliadoNome,
    r.cotaId,
    r.pagamentoId,
    r.cobranca,
    r.cotaId ? 'BL-' + String(r.cotaId).slice(0, 8) : '',
  ];
}

// Compara dezenas distintas, sem deduzir faixas de premiação nem misturar sorteios.
export function compareNumbers(numbers: string[], draw: unknown) {
  if (!Array.isArray(draw) || !draw.length || !draw.every((v) => /^\d{1,2}$/.test(String(v)))) return null;
  const targets = new Set(draw.map(Number));
  const hits = new Set(numbers.filter((v) => /^\d{1,2}$/.test(v) && targets.has(Number(v))).map(Number));
  return hits;
}

export function integrityLevel(reasons: {priority:number}[]) {
  if (reasons.some(r=>r.priority===0)) return 'Crítico';
  if (reasons.some(r=>r.priority===1)) return 'Atenção';
  return reasons.length?'A fazer':'Sem alertas detectados';
}
