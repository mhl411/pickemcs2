/*
 * Закрытая база: что видно снаружи, второй фактор админа, журнал входов, чат поддержки.
 * Списки здесь — намеренно полные: новая таблица или функция, забытая открытой, роняет тест.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { openDb, MIGRATIONS, readSql, type Who } from './harness';

const d = await openDb();
const player = await d.player({ name: 'reader', plan: 'club' });
const other = await d.player({ name: 'other', plan: 'club' });

/** Что гость может прочитать прямым запросом */
const GUEST_TABLES = [
  'bonus_options', 'bonus_questions', 'club_settings', 'payment_methods', 'playoff_matches', 'seasons', 'stage_teams', 'stages',
  'subscription_plans', 'swiss_matches', 'swiss_results', 'teams', 'tenure_tiers', 'tournaments',
];
/** Что добавляется после входа (строки отбирает RLS) */
const PLAYER_TABLES = ['ledger', 'memberships', 'payment_intents', 'payout_accounts', 'profiles', 'support_messages', 'support_settings', 'support_tickets', 'withdrawals'];
const GUEST_FUNCTIONS = [
  'get_coins', 'get_live_score', 'get_quarter_draw', 'get_tournament_pool', 'is_admin', 'pro_flags', 'season_leaderboard', 'season_leaderboard_pro',
  'support_chat_send', 'support_guest_close', 'support_guest_list', 'support_status',
];

const read = (who: Who, sql: string, params: unknown[] = []) => d.as(who, () => d.q(sql, params));

test('таблицы: гостю и игроку открыт только список витрины', async () => {
  const tables = async (role: string) =>
    (await d.q("select c.relname as t from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm') and (has_table_privilege($1, c.oid, 'select') or has_any_column_privilege($1, c.oid, 'select')) order by 1", [role])).map((x) => x.t);
  assert.deepEqual(await tables('anon'), GUEST_TABLES);
  assert.deepEqual(await tables('authenticated'), [...GUEST_TABLES, ...PLAYER_TABLES].sort());
});

test('запись: гость не пишет никуда, игрока останавливает RLS', async () => {
  const writable = await d.q("select c.relname as t from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and has_table_privilege('anon', c.oid, 'insert, update, delete, truncate')");
  assert.deepEqual(writable, []);
  // каждая таблица, куда можно писать после входа, закрыта политикой is_admin()
  const open = await d.q(`select c.relname as t, p.polname as policy from pg_policy p join pg_class c on c.oid = p.polrelid
    where c.relnamespace = 'public'::regnamespace and p.polcmd <> 'r'
      and coalesce(pg_get_expr(p.polqual, p.polrelid), '') || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '') not like '%is_admin()%'`);
  assert.deepEqual(open, []);
});

test('функции: гостю открыт только список витрины, admin-функции — только после входа', async () => {
  const fns = async (role: string) => (await d.q(`select distinct p.proname as f from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prorettype <> 'trigger'::regtype and has_function_privilege($1, p.oid, 'execute') order by 1`, [role])).map((x) => x.f);
  assert.deepEqual(await fns('anon'), GUEST_FUNCTIONS);
  const user = await fns('authenticated');
  assert.deepEqual(user.filter((f) => f.startsWith('_')), []);
  const forgotten = (await d.q("select proname as f from pg_proc where pronamespace = 'public'::regnamespace and (proname like 'admin\\_%' or proname like 'get\\_%') and not has_function_privilege('authenticated', oid, 'execute')")).map((x) => x.f);
  assert.deepEqual(forgotten, [], 'функция сайта есть, а вызвать её нельзя');
});

test('всё, что появится позже, закрыто, пока миграция не выдаст право', d.isolated(async () => {
  await d.q('create table public.later (id int)');
  await d.q("create function public.later_fn() returns int language sql as 'select 1'");
  for (const role of ['anon', 'authenticated']) {
    assert.equal(await d.value("select has_table_privilege($1, 'public.later', 'select')", [role]), false);
    assert.equal(await d.value("select has_function_privilege($1, 'public.later_fn()', 'execute')", [role]), false);
  }
}));

