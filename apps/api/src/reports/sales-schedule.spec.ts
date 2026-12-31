import { salesSchedule } from './sales-schedule';
import { saleDeadline } from '../pools/deadline';
const concurso = { especial:'mega-da-virada', numeroConcurso:3100, fonteSincronizacao:'caixa',
 dataSorteio:new Date('2027-01-01T03:00Z'),cutoffAt:new Date('2027-01-01T22:00Z') };
it('usa o mesmo prazo da reserva e o horário do calendário para a data sem hora',()=>{
 const pool = {concurso,vendaFimEm:null};
 const s = salesSchedule(pool);
 expect(s.corte).toEqual(saleDeadline(pool,concurso));
 expect(s.corte.toISOString()).toBe('2026-12-31T22:00:00.000Z');
 expect(s.sorteio?.toISOString()).toBe('2027-01-01T14:00:00.000Z');
 expect(s.conflitoCadastro).toBe(false);
});
it('respeita o fim antecipado, datas manuais e números distintos',()=>{
 const vendaFimEm = new Date('2026-12-30T13:00Z');
 expect(salesSchedule({concurso,vendaFimEm}).corte).toEqual(vendaFimEm);
 for (const override of [{fonteSincronizacao:'manual'},{numeroConcurso:3200}])
   expect(salesSchedule({concurso:{...concurso,...override}}).sorteio).toEqual(concurso.dataSorteio);
});
it('não oculta erro de cadastro quando o limite operacional é antecipado por segurança',()=>{
 const s=salesSchedule({concurso:{...concurso,especial:null,dataSorteio:new Date('2027-01-01T20:00Z')}});
 expect(s.conflitoCadastro).toBe(true);
 expect(s.corte.getTime()).toBeLessThan(s.sorteio!.getTime());
});
