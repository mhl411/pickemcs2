/*
 * У каждого кода ошибки базы есть текст, а технические сообщения не попадают игроку.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setLangSilently } from '../../src/i18n';
import { ApiError, ERROR_TEXT, errorText } from '../../src/lib/errors';

setLangSilently('ru');
const dir = path.resolve(import.meta.dirname, '../../supabase/migrations');
console.error = () => {};

test('каждый код ошибки из миграций переведён', () => {
  const codes = new Set<string>();
  for (const f of fs.readdirSync(dir))
    for (const m of fs.readFileSync(path.join(dir, f), 'utf8').matchAll(/(?:raise exception '|'error', '|error := '|'(?=[A-Z_]+', (?:s\.name|null|min\()))([A-Z][A-Z_0-9]{3,})'/g)) codes.add(m[1]);
  assert.ok(codes.size > 90);
  assert.deepEqual([...codes].filter((c) => !Object.hasOwn(ERROR_TEXT, c)), []);
});

test('совпадает самый длинный код, пояснение показывается только там, где оно нужно', () => {
  assert.equal(errorText(new Error('STAGES_NOT_LOCKED')), ERROR_TEXT.STAGES_NOT_LOCKED);
  assert.equal(errorText('ERROR: STAGE_NOT_LOCKED (P0001)'), ERROR_TEXT.STAGE_NOT_LOCKED);
  assert.equal(errorText(new ApiError('SWISS_RESULTS_MISMATCH', 'P0001', 'NAVI')), `${ERROR_TEXT.SWISS_RESULTS_MISMATCH}: NAVI`);
  assert.equal(errorText(new ApiError('STAGE_ROSTER_SIZE', 'P0001', 'нужно 16')), ERROR_TEXT.STAGE_ROSTER_SIZE);
});

test('технические ошибки понятны, неизвестные скрыты от игрока и видны админу', () => {
  const cases: [string, string | undefined, RegExp][] = [
    ['duplicate key value violates unique constraint "teams_tag_key"', '23505', /тегом/],
    ['duplicate key value violates unique constraint "x"', '23505', /уже есть/],
    ['new row for relation "tournaments" violates check constraint "tournaments_slug_check"', '23514', /Адрес турнира/],
    ['update or delete on table "teams" violates foreign key constraint', '23503', /используется/],
    ['permission denied for table ledger', '42501', /Недостаточно прав/],
    ['TypeError: Failed to fetch', undefined, /Нет связи/],
    ['JWT expired', 'PGRST301', /Вход устарел/],
    ['Cannot coerce the result to a single JSON object', 'PGRST116', /эту запись уже удалили/],
    ['canceling statement due to statement timeout', '57014', /вовремя/],
    ['<html><head><title>502 Bad Gateway', undefined, /вовремя/],
  ];
  for (const [message, code, re] of cases) assert.match(errorText(new ApiError(message, code)), re, message);
  assert.match(errorText(new Error('relation "x" does not exist')), /Что-то пошло не так/);
  assert.match(errorText(new Error('relation "x" does not exist'), true), /relation "x"/);
  assert.equal(errorText(new Error('Выберите команду')), 'Выберите команду');
});
