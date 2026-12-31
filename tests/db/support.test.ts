/*
 * Поддержка: короткие сообщения, предел с понятной ошибкой, диалоги гостя после входа, письма
 * на языке игрока и без лавины писем оператору. Почтовый сервис здесь заменён таблицей.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb, type Who } from './harness';

type Any = Record<string, any>;
const d = await openDb();
await d.pg.exec(`
  create schema if not exists vault; create schema if not exists net;
  create table if not exists vault.decrypted_secrets (name text, decrypted_secret text);
  insert into vault.decrypted_secrets values ('resend_api_key', 'тест');
  create table public.test_mail (id bigserial primary key, body jsonb);
  create table if not exists net._http_response (id bigint, status_code int, content text, error_msg text);
  create or replace function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000)
  returns bigint language sql security definer as $$ insert into public.test_mail (body) values ($2) returning id $$;
`);
const it = (name: string, fn: () => Promise<void>) => test(name, d.isolated(fn));
const say = (who: Who, p_body: string, args: Any = {}) => d.rpc<Any>(who, 'support_chat_send', { p_body, ...args });
const mail = () => d.q('select id, body from public.test_mail order by id').then((r) => r.map((x) => x.body as Any));
const operator = async (on: 'all' | 'new' | 'off') => { await d.q("update public.support_settings set notify_on = $1, notify_email = 'operator@example.test'", [on]); };
const past = (minutes: number) => d.q('update public.support_messages set created_at = created_at - make_interval(mins => $1)', [minutes]);

it('короткое сообщение принимается, пустое — нет', async () => {
  const p = await d.player();
  const { id } = await say(p, ' ? ');
  assert.equal(await d.value('select subject from public.support_tickets where id = $1', [id]), '?');
  assert.match(await d.fails(p, 'support_chat_send', { p_body: ' \n\t ' }), /BAD_PAYLOAD/);
  assert.match(await d.fails(p, 'create_support_ticket', { p_subject: 'Тема', p_body: '\n' }), /BAD_PAYLOAD/);
});

it('слишком быстрые сообщения — отдельная ошибка', async () => {
  const p = await d.player();
  const { id } = await say(p, 'раз');
  for (let i = 0; i < 9; i++) await say(p, `ещё ${i}`, { p_ticket: id });
  assert.match(await d.fails(p, 'support_chat_send', { p_body: 'и ещё', p_ticket: id }), /SUPPORT_TOO_FAST/);
  await past(2);
  await say(p, 'через минуту', { p_ticket: id });
});

it('диалоги гостя после входа переходят в аккаунт', async () => {
  const token = '00000000-0000-4000-9000-00000000aaaa';
  const { id } = await say(null, 'Как вывести деньги?', { p_guest_email: 'guest@example.test', p_guest_token: token });
  await d.rpc(d.admin, 'reply_support_ticket', { p_ticket: id, p_body: 'В кабинете' });
  const [p, other] = [await d.player(), await d.player()];
  assert.equal(await d.rpc(p, 'support_claim_guest', { p_guest_token: token }), 1);
  const [t] = await d.rpc<Any[]>(p, 'support_tickets_list', { p_all: false });
  assert.deepEqual([t.id, t.messages.length], [id, 2]);
  assert.equal(await d.rpc(other, 'support_claim_guest', { p_guest_token: token }), 0, 'второй раз — некому');
  assert.deepEqual(await d.rpc(null, 'support_guest_list', { p_guest_token: token }), []);
  assert.match(await d.fails(null, 'support_claim_guest', { p_guest_token: token }), /permission denied|AUTH_REQUIRED/);
});

it('ответ поддержки приходит на языке игрока, даже если письма оператору выключены', async () => {
  await operator('off');
  const p = await d.player();
  const { id } = await say(p, 'Hi "<b>there</b>"', { p_lang: 'en' });
  assert.equal((await mail()).length, 0, 'оператору — ничего');
  await d.rpc(d.admin, 'reply_support_ticket', { p_ticket: id, p_body: '<img src=x onerror=alert(1)>' });
  const [m] = await mail();
  assert.match(m.subject, /^EZPick support replied: /);
  assert.match(m.html, /\/en\/support"/);
  assert.match(m.html, /Hi &quot;&lt;b&gt;there/);
  assert.doesNotMatch(m.html, /<img|<b>there/);
  assert.equal(m.to[0], await d.value('select email from auth.users where id = $1', [p]));
  for (const [lang, word] of [['pl', 'wsparcia'], ['pt-BR', 'suporte'], ['zh-CN', '客服'], ['xx', 'Ответ']] as const) {
    const t = await say(await d.player(), '?', { p_lang: lang });
    await d.rpc(d.admin, 'reply_support_ticket', { p_ticket: t.id, p_body: 'ok' });
    assert.ok((await mail()).at(-1)!.subject.includes(word), lang);
  }
});

it('оператору — одно письмо на диалог в 10 минут; после его ответа — снова', async () => {
  await operator('all');
  const p = await d.player();
  const { id } = await say(p, 'Первое');
  await say(p, 'Второе', { p_ticket: id });
  await say(p, 'Третье', { p_ticket: id });
  const toOperator = async () => (await mail()).filter((m) => m.to[0] === 'operator@example.test').length;
  assert.equal(await toOperator(), 1);
  await past(11);
  await say(p, 'Четвёртое', { p_ticket: id });
  assert.equal(await toOperator(), 2);
  await d.rpc(d.admin, 'reply_support_ticket', { p_ticket: id, p_body: 'Ответ' });
  await d.q('update public.support_messages set created_at = created_at - interval \'1 second\'');
  await say(p, 'Пятое', { p_ticket: id });
  assert.equal(await toOperator(), 3);
  await operator('new');
  await past(11);
  await say(p, 'Шестое', { p_ticket: id });
  assert.equal(await toOperator(), 3, '«только новые»');
});

it('админка видит судьбу последнего письма', async () => {
  await operator('all');
  await say(await d.player(), 'Вопрос');
  const [{ id }] = await d.q('select id from public.test_mail order by id desc limit 1');
  await d.q("insert into net._http_response values ($1, 403, 'домен не подтверждён', null)", [id]);
  const s = await d.rpc<Any>(d.admin, 'admin_support_settings');
  assert.deepEqual([s.last_mail.kind, s.last_mail.status, s.last_mail.error], ['operator', 403, 'домен не подтверждён']);
  assert.match(await d.error(() => d.as(d.admin, () => d.q('select * from public.support_mail_log'))), /permission denied/);
});

// ------------------------------------------------------------------ крайние случаи
const from = (ip: string) => d.q("select set_config('request.headers', $1, true)", [JSON.stringify({ 'cf-connecting-ip': ip, 'x-forwarded-for': ip })]);
const guest = (n: number, body = 'Не могу войти') => say(null, body, { p_guest_email: `g${n}@example.test`, p_guest_token: `00000000-0000-4000-9000-${String(n).padStart(12, '0')}` });

it('диалог не бесконечный: после 200 сообщений игрока — предел, оператор отвечает', async () => {
  const p = await d.player();
  const { id } = await say(p, 'раз');
  await d.q("insert into public.support_messages (ticket_id, author_id, is_staff, body, created_at) select $1, $2, false, 'ещё ' || i, now() - interval '1 hour' from generate_series(1, 199) i", [id, p]);
  await past(5);
  assert.match(await d.fails(p, 'support_chat_send', { p_body: 'и ещё', p_ticket: id }), /SUPPORT_DIALOG_FULL/);
  await d.rpc(d.admin, 'reply_support_ticket', { p_ticket: id, p_body: 'Ответ' });
});

it('поток с одной сети IPv6 упирается в предел адреса и не закрывает чат остальным', async () => {
  for (let i = 1; i <= 5; i++) { await from(`2001:db8:1:1::${i}`); await guest(i); }
  await from('2001:db8:1:1::99');
  assert.match(await d.error(() => guest(6)), /SUPPORT_LIMIT/);
  await from('2001:db8:2:1::1');
  await guest(7);
  await from('198.51.100.7');
  await guest(8);
});

it('забранные в аккаунт диалоги остаются в общем пределе гостей', async () => {
  const p = await d.player();
  await d.q("insert into public.support_tickets (user_id, guest_email, subject) select $1, 'f' || i || '@example.test', 'поток' from generate_series(1, 120) i", [p]);
  await from('198.51.100.8');
  assert.match(await d.error(() => guest(9)), /SUPPORT_BUSY/);
});

it('id оператора игроку не виден', async () => {
  const p = await d.player();
  const { id } = await say(p, 'Вопрос');
  await d.rpc(d.admin, 'reply_support_ticket', { p_ticket: id, p_body: 'Ответ' });
  assert.match(await d.error(() => d.as(p, () => d.q('select author_id from public.support_messages'))), /permission denied/);
  assert.equal((await d.as(p, () => d.q('select id, ticket_id, is_staff, body, created_at from public.support_messages'))).length, 2);
});

it('купил Pro посреди диалога — диалог попадает в приоритетную очередь', async () => {
  const [a, b] = [await d.player({ plan: 'club' }), await d.player({ plan: 'club' })];
  const code = await d.value<string>("select code from public.subscription_plans where level = 'pro' order by sort limit 1");
  const row = (id: string) => d.one('select plan, priority from public.support_tickets where id = $1', [id]);
  const [x, y] = [(await say(a, 'вопрос')).id, (await say(b, 'вопрос')).id];
  assert.deepEqual(await row(x), { plan: 'base', priority: false });
  for (const u of [a, b]) await d.rpc(d.admin, 'admin_grant_subscription', { p_user: u, p_plan_code: code });
  await d.rpc(d.admin, 'reply_support_ticket', { p_ticket: x, p_body: 'Ответ' });
  assert.deepEqual(await row(x), { plan: 'base', priority: false }, 'ответ оператора тариф не меняет');
  assert.equal((await say(a, 'ещё вопрос', { p_ticket: x })).priority, true);
  await d.rpc(b, 'reply_support_ticket', { p_ticket: y, p_body: 'ещё вопрос' });
  assert.deepEqual([await row(x), await row(y)], [{ plan: 'pro', priority: true }, { plan: 'pro', priority: true }]);
});

it('очередь админа: у закрытых — последнее сообщение, вся переписка — отдельным запросом', async () => {
  const p = await d.player();
  const list = async (who: Who, all: boolean) => (await d.rpc<Any[]>(who, 'support_tickets_list', { p_all: all }))[0];
  const { id } = await say(p, 'первое');
  await d.q('update public.support_messages set created_at = created_at - interval \'1 minute\' where ticket_id = $1', [id]);
  await d.rpc(d.admin, 'reply_support_ticket', { p_ticket: id, p_body: 'Ответ' });
  const bodies = (t: Any) => t.messages.map((m: Any) => m.body);
  assert.deepEqual(bodies(await list(d.admin, true)), ['первое', 'Ответ'], 'открытое — целиком');
  await d.rpc(p, 'close_support_ticket', { p_ticket: id });
  const closed = await list(d.admin, true);
  assert.deepEqual([bodies(closed), closed.messages_count], [['Ответ'], 2]);
  assert.deepEqual(bodies(await list(p, false)), ['первое', 'Ответ'], 'игроку — вся переписка');
  const full = await d.rpc<Any>(d.admin, 'admin_support_ticket', { p_ticket: id });
  assert.deepEqual([bodies(full), full.status, typeof full.email], [['первое', 'Ответ'], 'closed', 'string']);
  assert.equal((await list(p, false)).email, null);
  assert.match(await d.fails(p, 'admin_support_ticket', { p_ticket: id }), /FORBIDDEN/);
});
