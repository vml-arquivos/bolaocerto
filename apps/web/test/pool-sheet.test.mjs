import { test } from 'node:test';
import assert from 'node:assert/strict';
import { poolCode } from '../lib/pool-code.ts';
import { poolCode as apiCode, poolCodeRange } from '../../api/src/pools/pool-code.ts';
import { bestDrawCount, matchesSheet, reviewGames, sheetIssues } from '../lib/pool-sheet.ts';

const id = '3f7c7bd7-e6a8-4e00-bef8-dd97d9ba1cfb';
const code = 'BL-3F7C7BD7-E6A8';

test('a ficha e os relatórios usam a mesma referência, mesmo com maiúsculas', () => {
  assert.equal(poolCode(id),code);
  assert.equal(apiCode(id.toUpperCase()),code);
  assert.equal(poolCode(null),'—');
  assert.equal(apiCode('legado'),'legado');
  assert.notEqual(poolCode(id.replace('e6a8','ef18')),code);
});
test('a busca pelo código limita os UUIDs e aceita o código colado sem hífen', () => {
  const bounds = poolCodeRange(code);
  assert.ok(bounds.gte <= id && id <= bounds.lte);
  assert.deepEqual(poolCodeRange(' bl3f7c7bd7e6a8 '),bounds);
  assert.equal(poolCodeRange('3100'),null);
  assert.equal(poolCodeRange(id),null);
  assert.equal(poolCodeRange('BL-3f7c7bd7-zzzz'),null);
});
test('a pesquisa aceita nomes acentuados, código, concurso e contato', () => {
  assert.ok(matchesSheet('joao',['João da Silva']));
  assert.ok(matchesSheet('bl3f7c7bd7',[code]));
  assert.ok(matchesSheet('#3100',[3100]));
  assert.ok(matchesSheet('1234',['12-34']));
  assert.equal(matchesSheet('ausente',[undefined, 'BL']),false);
});
test('o registro confirmado com comprovante não é tratado como pendente', () => {
  assert.deepEqual(sheetIssues({status:'registrado',registrado:true,comprovantes:1,comprovantesVisiveis:1},[],10,0),[]);
  assert.deepEqual(sheetIssues({status:'cancelado',registrado:false,comprovantes:0},[],0,0),[]);
});
test('a falta de números, o prazo, o registro e a situação fiscal são independentes', () => {
  const warnings = sheetIssues({status:'fechado',registrado:false,comprovantes:0,corte:'2027-01-01T22:00:00Z',sorteio:'2027-01-01T03:00:00Z'},[{notaStatus:'erro'},{notaStatus:'erro'}],0,Date.parse('2027-01-02T00:00:00Z'));
  for(const part of ['horários','números','Prazo encerrado','comprovante','erro (2)']) assert.ok(warnings.some(x=>x.includes(part)));
});
test('separa titularidade, cobrança e reservas sem presumir que toda reserva foi paga', () => {
  const warnings = sheetIssues({status:'aberto',registrado:true,comprovanteExterno:true,comprovantes:0},[
    {notaStatus:null,statusPagamento:'pendente',statusCota:'reservada (vencida)'},
    {notaStatus:null,statusPagamento:'confirmado',statusCota:'cancelada',statusComissao:'pendente'}
  ],1,0);
  assert.equal(warnings.length,4);
  assert.ok(warnings.some(x=>x.includes('sem nota vinculada (1)')));
});
test('a revisão percorre todas as linhas e detecta repetição em ordem diferente sem reordenar o original', () => {
  const games=[[6,5,4,3,2,1],[1,2,3,4,5,6],[1,1,62]];
  const warnings=reviewGames(games,[6,7],60,1);
  assert.equal(warnings.length,4);
  assert.ok(warnings.includes('Jogo 2 repete o jogo 1.'));
  assert.deepEqual(games[0],[6,5,4,3,2,1]);
  assert.deepEqual(reviewGames([[0,1,2]],[3],99,0),[]);
});
test('três acertos em cada sorteio não produzem seis acertos', () => {
  const games=[{numeros:[1,2,3,4,5,6]}];
  assert.equal(bestDrawCount(games,[[1,2,3,10,11,12],[4,5,6,13,14,15]]),3);
  assert.equal(bestDrawCount(games,[[1,2,3,4,5,6]]),6);
  assert.equal(bestDrawCount([],[]),0);
});
