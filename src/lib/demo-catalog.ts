/** Витрина демо-турниров — общая для демо-API и пререндера SEO-страниц (без зависимостей от браузера) */
import type { TournamentFormat } from './types';

export const DAY_MS = 86_400_000;

export interface DemoTournamentInfo {
  slug: string;
  name: string;
  location: string;
  format: TournamentFormat;
  size: 4 | 8 | 16;
  /** старт относительно момента создания демо-базы, мс */
  startsIn: number;
  base: number;
  vip?: boolean;
}

export const DEMO_TOURNAMENTS: DemoTournamentInfo[] = [
  { slug: 'autumn-major-2026', name: 'Autumn Major 2026', startsIn: -11 * DAY_MS, base: 1000000, location: 'LAN · Арена', format: 'major', size: 8 },
  { slug: 'winter-clash-2026', name: 'Winter Clash 2026', startsIn: 3 * DAY_MS + 5 * 3_600_000, base: 500000, location: 'LAN · Арена', format: 'major', size: 8 },
  { slug: 'spring-league-2027', name: 'Spring League 2027', startsIn: 9 * DAY_MS, base: 200000, location: 'Online · Лига', format: 'groups_playoffs', size: 8 },
  { slug: 'community-cup-16', name: 'Community Cup', startsIn: 5 * DAY_MS, base: 100000, location: 'Online · Кубок', format: 'single_elim', size: 16 },
  { slug: 'legends-invitational', name: 'Legends Invitational', startsIn: 21 * DAY_MS, base: 1500000, vip: true, location: 'VIP · Закрытый', format: 'major', size: 8 },
];

export const demoInfo = (slug: string) => {
  const t = DEMO_TOURNAMENTS.find((x) => x.slug === slug);
  if (!t) throw new Error(`demo tournament ${slug}`);
  return t;
};