test('скрытые столбцы: провайдер и адрес оплаты, полный кошелёк, бан игрока', async () => {
  for (const [who, sql] of [
    [null, 'select provider, checkout_url from public.payment_methods'], [player, 'select checkout_url from public.payment_methods'],
    [player, 'select details from public.payout_accounts'], [player, 'select details_hash from public.payout_accounts'],
    [player, 'select is_banned from public.profiles'], [null, 'select id from public.profiles'], [player, 'select * from public.sign_in_log'],
    [player, 'select * from public.audit_log'], [player, 'select * from public.payment_events'], [player, 'select * from public.admins'],
  ] as const) assert.match(await d.error(() => read(who, sql)), /permission denied/, sql);
  assert.deepEqual((await read(player, 'select id from public.profiles')).map((x) => x.id), [player], 'виден только свой профиль');
  assert.ok((await d.rows(d.admin, 'admin_payment_methods')).length > 0);
  assert.match(await d.error(() => d.rows(player, 'admin_payment_methods')), /FORBIDDEN/);
});

test('черновик турнира и сезона не виден ни целиком, ни по частям', d.isolated(async () => {
  const cup = await d.tournament();
  const po = cup.stages.at(-1)!;
  const q = await d.value('insert into public.bonus_questions (tournament_id, prompt, points, lock_at) values ($1, \'Кто победит?\', 5, now() + interval \'1 day\') returning id', [cup.id]);
  await d.q("insert into public.bonus_options (question_id, label) values ($1, 'а')", [q]);
  await d.q("insert into public.seasons (name, starts_at, ends_at, status) values ('Тайный', now(), now() + interval '9 days', 'draft')");
  const seen = async (who: Who) => [
    (await read(who, 'select 1 from public.tournaments where id = $1', [cup.id])).length,
    (await read(who, 'select 1 from public.stages where tournament_id = $1', [cup.id])).length,
    (await read(who, 'select 1 from public.stage_teams where stage_id = $1', [cup.stages[0].id])).length,
    (await read(who, 'select 1 from public.playoff_matches where stage_id = $1', [po.id])).length,
    (await read(who, 'select 1 from public.bonus_questions where id = $1', [q])).length,
    (await read(who, 'select 1 from public.bonus_options where question_id = $1', [q])).length,
  ];
  const open = await seen(null);
  assert.ok(open.every((n) => n > 0), String(open));
  await d.q("update public.tournaments set status = 'draft' where id = $1", [cup.id]);
  for (const who of [null, player]) {
    assert.deepEqual(await seen(who), [0, 0, 0, 0, 0, 0]);
    assert.equal((await read(who, "select 1 from public.seasons where status = 'draft'")).length, 0);
  }
  assert.deepEqual(await seen(d.admin), open);
}));

// ------------------------------------------------------------- второй фактор
test('второй фактор: без кода админ — не админ; после кода — снова админ', d.isolated(async () => {
  const state = (claims: Record<string, unknown>) => d.as(d.admin, async () => [await d.value('select public.is_admin()'), (await d.value('select public.get_my_club()')).second_factor], claims);
  assert.deepEqual(await state({ aal: 'aal1' }), [true, 'none'], 'приложение не подключено');
  await d.q("insert into auth.mfa_factors (user_id, status) values ($1, 'unverified')", [d.admin]);
  assert.deepEqual(await state({ aal: 'aal1' }), [true, 'none'], 'подключение не закончено — вход не ломается');
  await d.q("update auth.mfa_factors set status = 'verified' where user_id = $1", [d.admin]);
  assert.deepEqual(await state({ aal: 'aal1' }), [false, 'required']);
  assert.deepEqual(await state({}), [false, 'required'], 'токен без уровня входа — тоже без кода');
  assert.deepEqual(await state({ aal: 'aal2' }), [true, 'ok']);
  // и деньги, и прямая запись закрыты до ввода кода
  assert.match(await d.error(() => d.as(d.admin, () => d.q('select public.admin_withdrawals()'), { aal: 'aal1' })), /FORBIDDEN/);
  assert.equal(await d.as(d.admin, async () => (await d.pg.query("update public.club_settings set min_withdrawal_cents = 1 where id = 1")).affectedRows, { aal: 'aal1' }), 0);
  assert.equal((await d.rpc(player, 'get_my_club')).second_factor, null, 'игроку об этом не сообщается');
}));

test('если читать auth.mfa_factors нельзя, админ не остаётся снаружи', async () => {
  const x = await openDb({ upTo: '20261228000022_zzz' });
  await x.q('drop table auth.mfa_factors');
  await x.pg.exec(readSql(`migrations/${MIGRATIONS.find((f) => f.includes('0023'))}`));
  const admin = await x.player({ admin: true });
  assert.equal(await x.as(admin, () => x.value('select public.is_admin()'), { aal: 'aal1' }), true);
});

