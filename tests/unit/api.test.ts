/*
 * Клиент Supabase на подставной сети: игрок без связи — не гость, чужая ссылка не подменяет вход,
 * запись, которая ничего не изменила, — не «Сохранено», очередь выплат на старой базе видна целиком.
 */
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const KEY = 'sb-localhost-auth-token';
const store = new Map<string, string>();
const tab = new Map<string, string>();
const storage = (m: Map<string, string>) => ({ getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) });
/** Игрок только что нажал кнопку; иначе запрос сделала сама страница */
let pressed = false;
Object.defineProperty(navigator, 'userActivation', { configurable: true, value: { get isActive() { return pressed; } } });
Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: storage(tab) });
/** Часы теста: повтор входа длится до 30 секунд, и ждать их незачем */
let shift = 0;
const realNow = Date.now;
Date.now = () => realNow() + shift;
Object.assign(globalThis, {
  localStorage: storage(store),
  window: globalThis,
  document: { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} },
  addEventListener() {},
  removeEventListener() {},
  BroadcastChannel: undefined, // открытый канал не дал бы процессу закончиться
  history: { state: null, replaceState: (_s: unknown, _t: string, url: string) => open(url) },
});
/** Подставить адрес страницы */
const open = (url: string) => Object.defineProperty(globalThis, 'location', { configurable: true, writable: true, value: new URL(url, 'http://localhost/') });
open('/');

type Reply = { status?: number; body?: unknown; headers?: Record<string, string> };
let calls: { method: string; path: string; guest: boolean }[] = [];
let answer: (method: string, path: string, body: any, key: string) => Reply | 'down' = () => ({});
globalThis.fetch = async (input, init) => {
  const url = new URL(String(input instanceof Request ? input.url : input));
  const method = init?.method ?? 'GET';
  const path = decodeURIComponent(url.pathname + url.search);
  calls.push({ method, path, guest: !/\.sign$/.test(new Headers(init?.headers).get('authorization') ?? '') });
  const r = answer(method, path, init?.body ? JSON.parse(String(init.body)) : null, new Headers(init?.headers).get('authorization')?.slice(7) ?? '');
  if (r === 'down') {
    shift += 31_000;
    throw new TypeError('Failed to fetch');
  }
  return new Response(JSON.stringify(r.body ?? null), { status: r.status ?? 200, headers: { 'content-type': 'application/json', ...r.headers } });
};
console.warn = () => {};

const { createSupabaseApi } = await import('../../src/lib/api.supabase');
const { rememberSent, tokenEmail } = await import('../../src/lib/next');

