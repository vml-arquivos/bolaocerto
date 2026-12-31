import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { isSuperAdmin } from '../admin/superadmin';
import { AuthUser } from '../auth/auth.utils';

const steps:Record<string,string>={
  concurso:'Compare número do concurso, data e hora de Brasília com a fonte oficial.',
  ocupacao:'Some reservas válidas e cotas confirmadas. Compare o resultado com o estoque.',
  comprovante:'Compare o bilhete com os jogos e confira se o comprovante está visível para os titulares.',
  pagamento:'Abra a conta da cota e confira valor, método, referência, situação e extrato antes de qualquer baixa.',
  prazo:'Compare o horário de encerramento das vendas com o sorteio e com o envio à lotérica.',
  fiscal:'Confira a nota vinculada e a resposta do emissor para evitar uma segunda emissão.',
  jogos:'Confira a modalidade, a quantidade de dezenas e se há jogos repetidos.',
  historico:'Consulte o histórico do bolão e identifique o último responsável pela operação.',
  rateio:'Compare a soma das parcelas com o prêmio apurado e a quantidade de cotas válidas.',
};
const routes:Record<string,string[]>={
  registro:['comprovante','prazo','historico'],hora:['concurso','prazo'],horario:['concurso','prazo'],
  prova:['comprovante','historico'],visibilidade:['comprovante','historico'],jogos:['jogos','concurso','prazo'],
  vencidas:['pagamento','ocupacao'],divergencias:['pagamento','historico','ocupacao'],
  duplicidade:['pagamento','historico'],fiscal:['fiscal','pagamento'],transferencia:['historico','ocupacao'],
  capacidade:['ocupacao','historico'],ocupacao:['ocupacao','pagamento'],rateio:['rateio','comprovante'],
};
let nextAllowed=0;
export async function advise(actor:AuthUser,subject:unknown,priority:unknown){
  if(!actor||actor.espelho||actor.verComoPor||!isSuperAdmin(actor))throw new ForbiddenException();
  if(typeof subject!=='string'||!Object.hasOwn(routes,subject)||typeof priority!=='number'||![0,1,2].includes(priority))
    throw new BadRequestException('Assunto inválido.');
  const allowed=routes[subject]!;
  const local=(note:string)=>({fonte:'local',orientacao:note+' '+allowed.map(k=>steps[k]).join(' ')});
  const url=process.env.BL_ASSISTANT_URL??'',token=process.env.BL_ASSISTANT_TOKEN??'';
  if(!/^https:\/\/n8n\.bolaolivre\.com\/webhook\/[a-zA-Z0-9_-]{1,100}$/.test(url)||token.length<32)
    return local('Guia local · Integração externa não configurada.');
  if(Date.now()<nextAllowed)return local('Guia local · Aguarde alguns segundos antes de consultar novamente.');
  nextAllowed=Date.now()+5000;
  try{
    const response=await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(4500),
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
      body:JSON.stringify({assunto:subject,prioridade:priority,opcoes:allowed})});
    if(!response.ok||!response.body)throw new Error();
    const reader=response.body.getReader();
    let raw='';
    for(;;){
      const chunk=await reader.read();if(chunk.done)break;
      if(chunk.value.byteLength+raw.length>2048){await reader.cancel();throw new Error();}
      raw+=Buffer.from(chunk.value).toString('latin1');
    }
    const choices:unknown=JSON.parse(raw)?.passos;
    if(!Array.isArray(choices)||choices.length===0||choices.length>3||
      choices.some(k=>typeof k!=='string'||!allowed.includes(k)))throw new Error();
    return {fonte:'n8n',orientacao:'Sugestão do atendimento · '+[...new Set(choices)].map(k=>steps[k]).join(' ')};
  }catch{return local('Guia local · Atendimento externo indisponível.');}
}
