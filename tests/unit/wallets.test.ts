// Адрес кошелька перед отправкой на сервер: опечатка видна по контрольной сумме внутри адреса.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { setLangSilently } from '../../src/i18n';
import { walletError, walletHint, walletText } from '../../src/lib/wallets';

setLangSilently('ru');

const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const BECH32 = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const sha = (b: Buffer) => createHash('sha256').update(b).digest();
const tron = (body: Buffer) => {
  let n = BigInt('0x' + Buffer.concat([body, sha(sha(body)).subarray(0, 4)]).toString('hex'));
  let s = '';
  for (; n > 0n; n /= 58n) s = BASE58[Number(n % 58n)] + s;
  return s;
};
const TRC = ['TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t', 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE'];
// последние два — один кошелёк в двух записях: EQ… и UQ…
const TON = ['EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs', 'EQDKbjIcfM6ezt8KjKJJLshZJJSqX7XOA4ff-W72r5gqPrHF', 'UQDKbjIcfM6ezt8KjKJJLshZJJSqX7XOA4ff-W72r5gqPuwA'];
const BAD = { ok: false, error: 'INVALID_DETAILS' };
/** заменить символ на соседний из того же алфавита */
const typo = (s: string, i: number, abc: string) => s.slice(0, i) + abc[(abc.indexOf(s[i]) + 1) % abc.length] + s.slice(i + 1);

test('настоящие адреса TRC-20 и TON проходят, пробелы не мешают', async () => {
  for (const a of TRC) assert.equal(await walletError('usdt_trc20', a), null, a);
  for (const a of TON) assert.equal(await walletError('usdt_ton', a), null, a);
  assert.equal(await walletError('usdt_trc20', `  ${TRC[0].slice(0, 10)} ${TRC[0].slice(10)}\n`), null);
  for (let i = 0; i < 200; i++) {
    const a = tron(Buffer.concat([Buffer.from([0x41]), randomBytes(20)]));
    assert.equal(await walletError('usdt_trc20', a), null, a);
  }
});

test('ошибка в любом символе после первых букв найдена', async () => {
  for (let i = 1; i < 34; i++) assert.deepEqual(await walletError('usdt_trc20', typo(TRC[0], i, BASE58)), BAD, `TRC-20, символ ${i}`);
  const b64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  for (const a of TON) for (let i = 2; i < 48; i++) assert.deepEqual(await walletError('usdt_ton', typo(a, i, b64)), BAD, `TON, символ ${i}`);
  // соседние буквы переставлены местами
  assert.deepEqual(await walletError('usdt_trc20', 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjL6jt'), BAD);
});

test('правильная сумма, но адрес другой сети: первый байт не 0x41', async () => {
  let a = '';
  while (!/^T.{33}$/.test(a)) a = tron(Buffer.concat([Buffer.from([0x42]), randomBytes(20)]));
  assert.deepEqual(await walletError('usdt_trc20', a), BAD);
});

/** форма адреса, которую принимает сервер (add_payout_account) */
const BTC_FORM = /^(bc1[a-z0-9]{25,62}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$/;
// примеры из BIP-13, BIP-173, BIP-350 и вики Bitcoin: P2PKH, P2SH, P2WPKH, P2WSH, P2TR и будущая версия 2
const BTC = [
  '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa', '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2', '1111111111111111111114oLvT2', '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy',
  'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4', 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq', 'bc1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3qccfmv3',
  'bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0', 'bc1zw508d6qejxtdg4y5r3zarvaryvaxxpcs',
];

test('Bitcoin: настоящие адреса проходят, ошибка в любом символе найдена', async () => {
  for (const a of BTC) {
    assert.match(a, BTC_FORM);
    assert.equal(await walletError('btc', a), null, a);
    const bech = a.startsWith('bc1');
    for (let i = bech ? 3 : 1; i < a.length; i++) assert.deepEqual(await walletError('btc', typo(a, i, bech ? BECH32 : BASE58)), BAD, `${a}, символ ${i}`);
  }
  // лишняя «1» в начале, пропущенный символ, буквы, которых в bech32 нет, и сумма bech32m у версии 0 (BIP-350)
  for (const a of ['1' + BTC[0], BTC[4].slice(0, -1), 'bc1' + 'b'.repeat(39), 'bc1q0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vq24jc47']) {
    assert.match(a, BTC_FORM);
    assert.deepEqual(await walletError('btc', a), BAD, a);
  }
  // тестовую сеть и чужие адреса отклоняет сервер
  for (const a of ['tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx', 'mipcBbFg9gMiCh81Kj8tqqdgoZub1ZJRfn', TRC[0]]) {
    assert.doesNotMatch(a, BTC_FORM);
    assert.equal(await walletError('btc', a), null, a);
  }
});

test('bc1-адрес прописными (так он записан в QR-кодах) — тот же адрес', async () => {
  const upper = 'BC1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4';
  assert.equal(walletText('btc', ` ${upper}\n`), BTC[4]);
  assert.equal(await walletError('btc', upper), null);
  assert.deepEqual(await walletError('btc', upper.slice(0, -1) + '5'), BAD);
  // смешанный регистр по BIP-173 — ошибка: не исправляем, его отклонит сервер; остальные адреса и почту не трогаем
  for (const [m, a] of [['btc', 'bc1qW508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'], ['btc', BTC[0]], ['usdt_trc20', TRC[0]], ['usdt_ton', TON[0]], ['skrill_email', 'Name@Example.com']] as const) assert.equal(walletText(m, a), a);
});

test('форму адреса и остальные способы решает сервер', async () => {
  assert.equal(await walletError('usdt_trc20', 'не адрес'), null);
  assert.equal(await walletError('usdt_ton', TRC[0]), null);
  assert.equal(await walletError('btc', 'не адрес'), null);
  assert.equal(await walletError('skrill_email', 'name@example.com'), null);
});

test('без crypto.subtle (страница без https) адреса base58 не проверяются, TON и bc1 — как обычно', async () => {
  const own = Object.getOwnPropertyDescriptor(globalThis, 'crypto')!;
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: {} });
  try {
    assert.equal(await walletError('usdt_trc20', typo(TRC[0], 33, BASE58)), null);
    assert.equal(await walletError('btc', typo(BTC[0], 33, BASE58)), null);
    assert.deepEqual(await walletError('usdt_ton', TON[0].slice(0, -1) + 't'), BAD);
    assert.deepEqual(await walletError('btc', typo(BTC[4], 40, BECH32)), BAD);
  } finally {
    Object.defineProperty(globalThis, 'crypto', own);
  }
});

test('о комментарии к переводу предупреждаем только для TON', () => {
  assert.match(walletHint('usdt_ton') ?? '', /биржи/);
  for (const m of ['usdt_trc20', 'btc', 'skrill_email'] as const) assert.equal(walletHint(m), null);
});
