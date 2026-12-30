/** Entrada manual em reais, sem arredondamentos nem separador de milhar ambíguo. */
export function ownerCents(value: string) {
  const match = /^(\d{1,5})(?:[,.](\d{1,2}))?$/.exec(value.trim());
  if (!match) return 0;
  const n = Number(match[1])*100 + Number((match[2] ?? '').padEnd(2,'0'));
  return n>0 && n<=1_000_000 ? n : 0;
}
