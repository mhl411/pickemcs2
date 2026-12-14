import clsx from 'clsx';
import { TIER_META } from '../lib/constants';
import type { TenureTier } from '../lib/types';
import { t as tt } from '../i18n';

/** Бейдж стажа в виде медали ранга */
export function TierBadge({ tier, size = 'sm' }: { tier: TenureTier | null | undefined; size?: 'sm' | 'md' }) {
  if (!tier) {
    return (
      <span className="inline-flex items-center whitespace-nowrap rounded-sm border border-line px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.1em] text-mute">{tt('Без клуба')}</span>
    );
  }
  const m = TIER_META[tier];
  return (
    <span
      className={clsx(
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-sm border font-bold uppercase tracking-[0.1em]',
        size === 'sm' ? 'py-0.5 pl-0.5 pr-2 text-[10px]' : 'py-1 pl-1 pr-3 text-xs',
      )}
      style={{ color: m.color, borderColor: `${m.color}55`, background: `${m.color}10` }}
    >
      <TierIcon tier={tier} className={size === 'sm' ? 'h-4 w-4' : 'h-5 w-5'} />
      {m.title}
    </span>
  );
}

/** Медаль: кольцо цвета ранга, внутри — шевроны стажа или звезда Legend */
export function TierIcon({ tier, className }: { tier: TenureTier; className?: string }) {
  const c = TIER_META[tier].color;
  const chevrons = { contender: 1, veteran: 2, elite: 3, legend: 0 }[tier];
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden>
      <circle cx="12" cy="12" r="10.5" stroke={c} strokeWidth="1.5" fill="#090C10" />
      <circle cx="12" cy="12" r="8" stroke={c} strokeOpacity="0.35" strokeWidth="1" />
      {tier === 'legend' ? (
        <path d="M12 6.2l1.7 3.5 3.8.5-2.8 2.6.7 3.8L12 14.8l-3.4 1.8.7-3.8-2.8-2.6 3.8-.5Z" fill={c} />
      ) : (
        Array.from({ length: chevrons }).map((_, i) => {
          const y = 14.5 - i * 3 + (chevrons - 1) * 1.5;
          return <path key={i} d={`M8 ${y}l4-2.4 4 2.4`} stroke={c} strokeWidth="1.8" strokeLinecap="square" strokeLinejoin="miter" />;
        })
      )}
    </svg>
  );
}

export function Avatar({ name, gold, size = 36 }: { name: string; gold?: boolean; size?: number }) {
  const initials = name.replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase() || '??';
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return (
    <div
      className={clsx('grid shrink-0 place-items-center rounded font-display text-xs font-semibold text-white', gold ? 'ring-2 ring-gold' : 'ring-1 ring-line-2')}
      style={{ width: size, height: size, background: `linear-gradient(135deg, hsl(${h} 22% 24%), hsl(${h} 18% 13%))` }}
      aria-hidden
    >
      {initials}
    </div>
  );
}
