import test from 'node:test';
import assert from 'node:assert/strict';
import { classify, integrityLevel, actions } from '../lib/monitor.ts';
import { interpretQuestion } from '../lib/ops-assistant.ts';
const base = { status: 'apurado', provas: 1, comprovantesVisiveis: 1, cotasPagas: 2 };
test('o alerta crítico prevalece quando há também alertas de atenção', () => {
  const issues = classify({ ...base, rateioPendente: true, transferenciasIncompletas: 1 }, 0);
  assert.deepEqual(
    issues.map((x) => x.key),
    ['rateio', 'transferencia'],
  );
  assert.equal(integrityLevel(issues.reverse()), 'Crítico');
  assert.equal(integrityLevel(classify(base, 0)), 'Sem alertas detectados');
});
for (const [field, question, key] of [
  ['capacidadeExcedida', 'capacidade', 'capacidade'],
  ['contadorDivergente', 'contador', 'ocupacao'],
  ['referenciasRepetidas', 'duplicidade', 'duplicidade'],
  ['rateioPendente', 'rateio de prêmio', 'rateio'],
  ['transferenciasIncompletas', 'transferências', 'transferencia'],
])
  test('a pergunta e o filtro usam a mesma categoria de ' + question, () => {
    assert.equal(classify({ ...base, [field]: 1 }, 0)[0].key, key);
    assert.equal(interpretQuestion(question + ' #3100').key, key);
    assert.ok(actions.some(([value]) => value === key));
  });
