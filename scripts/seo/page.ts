/**
 * HTML одной страницы из шаблона сборки. Названия турниров приходят из базы, поэтому любой текст экранируется,
 * а подстановка идёт через функции: в строке замены «$&» и «$'» — команды, и название с «$» ломало бы разметку.
 */
import { esc, headTags, renderHead, type PageMeta } from '../../src/seo/meta';
import { HREFLANG, LANG_SLUG } from '../../src/seo/config';
import { t as tt, withLang, type Lang } from '../../src/i18n';
import { SECTIONS } from '../../src/lib/constants';

/** <noscript>: заголовок, описание и ссылки на разделы — для клиентов без JS */
function noscript(meta: PageMeta, lang: Lang, h1: string, site: string): string {
  const root = `${new URL(site + '/').pathname}${LANG_SLUG[lang]}/`; // '/ru/' или '/pickemcs2/ru/'
  const links = withLang(lang, () => [
    ...SECTIONS.map((s) => [s.path === 'tournaments' ? '' : `${s.path}/`, s.label]),
    ['blog/', tt('Блог')],
    ['privacy/', tt('Политика конфиденциальности')],
    ['terms/', tt('Условия использования')],
  ]);
  const list = links.map(([p, label]) => `<li><a href="${esc(root + p)}">${esc(label)}</a></li>`).join('');
  return `<noscript><main style="max-width:720px;margin:40px auto;padding:0 16px;color:#e6eaf2;font:16px/1.5 system-ui,sans-serif"><h1>${esc(h1)}</h1><p>${esc(meta.description)}</p><ul>${list}</ul></main></noscript>`;
}

export function pageHtml(template: string, meta: PageMeta, lang: Lang, h1: string, site: string): string {
  // шаблон уже несёт политику безопасности (vite.config.ts); без неё страницу не публикуем
  if (!template.includes('http-equiv="Content-Security-Policy"')) throw new Error('В собранном index.html нет политики безопасности (CSP)');
  const head = renderHead(meta, headTags(meta, lang, site));
  return template
    .replace(/<html[^>]*>/, () => `<html lang="${HREFLANG[lang]}" dir="ltr">`)
    .replace(/\s*<title>[\s\S]*?<\/title>/, '')
    .replace(/\s*<meta name="description"[^>]*>/, '')
    .replace('</head>', () => `    ${head}\n  </head>`)
    .replace('<div id="root"></div>', () => `<div id="root"></div>\n    ${noscript(meta, lang, h1, site)}`);
}
