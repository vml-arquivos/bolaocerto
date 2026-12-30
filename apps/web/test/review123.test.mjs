import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkTicket, drawLabel, proofLabel, sheetIssues } from '../lib/pool-sheet.ts';
import { classify } from '../lib/monitor.ts';
const games = [{ordem:7,dezenas:'01 02 03'},{ordem:12,dezenas:'04 05 06'}];
test('ordem das dezenas, zeros, separadores e linhas em branco',()=>{
  assert.deepEqual(checkTicket('6,5,4\r\n\n03-02-01',games),{matched:2,invalid:[],missing:[],extra:[]});
});
test('jogo repetido não cobre outro jogo, nem oculta excesso',()=>{
  assert.deepEqual(checkTicket('1 2 3\n3 2 1',games),{matched:1,invalid:[],missing:[12],extra:[2]});
  assert.equal(checkTicket('1 2 3\n3 2 1',[games[0],games[0]]).matched,2);
});
test('identifica números repetidos, texto e linhas incompletas',()=>{
  assert.deepEqual(checkTicket('1 1 3\n\nABC\n1 2',games),{matched:0,invalid:[1,3],missing:[7,12],extra:[4]});
});
const pool={sorteio:'2026-11-12T03:00Z',corte:'2026-11-12T22:00Z',horaIncerta:true};
test('hora a confirmar não é conflito e não esconde conflito entre datas',()=>{
  assert.equal(classify(pool,0)[0].key,'hora');
  assert.equal(classify({...pool,horaIncerta:false},0)[0].key,'horario');
  assert.equal(classify({...pool,corte:'2026-11-13T22:00Z',cortePosterior:true},0)[0].key,'horario');
  assert.equal(classify({...pool,status:'apurado'},0).length,0);
  assert.ok(sheetIssues(pool,[],1,0)[0].includes('meia-noite'));
  assert.match(drawLabel(pool,String),/12\/11\/2026 · hora a confirmar/);
  assert.match(drawLabel({projetado:true,sorteio:'data'},String),/previsão/);
});
test('anexo restrito é separado de prova ausente, sem deduzir acesso pelo link',()=>{
  const item={provas:2,comprovantesVisiveis:0,cotasPagas:1,comprovanteExterno:true};
  assert.equal(classify(item,0)[0].key,'visibilidade');
  assert.match(proofLabel(item),/0 de 2.*Link externo/);
  for(const change of [{cotasPagas:0},{comprovantesVisiveis:1},{status:'cancelado'},{comprovantesVisiveis:undefined}])
    assert.deepEqual(classify({...item,...change},0),[]);
  assert.equal(classify({provas:0},0)[0].key,'prova');
});
