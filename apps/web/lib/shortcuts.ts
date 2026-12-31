export type Shortcut = { key: string; label: string };
const aliases: Record<string,string> = {
  cotas:'venda vendas recibos cancelamentos', recebimentos:'pagamento pagamentos pix',
  usuarios:'usuários permissões', auditoria:'auditoria logs', pendencias:'tarefas',
  crm:'pessoas', controle:'ficha', financeiro:'caixa fiscal',
};
const normalize = (s:string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();

export function findShortcuts(items: Shortcut[], query: string) {
  const words = normalize(query.trim()).split(/\s+/);
  return items.filter(({key,label}) => {
    const text = normalize(label + ' ' + (aliases[key] ?? ''));
    return words.every(word => text.includes(word));
  });
}

// Stored keys are preferences only. Never build a link from a stored value.
export function pinnedViews(items: Shortcut[], stored: unknown) {
  if (!Array.isArray(stored)) return [];
  const valid = new Map(items.map(item => [item.key,item]));
  return [...new Set(stored)].flatMap(key => valid.get(key) ?? []).slice(0,3);
}
