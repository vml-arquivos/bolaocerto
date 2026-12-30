// A data civil sem hora é persistida pelo importador como meia-noite de Brasília.
// Sem a resposta original, meia-noite importada é ambígua. Não alterar os instantes.
const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/Sao_Paulo', hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit',
});
const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' });
export function drawReview(c: {
  dataSorteio: Date; cutoffAt: Date; fonteSincronizacao?: string | null; especial?: string | null;
}) {
  const imported = ['caixa','fallback'].includes(c.fonteSincronizacao ?? '');
  const horaIncerta = Boolean(imported && !c.especial && c.dataSorteio &&
    clock.format(c.dataSorteio) === '00:00:00' && !c.dataSorteio.getMilliseconds());
  // Mesmo sem hora conhecida, um corte em dia posterior é incompatível.
  const cortePosterior = Boolean(horaIncerta && c.cutoffAt && day.format(c.cutoffAt) > day.format(c.dataSorteio));
  return { horaIncerta, cortePosterior, projetado: c.fonteSincronizacao === 'projetado' };
}
