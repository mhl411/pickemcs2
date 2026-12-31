/**
 * Мета-данные страниц: <title>, description, canonical, hreflang, Open Graph / Twitter и JSON-LD.
 * Один источник и для браузера (useSeo), и для пререндера статических HTML (scripts/seo/prerender.ts).
 * Тексты — через словари i18n (ключ — русский текст), поэтому каждая языковая версия уникальна.
 */
import { t as tt, withLang, type Lang } from '../i18n';
import { ALL_LANGS, BRAND, DEFAULT_LANG, HREFLANG, LANG_SLUG, OG_LOCALE } from './config';

export interface TournamentSeo {
  slug: string;
  name: string;
  location: string | null;
  format: 'major' | 'swiss_playoffs' | 'groups_playoffs' | 'single_elim' | string;
  playoff_size: number;
  starts_at: string;
  ends_at: string;
  status: 'draft' | 'upcoming' | 'open' | 'live' | 'locked' | 'finished' | 'settled' | string;
  is_vip: boolean;
  teams?: string[];
}

export interface PostSeo {
  slug: string;
  title: string;
  description: string;
  published: string;
  modified: string;
  tag: string;
}

export type SeoRoute =
  | { kind: 'home' | 'tournaments' | 'season' | 'cup' | 'club' | 'payment' | 'support' | 'payouts' | 'guide' | 'account' | 'login' | 'notfound' | 'admin' | 'blog' | 'privacy' | 'terms' }
  | { kind: 'tournament'; t: TournamentSeo }
  | { kind: 'post'; post: PostSeo };

export interface PageMeta {
  title: string;
  description: string;
  /** путь страницы внутри языка, с завершающим «/»: '', 'season/', 'tournaments/x/' */
  path: string;
  /** путь, на который указывает canonical (может отличаться: список турниров → главная) */
  canonicalPath: string;
  noindex: boolean;
  jsonLd: Record<string, unknown> | null;
}

export interface HeadTag {
  tag: 'meta' | 'link' | 'script';
  attrs: Record<string, string>;
  json?: string;
}

const clip = (s: string, n: number) => (s.length <= n ? s : s.slice(0, n - 1).replace(/[\s,.;:—-]+\S*$/, '') + '…');

/** Вопросы и ответы о механике — показываются в «Как играть» и размечаются как FAQPage */
export function faqItems(): { q: string; a: string }[] {
  return [
    {
      q: tt("Что такое CS2 Pick'Em Club?"),
      a: tt("Платформа Pick'Em по турнирам Counter-Strike 2: вы угадываете, кто пройдёт этапы и выиграет плей-офф, получаете очки в сезонный рейтинг и призы за точность. Ставок с коэффициентами нет."),
    },
    {
      q: tt("Как собрать прогноз Pick'Em?"),
      a: tt('Откройте этап турнира и разложите команды по слотам 3-0 (без поражений), 3-1/3-2 (выход дальше) и 0-3 (без побед). В плей-офф выберите победителя каждой пары до чемпиона и нажмите «Зафиксировать».'),
    },
    {
      q: tt('Когда закрываются прогнозы?'),
      a: tt('У каждого этапа свой дедлайн (lock): до него сетку можно менять, после — она замораживается. Исключение — «Страховка пика» на тарифе Pro. Следующий этап открывается, когда известны его участники.'),
    },
    {
      q: tt('Как считаются очки и ошибки?'),
      a: tt('Ошибка — неверная или пустая команда в слоте; ошибки всех этапов турнира суммируются. Призовой фонд турнира делится по ступеням 0–4 ошибок: чем меньше ошибок, тем больше доля ступени, а внутри ступени её делят поровну. За ровно 5 ошибок при полностью заполненной сетке — бонусные очки сезона.'),
    },
    {
      q: tt('Кто играет на призы?'),
      a: tt('Игроки, у которых Клубная подписка активна на первый дедлайн турнира. Стаж подписки даёт бонус к очкам сезона и «Защиту от 1 ошибки»; отмена подписки сбрасывает стаж сразу.'),
    },
    {
      q: tt('Что такое Кубок $10 000?'),
      a: tt('Квартальный фонд: раз в 3 месяца $10 000 делят по долям игроки с подпиской, у которых в этом квартале есть турнир с 0 или 1 ошибкой. Подписка должна быть активна на первый дедлайн этого турнира и в последний день квартала.'),
    },
  ];
}

