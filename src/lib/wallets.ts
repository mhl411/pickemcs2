import { t as tt } from '../i18n';
import type { PayoutMethod, RpcResult } from './types';

const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const BECH32 = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';

const sha256 = async (b: Uint8Array<ArrayBuffer>) => new Uint8Array(await crypto.subtle.digest('SHA-256', b));
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Первая буква адреса base58 — это первый байт: сеть и вид адреса */
const VERSION: Record<string, number> = { T: 0x41, 1: 0x00, 3: 0x05 };

/** base58 → 25 байт: первый байт сети, 20 байт адреса и 4 байта контрольной суммы (начало двойного SHA-256) */
async function base58Ok(address: string): Promise<boolean> {
  let n = 0n;
  for (const c of address) n = n * 58n + BigInt(BASE58.indexOf(c));
  const hex = n.toString(16).padStart(50, '0');
  if (hex.length > 50) return false;
  const b = Uint8Array.from({ length: 25 }, (_, i) => parseInt(hex.slice(i * 2, i * 2 + 2), 16));
  // «1» в начале — нулевой байт: лишняя или пропущенная число не меняет, поэтому их считаем отдельно
  return b[0] === VERSION[address[0]] && b.findIndex((x) => x > 0) === address.search(/[^1]/) && same((await sha256(await sha256(b.slice(0, 21)))).slice(0, 4), b.slice(21));
}

/** bc1…: контрольная сумма bech32 у версии 0 (BIP-173) и bech32m у остальных (BIP-350) */
function bech32Ok(address: string): boolean {
  const data = [...address.slice(3)].map((c) => BECH32.indexOf(c));
  // старая сумма не замечает лишнюю «q» перед последней «p», поэтому у версии 0 проверяем и длину: 20 или 32 байта
  if (data.includes(-1) || (data[0] === 0 && data.length !== 39 && data.length !== 59)) return false;
  let sum = 1;
  for (const x of [3, 3, 0, 2, 3, ...data]) {
    const top = sum >> 25;
    sum = ((sum & 0x1ffffff) << 5) ^ x;
    [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3].forEach((g, i) => (sum ^= (top >> i) & 1 ? g : 0));
  }
  return sum === (data[0] ? 0x2bc830a3 : 1);
}

/** 48 символов base64url → 36 байт: флаги, номер цепочки, 32 байта адреса и CRC16/XMODEM от них */
function tonOk(address: string): boolean {
  const b = Uint8Array.from(atob(address.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  let crc = 0;
  for (const x of b.subarray(0, 34)) {
    crc ^= x << 8;
    for (let i = 0; i < 8; i++) crc = ((crc << 1) ^ (crc & 0x8000 ? 0x1021 : 0)) & 0xffff;
  }
  return b[34] === crc >> 8 && b[35] === (crc & 0xff);
}

/** Реквизиты, какими их ждёт сервер: без пробелов; bc1-адрес из QR-кода бывает весь прописными — это тот же адрес */
export function walletText(method: PayoutMethod, details: string): string {
  const s = details.replace(/\s/g, '');
  return method === 'btc' && /^BC1[A-Z0-9]+$/.test(s) ? s.toLowerCase() : s;
}

/**
 * Опечатка в адресе кошелька: деньги ушли бы в никуда, а сервер смотрит только на форму адреса.
 * null — ошибки не видно; форму и остальные способы проверяет сервер. На странице без https браузер не даёт crypto.subtle — тогда адреса base58 не проверяем.
 */
export async function walletError(method: PayoutMethod, details: string): Promise<RpcResult | null> {
  const s = walletText(method, details);
  const base58 = method === 'usdt_trc20' ? /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(s) : method === 'btc' && /^[13][1-9A-HJ-NP-Za-km-z]{25,34}$/.test(s);
  const bad = base58
    ? !!globalThis.crypto?.subtle && !(await base58Ok(s))
    : method === 'btc'
      ? /^bc1[a-z0-9]{25,62}$/.test(s) && !bech32Ok(s)
      : method === 'usdt_ton' && /^(EQ|UQ)[A-Za-z0-9_-]{46}$/.test(s) && !tonOk(s);
  return bad ? { ok: false, error: 'INVALID_DETAILS' } : null;
}

/** Что знать до ввода адреса: поля для комментария к переводу в форме нет, а биржа без него не зачислит деньги */
export const walletHint = (method: PayoutMethod): string | null =>
  method === 'usdt_ton' ? tt('Нужен адрес личного кошелька TON. Адрес биржи не подойдёт: для зачисления ей нужен комментарий к переводу, а указать его здесь нельзя.') : null;
