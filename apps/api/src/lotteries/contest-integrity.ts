import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { FESTAS_CALENDARIO, FESTAS_PRESETS, brazilDayKey } from '@bolaocerto/shared-types';
import { Prisma } from '@prisma/client';
import { IsOptional, Matches, IsBoolean, IsString, MaxLength } from 'class-validator';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser } from '../auth/auth.utils';
import { isSuperAdmin } from '../admin/superadmin';
import { festivalCutoff } from './festival-guard';
import { drawReview } from '../reports/draw-review';

export class ApplyScheduleDto {
  @IsOptional() @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) hora?:string;
  @IsString() @MaxLength(1000) versao!: string;
  @IsString() @MaxLength(180) referencia!: string;
  @IsBoolean() conferido!: boolean;
}

const fields = {
  id:true, modalidade:true, numeroConcurso:true, numeroDefinido:true, especial:true, nomeEspecial:true,
  dataSorteio:true, cutoffAt:true, status:true, fonteSincronizacao:true,
  config:{select:{horarioCorteLocal:true}}, resultado:{select:{id:true}},
  _count:{select:{boloes:true}},
} as const;
type Contest = Prisma.ConcursoGetPayload<{select: typeof fields}>;

export function reviewContest(c: Contest, now: Date) {
  const day = brazilDayKey(c.dataSorteio);
  const uncertain = drawReview(c).horaIncerta;
  const midnight = c.dataSorteio.getTime() === Date.parse(day+'T00:00:00-03:00');
  const known = FESTAS_PRESETS.find(p=>p.chave===c.especial && p.modalidade===c.modalidade);
  const event = known && FESTAS_CALENDARIO[known.chave]?.find(x=>x.data===day && x.confirmado);
  const matched = event && (!event.concurso || event.concurso === c.numeroConcurso);
  const wrongTime = Boolean(matched && event && c.dataSorteio.getTime() !== Date.parse(day+'T'+event.hora+':00-03:00'));
  const late = Boolean(matched && event?.fimApostas && c.cutoffAt.getTime() > Date.parse(event.fimApostas));
  const problem = c.cutoffAt <= now ? 'Limite vencido com status aberto'
    : c.resultado ? 'Concurso aberto com resultado'
    : event?.concurso && c.numeroDefinido && !matched ? 'Número divergente do calendário oficial'
    : late ? 'Limite posterior ao encerramento oficial das apostas'
    : wrongTime ? 'Horário divergente do calendário oficial'
    : uncertain && brazilDayKey(c.cutoffAt) <= day ? 'Hora a confirmar'
    : c.cutoffAt >= c.dataSorteio ? 'Limite igual ou posterior ao sorteio' : null;
  if (!problem) return null;
  let proposta = null;
  if (/^([01]\d|2[0-3]):[0-5]\d$/.test(c.config.horarioCorteLocal) && c.status==='aberto' && c.numeroDefinido && c.numeroConcurso>0 && !c.resultado && (wrongTime || late || midnight) && matched && event && c.cutoffAt > now) {
    const draw = new Date(day+'T'+event.hora+':00-03:00');
    const cutoff = new Date(Math.min(c.cutoffAt.getTime(),festivalCutoff(draw,c.config.horarioCorteLocal,c.especial).getTime()));
    if (cutoff > now && cutoff <= c.cutoffAt && cutoff < draw) {
      proposta = { sorteio:draw.toISOString(), limite:cutoff.toISOString(), fonte:event.fonte };
    }
  }
  const permiteHora=uncertain && c.numeroDefinido && c.numeroConcurso>0 && c.status==='aberto' &&
    !c.resultado && c.cutoffAt>now && brazilDayKey(c.cutoffAt)<=day &&
    /^([01]\d|2[0-3]):[0-5]\d$/.test(c.config.horarioCorteLocal);
  return { permiteHora,horaIncerta:uncertain||Boolean(midnight&&c.especial),id:c.id, modalidade:c.modalidade, numero:c.numeroDefinido ? c.numeroConcurso : null,
    nome:c.nomeEspecial, problema:problem, boloes:c._count.boloes, sorteio:c.dataSorteio.toISOString(),
    limite:c.cutoffAt.toISOString(), proposta };
}

