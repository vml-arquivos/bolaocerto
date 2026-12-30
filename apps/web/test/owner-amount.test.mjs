import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ownerCents} from '../lib/owner-amount.ts';

test('limite e centavos sem arredondar',()=>{
  for(const [input,n] of [['0,01',1],['50.25',5025],['3,5',350],['10000,00',1000000]]) assert.equal(ownerCents(input),n);
});
test('recusa valor ambíguo, negativo, zero e excesso',()=>{
  for(const input of ['1.000','1.000,00','-1','0','1e3','10000,01','']) assert.equal(ownerCents(input),0);
});
