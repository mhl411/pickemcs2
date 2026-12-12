import clsx from 'clsx';
import { TIER_META } from '../lib/constants';
import type { TenureTier } from '../lib/types';

export function TierBadge({ tier, size = 'sm' }: { tier: TenureTier | null | undefined; size?: 'sm' | 'md' }) {
  if (!tier) {
    return (
      <span className="inline-flex items-center rounded-md border border-line px-2 py-0.5 font-mono text-[10px] uppercase tracking-widest text-mute">
        Без клуба
      </span>
    );
  }
  const m = TIER_META[tier];
  return (
    <span
      className={clsx(
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border font-mono font-bold uppercase tracking-widest',
        size === 'sm' ? 'px-2 py-0.5 text-[10px]' : 'px-3 py-1 text-xs',
      )}
      style={{ color: m.color, borderColor: `${m.color}66`, background: `${m.color}14` }}
    >
      <TierIcon tier={tier} className={size === 'sm' ? 'h-3 w-3' : 'h-4 w-4'} />
      {m.title}
    </span>
  );
}

export function TierIcon({ tier, className }: { tier: TenureTier; className?: string }) {
  const c = TIER_META[tier].color;
  const chevrons = { contender: 1, veteran: 2, elite: 3, legend: 3 }[tier];
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden>
      {tier === 'legend' && <path d="M12 2l2.2 4.5 5 .7-3.6 3.5.9 5L12 13.3 7.5 15.7l.9-5L4.8 7.2l5-.7Z" fill={c} />}
      {tier !== 'legend' &&
        Array.from({ length: chevrons }).map((_, i) => (
          <path key={i} d={`M5 ${17 - i * 5}l7-4 7 4`} stroke={c} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        ))}
      {tier === 'legend' && <path d="M5 21l7-3 7 3" stroke={c} strokeWidth="2.4" strokeLinecap="round" />}
    </svg>
  );
}

export function Avatar({ name, gold, size = 36 }: { name: string; gold?: boolean; size?: number }) {
  const initials = name.replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase() || '??';
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return (
    <div
      className={clsx(
        'grid shrink-0 place-items-center rounded-lg font-display text-xs text-white',
        gold ? 'ring-2 ring-gold shadow-[0_0_16px_-2px_rgb(245_158_11/0.7)]' : 'ring-1 ring-line',
      )}
      style={{ width: size, height: size, background: `linear-gradient(135deg, hsl(${h} 45% 30%), hsl(${(h + 40) % 360} 40% 16%))` }}
      aria-hidden
    >
      {initials}
    </div>
  );
}
