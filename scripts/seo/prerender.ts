/**
 * Статический SEO-пререндер поверх собранного SPA (docs/index.html):
 *  - docs/{язык}/{путь}/index.html для каждой страницы и языка: свой <title>, description, canonical,
 *    hreflang (+ x-default), Open Graph / Twitter, JSON-LD, <html lang> и <noscript>-версия;
 *  - docs/index.html (корень → канон английской версии), docs/404.html (честный 404 на хостинге);
 *  - docs/sitemap.xml с xhtml:link hreflang, docs/robots.txt.
 * Турниры: из Supabase (VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY), иначе — демо-витрина.
 * Запуск: SITE_URL=https://example.com npx tsx scripts/seo/prerender.ts (вызывается из build-docs.mjs)
 */
import fs from 'node:fs';
import path from 'node:path';
import { buildMeta, headTags, renderHead, type PageMeta, type SeoRoute, type TournamentSeo } from '../../src/seo/meta';
import { ALL_LANGS, DEFAULT_LANG, HREFLANG, LANG_SLUG } from '../../src/seo/config';
import { DEMO_TOURNAMENTS } from '../../src/lib/demo-catalog';
import { registerDict, t as tt, withLang, type Lang } from '../../src/i18n';
import { SECTIONS } from '../../src/lib/constants';
import { POSTS } from '../../src/blog/posts';

const OUT = process.env.OUT_DIR || 'docs';
// словари — с диска (в браузере они грузятся отдельными чанками)
for (const l of ['en', 'pt-BR', 'zh-CN', 'pl'] as const) registerDict(l, JSON.parse(fs.readFileSync(`src/i18n/locales/${l}.json`, 'utf8')));
const SITE = (process.env.SITE_URL || '').replace(/\/+$/, '');
if (!SITE) throw new Error('SITE_URL is required');
const BASE = new URL(SITE + '/').pathname; // '/' или '/pickemcs2/'
const today = new Date().toISOString().slice(0, 10);
const template = fs.readFileSync(path.join(OUT, 'index.html'), 'utf8');

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

async function loadTournaments(): Promise<TournamentSeo[]> {
  const url = process.env.VITE_SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_ANON_KEY;
  if (url && key) {
    // Реальная база: демо-турниры не подставляем никогда. Если база недоступна при сборке —
    // страницы турниров не пререндерятся (SPA отрисует их сама), sitemap без турниров.
    try {
      const res = await fetch(
        `${url.replace(/\/+$/, '')}/rest/v1/tournaments?select=slug,name,location,format,playoff_size,starts_at,ends_at,status,is_vip,settled_at&status=neq.draft&order=starts_at.desc`,
        { headers: { apikey: key, Authorization: `Bearer ${key}` } },
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const rows = (await res.json()) as (TournamentSeo & { settled_at: string | null })[];
      console.log(`prerender: ${rows.length} tournaments from Supabase`);
      return rows.map((r) => ({ ...r, status: r.settled_at ? 'settled' : r.status }));
    } catch (e) {
      console.warn(`prerender: Supabase недоступен при сборке (${(e as Error).message}) — турниры не пререндерятся`);
      return [];
    }
  }
  const now = Date.now();
  console.log(`prerender: ${DEMO_TOURNAMENTS.length} demo tournaments (no Supabase env)`);
  return DEMO_TOURNAMENTS.map((d) => {
    const start = now + d.startsIn;
    return {
      slug: d.slug, name: d.name, location: d.location, format: d.format, playoff_size: d.size, is_vip: !!d.vip,
      starts_at: new Date(start).toISOString(), ends_at: new Date(start + 12 * 86_400_000).toISOString(),
      status: d.startsIn < 0 ? 'settled' : 'upcoming',
    };
  });
}

/** <noscript>: заголовок, описание и ссылки на разделы — для клиентов без JS */
function noscript(meta: PageMeta, lang: Lang, h1: string): string {
  const links = withLang(lang, () =>
    SECTIONS.map((s) => {
      const p = s.path === 'tournaments' ? '' : `${s.path}/`;
      return `<li><a href="${BASE}${LANG_SLUG[lang]}/${p}">${esc(s.label)}</a></li>`;
    })
      .concat(
        [
          ['blog/', tt('Блог')],
          ['privacy/', tt('Политика конфиденциальности')],
          ['terms/', tt('Условия использования')],
        ].map(([p, label]) => `<li><a href="${BASE}${LANG_SLUG[lang]}/${p}">${esc(label)}</a></li>`),
      )
      .join(''),
  );
  return `<noscript><main style="max-width:720px;margin:40px auto;padding:0 16px;color:#e6eaf2;font:16px/1.5 system-ui,sans-serif"><h1>${esc(h1)}</h1><p>${esc(meta.description)}</p><ul>${links}</ul></main></noscript>`;
}

function page(meta: PageMeta, lang: Lang, h1: string): string {
  const head = renderHead(meta, headTags(meta, lang, SITE));
  let html = template
    .replace(/<html[^>]*>/, `<html lang="${HREFLANG[lang]}" dir="ltr">`)
    .replace(/\s*<title>[\s\S]*?<\/title>/, '')
    .replace(/\s*<meta name="description"[^>]*>/, '')
    .replace('</head>', `    ${head}\n  </head>`)
    .replace('<div id="root"></div>', `<div id="root"></div>\n    ${noscript(meta, lang, h1)}`);
  if (!/<title>/.test(html)) throw new Error('title missing');
  return html;
}

function write(rel: string, html: string) {
  const file = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, html);
}

