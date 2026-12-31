/**
 * Поиск секретов в тексте. Два применения: тест исходников (tests/unit/secrets.test.ts) и сборка —
 * всё из VITE_* попадает в открытый код сайта, и серверный ключ там означает доступ ко всей базе.
 */
const PATTERNS: [name: string, re: RegExp][] = [
  ['закрытый ключ', /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/g],
  ['серверный ключ Supabase', /\bsb_secret_[\w-]{10,}/g],
  ['токен доступа Supabase', /\bsbp_[a-f0-9]{40}\b/g],
  ['ключ Resend', /\bre_(?=\w*\d)[A-Za-z0-9]{6,}_[A-Za-z0-9]{16,}\b/g],
  ['токен GitHub', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_\w{50,})/g],
  ['ключ AWS', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g],
  ['ключ Stripe', /\b(?:[rs]k_(?:live|test)_[A-Za-z0-9]{16,}|whsec_[A-Za-z0-9+/]{24,})/g],
  ['токен бота Telegram', /\b\d{8,10}:AA[\w-]{33}(?![\w-])/g],
  ['ключ Google', /\bAIza[\w-]{35}(?![\w-])/g],
  ['пароль в адресе базы', /\bpostgres(?:ql)?:\/\/[^\s:@/]+:(?![<[${*])[^\s@/]{4,}@/g],
];

/** Ключ Supabase старого вида — JWT: открытый у него только anon, всё остальное — секрет */
function secretJwts(text: string): string[] {
  return [...text.matchAll(/\beyJ[\w-]{10,}\.(eyJ[\w-]{10,})\.[\w-]{10,}/g)]
    .filter(([, body]) => {
      try {
        return JSON.parse(Buffer.from(body, 'base64url').toString()).role !== 'anon';
      } catch {
        return false;
      }
    })
    .map(([token]) => token);
}

/** Что нашлось: вид секрета и первые знаки — целиком в журнал он не попадает */
export function findSecrets(text: string): string[] {
  return PATTERNS.flatMap(([name, re]) => [...text.matchAll(re)].map(([hit]) => [name, hit]))
    .concat(secretJwts(text).map((hit) => ['ключ JWT не роли anon', hit]))
    .map(([name, hit]) => `${name}: ${hit.slice(0, 12)}…`);
}

/** Адреса IPv4. Не считаются: свой компьютер и диапазоны для примеров (RFC 5737) */
export function findAddresses(text: string): string[] {
  return [...text.matchAll(/(?<![\d.])(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?![\d.])/g)]
    .filter(([ip, ...octets]) => octets.every((x) => Number(x) < 256) && !/^(127\.|0\.0\.0\.0$|192\.0\.2\.|198\.51\.100\.|203\.0\.113\.)/.test(ip))
    .map(([ip]) => ip);
}