const token = (email: string, exp: number) => ['eyJhbGciOiJIUzI1NiJ9', Buffer.from(JSON.stringify({ sub: `id-${email}`, email, exp })).toString('base64url'), 'sign'].join('.');
const now = () => Math.floor(Date.now() / 1000);
const user = (email: string) => ({ id: `id-${email}`, email, created_at: '2026-01-01T00:00:00Z' });
const saved = (email: string, left = 3600) => store.set(KEY, JSON.stringify({ access_token: token(email, now() + left), refresh_token: `r-${email}`, token_type: 'bearer', expires_in: 3600, expires_at: now() + left, user: user(email) }));
/** Ссылка из письма. owner — чей в ней ключ продления: в поддельной ссылке он чужой; sign — подпись ключа доступа */
const link = (email: string, owner = email, sign = 'sign') => open(`/#access_token=${token(email, now() + 3600).replace(/sign$/, sign)}&refresh_token=r-${owner}&expires_in=3600&expires_at=${now() + 3600}&token_type=bearer&type=magiclink`);
const client = () => createSupabaseApi('http://localhost', 'anon');
const who = () => (store.has(KEY) ? JSON.parse(store.get(KEY)!).user.email : null);
/** Служба входа: чей ключ, знает она. Подпись «sign» настоящая, остальные ключи поддельные. Обмен меняет и сам ключ продления, прежний больше не действует */
const authOk = (used = new Set<string>()): typeof answer => (_m, p, body, key) => {
  if (p.startsWith('/auth/v1/user')) return /\.sign$/.test(key) ? { body: user(tokenEmail(key)) } : { status: 403, body: { code: 403, error_code: 'bad_jwt', msg: 'invalid JWT' } };
  if (!p.startsWith('/auth/v1/token')) return {};
  const old: string = body.refresh_token;
  if (used.has(old)) return { status: 400, body: { code: 400, error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token' } };
  used.add(old);
  const email = old.replace(/^r-/, '').replace(/~+$/, '');
  return { body: { access_token: token(email, now() + 3600), refresh_token: `${old}~`, token_type: 'bearer', expires_in: 3600, user: user(email) } };
};
const tokens = () => calls.filter((c) => c.path.startsWith('/auth/v1/token')).length;
const rest = () => calls.filter((c) => c.path.startsWith('/rest/')).map((c) => (c.guest ? 'гость' : 'игрок'));

beforeEach(() => {
  store.clear();
  tab.clear();
  pressed = false;
  open('/');
  calls = [];
  answer = () => ({});
});

test('гость получает ответы гостя', async () => {
  answer = (_m, p) => ({ body: p.includes('get_quarter_draw') ? { draw: null, me: null, last: null } : [] });
  const api = client();
  assert.equal(await api.getSession(), null);
  assert.deepEqual(await api.getMyEntry('t'), { entry_id: null, swiss: [], playoffs: [], bonus: [], score: null });
  assert.equal(await api.getClub(), null);
  assert.equal(await api.getMyAccount(), null);
  assert.equal(await api.getMySubscription(), null);
  assert.equal(await api.seasonPlace('s'), null);
  assert.deepEqual([await api.myCoins(), await api.mySignIns(), await api.listPayoutAccounts()], [[], [], []]);
  assert.equal(await api.getCoin('t'), null);
  assert.deepEqual(await api.getQuarterDraw(), { draw: null, me: null, last: null });
  await assert.rejects(api.startCheckout('p', 'm'), /AUTH_REQUIRED/);
});

test('вход сохранён, но продлить его нельзя: AUTH_OFFLINE вместо пустого прогноза и нулей', async () => {
  saved('a@b.co', -60);
  answer = (_m, p) => (p.startsWith('/auth/') ? 'down' : { status: 401, body: { code: '42501', message: 'permission denied for function my_leagues' } });
  const api = client();
  const ask: [string, () => Promise<unknown>][] = [
    ['getSession', api.getSession], ['getMyEntry', () => api.getMyEntry('t')], ['getClub', api.getClub], ['getMyAccount', api.getMyAccount], ['getMySubscription', api.getMySubscription],
    ['seasonPlace', () => api.seasonPlace('s')], ['myCoins', api.myCoins], ['mySignIns', api.mySignIns], ['listPayoutAccounts', api.listPayoutAccounts], ['getCoin', () => api.getCoin('t')],
    ['getPaymentIntent', () => api.getPaymentIntent('i')],
    ['startCheckout', () => api.startCheckout('p', 'm')], ['supportChatSend', () => api.supportChatSend('привет')],
  ];
  for (const [name, fn] of ask) await assert.rejects(fn(), { message: 'AUTH_OFFLINE' }, name);
  assert.deepEqual(calls.filter((c) => c.path.startsWith('/rest/')), [], 'от имени гостя ничего не спрашивали');
  // запрос, который всё-таки ушёл без ключа: «нет прав» сервера — это тоже нет связи
  await assert.rejects(api.myLeagues(), { message: 'AUTH_OFFLINE' });
  assert.ok(store.has(KEY), 'сохранённый вход цел');
});

test('настоящему гостю отказ сервера показывается как есть', async () => {
  answer = () => ({ status: 401, body: { code: '42501', message: 'permission denied for function my_leagues' } });
  await assert.rejects(client().myLeagues(), /permission denied/);
});

test('общие таблицы без сервера входа: новая страница показывает ответ для гостя, открытая — не подменяет им строки игрока', async () => {
  const body = { rows: [], draw: null };
  const down: typeof answer = (_m, p) => (p.startsWith('/auth/') ? 'down' : { body });
  const open3 = (api: ReturnType<typeof client>) => [() => api.liveScore('t'), () => api.getQuarterDraw(), () => api.proLeaderboard('s')];
  saved('a@b.co', -60);
  answer = down;
  for (const f of open3(client())) assert.deepEqual(await f(), body);
  assert.deepEqual(rest(), ['гость', 'гость', 'гость']);

  saved('a@b.co', 3600);
  const api = client();
  assert.equal((await api.getSession())?.email, 'a@b.co');
  saved('a@b.co', -60);
  calls = [];
  for (const f of open3(api)) await assert.rejects(f(), { message: 'AUTH_OFFLINE' });
  assert.deepEqual(rest(), []);
});

test('связь вернулась: первое же нажатие продлевает вход и сохраняет прогноз; сами страницы лежащий сервер не дёргают', async () => {
  saved('a@b.co', -60);
  let up = false;
  const ok = authOk();
  answer = (m, p, b, key) => {
    if (p.startsWith('/auth/')) return up ? ok(m, p, b, key) : 'down';
    return key.endsWith('.sign') ? { body: true } : { status: 400, body: { code: 'P0001', message: 'AUTH_REQUIRED' } };
  };
  const api = client();
  const save = () => api.submitStage('s', {} as never);
  pressed = true;
  await assert.rejects(save(), { message: 'AUTH_OFFLINE' });
  const first = tokens();
  assert.equal(first, 1, 'попытка уже была: второй раз за одно нажатие игрок не ждёт');
  pressed = false;
  for (let i = 0; i < 5; i++) await assert.rejects(i % 2 ? save() : api.getClub(), { message: 'AUTH_OFFLINE' });
  assert.equal(tokens(), first, 'без нажатия — ни одного лишнего запроса');
  pressed = true;
  await Promise.all([api.getClub(), api.getMySubscription(), api.myCoins()].map((q) => assert.rejects(q, { message: 'AUTH_OFFLINE' })));
  assert.equal(tokens(), first + 1, 'одно нажатие — одна попытка, сколько бы данных оно ни запросило');
  saved('a@b.co', -60); // часы теста ушли вперёд
  up = true;
  calls = [];
  await save();
  assert.deepEqual([tokens(), rest()], [1, ['гость', 'игрок']]);
  assert.equal((await api.getSession())?.email, 'a@b.co');
});

test('пока шёл отказ, в соседней вкладке вошёл другой: запрос первого игрока за второго не повторяется', async () => {
  saved('a@b.co');
  const api = client();
  await api.getSession();
  const refuse = { status: 401, body: { code: '42501', message: 'permission denied for function submit_bonus_answers' } };
  // тот же игрок: отказ пришёл на просроченный ключ, со второго раза запрос проходит
  answer = (_m, p) => (p.includes('submit_bonus_answers') && rest().length > 1 ? { body: { ok: true } } : refuse);
  await api.submitBonus('t', []);
  assert.equal(rest().length, 2);
  // другой игрок: ответ — отказ, как и был, и второго запроса нет
  calls = [];
  answer = () => {
    saved('c@d.co');
    return refuse;
  };
  await assert.rejects(api.submitBonus('t', []), /permission denied/);
  assert.deepEqual([rest().length, who()], [1, 'c@d.co']);
});

test('сервер входа вернулся и отверг сохранённый вход: страница узнаёт, что это гость; пока он молчит — нет', async () => {
  saved('a@b.co', -60);
  answer = () => 'down';
  const api = client();
  const seen: unknown[] = [];
  const off = api.onAuthChange((s) => seen.push(s));
  await assert.rejects(api.getSession(), { message: 'AUTH_OFFLINE' });
  await new Promise((r) => setTimeout(r));
  assert.deepEqual(seen, []);
  shift += 61_000;
  answer = () => ({ status: 400, body: { code: 400, error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token' } });
  assert.equal(await api.getSession(), null);
  assert.deepEqual(seen, [null]);
  off();
});

test('ссылка из письма, которое запросили здесь: вход без вопроса, ключей в адресе нет', async () => {
  rememberSent(' A@B.co ');
  link('a@b.co');
  answer = authOk();
  const api = client();
  assert.equal(location.hash, '');
  assert.equal(api.foreignLink!(), null);
  assert.equal((await api.getSession())?.email, 'a@b.co');
});

test('своя ссылка и обрыв сети: сказано про связь, ключи вернулись в адрес для повтора', async () => {
  rememberSent('a@b.co');
  link('a@b.co');
  const { hash } = location;
  answer = () => 'down';
  await assert.rejects(client().getSession(), { message: 'AUTH_OFFLINE' });
  assert.equal(location.hash, hash);
});

test('чужая ссылка: вход прежний, пока игрок не согласится', async () => {
  for (const yes of [false, true]) {
    store.clear();
    saved('me@b.co');
    link('evil@b.co');
    answer = authOk();
    const api = client();
    assert.equal(location.hash, '');
    assert.equal((await api.getSession())?.email, 'me@b.co');
    assert.equal(api.foreignLink!(), 'evil@b.co');
    await api.answerLink!(yes);
    assert.equal(api.foreignLink!(), null);
    assert.equal(who(), yes ? 'evil@b.co' : 'me@b.co');
    assert.equal(client().foreignLink!(), null, 'после ответа ссылка забыта');
  }
});

test('поддельная ссылка: адрес в вопросе один, а ключ продления чужой — не входим и свой вход не теряем', async () => {
  for (const mine of [null, 'me@b.co'])
    for (const [email, sign] of [['you@b.co', 'sign'], ['you@b.co', 'fake'], ['', 'fake']]) {
      store.clear();
      if (mine) saved(mine);
      link(email, 'evil@b.co', sign);
      answer = authOk();
      const api = client();
      await api.getSession();
      assert.equal(api.foreignLink!(), email);
      await assert.rejects(api.answerLink!(true), { message: 'AUTH_LINK_EXPIRED' });
      assert.equal(who(), mine);
      assert.equal(api.foreignLink!(), null);
    }
  // ключ доступа подделан, продления — от этого же аккаунта: ссылка всё равно не годится
  store.clear();
  link('evil@b.co', 'evil@b.co', 'fake');
  await assert.rejects(client().answerLink!(true), { message: 'AUTH_SESSION' });
  assert.equal(who(), null);
});

test('чужая ссылка и обрыв сети на «Войти»: ссылка цела, и после перезагрузки страницы тоже', async () => {
  for (const cut of ['/auth/v1/token', '/auth/v1/user'])
    for (const reload of [false, true]) {
      store.clear();
      link('a@b.co');
      const ok = authOk();
      answer = (m, p, b, key) => (p.startsWith(cut) ? 'down' : ok(m, p, b, key));
      let api = client();
      await assert.rejects(api.answerLink!(true), { message: 'AUTH_OFFLINE' });
      assert.equal(who(), null);
      if (reload) api = client();
      assert.equal(api.foreignLink!(), 'a@b.co');
      answer = ok;
      await api.answerLink!(true);
      assert.equal(who(), 'a@b.co');
      assert.equal(tab.size, 0);
    }
});

test('ссылка в аккаунт, где уже сидим, вопроса не задаёт; ключи в ?query и обычный адрес не действуют', async () => {
  saved('me@b.co');
  link('me@b.co');
  answer = authOk();
  const api = client();
  await api.getSession();
  assert.equal(api.foreignLink!(), null);
  open(`/?access_token=${token('evil@b.co', now() + 3600)}&refresh_token=r&expires_in=3600&token_type=bearer`);
  const other = client();
  assert.equal((await other.getSession())?.email, 'me@b.co');
  assert.equal(other.foreignLink!(), null);
});

test('лимиты писем: «уже отправлено» — только если письмо на этот адрес правда ушло', async () => {
  // signIn без Vite не вызвать (адрес возврата из import.meta.env): тот же разбор ответа службы входа проверяем на другом запросе
  const limit = (code: string, msg: string) => (answer = () => ({ status: 429, body: { code: 429, error_code: code, msg } }));
  saved('a@b.co');
  const api = client();
  limit('over_email_send_rate_limit', 'For security purposes, you can only request this after 58 seconds.');
  await assert.rejects(api.mfaRemove('x'), { message: 'AUTH_TOO_OFTEN' });
  limit('over_email_send_rate_limit', 'email rate limit exceeded');
  await assert.rejects(api.mfaRemove('x'), { message: 'AUTH_BUSY' });
  limit('over_request_rate_limit', 'Request rate limit reached');
  await assert.rejects(api.mfaRemove('x'), { message: 'AUTH_BUSY' });
});

test('запись админа: ноль строк — отказ или «запись удалена», но не «Сохранено»', async () => {
  saved('admin@b.co');
  let admin = false;
  let rows: unknown[] = [];
  answer = (_m, p) => ({ body: p.includes('/rpc/is_admin') ? admin : rows });
  const { admin: a } = client();
  const writes: [string, () => Promise<unknown>][] = [
    ['saveTeam', () => a.saveTeam({ id: 'x', name: 'n' })], ['saveTournament', () => a.saveTournament({ id: 'x', name: 'n' })], ['saveStage', () => a.saveStage('x', { name: 'n' })],
    ['setMatchScore', () => a.setMatchScore('x', 1, 0)], ['setMatchTime', () => a.setMatchTime('x', null)], ['saveSwissMatch', () => a.saveSwissMatch({ id: 'x', best_of: 3 })],
    ['saveQuestion', () => a.saveQuestion({ id: 'x', points: 1 })], ['saveOption', () => a.saveOption({ id: 'x', label: 'n' })], ['setCorrectOption', () => a.setCorrectOption('x', null)], ['setQuestionVoid', () => a.setQuestionVoid('x', true)],
    ['saveSeason', () => a.saveSeason({ id: 'x', name: 'n' })], ['savePlan', () => a.savePlan({ id: 'x', title: 'n' })], ['savePaymentMethod', () => a.savePaymentMethod({ code: 'x' })],
    ['saveSupportSettings', () => a.saveSupportSettings({ notify_email: null })], ['saveClubSettings', () => a.saveClubSettings({})],
  ];
  const deletes: [string, () => Promise<unknown>][] = [['deleteTeam', () => a.deleteTeam('x')], ['deleteQuestion', () => a.deleteQuestion('x')], ['deleteOption', () => a.deleteOption('x')], ['deleteSwissMatch', () => a.deleteSwissMatch('x')]];
  for (const [name, fn] of [...writes, ...deletes, ['setMatchWinner', () => a.setMatchWinner('x', 't', null)] as const]) await assert.rejects(fn(), { message: 'FORBIDDEN' }, name);
  admin = true;
  for (const [name, fn] of writes) await assert.rejects(fn(), { message: 'RECORD_GONE' }, name);
  for (const [, fn] of deletes) await fn(); // строки уже нет — этого и хотели
  await assert.rejects(a.setMatchWinner('x', 't', null), { message: 'DATA_CHANGED' });
  rows = [{ id: 'x', code: 'x' }];
  calls = [];
  for (const [, fn] of [...writes, ...deletes]) await fn();
  assert.ok(!calls.some((c) => c.path.includes('is_admin')), 'удачной записи лишний запрос не нужен');
});

test('админ, вход которого не продлился: «нет связи», а не «нет прав», «запустите миграции» или пустой список', async () => {
  saved('admin@b.co', -60);
  let refusal = 'permission denied for table teams';
  answer = (_m, p) => {
    if (p.startsWith('/auth/')) return 'down';
    if (/rpc\/(admin_set_stage_teams|admin_delete_tournament|admin_withdrawals)/.test(p)) return { status: 404, body: { code: 'PGRST202', message: 'no function' } };
    if (p.includes('/rpc/is_admin')) return { body: false };
    if (p.includes('/stage_teams?select') || !refusal) return { body: [] };
    return { status: 401, body: { code: '42501', message: refusal } };
  };
  const { admin: a } = client();
  const ask: [string, () => Promise<unknown>][] = [
    ['saveTeam', () => a.saveTeam({ id: 'x', name: 'n' })], ['deleteTeam', () => a.deleteTeam('x')], ['setMatchScore', () => a.setMatchScore('x', 1, 0)], ['setStageTeams', () => a.setStageTeams('x', ['t'])],
    ['deleteTournament', () => a.deleteTournament('x')], ['findUsers', () => a.findUsers('a')], ['listPaymentIntents', () => a.listPaymentIntents()], ['listWithdrawals', () => a.listWithdrawals()],
  ];
  for (const [name, fn] of ask) await assert.rejects(fn(), { message: 'AUTH_OFFLINE' }, name);
  for (refusal of ['new row violates row-level security policy for table "teams"', '']) await assert.rejects(a.saveTeam({ id: 'x', name: 'n' }), { message: 'AUTH_OFFLINE' }, refusal);
});

test('пустая правка читает строку, а не считается удалённой записью', async () => {
  saved('admin@b.co');
  answer = () => ({ body: [{ id: 'x', name: 'n' }] });
  assert.equal((await client().admin.saveTeam({ id: 'x' })).name, 'n');
  assert.deepEqual(calls.filter((c) => c.path.startsWith('/rest/')).map((c) => c.method), ['GET']);
});

test('очередь выплат на базе без 0024: новые заявки отдельно от завершённых', async () => {
  saved('admin@b.co');
  const row = (id: string, status: string) => ({ id, status, user_id: 'u', amount_cents: '100' });
  answer = (_m, p) => {
    if (p.includes('/rpc/')) return { status: 404, body: { code: 'PGRST202', message: 'no function' } };
    if (p.includes('/profiles')) return { body: [{ id: 'u', username: 'rich' }] };
    if (p.includes('status=not.in.')) return { body: [row('new', 'new')] };
    return { body: Array.from({ length: 100 }, (_, i) => row(`d${i}`, 'completed')), headers: { 'content-range': '100-199/1005' } };
  };
  const q = await client().admin.listWithdrawals(100);
  assert.deepEqual(q.open.map((w) => [w.id, w.amount_cents, w.username]), [['new', 100, 'rich']]);
  assert.equal(q.done.length, 100);
  assert.equal(q.done_total, 1005);
  assert.ok(calls.some((c) => c.path.includes('status=in.(completed,rejected)') && c.path.includes('offset=100') && c.path.includes('limit=100')));
});
