import clsx from 'clsx';
import { Link } from 'react-router-dom';
import type { Coin, CoinLevel } from '../lib/types';
import { t as tt } from '../i18n';

/*
 * Монета турнира: восьмигранный жетон с турнирной сеткой. Уровень виден и по цвету, и по заливке:
 * бронза — контур, дальше заливка плотнее, алмаз — сплошной. Денег и подарков за монету нет.
 */

export const COIN_LEVELS: CoinLevel[] = ['bronze', 'silver', 'gold', 'diamond'];

export const COIN_META: Record<CoinLevel, { title: string; color: string; fill: number }> = {
  bronze: { get title() { return tt('Бронзовая монета'); }, color: '#D08A4E', fill: 0 },
  silver: { get title() { return tt('Серебряная монета'); }, color: '#C9D1DC', fill: 0.18 },
  gold: { get title() { return tt('Золотая монета'); }, color: '#F5C451', fill: 0.36 },
  diamond: { get title() { return tt('Алмазная монета'); }, color: '#8BE3F7', fill: 1 },
};

export const coinTitle = (level: CoinLevel | null) => (level ? COIN_META[level].title : tt('Монеты пока нет'));

/** label — подпись для скринридера и подсказки; без неё значок декоративный */
export function CoinIcon({ level, className, label }: { level: CoinLevel | null; className?: string; label?: string }) {
  const m = level ? COIN_META[level] : null;
  const line = m?.color ?? 'var(--color-mute)';
  return (
    <svg viewBox="0 0 32 32" className={clsx('shrink-0', className ?? 'h-5 w-5')} fill="none" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      {label && <title>{label}</title>}
      <path d="M10.5 2h11L30 10.5v11L21.5 30h-11L2 21.5v-11Z" fill="var(--color-ink)" stroke={line} strokeWidth="2" strokeDasharray={m ? undefined : '3 2.6'} />
      {m && m.fill > 0 && <path d="M12 5.5h8L26.5 12v8L20 26.5h-8L5.5 20v-8Z" fill={m.color} fillOpacity={m.fill} />}
      <path d="M8.5 11h5.5v10H8.5M14 16h9.5" stroke={level === 'diamond' ? 'var(--color-ink)' : line} strokeWidth="2.4" strokeLinecap="square" />
    </svg>
  );
}

/** Лучшая монета — значок рядом с именем: выше уровень, при равных — новее */
export function bestCoin(coins: Coin[]): Coin | null {
  const rank = (c: Coin) => (c.level ? COIN_LEVELS.indexOf(c.level) : -1);
  return coins.reduce<Coin | null>((best, c) => (c.level && (!best || rank(c) > rank(best)) ? c : best), null);
}

/** Монеты в профиле: по одной на турнир, новые первыми */
export function CoinShelf({ coins }: { coins: Coin[] }) {
  if (!coins.length) return null;
  return (
    <section className="mb-3" aria-label={tt('Монеты турниров')}>
      <h2 className="mb-2 text-[15px] font-semibold tracking-normal text-white">{tt('Монеты турниров')}</h2>
      <ul className="flex flex-wrap gap-x-6 gap-y-3">
        {coins.map((c) => (
          <li key={c.tournament_id} className="min-w-0 max-w-full">
            <Link to={`/tournaments/${c.slug}?tab=live`} className="press group flex min-w-0 items-center gap-2.5 rounded-sm py-0.5">
              <CoinIcon level={c.level} className="h-10 w-10" />
              <span className="min-w-0">
                <span className="block truncate text-[13px] font-semibold text-white group-hover:underline">{c.name}</span>
                <span className="block truncate text-[12px] text-mute">
                  {coinTitle(c.level)} · <span className="num">{c.done}/{c.total}</span>
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