// ------------------------------------------------------------- журнал входов
const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1';
const login = (user: string, ip: string | null, agent: string | null) => d.value<string>('insert into auth.sessions (user_id, ip, user_agent) values ($1, $2, $3) returning id', [user, ip, agent]);
const why = (user: string) => d.q('select reasons from public.sign_in_log where user_id = $1 order by id', [user]).then((r) => r.map((x) => x.reasons));

test('вход: первый и привычный — спокойно, новое устройство в новой сети — подозрительно', d.isolated(async () => {
  const u = await d.player();
  await login(u, '203.0.113.5', CHROME);
  await login(u, '203.0.113.77', CHROME); // та же сеть, другой конец адреса
  await login(u, '203.0.113.5', IPHONE); // телефон дома
  await login(u, '198.51.100.9', IPHONE); // телефон на улице
  await login(u, '2001:db8:1::1', 'Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0');
  assert.deepEqual(await why(u), [[], [], [], [], ['new_device']]);
  assert.deepEqual((await d.q('select device from public.sign_in_log where user_id = $1 order by id', [u])).map((x) => x.device), ['Chrome · Windows', 'Chrome · Windows', 'Safari · iOS', 'Safari · iOS', 'Firefox · Linux']);
}));

test('вход: много аккаунтов с адреса, частые входы, бан, админ с нового места', d.isolated(async () => {
  const many = await Promise.all([1, 2, 3, 4].map(() => d.player()));
  for (const u of many) await login(u, '203.0.113.9', CHROME);
  assert.deepEqual((await why(many[3])), [['many_accounts']]);
  const often = await d.player();
  for (let i = 0; i < 6; i++) await login(often, '192.0.2.1', CHROME);
  assert.deepEqual((await why(often)).at(-1), ['many_logins']);
  await login(await d.player({ banned: true, name: 'bad' }), '192.0.2.44', CHROME);
  const boss = await d.player({ admin: true });
  await login(boss, '192.0.2.60', CHROME);
  await login(boss, '198.51.100.60', CHROME);
  assert.deepEqual(await why(boss), [[], ['admin']]);
  const list = await d.rpc(d.admin, 'admin_sign_ins');
  assert.deepEqual(list.rows.map((x: any) => x.reasons[0]).sort(), ['admin', 'banned', 'many_accounts', 'many_logins']);
  assert.deepEqual([list.enabled, list.day_suspicious], [true, 4]);
  assert.ok((await d.rpc(d.admin, 'admin_sign_ins', { p_all: true })).rows.length > 4);
  assert.match(await d.fails(player, 'admin_sign_ins'), /FORBIDDEN/);
}));

test('игрок видит только свои входы и отметку «это устройство»', d.isolated(async () => {
  await login(other, '203.0.113.1', CHROME);
  await login(player, '203.0.113.2', CHROME);
  const session = await login(player, '203.0.113.2', IPHONE);
  const mine = await d.as(player, () => d.value('select public.get_my_sign_ins()'), { session_id: session });
  assert.deepEqual(mine.map((x: any) => [x.device, x.current]).sort(), [['Chrome · Windows', false], ['Safari · iOS', true]]);
  assert.match(await d.fails(null, 'get_my_sign_ins'), /permission denied/);
}));

test('сбой журнала не мешает войти', d.isolated(async () => {
  const u = await d.player();
  await d.q('alter table public.sign_in_log drop column device');
  assert.ok(await login(u, null, null));
}));

test('вход без адреса и браузера записывается без ложной тревоги; старые записи стираются', d.isolated(async () => {
  const u = await d.player();
  await login(u, null, null);
  await d.q("update public.sign_in_log set created_at = now() - interval '200 days' where user_id = $1", [u]);
  await login(u, '203.0.113.2', CHROME);
  assert.deepEqual(await why(u), [[]]);
}));

