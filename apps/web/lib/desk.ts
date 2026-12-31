export type Task={key:string;label:string;priority:number;p:{id:string;minha?:boolean;temVenda?:boolean;corte?:string;concurso?:number;teste?:boolean;arquivado?:boolean}};
export const taskKey=(task:Task)=>task.p.id+':'+task.key;
export function shortlist(tasks:Task[],now:number,delays:Record<string,number>={}){
  const deadline=(t:Task)=>Date.parse(t.p.corte??'')||Infinity;
  return tasks.filter(t=>!t.p.arquivado&&!t.p.teste&&(t.priority===0||!(Number(delays[taskKey(t)])>now)))
    .sort((a,b)=>a.priority-b.priority||Number(!!b.p.minha)-Number(!!a.p.minha)||
      Number(!!b.p.temVenda)-Number(!!a.p.temVenda)||deadline(a)-deadline(b)||taskKey(a).localeCompare(taskKey(b)));
}

export function planGames(value:string,unit:number){
  const parsed=/^(\d{1,8})(?:[,.](\d{1,2}))?$/.exec(value.trim());
  if(!parsed||!Number.isSafeInteger(unit)||unit<1)return null;
  const cents=100*Number(parsed[1])+Number((parsed[2]||'').padEnd(2,'0'));
  const qty=Math.min(100,Math.floor(cents/unit));
  return {qty,cost:qty*unit,left:cents-qty*unit};
}

export function compareGames(games:{numeros:number[]}[]){
  const all=new Set<number>(), keys=new Set<string>();
  let most=0;
  const prior:Set<number>[]=[];
  for(const game of games.slice(0,100)){
    const row=new Set(game.numeros);
    keys.add([...row].sort((a,b)=>a-b).join(','));
    for(const n of row)all.add(n);
    for(const prev of prior){
      let overlap=0;
      for(const n of row) if(prev.has(n))overlap++;
      most=Math.max(most,overlap);
    }
    prior.push(row);
  }
  return {different:all.size,duplicates:prior.length-keys.size,most};
}

export function destination(text:string) {
  const input=text.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  if(/\b(cancelar|excluir|pagar|transferir|estornar|apostar|apagar|comprar|prever|registrar|baixar saldo)\b/.test(input))return 'restrito';
  if(/gerar jogos|gerar numeros|simular|orcamento|dezenas|montar jogos/.test(input))return 'jogos';
  if(/carteira|quitacao|a prazo|a receber/.test(input))return 'carteira';
  if(/recibo|titular|comprador|ficha de cota/.test(input))return 'cotas';
  if(/financeiro|faturamento|quanto entrou|vendas de hoje/.test(input))return 'financeiro';
  if(/planilha|relatorio|pdf/.test(input))return 'relatorios';
  return '';
}