function formatLabel(t: TournamentSeo): string {
  if (t.format === 'major') return tt('формат Major: 3 этапа + плей-офф');
  if (t.format === 'swiss_playoffs') return tt('швейцарская система + плей-офф');
  if (t.format === 'groups_playoffs') return tt('группы + плей-офф');
  return tt('плей-офф на {n} команд', { n: t.playoff_size });
}

function statusLabel(t: TournamentSeo): string {
  if (t.status === 'settled' || t.status === 'finished') return tt('Итоги подведены');
  if (t.status === 'live' || t.status === 'locked') return tt('Идут матчи');
  if (t.status === 'open') return tt('Прогнозы открыты');
  return tt('Скоро старт');
}

function sectionMeta(kind: Exclude<SeoRoute['kind'], 'tournament' | 'post'>): Omit<PageMeta, 'jsonLd'> & { crumb: string | null } {
  switch (kind) {
    case 'home':
    case 'tournaments':
      return {
        title: tt("CS2 Pick'Em — турниры Counter-Strike 2 и прогнозы"),
        description: tt("Pick'Em по турнирам Counter-Strike 2: собирайте сетки 3-0, 3-1/3-2 и 0-3, следите за плей-офф, сезонным рейтингом и призами — с телефона и ПК."),
        path: kind === 'home' ? '' : 'tournaments/',
        canonicalPath: '',
        noindex: false,
        crumb: null,
      };
    case 'season':
      return {
        title: tt("Сезонный рейтинг CS2 Pick'Em — таблица прогнозистов"),
        description: tt("Таблица сезона CS2 Pick'Em: очки за все турниры Counter-Strike 2, бонус за стаж подписки и призы для лучших. Место обновляется после каждого турнира."),
        path: 'season/', canonicalPath: 'season/', noindex: false, crumb: tt('Сезонный рейтинг'),
      };
    case 'cup':
      return {
        title: tt("Кубок $10 000 — квартальный фонд CS2 Pick'Em"),
        description: tt("Раз в 3 месяца $10 000 делят игроки с подпиской, закрывшие турнир Counter-Strike 2 с 0 или 1 ошибкой. Условия, таймер квартала и претенденты."),
        path: 'cup/', canonicalPath: 'cup/', noindex: false, crumb: tt('Кубок $10 000'),
      };
    case 'club':
      return {
        title: tt("Клубная подписка CS2 Pick'Em — призы и бонус за стаж"),
        description: tt('Major Club Pass: игра на призы в турнирах CS2, бонус к очкам сезона за стаж, «Защита от 1 ошибки» и вывод выигрыша.'),
        path: 'club/', canonicalPath: 'club/', noindex: false, crumb: tt('Клубная подписка'),
      };
    case 'payment':
      return {
        title: tt("Оплата подписки — CS2 Pick'Em Club"),
        description: tt('Способы оплаты Клубной подписки CS2 Pick\'Em: банковская карта, Apple Pay и Google Pay, криптовалюта USDT, BTC, ETH, TON, кошельки PayPal и Skrill, PIX, BLIK, Alipay и SEPA.'),
        path: 'payment/', canonicalPath: 'payment/', noindex: false, crumb: tt('Оплата'),
      };
    case 'payouts':
      return {
        title: tt("Выплаты и баланс — CS2 Pick'Em Club"),
        description: tt('Как начисляются призы за турниры Counter-Strike 2 и сезон, минимальная сумма вывода, проверка аккаунта и статусы заявок на выплату.'),
        path: 'payouts/', canonicalPath: 'payouts/', noindex: false, crumb: tt('Выплаты и заявки'),
      };
    case 'guide':
      return {
        title: tt("Как играть в CS2 Pick'Em — правила и очки"),
        description: tt("Правила Pick'Em по Counter-Strike 2: слоты 3-0, 3-1/3-2 и 0-3, дедлайны этапов, ошибки и призы, подписка, Кубок $10 000 и выплаты."),
        path: 'guide/', canonicalPath: 'guide/', noindex: false, crumb: tt('Как играть'),
      };
    case 'blog':
      return {
        title: tt("Блог CS2 Pick'Em — гайды и разборы турниров"),
        description: tt("Гайды и разборы по Pick'Em Counter-Strike 2: стратегия швейцарской системы, слоты 3-0 и 0-3 и правила Кубка $10 000."),
        path: 'blog/', canonicalPath: 'blog/', noindex: false, crumb: tt('Блог'),
      };
    case 'privacy':
      return {
        title: tt("Политика конфиденциальности — CS2 Pick'Em Club"),
        description: tt("Какие данные обрабатывает CS2 Pick'Em Club, cookie и Google Consent Mode v2, аналитика только с согласия и ваши права по GDPR."),
        path: 'privacy/', canonicalPath: 'privacy/', noindex: false, crumb: tt('Политика конфиденциальности'),
      };
    case 'terms':
      return {
        title: tt("Условия использования — CS2 Pick'Em Club"),
        description: tt("Правила участия в CS2 Pick'Em: дедлайны, подсчёт очков, подписка, призы и выплаты. Независимый проект, не связан с Valve."),
        path: 'terms/', canonicalPath: 'terms/', noindex: false, crumb: tt('Условия использования'),
      };
    case 'support':
      return { title: tt("Поддержка — CS2 Pick'Em Club"), description: tt("Техподдержка CS2 Pick'Em Club: напишите вопрос на сайте и получите ответ в переписке."), path: 'support/', canonicalPath: 'support/', noindex: true, crumb: null };
    case 'account':
      return { title: tt("Аккаунт игрока — CS2 Pick'Em Club"), description: tt("История прогнозов, выплат и подписки игрока CS2 Pick'Em Club."), path: 'account/', canonicalPath: 'account/', noindex: true, crumb: null };
    case 'login':
      return { title: tt("Вход — CS2 Pick'Em Club"), description: tt("Вход в CS2 Pick'Em Club по одноразовой ссылке на e-mail."), path: 'login/', canonicalPath: 'login/', noindex: true, crumb: null };
    case 'admin':
      return { title: tt("Админ-панель — CS2 Pick'Em Club"), description: tt("Служебный раздел CS2 Pick'Em Club."), path: 'admin/', canonicalPath: 'admin/', noindex: true, crumb: null };
    case 'notfound':
    default:
      return { title: tt("Страница не найдена — CS2 Pick'Em Club"), description: tt('Такой страницы нет или турнир удалён. Вернитесь к списку турниров Counter-Strike 2.'), path: '', canonicalPath: '', noindex: true, crumb: null };
  }
}

