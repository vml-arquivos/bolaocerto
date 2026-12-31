import test from 'node:test';
import assert from 'node:assert/strict';
import { noteGroups,noteReason } from '../lib/note-review.ts';
import { classify,matchesParticipant } from '../lib/monitor.ts';
import { drawLabel,sheetIssues } from '../lib/pool-sheet.ts';

test('Revisão fiscal separa os motivos e ignora notas já autorizadas',()=>{
 const time='A data de emissão da DPS não pode ser posterior à data do seu processamento.';
 const list=[time,'E0008','Erro de autenticação na comunicação com a Prefeitura.','Situação perante o Simples Nacional'].map(erro=>({erro,status:'erro'}));
 assert.deepEqual(noteGroups([...list,{status:'emitida',erro:time}]),[['time',2],['auth',1],['regime',1]]);
 assert.equal(noteReason('E0234'),'address');
 assert.equal(noteReason(null),'other');
});
test('Limite efetivo não causa alerta falso para sorteio com hora de calendário',()=>{
 const pool={corte:'2026-12-31T22:00Z',sorteio:'2027-01-01T14:00Z',horarioCalendario:true,registrado:false,cotasPagas:3};
 const result=classify(pool,Date.parse(pool.corte));
 assert.deepEqual(result.map(x=>[x.key,x.priority]),[['registro',0]]);
 assert.match(drawLabel(pool,String),/calendário/);
 assert.equal(classify({...pool,conflitoCadastro:true},0).some(r=>r.key==='horario'),true);
 assert.ok(sheetIssues({...pool,conflitoCadastro:true},[],2,0).some(s=>s.includes('limite cadastrado')));
});
test('Histórico incompleto identifica somente a venda afetada',()=>{
 assert.equal(matchesParticipant({transferenciaIncompleta:true},'transferencia'),true);
 assert.equal(matchesParticipant({},'transferencia'),false);
});
test('Anexo restrito não confirma registro nem libera o arquivo',()=>{
 const pool={corte:'2026-11-12T22:00Z',status:'fechado',registrado:false,provas:1,comprovantesVisiveis:0,cotasPagas:1};
 const flags=classify(pool,Date.parse('2026-11-13T22:00Z')).map(a=>a.key);
 assert.deepEqual(flags,['registro','visibilidade']);
 assert.equal(pool.registrado,false);
});
