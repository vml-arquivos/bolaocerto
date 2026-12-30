export function missingProfile(
  profile: { telefone?: string | null; chavePix?: string | null } | null,
  address: { completo: boolean } | null,
) {
  const missing: string[] = [];
  if (profile && !profile.telefone?.trim()) missing.push('Telefone com DDD');
  if (profile && !profile.chavePix?.trim()) missing.push('Chave Pix para recebimentos');
  if (address?.completo === false) missing.push('Endereço');
  return missing;
}
