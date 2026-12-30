import test from 'node:test';
import assert from 'node:assert/strict';
import { missingProfile } from '../lib/profile-tasks.ts';
test('cadastro incompleto lista apenas campos ausentes', () => {
  assert.deepEqual(missingProfile({ telefone: ' ', chavePix: 'x' }, { completo: false }), [
    'Telefone com DDD',
    'Endereço',
  ]);
  assert.deepEqual(missingProfile({ telefone: '111', chavePix: null }, { completo: true }), [
    'Chave Pix para recebimentos',
  ]);
});
test('cadastro atualizado remove o aviso e falha de consulta não inventa pendências', () => {
  assert.deepEqual(missingProfile({ telefone: '111', chavePix: 'x' }, { completo: true }), []);
  assert.deepEqual(missingProfile(null, null), []);
});