@Injectable()
export class ContestIntegrity {
  constructor(private readonly db: PrismaService, private readonly audit: AuditService) {}

  async list(actor: AuthUser) {
    const now = new Date();
    const rows = await this.db.concurso.findMany({where:{status:'aberto'},select:fields,orderBy:{cutoffAt:'asc'}});
    const items = rows.map(row=>reviewContest(row,now)).filter(x=>x!==null);
    return { items, analisados:rows.length, consultadoEm:now, podeAplicar:!actor.verComoPor && isSuperAdmin(actor) };
  }

  private async preview(tx: Prisma.TransactionClient, id: string,hora?:string) {
    const row = await tx.concurso.findUnique({where:{id},select:fields});
    const item = row && reviewContest(row,new Date());
    if(hora!==undefined){
      if(!item?.permiteHora||!row||typeof hora!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(hora)||hora==='00:00')
        throw new ConflictException('Informe o horário confirmado em Brasília para um concurso elegível.');
      const draw=new Date(brazilDayKey(row.dataSorteio)+'T'+hora+':00-03:00');
      const cutoff=new Date(Math.min(row.cutoffAt.getTime(),festivalCutoff(draw,row.config.horarioCorteLocal).getTime()));
      if(cutoff.getTime()<=Date.now()||cutoff>=draw)throw new ConflictException('O limite calculado já venceu. Confira a operação sem reabrir as vendas.');
      item.proposta={sorteio:draw.toISOString(),limite:cutoff.toISOString(),fonte:'Horário informado pelo superadmin'};
    }
    if (!item?.proposta) throw new ConflictException('Proposta indisponível. Atualize o diagnóstico.');
    const limit = new Date(item.proposta.limite);
    const [reservas, vendas] = await Promise.all([
      tx.cota.count({where:{bolao:{concursoId:id},status:'reservada',OR:[{expiraReservaEm:null},{expiraReservaEm:{gt:limit}}]}}),
      tx.bolao.count({where:{concursoId:id,status:{in:['aberto','rascunho']},OR:[{vendaFimEm:{gt:limit}},{vendaInicioEm:{gte:limit}}]}}),
    ]);
    const state = { ...item, proposta:item.proposta, reservas, vendas };
    return {...state,versao:JSON.stringify(state)};
  }

  async inspect(id: string,hora?:string) {
    return this.db.$transaction(tx=>this.preview(tx,id,hora));
  }

  async apply(id: string, dto: ApplyScheduleDto, actor: AuthUser) {
    if (actor.verComoPor || !isSuperAdmin(actor)) throw new ForbiddenException('Exclusivo do superadmin.');
    const referencia = dto.referencia.trim();
    if (dto.conferido!==true || referencia.length<10)
      throw new BadRequestException('Confira a fonte oficial e informe a referência.');
    return this.db.$transaction(async tx=>{
      await tx.$queryRaw`SELECT id FROM concursos WHERE id = ${id}::uuid FOR UPDATE`;
      const p = await this.preview(tx,id,dto.hora);
      if (p.versao!==dto.versao || p.reservas || p.vendas || Date.parse(p.proposta.limite)<=Date.now())
        throw new ConflictException('Prévia alterada ou com pendências. Refaça a conferência.');
      await tx.concurso.update({where:{id},data:{
        dataSorteio:new Date(p.proposta.sorteio),cutoffAt:new Date(p.proposta.limite),
      }});
      await this.audit.record(tx,{entidade:'concurso',entidadeId:id,atorId:actor.id,evento:'concurso.horario.revisado',
        payloadAntes:{sorteio:p.sorteio,limite:p.limite},
        payloadDepois:{...p.proposta,referencia,modalidade:p.modalidade,numero:p.numero,boloes:p.boloes}});
      return {ok:true};
    },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
  }
}
