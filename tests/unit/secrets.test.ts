/* В исходниках нет ключей, паролей и адресов серверов; .env.example перечисляет всё, что читает код, и не хранит значений. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { findAddresses, findSecrets } from '../../scripts/secrets';

const ROOT = path.resolve(import.meta.dirname, '../..');
const PLACES = ['src', 'scripts', 'supabase', 'public', 'tests', 'index.html', 'vite.config.ts', 'package.json', '.env.example', '.mcp.json', 'README.md', 'CLAUDE.md', 'DESIGN.md', 'PRODUCT.md'];
const BINARY = /\.(png|jpe?g|webp|avif|ico|gif|woff2?)$/i;

const walk = (p: string): string[] => {
  const full = path.join(ROOT, p);
  if (!fs.existsSync(full)) return [];
  return fs.statSync(full).isDirectory() ? fs.readdirSync(full).filter((x) => x !== '.temp' && x !== 'node_modules').flatMap((x) => walk(path.posix.join(p, x))) : [p];
};
const files = PLACES.flatMap(walk).filter((f) => !BINARY.test(f)).map((f) => ({ f, text: fs.readFileSync(path.join(ROOT, f), 'utf8') }));

test('исходники чистые', () => {
  assert.ok(files.length > 100, 'файлы нашлись');
  assert.deepEqual(files.flatMap(({ f, text }) => findSecrets(text).map((x) => `${f}: ${x}`)), []);
  // в контурах SVG числа идут через точку и похожи на адреса
  assert.deepEqual(files.filter(({ f }) => !f.endsWith('.svg')).flatMap(({ f, text }) => findAddresses(text).map((x) => `${f}: ${x}`)), []);
});

// образцы собраны из частей, чтобы этот файл сам не выглядел утечкой
const jwt = (role: string) => ['eyJhbGciOiJIUzI1NiJ9', Buffer.from(JSON.stringify({ iss: 'supabase', ref: 'x', role })).toString('base64url'), 'c2lnbmF0dXJlLXNhbXBsZQ'].join('.');
const PLANTED: Record<string, string> = {
  pem: ['-----BEGIN', 'RSA PRIVATE KEY-----'].join(' '),
  openssh: ['-----BEGIN', 'OPENSSH PRIVATE KEY-----'].join(' '),
  service: jwt('service_role'),
  sb: 'sb_' + 'secret_' + 'a1B2c3D4e5F6g7H8',
  sbp: 'sbp_' + '0123456789abcdef'.repeat(3).slice(0, 40),
  resend: 're_' + 'Ab12Cd34' + '_' + 'Zz9'.repeat(8),
  github: 'ghp_' + 'a1B2'.repeat(9),
  githubPat: 'github_' + 'pat_' + 'a1B2'.repeat(20),
  aws: 'AKIA' + 'ABCDEFGH01234567',
  stripe: 'sk_' + 'live_' + 'a1B2'.repeat(6),
  stripeHook: 'wh' + 'sec_' + 'a1B2'.repeat(8),
  telegram: '1234567890' + ':AA' + 'b3C'.repeat(11),
  google: 'AI' + 'za' + 'a1B2c'.repeat(7),
  dbUrl: 'postgresql://postgres:' + 'hunter2pass' + '@db.example.com/postgres',
};

test('каждый вид секрета находится, и целиком он в отчёт не попадает', () => {
  for (const [name, secret] of Object.entries(PLANTED)) {
    const found = findSecrets(`const key = '${secret}';`);
    assert.equal(found.length, 1, name);
    if (secret.length > 40) assert.ok(!found[0].includes(secret), name);
  }
});

test('открытые ключи и образцы в документации — не секреты', () => {
  for (const ok of [jwt('anon'), 'sb_publishable_a1B2c3D4e5F6g7H8', 'psql "$DB_URL"', 'postgresql://postgres:[YOUR-PASSWORD]@db.example.com', 're_engagement_campaign_long_name', 'whsec_…']) assert.deepEqual(findSecrets(ok), [], ok);
});

test('адреса серверов находятся, диапазоны для примеров — нет', () => {
  const server = [8, 8, 4, 4].join('.');
  assert.deepEqual(findAddresses(`ssh root@${server}, http://${server}:8080/`), [server, server]);
  assert.deepEqual(findAddresses('127.0.0.1 0.0.0.0 192.0.2.10 198.51.100.7 203.0.113.5 версия 1.2.3 и 1.2.3.4.5, 999.1.1.1'), []);
});

test('.env.example: каждая переменная, которую читает код, и ни одного значения', () => {
  const vars = files.find(({ f }) => f === '.env.example')!.text.split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split('='));
  assert.deepEqual(vars.filter(([, v]) => v !== ''), []);
  const code = files.filter(({ f }) => /^(src|scripts|vite\.config)/.test(f) && /\.(tsx?|mjs)$/.test(f)).map(({ text }) => text).join('\n');
  const read = new Set([...code.matchAll(/\b(VITE_[A-Z0-9_]+)\b|\benv\??\.([A-Z][A-Z0-9_]+)\b/g)].map((m) => m[1] ?? m[2]));
  for (const x of ['BASE_URL', 'DEV', 'PROD', 'MODE']) read.delete(x); // их даёт сам Vite
  assert.deepEqual(vars.map(([k]) => k).sort(), [...read].sort());
});
