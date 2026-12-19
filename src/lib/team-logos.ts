/*
 * Локальный реестр эмблем команд.
 *
 * Файлы лежат в src/assets/team-logos/ и попадают в сборку автоматически (Vite хеширует их,
 * копирует в /docs/assets и отдаёт с того же домена — без хотлинка, токенов CDN и CORS).
 * Имя файла = ключ команды: тег (navi.svg, faze.png) или слаг названия (natus-vincere.webp).
 * Порядок поиска эмблемы: logo_url из базы (задаётся в админке) → локальный файл → щит с тегом.
 */

const files = import.meta.glob('../assets/team-logos/*.{svg,png,webp,avif,jpg,jpeg}', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;

const REGISTRY = new Map<string, string>();
for (const [path, url] of Object.entries(files)) {
  const key = path.split('/').pop()!.replace(/\.[a-z0-9]+$/i, '').toLowerCase();
  REGISTRY.set(key, url);
}

/** Слаг названия: «Team Spirit» → team-spirit, «Virtus.pro» → virtus-pro */
export function teamSlug(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Синонимы, под которыми команды обычно сохраняют файлы эмблем */
const ALIASES: Record<string, string[]> = {
  navi: ['natus-vincere'],
  ts: ['spirit', 'team-spirit'],
  vit: ['vitality', 'team-vitality'],
  faze: ['faze-clan'],
  g2: ['g2-esports'],
  mglz: ['the-mongolz', 'mongolz'],
  tl: ['liquid', 'team-liquid'],
  fur: ['furia'],
  vp: ['virtus-pro'],
  nip: ['ninjas-in-pyjamas'],
  bb: ['betboom', 'betboom-team'],
  imp: ['imperial', 'imperial-esports'],
  pain: ['pain-gaming'],
  col: ['complexity'],
  her: ['heroic'],
  ast: ['astralis'],
  aur: ['aurora'],
  flc: ['falcons', 'team-falcons'],
  gl: ['gamerlegion'],
  ef: ['eternal-fire'],
  lvg: ['lynn-vision'],
  tyl: ['tyloo'],
  wc: ['wildcard'],
  fly: ['flyquest'],
  fut: ['fut-esports'],
  nem: ['nemiga', 'nemiga-gaming'],
  bbl: ['bbl-esports'],
  bca: ['betclic', 'betclic-apogee', 'apogee'],
};

export function localLogo(team: { tag: string; name: string }): string | null {
  const tag = team.tag.toLowerCase();
  const keys = [tag, teamSlug(team.name), ...(ALIASES[tag] ?? [])];
  for (const k of keys) {
    const url = REGISTRY.get(k);
    if (url) return url;
  }
  return null;
}

/** Сколько эмблем лежит в проекте — для админки */
export const localLogoCount = REGISTRY.size;