// ------------------------------------------------------------- поля сервера и журнал изменений
test('старая форма не возвращает банк, фонд и расчёт', d.isolated(async () => {
  const cup = await d.tournament({ format: 'single_elim', size: 4 });
  const s = cup.stages[0];
  await d.save(player, s.id, await d.bracketPicks(s.id));
  await d.lock(s.id);
  await d.playBracket(s.id, await d.bracketPicks(s.id));
  await d.settle(cup.id);
  await d.q('update public.club_settings set carryover_bank_cents = 777 where id = 1');
  await d.q('update public.seasons set rollover_cents = 888 where id = $1', [d.season]);
  const done = await d.one('select status, settled_at, carryover_in_cents, five_error_bonus_points from public.tournaments where id = $1', [cup.id]);
  await d.as(d.admin, async () => {
    await d.q('update public.club_settings set carryover_bank_cents = 0, min_withdrawal_cents = 3000 where id = 1');
    await d.q("update public.seasons set rollover_cents = 0, status = 'settled', prize_note = 'правка' where id = $1", [d.season]);
    await d.q("update public.tournaments set status = 'live', settled_at = null, carryover_in_cents = 5, five_error_bonus_points = 1, name = 'Новое имя' where id = $1", [cup.id]);
  });
  assert.deepEqual(await d.one('select carryover_bank_cents::int as bank, min_withdrawal_cents::int as min from public.club_settings where id = 1'), { bank: 777, min: 3000 });
  assert.deepEqual(await d.one('select rollover_cents::int as r, status::text, prize_note from public.seasons where id = $1', [d.season]), { r: 888, status: 'active', prize_note: 'правка' });
  assert.deepEqual(await d.one('select status, settled_at, carryover_in_cents, five_error_bonus_points from public.tournaments where id = $1', [cup.id]), done);
}));

test('смена цены и способа оплаты попадает в журнал с автором', d.isolated(async () => {
  await d.as(d.admin, () => d.q("update public.subscription_plans set price_cents = 1 where level = 'base'"));
  const log = await d.q("select actor, payload from public.audit_log where action = 'change_subscription_plans' order by id desc");
  assert.ok(log.length > 0);
  assert.equal(log[0].actor, d.admin);
  assert.equal(log[0].payload.diff.price_cents[1], 1);
}));

test('ссылки на картинки: javascript:, http и чужие схемы база не примет', d.isolated(async () => {
  const cup = await d.tournament();
  for (const bad of ['javascript:alert(1)', 'http://x.test/a.png', 'data:text/html;base64,PHNjcmlwdD4=', ' https://x.test/a.png'])
    assert.match(await d.error(() => d.as(d.admin, () => d.q('update public.tournaments set logo_url = $2 where id = $1', [cup.id, bad]))), /tournaments_logo_url_check/, bad);
  for (const good of ['https://x.test/a.png', '/teams/a.svg', './teams/a.svg', 'data:image/png;base64,AAAA', null])
    await d.as(d.admin, () => d.q('update public.tournaments set logo_url = $2 where id = $1', [cup.id, good]));
}));

test('корзина эмблем: предел размера и типов, список файлов — только админу', d.isolated(async () => {
  assert.deepEqual(await d.one("select file_size_limit::int as size, allowed_mime_types as types from storage.buckets where id = 'team-logos'"), {
    size: 153600, types: ['image/svg+xml', 'image/png', 'image/webp', 'image/avif', 'image/jpeg'],
  });
  await d.q("insert into storage.objects (bucket_id, name) values ('team-logos', 'a.svg')");
  for (const who of [null, player]) {
    assert.equal((await read(who, 'select * from storage.objects')).length, 0);
    assert.match(await d.error(() => read(who, "insert into storage.objects (bucket_id, name) values ('team-logos', 'evil.svg')")), /row-level security/);
  }
  assert.equal((await read(d.admin, 'select * from storage.objects')).length, 1);
}));

// ------------------------------------------------------------- поддержка
const say = (who: Who, args: Record<string, unknown>) => d.rpc(who, 'support_chat_send', args);

test('чат: чужой диалог не прочитать и не продолжить', d.isolated(async () => {
  const [token, foreign] = [randomUUID(), randomUUID()];
  const guest = (await say(null, { p_body: 'Привет', p_guest_email: 'a@example.test', p_guest_token: token })).id;
  const mine = (await say(player, { p_body: 'Вопрос про оплату' })).id;
  const attempts: [Who, Record<string, unknown>][] = [
    [null, { p_ticket: guest, p_guest_email: 'a@example.test', p_guest_token: foreign }],
    [null, { p_ticket: mine, p_guest_email: 'a@example.test', p_guest_token: token }],
    [other, { p_ticket: mine }],
    [other, { p_ticket: guest }],
  ];
  for (const [who, a] of attempts) assert.match(await d.fails(who, 'support_chat_send', { p_body: 'x', ...a }), /SUPPORT_NOT_FOUND/, JSON.stringify(a));
  assert.deepEqual(await d.rpc(null, 'support_guest_list', { p_guest_token: foreign }), []);
  assert.equal((await d.rpc(null, 'support_guest_list', { p_guest_token: token })).length, 1);
  assert.match(await d.fails(null, 'support_guest_close', { p_guest_token: foreign, p_ticket: guest }), /SUPPORT_NOT_FOUND/);
  assert.match(await d.fails(player, 'support_tickets_list', { p_all: true }), /FORBIDDEN/);
}));

