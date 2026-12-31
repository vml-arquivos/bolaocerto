import test from 'node:test';
import assert from 'node:assert/strict';
import {findShortcuts,pinnedViews} from '../lib/shortcuts.ts';
const items = ['cotas','pendencias','recebimentos','relatorios'].map((key,i)=>({key,label:['Contas e cotas','Pendências','Financeiro · Recebimentos','Relatórios'][i]}));
test('Busca por palavras em qualquer ordem, sem acentos',()=>{
  assert.deepEqual(findShortcuts(items,'  RECEB  finan '),[items[2]]);
  assert.deepEqual(findShortcuts(items,'pendencias'),[items[1]]);
  assert.deepEqual(findShortcuts(items,'  '),items);
});
test('Atalhos só sugerem destinos permitidos',()=>{
  assert.deepEqual(findShortcuts(items,'logs'),[]);
  assert.deepEqual(findShortcuts(items,'PIX'),[items[2]]);
  assert.deepEqual(findShortcuts(items,'recibo'),[items[0]]);
});
test('Favoritos descartam chaves desconhecidas, repetidas ou sem permissão',()=>{
  assert.deepEqual(pinnedViews(items,['auditoria','cotas','cotas',null,'pendencias','/admin']),items.slice(0,2));
  assert.deepEqual(pinnedViews(items,{}),[]);
  assert.deepEqual(pinnedViews(items.slice(1),['cotas']),[]);
});
test('No máximo três favoritos em ordem de escolha',()=>{
  assert.deepEqual(pinnedViews(items,items.map(i=>i.key).reverse()),items.slice(1).reverse());
});