type Entry = { route: SeoRoute | ((l: Lang) => SeoRoute); h1: (l: Lang) => string };

async function main() {
  const tournaments = await loadTournaments();
  const sections: Entry[] = [
    { route: { kind: 'home' }, h1: () => tt("Турниры Counter-Strike 2 · Pick'Em") },
    { route: { kind: 'tournaments' }, h1: () => tt("Турниры Counter-Strike 2 · Pick'Em") },
    { route: { kind: 'season' }, h1: () => tt('Сезонный рейтинг') },
    { route: { kind: 'cup' }, h1: () => tt('Кубок $10 000') },
    { route: { kind: 'club' }, h1: () => tt('Клубная подписка') },
    { route: { kind: 'payment' }, h1: () => tt('Оплата подписки') },
    { route: { kind: 'payouts' }, h1: () => tt('Выплаты и заявки') },
    { route: { kind: 'guide' }, h1: () => tt('Как играть') },
    { route: { kind: 'account' }, h1: () => tt('Аккаунт игрока') },
    { route: { kind: 'login' }, h1: () => tt('Вход в клуб') },
    { route: { kind: 'support' }, h1: () => tt('Поддержка') },
    ...tournaments.map((t): Entry => ({ route: { kind: 'tournament', t }, h1: () => t.name })),
    { route: { kind: 'blog' }, h1: () => tt("Блог CS2 Pick'Em: гайды и разборы") },
    ...POSTS.map(
      (p): Entry => ({
        route: (l) => ({ kind: 'post', post: { slug: p.slug, title: p.i18n[l].title, description: p.i18n[l].description, published: p.published, modified: p.modified, tag: p.i18n[l].tag } }),
        h1: (l) => p.i18n[l].title,
      }),
    ),
    { route: { kind: 'privacy' }, h1: () => tt('Политика конфиденциальности') },
    { route: { kind: 'terms' }, h1: () => tt('Условия использования') },
  ];
  // админка: оболочки (noindex), чтобы прямые ссылки отдавали 200, а не 404
  const adminPaths = ['admin/', 'admin/tournaments/', 'admin/tournaments/teams/', 'admin/season/', 'admin/cup/', 'admin/club/', 'admin/payouts/', 'admin/guide/'];

  const sitemap: { loc: (l: Lang) => string; path: string; lastmod: string }[] = [];
  let pages = 0;
  for (const lang of ALL_LANGS) {
    for (const e of sections) {
      const meta = buildMeta(typeof e.route === 'function' ? e.route(lang) : e.route, lang, SITE);
      write(`${LANG_SLUG[lang]}/${meta.path}index.html`, page(meta, lang, withLang(lang, () => e.h1(lang))));
      pages++;
      if (lang === ALL_LANGS[0] && !meta.noindex && meta.path === meta.canonicalPath) {
        sitemap.push({ path: meta.canonicalPath, loc: (l) => `${SITE}/${LANG_SLUG[l]}/${meta.canonicalPath}`, lastmod: today });
      }
    }
    const adminMeta = buildMeta({ kind: 'admin' }, lang, SITE);
    for (const p of adminPaths) write(`${LANG_SLUG[lang]}/${p}index.html`, page({ ...adminMeta, path: p }, lang, withLang(lang, () => tt('Админ'))));
  }

  // корень: английская главная (x-default), канон → /en/; клиент сам перейдёт на язык посетителя
  const rootMeta = buildMeta({ kind: 'home' }, DEFAULT_LANG, SITE);
  write('index.html', page(rootMeta, DEFAULT_LANG, withLang(DEFAULT_LANG, () => tt("Турниры Counter-Strike 2 · Pick'Em"))));
  // 404: хостинг отдаёт этот файл со статусом 404 для любых несуществующих адресов
  write('404.html', page(buildMeta({ kind: 'notfound' }, DEFAULT_LANG, SITE), DEFAULT_LANG, 'Page not found'));

  const urls = sitemap
    .map((u) => {
      const alts = ALL_LANGS.map((l) => `    <xhtml:link rel="alternate" hreflang="${HREFLANG[l]}" href="${u.loc(l)}"/>`)
        .concat(`    <xhtml:link rel="alternate" hreflang="x-default" href="${u.loc(DEFAULT_LANG)}"/>`)
        .join('\n');
      return ALL_LANGS.map((l) => `  <url>\n    <loc>${u.loc(l)}</loc>\n    <lastmod>${u.lastmod}</lastmod>\n${alts}\n  </url>`).join('\n');
    })
    .join('\n');
  write(
    'sitemap.xml',
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls}\n</urlset>\n`,
  );
  write(
    'robots.txt',
    [
      'User-agent: *',
      `Allow: ${BASE}`,
      `Disallow: ${BASE}api/`,
      `Disallow: ${BASE}admin`,
      `Disallow: ${BASE}*/admin`,
      `Disallow: ${BASE}*/account`,
      `Disallow: ${BASE}*/login`,
      '',
      `Sitemap: ${SITE}/sitemap.xml`,
      '',
    ].join('\n'),
  );
  const host = new URL(SITE).hostname;
  if (!host.endsWith('github.io') && BASE === '/') write('CNAME', host + '\n');
  console.log(`prerender: ${pages} pages, ${sitemap.length * ALL_LANGS.length} sitemap URLs → ${OUT}/ (site ${SITE})`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
