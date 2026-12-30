import test from 'node:test';
import assert from 'node:assert/strict';
import {delayChoices, noticeMarker, readDelay} from '../lib/notice-delay.ts';

const now = Date.parse('2026-12-31T23:55:00-03:00');
const marker = noticeMarker(['registro', 'falha']);
test('nova urgência reativa o aviso, reordenação não', () => {
  const saved = JSON.stringify({marker, until:now+900000});
  assert.equal(readDelay(saved, noticeMarker(['falha','registro']), now), now+900000);
  assert.equal(readDelay(saved, noticeMarker(['registro','falha','novo']), now), 0);
});
test('o prazo de cada lembrete termina no instante exato, mesmo na virada do ano', () => {
  assert.deepEqual(delayChoices.map(([n]) => n), [15,60,240]);
  for (const [minutes] of delayChoices) {
    const until=now+60000*minutes, saved=JSON.stringify({marker,until});
    assert.equal(readDelay(saved,marker,now),until);
    assert.equal(readDelay(saved,marker,until-1),until);
    assert.equal(readDelay(saved,marker,until),0);
  }
});
test('preferência inválida, removida ou fora do limite não oculta o aviso', () => {
  for (const raw of [null,'{','null','{}',JSON.stringify({marker,until:now+241*60000})])
    assert.equal(readDelay(raw,marker,now),0);
});
