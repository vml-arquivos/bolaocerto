import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classify,
  matchesParticipant,
  encodeSelection,
  compareNumbers,
  moneySum,
  lookupFields,
} from '../lib/monitor.ts';
const id = '83eeb1ed-1ce9-4c5d-ac76-67ec9a48177c';
test('seleção preserva os 300 identificadores e rejeita dados inválidos', () => {
  const ids = Array.from({ length: 300 }, (_, i) => i.toString(16).padStart(8, '0') + id.slice(8));
  const raw = encodeSelection(ids);
  assert.equal(raw.length, 6400);
  assert.equal(Buffer.from(raw, 'base64url').toString('hex'), ids.join('').replaceAll('-', ''));
  for (const bad of [[], ['x'], [...ids, id]]) assert.equal(encodeSelection(bad), '');
});
test('prazo de registro, jogos e encerramento', () => {
  const row = { cotasPagas: 1, registrado: false, corte: '2026-11-17T14:00Z' };
  const now = Date.parse(row.corte);
  assert.equal(classify(row, now)[0].priority, 0);
  assert.equal(classify(row, now - 86400000)[0].priority, 1);
  assert.equal(classify(row, now - 86400001)[0].priority, 2);
  assert.equal(classify({ ...row, jogosCadastrados: 0 }, now - 86400001)[0].key, 'jogos');
  assert.deepEqual(classify({ ...row, status: 'cancelado', provas: 0 }, now), []);
});
test('pendências por participante e código do recibo', () => {
  assert.ok(matchesParticipant({ divergencia: 'valor' }, 'divergencias'));
  assert.ok(matchesParticipant({ statusPagamento: 'confirmado', notaStatus: null }, 'fiscal'));
  assert.ok(!matchesParticipant({ statusPagamento: 'pendente', notaStatus: null }, 'fiscal'));
  assert.ok(matchesParticipant({ statusCota: 'reservada (vencida)' }, 'vencidas'));
  assert.ok(lookupFields({ cotaId: id }).includes('BL-83eeb1ed'));
  assert.equal(moneySum([{ v: 0.1 }, { v: 0.2 }], 'v'), 0.3);
});
test('separa sorteios, aceita 00 e não duplica acertos', () => {
  const game = ['00', '01', '1', '20'];
  assert.deepEqual([...compareNumbers(game, [0, 1])], [0, 1]);
  assert.deepEqual([...compareNumbers(game, [20, 30])], [20]);
  for (const draw of [null, [], ['?']]) assert.equal(compareNumbers(game, draw), null);
});
