import clsx from 'clsx';
import { useCountdown } from '../hooks/useCountdown';
import { t as tt } from '../i18n';

/** Живой обратный отсчёт до блокировки этапа. Сервер всё равно проверяет lock_at сам. */
export function LockTimer({ lockAt, forcedLocked, compact }: { lockAt: string; forcedLocked?: boolean; compact?: boolean }) {
  const c = useCountdown(lockAt);
  const locked = forcedLocked || c.done;
  const urgent = !locked && c.total < 3_600_000;

  if (locked) {
    return (
      <div className="inline-flex items-center gap-2 rounded-lg border border-ruby/40 bg-ruby/10 px-3 py-1.5 font-mono text-xs font-bold uppercase tracking-widest text-red-300">
        <LockIcon className="h-3.5 w-3.5" /> Locked
      </div>
    );
  }

  const cells = [
    ...(c.days > 0 ? [{ v: c.days, l: tt('д') }] : []),
    { v: c.hours, l: tt('ч') },
    { v: c.minutes, l: tt('м') },
    { v: c.seconds, l: tt('с') },
  ];

  return (
    <div
      className={clsx(
        'inline-flex items-center gap-2 rounded-lg border px-3 py-1.5',
        urgent ? 'border-ruby/50 bg-ruby/10 text-red-200' : 'border-gold/40 bg-gold/10 text-amber-100',
      )}
      aria-live="off"
    >
      {!compact && <span className="font-mono text-[10px] font-bold uppercase tracking-widest opacity-75">{tt('Lock через')}</span>}
      <span className="flex items-baseline gap-1 font-mono text-sm font-bold tabular-nums">
        {cells.map((x, i) => (
          <span key={i}>
            {String(x.v).padStart(2, '0')}
            <span className="text-[10px] opacity-60">{x.l}</span>
          </span>
        ))}
      </span>
    </div>
  );
}

export function LockIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden>
      <rect x="4" y="11" width="16" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  );
}
