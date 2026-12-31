import { FESTAS_CALENDARIO, brazilDayKey, dateOnlyDraw } from '@bolaocerto/shared-types';
import { saleDeadline } from '../pools/deadline';
import { drawReview } from './draw-review';

type Contest = Parameters<typeof saleDeadline>[1] & { numeroConcurso?:number };
type Pool = Parameters<typeof saleDeadline>[0] & { concurso:Contest };

// A leitura não altera a configuração do concurso nem a janela usada na reserva.
export function salesSchedule(pool:Pool) {
  const c = pool.concurso;
  const draw = c.dataSorteio;
  const cutoff = c.cutoffAt;
  if (!draw || !cutoff) return { corte:cutoff, sorteio:draw, conflitoCadastro:false };
  const imported = ['caixa','fallback'].includes(c.fonteSincronizacao ?? '');
  const preset = c.especial && dateOnlyDraw(draw) && c.fonteSincronizacao !== 'manual'
    ? FESTAS_CALENDARIO[c.especial]?.find(e => e.confirmado && e.data===brazilDayKey(draw)
      && e.concurso!=null && e.concurso===c.numeroConcurso)
    : undefined;
  const sorteio = preset ? new Date(preset.data+'T'+preset.hora+':00-03:00') : draw;
  const corte = saleDeadline(pool,c);
  const review = drawReview({...c,dataSorteio:draw});
  const horaIncerta = review.horaIncerta || (imported && !!c.especial && !preset && dateOnlyDraw(draw));
  const conflitoCadastro = horaIncerta ? brazilDayKey(cutoff)>brazilDayKey(draw)
    : cutoff>=sorteio && !(preset?.fimApostas && corte<sorteio);
  return {...review,horaIncerta,corte,sorteio,conflitoCadastro,
    corteConfigurado:cutoff,horarioCalendario:!!preset};
}
