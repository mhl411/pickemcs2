/* Готовые страницы: враждебные названия не ломают разметку, описания не обещают лишнего, тексты есть на всех языках. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildMeta, esc, escJson, faqItems, headTags, renderHead, type TournamentSeo } from '../../src/seo/meta';
import { ALL_LANGS } from '../../src/seo/config';
import { POSTS } from '../../src/blog/posts';
import { setLangSilently } from '../../src/i18n';
import { withSecurityMeta } from '../../scripts/seo/csp';
import { pageHtml } from '../../scripts/seo/page';
import type { LegalContent } from '../../src/legal/types';
import ru from '../../src/legal/ru';
import en from '../../src/legal/en';
import pl from '../../src/legal/pl';
import pt from '../../src/legal/pt-BR';
import zh from '../../src/legal/zh-CN';

setLangSilently('ru');
const SITE = 'https://site.test';
const template = withSecurityMeta(fs.readFileSync(path.resolve(import.meta.dirname, '../../index.html'), 'utf8'), {});
const cup = (over: Partial<TournamentSeo> = {}): TournamentSeo => ({ slug: 'x-cup', name: 'X Cup', location: 'Бухарест · LAN', format: 'swiss_playoffs', playoff_size: 8, starts_at: '2027-01-17T08:00:00Z', ends_at: '2027-01-24T18:00:00Z', status: 'upcoming', is_vip: false, ...over });
const build = (t: TournamentSeo) => { const meta = buildMeta({ kind: 'tournament', t }, 'ru', SITE); return { meta, html: pageHtml(template, meta, 'ru', t.name, SITE) }; };
const event = (t: TournamentSeo) => (buildMeta({ kind: 'tournament', t }, 'ru', SITE).jsonLd!['@graph'] as Record<string, unknown>[]).find((x) => x['@type'] === 'SportsEvent')!;
const count = (s: string, re: RegExp) => [...s.matchAll(re)].length;

const HOSTILE = [
  '</script><script>alert(1)</script>',
  '"><img src=x onerror=alert(1)>',
  "' onload='alert(1)",
  '</title></head><body onload=alert(1)>',
  '</noscript><svg onload=alert(1)>',
  "$& $' $` $$ $1 $<n>",
  '<!-- & &lt; &#60;script&#62; \u2028\u2029',
  '{name}{loc}</SCRIPT >',
];

test('враждебное название турнира остаётся текстом', () => {
  const clean = build(cup()).html;
  for (const name of HOSTILE) {
    const { meta, html } = build(cup({ name, location: name }));
    // теги и обработчики — ровно те же, что у обычного турнира
    for (const re of [/<script\b/gi, /<\/script/gi, /<img\b/gi, /<svg\b/gi, /<body\b/gi, /<noscript\b/gi, /<\/noscript/gi, /<title\b/gi, /<!--/g, /<meta\b/gi]) assert.equal(count(html, re), count(clean, re), `${name}: ${re}`);
    for (const [tag] of html.matchAll(/<[a-z][^>]*>/gi)) assert.doesNotMatch(tag.replace(/"[^"]*"/g, '""'), /\son\w+\s*=/i, tag);
    assert.ok(html.endsWith(clean.slice(clean.lastIndexOf('</noscript>'))), 'хвост страницы на месте');
    assert.ok(html.includes(`<h1>${esc(name)}</h1>`));
    const json = /<script type="application\/ld\+json" data-seo>([\s\S]*?)<\/script>/.exec(html)![1];
    assert.doesNotMatch(json, /[<>&\u2028\u2029]/);
    assert.deepEqual(JSON.parse(json), JSON.parse(JSON.stringify(meta.jsonLd)), 'в разметке для поиска — тот же текст');
  }
});

test('esc и escJson', () => {
  assert.equal(esc(`<a b="c" d='e'>&amp;`), '&lt;a b=&quot;c&quot; d=&#39;e&#39;&gt;&amp;amp;');
  assert.equal(escJson('"</script>&\u2028"'), '"\\u003c/script\\u003e\\u0026\\u2028"');
});

test('страница без политики безопасности не собирается', () => {
  const meta = buildMeta({ kind: 'home' }, 'ru', SITE);
  assert.throws(() => pageHtml('<html><head></head></html>', meta, 'ru', 'x', SITE), /CSP/);
});

test('описание турнира: без счёта команд, «можно менять» — только пока приём открыт', () => {
  for (const teams of [undefined, [], ['A', 'B']]) assert.doesNotMatch(build(cup({ teams })).meta.description, /\d+ команд/);
  for (const status of ['upcoming', 'open']) assert.match(build(cup({ status })).meta.description, /Сетку можно менять/);
  for (const status of ['live', 'locked', 'finished', 'settled']) assert.doesNotMatch(build(cup({ status })).meta.description, /можно менять/);
});

test('разметка события: мы не организатор, у площадки есть адрес, очный турнир — очный', () => {
  const e = event(cup());
  assert.equal(e.organizer, undefined);
  assert.deepEqual(e.location, { '@type': 'Place', name: 'Бухарест', address: 'Бухарест' });
  assert.match(String(e.eventAttendanceMode), /OfflineEventAttendanceMode$/);
  assert.match(String(event(cup({ location: 'Online' })).eventAttendanceMode), /OnlineEventAttendanceMode$/);
  assert.deepEqual(event(cup({ location: null })).location, { '@type': 'Place', name: 'X Cup' });
  assert.equal(event(cup({ teams: ['A', 'B'] })).competitor instanceof Array, true);
});

test('служебные страницы закрыты от поиска, обычные — с canonical и всеми языками', () => {
  const head = (kind: 'home' | 'account' | 'admin' | 'login') => { const m = buildMeta({ kind }, 'ru', SITE); return renderHead(m, headTags(m, 'ru', SITE)); };
  for (const kind of ['account', 'admin', 'login'] as const) { assert.match(head(kind), /content="noindex, follow"/); assert.doesNotMatch(head(kind), /canonical/); }
  assert.equal(count(head('home'), /hreflang=/g), ALL_LANGS.length + 1);
});

test('в текстах для поиска нет цены и процентов: их меняют в админке', () => {
  const kinds = ['home', 'season', 'cup', 'club', 'payment', 'payouts', 'guide', 'blog', 'terms'] as const;
  const texts = [...kinds.flatMap((kind) => { const m = buildMeta({ kind }, 'ru', SITE); return [m.title, m.description]; }), ...faqItems().map((x) => x.a)];
  for (const s of texts) assert.doesNotMatch(s, /\d%|19[.,]99|розыгрыш|разыгрыв|VIP/);
});

test('правовые тексты: на всех языках одни и те же пункты', () => {
  const shape = (c: LegalContent) => [c.privacy, c.terms].map((d) => d.sections.map((s) => [s.p?.length ?? 0, s.list?.length ?? 0, (JSON.stringify(s).match(/\{\w+\}/g) ?? []).sort().join()]));
  for (const c of [en, pl, pt, zh]) assert.deepEqual(shape(c), shape(ru));
  for (const c of [ru, en, pl, pt, zh]) {
    const text = JSON.stringify(c);
    for (const must of ['180', 'Resend', 'Google Fonts', 'GitHub Pages', 'Supabase']) assert.ok(text.includes(must), must);
    assert.doesNotMatch(text, /19[.,]99|90%|\{(?!entity|support|site)\w+\}/);
    assert.doesNotMatch(text, /разыгрыва|\bdrawn every|losowany|sorteada/);
  }
});

test('статьи: шесть мест 3-1/3-2, на всех языках одинаковый набор блоков', () => {
  for (const p of POSTS) {
    for (const l of ALL_LANGS) assert.deepEqual(p.i18n[l].body.map((b) => [b.t, b.t === 'ul' ? b.items.length : 0]), p.i18n.ru.body.map((b) => [b.t, b.t === 'ul' ? b.items.length : 0]), `${p.slug} ${l}`);
    assert.ok(p.modified >= p.published);
    assert.doesNotMatch(JSON.stringify(p), /Семь мест|Seven places|Sete vagas|七个位置|Siedem miejsc|разыгрыва|gives away|sorteia|rozlosowuje|VIP|\b4\+/);
  }
});
