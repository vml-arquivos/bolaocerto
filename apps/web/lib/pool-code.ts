// Referência visual. Toda operação continua usando o UUID completo.
export function poolCode(id?: string | null): string {
  if (!id) return '—';
  const match = /^([a-f0-9]{8})-([a-f0-9]{4})-/i.exec(id);
  return match ? ('BL-' + match[1] + '-' + match[2]).toUpperCase() : id;
}
