export const reasons = {
  time: ['Horário da DPS', 'Confira o relógio do servidor e a situação da nota na Focus antes de reenviar a mesma referência.'],
  auth: ['Autenticação municipal', 'Confira a autorização do emissor e as credenciais municipais com o responsável pela integração.'],
  regime: ['Simples Nacional', 'Confirme com a contabilidade o regime do prestador no mês da competência antes de alterar o cadastro.'],
  address: ['Endereço', 'Confira o endereço do tomador e o município antes de tentar novamente.'],
  other: ['Outros erros', 'Consulte a resposta do emissor antes de tentar novamente.'],
} as const;

export function noteReason(message: unknown): keyof typeof reasons {
  const text = String(message ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  if (/e0008|emissao da dps.*posterior/.test(text)) return 'time';
  if (/autenticacao.*(prefeitura|municip)/.test(text)) return 'auth';
  if (/simples nacional|tpsimplesnac/.test(text)) return 'regime';
  if (/endereco do (participante|tomador)|e0234/.test(text)) return 'address';
  return 'other';
}

export function noteGroups(notes: {status:string;erro?:unknown}[]) {
  const counts = new Map<keyof typeof reasons,number>();
  for (const note of notes) {
    if (note.status !== 'erro') continue;
    const key = noteReason(note.erro);
    counts.set(key,(counts.get(key) ?? 0)+1);
  }
  return [...counts].sort((a,b)=>b[1]-a[1]);
}
