/*
 * Возврат после входа: только внутрь сайта, туда, откуда ушли, и один раз.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

const store = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) },
});
const tab = new Map<string, string>();
Object.defineProperty(globalThis, 'sessionStorage', {
  configurable: true,
  value: { getItem: (k: string) => tab.get(k) ?? null, setItem: (k: string, v: string) => void tab.set(k, v), removeItem: (k: string) => void tab.delete(k) },
});
const { askedHere, forgetSent, heldLink, holdLink, lastSent, linkAlive, notePlace, rememberNext, rememberSent, safePath, takeNext, tokenEmail } = await import('../../src/lib/next');
const put = (path: unknown, at: unknown = Date.now()) => store.set('pickem.next', JSON.stringify({ path, at }));

test('свои адреса проходят как есть', () => {
  for (const p of ['/', '/payouts', '/payment?plan=club-pro', '/tournaments/open-cup?tab=live', '/season?view=leagues&join=ABC123', '/terms#s6', '/club?next=//evil.com', '/loginx', '/tournaments/%D0%BA%D1%83%D0%B1%D0%BE%D0%BA', '/a?u=https://x.y/z'])
    assert.equal(safePath(p), p, p);
});

test('чужой сайт, код и служебные знаки не проходят', () => {
  const bad = [
    '//evil.com', '///evil.com', '/\\evil.com', '/\\/evil.com', '\\\\evil.com', '/a\\..\\evil', 'https://evil.com', 'http:/evil.com', 'javascript:alert(1)', 'data:text/html,x', 'evil.com', '',
    '/\t/evil.com', '/\n/evil.com', '/\r\\evil.com', '/ /evil.com', ' //evil.com', '/a\u0000b', '/a\u007fb', '/a\u0085b', '/.//evil.com', '/..//evil.com', '/a//evil.com',
    '/ru//evil.com', '/en/ru//evil.com', '/ru/\\evil.com', `/${'a'.repeat(300)}`, null, undefined, 5, {}, ['/club'],
  ];
  for (const p of bad) assert.equal(safePath(p), null, JSON.stringify(p));
});

test('язык в пути лишний: его добавит роутер', () => {
  assert.equal(safePath('/ru/club'), '/club');
  assert.equal(safePath('/ru'), '/');
  assert.equal(safePath('/pt-BR/season?view=pro'), '/season?view=pro');
  assert.equal(safePath('/en?x=1'), '/?x=1');
  assert.equal(safePath('/ru/en/payouts'), '/payouts');
  assert.equal(safePath('/russia'), '/russia');
});

test('страница входа никогда не место возврата', () => {
  for (const p of ['/login', '/login/', '/login?x=1', '/LOGIN', '/ru/login', '/login#a', '/login/x']) assert.equal(safePath(p), null, p);
});

test('забрать можно один раз, подменённое и старое значение не действует', () => {
  put('/payouts');
  assert.equal(takeNext(), '/payouts');
  assert.equal(takeNext(), null);
  put('/payouts', Date.now() - 3 * 3_600_000);
  assert.equal(takeNext(), null);
  for (const at of [null, 'x', undefined, Date.now() + 9e9]) {
    put('/payouts', at === undefined ? 'нет' : at);
    assert.equal(takeNext(), null);
  }
  put('//evil.com');
  assert.equal(takeNext(), null);
  for (const raw of ['{', 'null', '5', '"/club"', '[]']) {
    store.set('pickem.next', raw);
    assert.equal(takeNext(), null);
  }
});

test('переход на вход запоминает, откуда ушли', () => {
  notePlace('/club');
  notePlace('/payment?plan=club-pro');
  notePlace('/login');
  notePlace('/login'); // смена языка на странице входа
  notePlace('/privacy'); // «Подробнее» на странице входа
  notePlace('/login');
  assert.equal(takeNext(), '/payment?plan=club-pro');
});

test('явно заданный возврат важнее, но только для ближайшего перехода', () => {
  notePlace('/tournaments/open-cup');
  rememberNext('/tournaments/open-cup?tab=live');
  notePlace('/login');
  notePlace('/login');
  assert.equal(takeNext(), '/tournaments/open-cup?tab=live');
  rememberNext('/club');
  notePlace('/season');
  notePlace('/login');
  assert.equal(takeNext(), '/season');
  rememberNext('//evil.com');
  notePlace('/cup');
  notePlace('/login');
  assert.equal(takeNext(), '/cup');
});

test('отправленное письмо: ссылка живёт час, адрес помним сутки', () => {
  const s = rememberSent('a@b.co');
  assert.deepEqual(lastSent(), s);
  assert.equal(linkAlive(s), true);
  assert.equal(linkAlive({ ...s, at: Date.now() - 3_600_001 }), false);
  store.set('pickem.login', JSON.stringify({ ...s, at: Date.now() - 25 * 3_600_000 }));
  assert.equal(lastSent(), null);
  rememberSent('a@b.co');
  forgetSent();
  assert.equal(lastSent(), null);
});

test('ссылка, о которой спрашивают: переживает перезагрузку, но только в своей вкладке и не дольше часа', () => {
  const keys = { email: 'a@b.co', access_token: 'a', refresh_token: 'r' };
  store.clear();
  holdLink(keys);
  assert.equal(store.size, 0);
  assert.equal(heldLink()?.refresh_token, 'r');
  tab.set('pickem.link', JSON.stringify({ ...keys, at: Date.now() - 3_600_001 }));
  assert.equal(heldLink(), null);
  holdLink(null);
  assert.equal(tab.size, 0);
});

test('своя ли ссылка из письма: адрес из ключа входа сверяется с тем, что ввели в этом браузере', () => {
  const token = (body: unknown) => `h.${Buffer.from(JSON.stringify(body)).toString('base64url')}.s`;
  assert.equal(tokenEmail(token({ email: 'Игрок>>>?@B.co' })), 'игрок>>>?@b.co');
  for (const bad of ['', 'x', 'a.b.c', 'h.%%%.s', token(null), token({}), token('x')]) assert.equal(tokenEmail(bad), '', bad);
  forgetSent();
  assert.equal(askedHere('a@b.co'), false);
  rememberSent(' A@b.CO ');
  assert.equal(askedHere('a@b.co'), true);
  assert.equal(askedHere('evil@b.co'), false);
  assert.equal(askedHere(''), false);
  for (const email of [undefined, null, 5, {}, ['a@b.co', 'x']]) {
    store.set('pickem.login', JSON.stringify({ email, at: Date.now() }));
    assert.equal(askedHere('a@b.co'), false);
    assert.equal(askedHere(''), false);
  }
});