const abs = (site: string, lang: Lang, path: string) => `${site}/${LANG_SLUG[lang]}/${path}`;

/** Мета-данные страницы на языке lang. site — абсолютный адрес без «/» на конце */
export function buildMeta(route: SeoRoute, lang: Lang, site: string): PageMeta {
  return withLang(lang, () => {
    const org = { '@type': 'Organization', '@id': `${site}/#organization`, name: BRAND, url: `${site}/`, logo: `${site}/og/logo-512.png` };
    const homeDesc = sectionMeta('home').description;
    const website = {
      '@type': 'WebSite', '@id': `${site}/#website`, name: BRAND, url: abs(site, lang, ''), description: homeDesc,
      inLanguage: ALL_LANGS.map((l) => HREFLANG[l]), publisher: { '@id': org['@id'] },
    };
    const crumbs = (items: [string, string][]) => ({
      '@type': 'BreadcrumbList',
      itemListElement: items.map(([name, url], i) => ({ '@type': 'ListItem', position: i + 1, name, item: url })),
    });
    const graph: Record<string, unknown>[] = [org, website];

    if (route.kind === 'tournament') {
      const t = route.t;
      const loc = t.location ? tt(t.location) : null;
      const online = !!loc && /online|онлайн/i.test(t.location ?? '');
      const title = clip(tt("{name} — прогнозы CS2 Pick'Em", { name: t.name }), 60);
      // числа команд здесь нет: состав собирается по ходу турнира, а размер этапа меняется в админке
      const description = clip(
        [
          tt("{name}{loc}: Pick'Em по Counter-Strike 2 — {format}. {status}.", { name: t.name, loc: loc ? ` (${loc})` : '', format: formatLabel(t), status: statusLabel(t) }),
          ...(t.status === 'upcoming' || t.status === 'open' ? [tt('Сетку можно менять до дедлайна этапа.')] : []),
        ].join(' '),
        160,
      );
      // «Бухарест · LAN» — пометка для игроков, в адресе площадки она лишняя
      const place = loc?.split('·').map((x) => x.trim()).filter((x) => x && !/^lan$/i.test(x)).join(', ');
      const path = `tournaments/${t.slug}/`;
      graph.push(
        {
          '@type': 'SportsEvent',
          '@id': `${abs(site, lang, path)}#event`,
          name: t.name,
          url: abs(site, lang, path),
          description,
          sport: 'Counter-Strike 2',
          startDate: t.starts_at,
          endDate: t.ends_at,
          eventStatus: 'https://schema.org/EventScheduled',
          eventAttendanceMode: online ? 'https://schema.org/OnlineEventAttendanceMode' : 'https://schema.org/OfflineEventAttendanceMode',
          location: online ? { '@type': 'VirtualLocation', url: abs(site, lang, path) } : { '@type': 'Place', name: place || t.name, ...(place ? { address: place } : {}) },
          image: `${site}/og/og-1200x630.png`,
          inLanguage: HREFLANG[lang],
          ...(t.teams?.length ? { competitor: t.teams.map((name) => ({ '@type': 'SportsTeam', name, sport: 'Counter-Strike 2' })) } : {}),
        },
        crumbs([[BRAND, abs(site, lang, '')], [t.name, abs(site, lang, path)]]),
      );
      return { title, description, path, canonicalPath: path, noindex: false, jsonLd: { '@context': 'https://schema.org', '@graph': graph } };
    }

    if (route.kind === 'post') {
      const p = route.post;
      const path = `blog/${p.slug}/`;
      const title = clip(p.title, 60);
      const description = clip(p.description, 160);
      graph.push(
        {
          '@type': 'Article',
          '@id': `${abs(site, lang, path)}#article`,
          headline: p.title,
          description,
          articleSection: p.tag,
          datePublished: p.published,
          dateModified: p.modified,
          inLanguage: HREFLANG[lang],
          image: `${site}/og/og-1200x630.png`,
          author: { '@type': 'Organization', name: tt("Редакция CS2 Pick'Em Club"), url: `${site}/` },
          publisher: { '@id': org['@id'] },
          mainEntityOfPage: abs(site, lang, path),
          about: { '@type': 'VideoGame', name: 'Counter-Strike 2' },
        },
        crumbs([[BRAND, abs(site, lang, '')], [tt('Блог'), abs(site, lang, 'blog/')], [p.title, abs(site, lang, path)]]),
      );
      return { title, description, path, canonicalPath: path, noindex: false, jsonLd: { '@context': 'https://schema.org', '@graph': graph } };
    }

    const m = sectionMeta(route.kind);
    if (m.crumb) graph.push(crumbs([[BRAND, abs(site, lang, '')], [m.crumb, abs(site, lang, m.canonicalPath)]]));
    if (route.kind === 'guide') {
      graph.push({
        '@type': 'FAQPage',
        '@id': `${abs(site, lang, 'guide/')}#faq`,
        inLanguage: HREFLANG[lang],
        mainEntity: faqItems().map(({ q, a }) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })),
      });
    }
    const { crumb: _c, ...rest } = m;
    void _c;
    return { ...rest, jsonLd: m.noindex ? null : { '@context': 'https://schema.org', '@graph': graph } };
  });
}

