// Referência visual. Toda operação continua usando o UUID completo.
export function poolCode(id?: string | null): string {
  if (!id) return '—';
  const match = /^([a-f0-9]{8})-([a-f0-9]{4})-/i.exec(id);
  return match ? ('BL-' + match[1] + '-' + match[2]).toUpperCase() : id;
}

// Busca indexável por prefixo. Nunca escolher automaticamente o primeiro resultado.
export function poolCodeRange(term?: string) {
  const match = /^BL-?([a-f0-9]{8})-?([a-f0-9]{4})$/i.exec(term?.trim() ?? '');
  if (!match) return null;
  const prefix = (match[1] + '-' + match[2]).toLowerCase();
  return { gte: prefix + '-0000-0000-000000000000', lte: prefix + '-ffff-ffff-ffffffffffff' };
}

// O recibo usa os oito primeiros dígitos da cota. Pode haver mais de um resultado.
export function receiptRange(term?:string){
 const part=/^BL-?([a-f0-9]{8})$/i.exec(term?.trim()??'')?.[1]?.toLowerCase();
 return part?{gte:part+'-0000-0000-0000-000000000000',lte:part+'-ffff-ffff-ffff-ffffffffffff'}:null;
}
