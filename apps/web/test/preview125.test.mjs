import test from 'node:test';
import assert from 'node:assert/strict';
import { bindPreview, scopedRead, previewNavigation, panelOrigin } from '../lib/panel-preview.ts';
import { interpretQuestion, answerQuestion } from '../lib/ops-assistant.ts';
test('mantém a conta e a aba e impede destinos externos ou fora do escopo', () => {
  assert.equal(
    previewNavigation('/minha-conta?aba=cotas', 'conta', 'abc'),
    '/admin/espelho/conta/abc?aba=cotas',
  );
  for (const href of ['https://example.com/minha-conta', '/loterica', '/admin'])
    assert.equal(previewNavigation(href, 'conta', 'abc'), null);
  assert.equal(previewNavigation('/afiliado', 'loterica', 'abc'), null);
});
test('só envia o passe em leitura local durante a supervisão e nunca segue redirecionamentos', async (t) => {
  global.window = new EventTarget();
  global.location = window.location = new URL('https://admin.example.com/admin/espelho/conta/a');
  t.after(() => {
    delete global.window;
    delete global.location;
  });
  const call = t.mock.method(global, 'fetch', async () => Response.json({ ok: true }));
  const path = '/api/v1/auth/me';
  const release = bindPreview('teste', Date.now() + 60000);
  assert.equal(panelOrigin(), 'https://example.com');
  assert.equal((await scopedRead(path)).status, 200);
  const opts = call.mock.calls[0].arguments[1];
  assert.equal(opts.headers.get('x-bl-espelho'), 'teste');
  assert.equal(opts.redirect, 'error');
  for (const method of ['POST', 'PATCH', 'DELETE', 'PUT'])
    assert.equal((await scopedRead(path, { method })).status, 403);
  for (const url of ['//externo.com/api/v1/x', '/admin', '/api/v1/../../x'])
    assert.equal((await scopedRead(url)).status, 403);
  location.pathname += '/outro';
  assert.equal((await scopedRead(path)).status, 403);
  release();
  assert.equal((await scopedRead(path)).status, 403);
  const close = bindPreview('expirado', Date.now() - 1);
  assert.equal((await scopedRead(path)).status, 403);
  close();
  assert.equal(call.mock.callCount(), 1);
});
const p = { id: 'a', concurso: 3100, temVenda: true, minha: true };
const jobs = [
  { key: 'registro', priority: 2, p: { id: 'b', concurso: 3100 } },
  { key: 'prova', priority: 0, p },
  { key: 'registro', priority: 0, p },
  { key: 'registro', priority: 0, p: { id: 'c', concurso: 31001 } },
];
test('concurso exato e total de bolões distintos, sem duplicar vendas', () => {
  const result = answerQuestion(jobs, 'Pendências do concurso #3100');
  assert.equal(result.pools, 2);
  assert.equal(result.paid, 1);
  assert.equal(result.found.length, 3);
  assert.equal(result.found[0].priority, 0);
  assert.equal(jobs[0].priority, 2);
});
test('combina responsável, urgência, categoria e concurso', () => {
  assert.deepEqual(answerQuestion(jobs, 'Minhas urgentes sem registro #3100').found, [jobs[2]]);
  assert.equal(answerQuestion(jobs, '#9900').pools, 0);
});
test('recusa instruções, negações e escopos ambíguos', () => {
  for (const q of [
    '',
    'pagar #3100',
    'não urgentes',
    'sem registro e sem comprovante',
    'concurso 3100 ou 3101',
    'CPF 12345678900',
    'prever concurso 3100',
    'sem pendências',
  ])
    assert.equal(interpretQuestion(q), null, q);
});
