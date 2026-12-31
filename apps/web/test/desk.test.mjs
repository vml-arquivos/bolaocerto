import test from 'node:test';
import assert from 'node:assert/strict';
import {destination,planGames,shortlist,compareGames} from '../lib/desk.ts';
test('Prévia em centavos',()=>{
 assert.deepEqual(planGames('18,10',600),{qty:3,cost:1800,left:10});
 assert.equal(planGames('5.99',600).qty,0);
 assert.equal(planGames('999999',600).qty,100);
 for(const bad of ['-1','6e2','0.123',''])assert.equal(planGames(bad,600),null);
 assert.equal(planGames('20',0),null);
});
test('Jogos iguais em ordens diferentes',()=>{
 assert.deepEqual(compareGames([[3,2,1],[1,2,3],[3,4,5]].map(numeros=>({numeros}))),{different:5,duplicates:1,most:3});
});
test('Urgência permanece e adiamento vence',()=>{
 const a=[{key:'a',priority:1,p:{id:'a',minha:true}},{key:'b',priority:0,p:{id:'b'}},{key:'c',priority:0,p:{id:'c',teste:true}}];
 const d={'a:a':50,'b:b':90};
 assert.deepEqual(shortlist(a,49,d),[a[1]]);
 assert.deepEqual(shortlist(a,50,d),[a[1],a[0]]);
});
test('Consulta orienta e não executa',()=>{
 for(const [q,r] of [['orçamento','jogos'],['estornar vendas de hoje','restrito'],['recibo','cotas'],['a prazo','carteira'],['relatório','relatorios'],['quanto entrou','financeiro']])assert.equal(destination(q),r);
});
