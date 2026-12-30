import { drawReview } from './draw-review';
const base = { dataSorteio:new Date('2026-11-12T03:00Z'),cutoffAt:new Date('2026-11-12T22:00Z'),fonteSincronizacao:'caixa' };
it.each(['caixa','fallback'])('sinaliza meia-noite importada de %s sem alterar datas',fonteSincronizacao=>{
  const item=Object.freeze({...base,fonteSincronizacao});
  expect(drawReview(item)).toEqual({horaIncerta:true,cortePosterior:false,projetado:false});
  expect(item.dataSorteio.toISOString()).toBe('2026-11-12T03:00:00.000Z');
});
it('preserva conflito entre dias e considera o dia local',()=>{
  expect(drawReview({...base,cutoffAt:new Date('2026-11-13T02:59Z')}).cortePosterior).toBe(false);
  expect(drawReview({...base,cutoffAt:new Date('2026-11-13T03:00Z')}).cortePosterior).toBe(true);
});
it('mantém horários explícitos, especiais, manuais e projetados',()=>{
  for(const override of [{dataSorteio:new Date('2026-11-12T00:00Z')},{especial:'festival'},{fonteSincronizacao:'manual'},{fonteSincronizacao:null},{fonteSincronizacao:'projetado'}])
    expect(drawReview({...base,...override}).horaIncerta).toBe(false);
  expect(drawReview({...base,fonteSincronizacao:'projetado'}).projetado).toBe(true);
});