/** Теги <head> для страницы: canonical + hreflang (все языки и x-default), robots, OG, Twitter, JSON-LD */
export function headTags(meta: PageMeta, lang: Lang, site: string): HeadTag[] {
  const tags: HeadTag[] = [
    { tag: 'meta', attrs: { name: 'description', content: meta.description } },
    { tag: 'meta', attrs: { name: 'robots', content: meta.noindex ? 'noindex, follow' : 'index, follow, max-image-preview:large' } },
  ];
  const url = abs(site, lang, meta.canonicalPath);
  if (!meta.noindex) {
    tags.push({ tag: 'link', attrs: { rel: 'canonical', href: url } });
    for (const l of ALL_LANGS) tags.push({ tag: 'link', attrs: { rel: 'alternate', hreflang: HREFLANG[l], href: abs(site, l, meta.canonicalPath) } });
    tags.push({ tag: 'link', attrs: { rel: 'alternate', hreflang: 'x-default', href: abs(site, DEFAULT_LANG, meta.canonicalPath) } });
  }
  const image = `${site}/og/og-1200x630.png`;
  tags.push(
    { tag: 'meta', attrs: { property: 'og:type', content: 'website' } },
    { tag: 'meta', attrs: { property: 'og:site_name', content: BRAND } },
    { tag: 'meta', attrs: { property: 'og:title', content: meta.title } },
    { tag: 'meta', attrs: { property: 'og:description', content: meta.description } },
    { tag: 'meta', attrs: { property: 'og:url', content: url } },
    { tag: 'meta', attrs: { property: 'og:locale', content: OG_LOCALE[lang] } },
    ...ALL_LANGS.filter((l) => l !== lang).map((l) => ({ tag: 'meta' as const, attrs: { property: 'og:locale:alternate', content: OG_LOCALE[l] } })),
    { tag: 'meta', attrs: { property: 'og:image', content: image } },
    { tag: 'meta', attrs: { property: 'og:image:width', content: '1200' } },
    { tag: 'meta', attrs: { property: 'og:image:height', content: '630' } },
    { tag: 'meta', attrs: { property: 'og:image:alt', content: withLang(lang, () => tt("CS2 Pick'Em Club — турниры Counter-Strike 2 и прогнозы")) } },
    { tag: 'meta', attrs: { name: 'twitter:card', content: 'summary_large_image' } },
    { tag: 'meta', attrs: { name: 'twitter:title', content: meta.title } },
    { tag: 'meta', attrs: { name: 'twitter:description', content: meta.description } },
    { tag: 'meta', attrs: { name: 'twitter:image', content: image } },
  );
  if (meta.jsonLd) tags.push({ tag: 'script', attrs: { type: 'application/ld+json' }, json: JSON.stringify(meta.jsonLd) });
  return tags;
}

