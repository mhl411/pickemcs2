/**
 * Политика безопасности страниц (CSP). GitHub Pages не отдаёт свои заголовки, поэтому политика — <meta> в каждом HTML.
 * Собирается из тех же переменных, что и сайт: разрешены только наша база, шрифты и (если заданы ключи) счётчики Google.
 * В <meta> не действуют frame-ancestors, sandbox и report-uri: запретить встраивание сайта в чужой фрейм так нельзя.
 */
import { createHash } from 'node:crypto';

type Env = Record<string, unknown>;

/** Встроенные скрипты сборки: каждый разрешён по хешу своего текста. Блоки данных (JSON-LD) не выполняются, хеш им не нужен */
export function inlineHashes(html: string): string[] {
  return [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter(([, attrs]) => !/\bsrc\s*=/i.test(attrs) && !/\btype\s*=\s*["']?application\/(ld\+)?json/i.test(attrs))
    .map(([, , code]) => `'sha256-${createHash('sha256').update(code).digest('base64')}'`);
}

export function buildCsp(env: Env, html = ''): string {
  // без адреса или ключа сайт работает в демо-режиме и никуда не обращается (как в src/lib/api.ts)
  const db = env.VITE_SUPABASE_URL && env.VITE_SUPABASE_ANON_KEY ? new URL(String(env.VITE_SUPABASE_URL)) : null;
  const ads = !!env.VITE_GADS_ID;
  const google = !!env.VITE_GA_ID || ads;
  const policy: Record<string, (string | false)[]> = {
    'default-src': ["'self'"],
    // путь /gtag/ — чтобы нельзя было подключить чужой контейнер Tag Manager (gtm.js) с произвольным кодом
    'script-src': ["'self'", ...inlineHashes(html), google && 'https://www.googletagmanager.com/gtag/', ads && 'https://www.googleadservices.com', ads && 'https://googleads.g.doubleclick.net'],
    'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
    // тег <style> на странице не нужен никому, кроме вставленного чужого кода; атрибуты style остаются разрешены строкой выше
    'style-src-elem': ["'self'", 'https://fonts.googleapis.com'],
    'font-src': ["'self'", 'https://fonts.gstatic.com'],
    // эмблемы команд бывают по любой https-ссылке; http — только своя локальная база
    'img-src': ["'self'", 'data:', 'https:', db?.protocol === 'http:' && db.origin],
    'connect-src': [
      "'self'",
      ...(db ? [db.origin, db.origin.replace(/^http/, 'ws')] : []),
      ...(google ? ['https://*.google-analytics.com', 'https://*.analytics.google.com', 'https://www.googletagmanager.com', 'https://*.g.doubleclick.net', 'https://www.google.com'] : []),
      ...(ads ? ['https://google.com', 'https://www.googleadservices.com', 'https://pagead2.googlesyndication.com'] : []),
    ],
    'frame-src': ads ? ['https://www.googletagmanager.com', 'https://td.doubleclick.net'] : ["'none'"],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
  };
  return Object.entries(policy).map(([k, v]) => `${k} ${v.filter(Boolean).join(' ')}`).join('; ');
}

/** Политика ставится сразу после кодировки: она действует только на то, что идёт ниже */
export function withSecurityMeta(html: string, env: Env): string {
  const tags = `<meta http-equiv="Content-Security-Policy" content="${buildCsp(env, html)}" />\n    <meta name="referrer" content="strict-origin-when-cross-origin" />`;
  const out = html.replace(/<meta charset=[^>]*>/i, (m) => `${m}\n    ${tags}`);
  if (out === html) throw new Error('index.html: нет <meta charset>, некуда поставить политику безопасности');
  return out;
}
