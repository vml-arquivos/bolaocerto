import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { shareLinks, shareMessage } = await import('../lib/share.ts');
const { awaitingDraw } = await import('../lib/home-pools.ts');
const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

test('mensagem e links de cada app levam o texto e o link', () => {
  const content = { title: 'Bolão Mega-Sena', text: 'Participe pelo Bolão Livre:', url: 'https://bolaolivre.com/boloes/abc' };
  assert.equal(shareMessage(content), 'Participe pelo Bolão Livre:\nhttps://bolaolivre.com/boloes/abc');
  const links = shareLinks(content);
  assert.ok(links.whatsapp.startsWith('https://wa.me/?text='));
  assert.ok(decodeURIComponent(links.whatsapp).includes('https://bolaolivre.com/boloes/abc'));
  assert.ok(links.email.startsWith('mailto:?subject=Bol%C3%A3o%20Mega-Sena&body='));
  assert.ok(links.telegram.includes('t.me/share/url?url=https%3A%2F%2Fbolaolivre.com'));
  assert.ok(links.facebook.includes('facebook.com/sharer/sharer.php?u='));
  assert.ok(links.x.includes('twitter.com/intent/tweet'));
  assert.ok(links.sms.startsWith('sms:'));
});

test('documento sem link: WhatsApp, e-mail e SMS continuam; redes que exigem link ficam de fora', () => {
  const links = shareLinks({ title: 'recibo.pdf', text: 'Segue o documento: recibo.pdf' });
  assert.equal(links.telegram, null); assert.equal(links.facebook, null); assert.equal(links.x, null);
  assert.ok(links.whatsapp.includes('Segue%20o%20documento'));
});

test('janela de compartilhar: aparelho (Instagram incluído), arquivo, baixar e copiar', () => {
  const menu = read('components/share-menu.tsx');
  for (const piece of ["option('aparelho'", "option('whatsapp'", "option('instagram'", "option('email'", "option('telegram'", "option('facebook'", "option('x'", "option('sms'", "option('copiar'", "option('baixar'", 'navigator.share', 'canShare', 'instagram.com/direct/inbox', 'createPortal']) {
    assert.ok(menu.includes(piece), `falta ${piece}`);
  }
});

test('compartilhar aparece em todos os links e documentos', () => {
  const places = {
    'components/share-pool.tsx': '<ShareMenu', 'components/pool-card.tsx': '<ShareMenu', 'components/doc-actions.tsx': '<ShareMenu',
    'components/pdf-preview.tsx': '<ShareMenu', 'components/receipt-panel.tsx': '<ShareMenu', 'components/account-dashboard.tsx': '<ShareMenu',
    'components/legal-document.tsx': '<ShareMenu', 'components/affiliate-dashboard.tsx': '<ShareMenu', 'components/affiliate-sales.tsx': '<ShareMenu',
    'components/account-wallet.tsx': '<ShareMenu', 'components/invite-link-actions.tsx': '<ShareMenu', 'components/staff-invite-panel.tsx': '<ShareMenu',
    'components/admin-promotions.tsx': '<ShareMenu', 'components/admin-views/partners-view.tsx': '<ShareMenu', 'components/admin-views/pools-view.tsx': '<ShareMenu',
    'components/admin-views/pool-distribution-panel.tsx': '<ShareMenu', 'components/admin-user-editor.tsx': '<ShareMenu', 'components/admin-crm-tools.tsx': '<ShareMenu',
  };
  for (const [file, piece] of Object.entries(places)) assert.ok(read(file).includes(piece), `sem compartilhar em ${file}`);
  // Os botões que já existiam continuam (nada some).
  assert.ok(read('components/doc-actions.tsx').includes("'Ver'") && read('components/doc-actions.tsx').includes("'Imprimir'"));
  assert.ok(read('components/admin-views/pools-view.tsx').includes("label: 'Copiar link de venda'"));
  assert.ok(read('components/account-wallet.tsx').includes('Enviar no WhatsApp'));
  assert.ok(read('components/invite-link-actions.tsx').includes('export { copyText }'));
});

test('tela principal: bolão com sorteio vencido ou já sorteado não aparece', () => {
  const now = new Date('2026-12-19T12:00:00Z');
  const base = { id: 'b', status: 'fechado', concurso: { dataSorteio: '2026-12-20T23:00:00Z' } };
  assert.equal(awaitingDraw(base, now), true);
  assert.equal(awaitingDraw({ ...base, concurso: { dataSorteio: '2026-12-18T23:00:00Z' } }, now), false);
  assert.equal(awaitingDraw({ ...base, resultado: { numerosSorteados: [1] } }, now), false);
  assert.equal(awaitingDraw({ ...base, status: 'apurado' }, now), false);
  assert.equal(awaitingDraw({ ...base, concurso: undefined }, now), false);
  const home = read('app/page.tsx');
  assert.ok(!home.includes('/boloes/sorteados') && !home.includes('<DrawnPools'));
  assert.ok(home.includes('awaitingDraw(pool'));
});

test('compartilhar à vista: bolão aberto no painel, blog, grupo e minhas cotas', () => {
  const pools = read('components/admin-views/pools-view.tsx');
  assert.ok(pools.includes("item.status === 'aberto' && !item.arquivadoEm && <button"), 'botão à vista na linha do bolão aberto');
  assert.ok(pools.includes("label: 'Compartilhar link de venda'"), 'continua também no Mais');
  assert.ok(read('app/blog/[slug]/page.tsx').includes('<ShareMenu'));
  assert.ok(read('app/grupos/[slug]/page.tsx').includes('<ShareMenu'));
  assert.ok(read('components/admin-blog.tsx').includes('<ShareMenu'));
  assert.ok(read('components/account-dashboard.tsx').includes('label="Compartilhar bolão"'));
});