/** Текст и значения атрибутов в HTML и XML */
export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** JSON внутри <script>: ни один знак не должен закрыть тег или оборвать строку, смысл JSON при этом не меняется */
export const escJson = (json: string) => json.replace(/[<>&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

/** HTML для пререндера */
export function renderHead(meta: PageMeta, tags: HeadTag[]): string {
  const lines = [`<title>${esc(meta.title)}</title>`];
  for (const t of tags) {
    const attrs = Object.entries({ ...t.attrs, 'data-seo': '' }).map(([k, v]) => (v === '' ? k : `${k}="${esc(v)}"`)).join(' ');
    if (t.tag === 'script') lines.push(`<script ${attrs}>${escJson(t.json ?? '')}</script>`);
    else lines.push(`<${t.tag} ${attrs} />`);
  }
  return lines.join('\n    ');
}

/** Браузер: заменить управляемые теги (data-seo) — без дублей с пререндером */
export function applyHead(meta: PageMeta, tags: HeadTag[]) {
  document.title = meta.title;
  const head = document.head;
  head.querySelectorAll('[data-seo]').forEach((n) => n.remove());
  head.querySelectorAll('meta[name="description"]').forEach((n) => n.remove());
  for (const t of tags) {
    const el = document.createElement(t.tag);
    for (const [k, v] of Object.entries(t.attrs)) el.setAttribute(k, v);
    el.setAttribute('data-seo', '');
    if (t.json) el.textContent = t.json;
    head.appendChild(el);
  }
}

export const LANG_PATHS = ALL_LANGS.map((l) => LANG_SLUG[l]);
