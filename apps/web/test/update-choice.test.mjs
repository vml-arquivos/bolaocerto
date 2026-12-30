import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reminderMs, updateDelay } from '../lib/update-choice.ts';
test('cancelar dispensa o aviso da sessão mesmo ao voltar ao aplicativo', () => {
  assert.equal(updateDelay(true, 0, 100), null);
  assert.equal(updateDelay(false, 0, 100), 0);
});
test('adiar preserva 24 horas, sem reiniciar o prazo ao voltar', () => {
  const start = 100;
  const end = start + reminderMs;
  assert.equal(updateDelay(false, end, start), 86400000);
  assert.equal(updateDelay(false, end, end - 1), 1);
  assert.equal(updateDelay(false, end, end), 0);
  assert.equal(updateDelay(false, NaN, end), 0);
});