test('чат: короткое первое сообщение проходит, поток с одного адреса — нет', d.isolated(async () => {
  assert.ok((await say(null, { p_body: '?', p_guest_email: 'q@example.test', p_guest_token: randomUUID() })).id);
  await d.q(`select set_config('request.headers', '{"cf-connecting-ip": "203.0.113.200"}', true)`);
  const send = (i: number) => ({ p_body: 'Помогите', p_guest_email: `g${i}@example.test`, p_guest_token: randomUUID() });
  for (let i = 0; i < 5; i++) await say(null, send(i));
  assert.match(await d.fails(null, 'support_chat_send', send(9)), /SUPPORT_LIMIT/);
  await d.q("update public.support_tickets set created_at = now() - interval '8 days'");
  await d.q('select public._forget_addresses()');
  assert.equal(await d.value('select count(*)::int from public.support_tickets where guest_ip is not null'), 0, 'адрес хранится неделю');
}));

test('оператор отвечает и в длинном диалоге; ждущие важнее закрытых', d.isolated(async () => {
  const id = (await say(player, { p_body: 'Длинный разговор' })).id;
  await d.q("insert into public.support_messages (ticket_id, author_id, is_staff, body) select $1, $2, false, 'x' from generate_series(1, 210)", [id, player]);
  assert.equal((await d.rpc(d.admin, 'reply_support_ticket', { p_ticket: id, p_body: 'Ответ' })).ok, true);
  assert.match(await d.fails(player, 'reply_support_ticket', { p_ticket: id, p_body: 'ещё' }), /SUPPORT_DIALOG_FULL/);
  await d.q("update public.support_tickets set updated_at = now() - interval '30 days' where id = $1", [id]);
  await d.q("insert into public.support_tickets (guest_email, guest_token, subject, status, source) select 'c' || g || '@example.test', gen_random_uuid(), 'закрыт', 'closed', 'chat' from generate_series(1, 320) g");
  assert.equal((await d.rpc(d.admin, 'support_tickets_list', { p_all: true }))[0].id, id);
}));

// ------------------------------------------------------------------ крайние случаи
test('обновление: старые аватар и эмблема не запирают строку, открытые сеансы становятся привычными', async () => {
  const x = await openDb({ upTo: '20261228000022_zzz' });
  const boss = await x.player({ admin: true });
  const [bad, good] = [await x.player(), await x.player()];
  await x.q("update public.profiles set avatar_url = 'x' where id = $1", [bad]);
  await x.q("update public.profiles set avatar_url = 'https://img.test/a.png' where id = $1", [good]);
  const cup = await x.tournament();
  const other = await x.tournament();
  await x.q("update public.tournaments set logo_url = 'http://img.test/l.png' where id = $1", [cup.id]);
  await x.q("insert into auth.sessions (user_id, ip, user_agent) values ($1, '203.0.113.5', $2)", [boss, CHROME]);
  for (let i = 0; i < 2; i++) for (const n of ['0023', '0024', '0025']) await x.pg.exec(readSql(`migrations/${MIGRATIONS.find((f) => f.includes(n))}`));

  await x.rpc(boss, 'admin_set_ban', { p_user: bad, p_banned: true, p_reason: 'тест' });
  assert.deepEqual(await x.q('select is_banned, avatar_url from public.profiles where id = any ($1) order by is_banned', [[bad, good]]), [{ is_banned: false, avatar_url: 'https://img.test/a.png' }, { is_banned: true, avatar_url: null }]);
  for (const t of [cup, other]) await x.lock(t.stages[0].id);
  await x.q('select public.lock_due_stages()');
  assert.deepEqual((await x.q('select status::text from public.tournaments where id = any ($1)', [[cup.id, other.id]])).map((r) => r.status), ['live', 'live']);

  await x.q("insert into auth.sessions (user_id, ip, user_agent) values ($1, '198.51.100.9', $2)", [boss, IPHONE]);
  assert.deepEqual((await x.q('select reasons from public.sign_in_log where user_id = $1 order by id', [boss])).map((r) => r.reasons), [[], ['new_device', 'admin']], 'чужой вход сразу после обновления заметен');
});
