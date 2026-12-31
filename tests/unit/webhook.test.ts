/* Приём вебхука оплаты: подпись, размер, мусор и что уходит наружу при сбое. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { handle, MAX_BODY, sign, type Rpc } from '../../supabase/functions/club-webhook/handler';

const SECRET = 'test-secret';
const calls: unknown[] = [];
const ok: Rpc = async (event) => { calls.push(event); return { data: { ok: true }, error: null }; };
const failing = (message: string): Rpc => async () => ({ data: null, error: { message } });
const post = async (body: string, signature?: string | null) =>
  new Request('https://hook.test/', { method: 'POST', body, headers: signature === null ? {} : { 'x-signature': signature ?? (await sign(body, SECRET)) } });
const EVENT = JSON.stringify({ type: 'payment.succeeded', id: 'evt-1' });

test('подпись верна — событие уходит в базу целиком', async () => {
  calls.length = 0;
  const r = await handle(await post(EVENT), SECRET, ok);
  assert.equal(r.status, 200);
  assert.deepEqual(calls, [JSON.parse(EVENT)]);
});

test('без подписи, с чужой подписью, с подменённым телом — отказ до базы', async () => {
  calls.length = 0;
  const good = await sign(EVENT, SECRET);
  for (const [body, signature] of [[EVENT, null], [EVENT, ''], [EVENT, 'ab'], [EVENT, await sign(EVENT, 'other')], [EVENT.replace('evt-1', 'evt-2'), good]] as const)
    assert.equal((await handle(await post(body, signature), SECRET, ok)).status, 401);
  assert.equal(calls.length, 0);
});

test('секрет не задан — функция закрыта, а не открыта', async () => {
  for (const secret of [undefined, '']) assert.equal((await handle(await post(EVENT), secret, ok)).status, 500);
});

test('GET, огромное тело и не JSON', async () => {
  assert.equal((await handle(new Request('https://hook.test/'), SECRET, ok)).status, 405);
  assert.equal((await handle(await post('x'.repeat(MAX_BODY + 1)), SECRET, ok)).status, 413);
  assert.equal((await handle(await post('{не json'), SECRET, ok)).status, 400);
});

test('наружу уходит только код ошибки: подробности базы — нет', async (t) => {
  t.mock.method(console, 'error', () => {});
  const known = await handle(await post(EVENT), SECRET, failing('PROVIDER_MISMATCH'));
  assert.deepEqual([known.status, await known.text()], [400, 'PROVIDER_MISMATCH']);
  const inner = await handle(await post(EVENT), SECRET, failing('duplicate key value violates unique constraint "payment_intents_pkey"'));
  assert.deepEqual([inner.status, await inner.text()], [500, 'error'], 'сбой у нас — провайдер повторит');
});

test('оплата без адресата: провайдеру — отказ, чтобы он повторил (админ уже получил сигнал)', async () => {
  const lost: Rpc = async () => ({ data: { ok: false, error: 'PAYMENT_INTENT_NOT_FOUND', unmatched: true }, error: null });
  const r = await handle(await post(EVENT), SECRET, lost);
  assert.deepEqual([r.status, await r.text()], [400, 'PAYMENT_INTENT_NOT_FOUND']);
});
