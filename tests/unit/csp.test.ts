/* Политика безопасности страниц: что разрешено при разных настройках сборки. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { buildCsp, inlineHashes, withSecurityMeta } from '../../scripts/seo/csp';

const DB = { VITE_SUPABASE_URL: 'https://abcdefgh.supabase.co/', VITE_SUPABASE_ANON_KEY: 'public' };
const parse = (csp: string) => Object.fromEntries(csp.split('; ').map((x) => { const [k, ...v] = x.split(' '); return [k, v]; })) as Record<string, string[]>;

test('с базой: свой сайт, база и её сокет, шрифты — и больше ничего', () => {
  const p = parse(buildCsp(DB));
  assert.deepEqual(p['script-src'], ["'self'"]);
  assert.deepEqual(p['connect-src'], ["'self'", 'https://abcdefgh.supabase.co', 'wss://abcdefgh.supabase.co']);
  assert.deepEqual(p['img-src'], ["'self'", 'data:', 'https:']);
  assert.deepEqual(p['font-src'], ["'self'", 'https://fonts.gstatic.com']);
  for (const k of ['object-src', 'frame-src']) assert.deepEqual(p[k], ["'none'"]);
  for (const k of ['default-src', 'base-uri', 'form-action']) assert.deepEqual(p[k], ["'self'"]);
});

test('демо-режим: без базы и без счётчиков наружу ничего не уходит', () => {
  for (const env of [{}, { VITE_SUPABASE_URL: DB.VITE_SUPABASE_URL }, { VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '', VITE_GA_ID: '' }]) assert.deepEqual(parse(buildCsp(env))['connect-src'], ["'self'"]);
});

test('локальная база по http: сокет ws и картинки с её адреса', () => {
  const p = parse(buildCsp({ ...DB, VITE_SUPABASE_URL: 'http://127.0.0.1:54321' }));
  assert.deepEqual(p['connect-src'].slice(1), ['http://127.0.0.1:54321', 'ws://127.0.0.1:54321']);
  assert.ok(p['img-src'].includes('http://127.0.0.1:54321'));
});

test('адреса Google — только если заданы ключи', () => {
  assert.doesNotMatch(buildCsp(DB), /google-analytics|googletagmanager|doubleclick/);
  const ga = parse(buildCsp({ ...DB, VITE_GA_ID: 'G-XXXX' }));
  assert.deepEqual(ga['script-src'], ["'self'", 'https://www.googletagmanager.com/gtag/']);
  assert.ok(ga['connect-src'].includes('https://*.google-analytics.com'));
  assert.deepEqual(ga['frame-src'], ["'none'"]);
  const ads = parse(buildCsp({ ...DB, VITE_GADS_ID: 'AW-XXXX' }));
  assert.ok(ads['script-src'].includes('https://www.googleadservices.com'));
  assert.ok(ads['frame-src'].includes('https://td.doubleclick.net'));
});

test('скриптам никогда не разрешено всё подряд', () => {
  for (const env of [{}, DB, { ...DB, VITE_GA_ID: 'G-X', VITE_GADS_ID: 'AW-X' }]) assert.doesNotMatch(parse(buildCsp(env))['script-src'].join(' '), /unsafe|\*|https:( |$)|data:/);
});

test('встроенный скрипт разрешается по хешу, данные и внешние файлы хеша не требуют', () => {
  const code = 'window.a = 1 < 2;';
  const html = `<script>${code}</script><script type="module">b()</script><script src="/a.js"></script><script type="application/ld+json">{"a":1}</script>`;
  const hash = (s: string) => `'sha256-${createHash('sha256').update(s).digest('base64')}'`;
  assert.deepEqual(inlineHashes(html), [hash(code), hash('b()')]);
  assert.ok(parse(buildCsp(DB, html))['script-src'].includes(hash(code)));
});

test('в странице политика стоит раньше всех ссылок и скриптов, кавычки не рвут атрибут', () => {
  const html = withSecurityMeta(fs.readFileSync(path.resolve(import.meta.dirname, '../../index.html'), 'utf8'), DB);
  const at = html.indexOf('http-equiv="Content-Security-Policy"');
  assert.ok(at > 0 && at < html.indexOf('<link') && at < html.indexOf('<script'));
  assert.equal(/Content-Security-Policy" content="([^"]*)" \/>/.exec(html)?.[1], buildCsp(DB, html));
  assert.match(html, /<meta name="referrer" content="strict-origin-when-cross-origin" \/>/);
  assert.throws(() => withSecurityMeta('<html></html>', DB), /charset/);
});
