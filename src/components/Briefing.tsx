import { useEffect, useRef, useState, type ReactNode } from 'react';
import clsx from 'clsx';
import { t as tt } from '../i18n';

/** true, когда экран достаточно широкий для двухколоночной раскладки с брифингом справа */
function useWide(query = '(min-width: 1280px)') {
  const get = () => typeof window !== 'undefined' && !!window.matchMedia?.(query).matches;
  const [wide, setWide] = useState(get);
  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return;
    const on = () => setWide(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [query]);
  return wide;
}

/**
 * Раскладка вкладки: рабочая зона слева + компактный брифинг справа (≥1280px).
 * На узких экранах брифинг стоит сверху свёрнутой плашкой и раскрывается по нажатию.
 */
export function BriefingLayout({ briefing, children, fit }: { briefing: ReactNode; children: ReactNode; fit?: boolean }) {
  // fit: на телефоне раскладка тянется на всю высоту вкладки, рабочая зона — flex-1
  return (
    <div
      className={clsx(
        // fit: до xl строго flex-колонка (брифинг по высоте содержимого, рабочая зона — остаток); grid без fit
        fit
          ? 'flex min-h-0 flex-1 flex-col gap-1.5 xl:grid xl:grid-cols-[minmax(0,1fr)_300px] xl:grid-rows-[minmax(0,1fr)] xl:gap-3'
          : 'grid grid-cols-1 gap-3 xl:grid-cols-[minmax(0,1fr)_300px]',
      )}
    >
      <div className={clsx('order-2 min-w-0 xl:order-1', fit && 'flex min-h-0 flex-1 flex-col')}>{children}</div>
      <aside className={clsx('order-1 min-w-0 xl:order-2', fit ? 'shrink-0 xl:min-h-0 xl:overflow-y-auto' : 'xl:sticky xl:top-0 xl:self-start')}>{briefing}</aside>
    </div>
  );
}

/**
 * Тактический брифинг раздела: «зачем это нужно» (2–3 тезиса) + выделенный блок награды.
 * headline — короткая строка награды для свёрнутого вида на мобильном.
 */
export function Briefing({
  title,
  points,
  rewardLabel = tt('Что можно забрать'),
  reward,
  headline,
}: {
  title: string;
  points: ReactNode[];
  rewardLabel?: string;
  reward: ReactNode;
  headline?: ReactNode;
}) {
  const wide = useWide();
  const [open, setOpen] = useState(false);
  const expanded = wide || open;

  return (
    <section
      className="rounded-md border border-white/[0.08] bg-[#11161F]"
      aria-label={title}
    >
      <button
        type="button"
        className={clsx('flex w-full items-center gap-2.5 px-3.5 pt-3 text-left', expanded ? 'pb-2' : 'pb-3', wide && 'cursor-default')}
        onClick={() => !wide && setOpen((v) => !v)}
        aria-expanded={expanded}
        tabIndex={wide ? -1 : 0}
      >
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-sm border border-gold/40 bg-gold/10 text-gold" aria-hidden>
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square">
            <path d="M7 4h10v5a5 5 0 0 1-10 0V4ZM7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3M12 14v4M8 20h8" />
          </svg>
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[9px] font-bold uppercase tracking-[0.2em] text-gold">{tt('Брифинг раздела')}</span>
          <span className="block font-display text-[15px] font-semibold uppercase leading-tight tracking-[0.03em] text-white">{title}</span>
          {!expanded && headline && <span className="mt-0.5 block truncate text-xs text-fog">{headline}</span>}
        </span>
        {!wide && (
          <svg viewBox="0 0 24 24" className={clsx('h-4 w-4 shrink-0 text-mute transition-transform', expanded && 'rotate-180')} fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
            <path d="m6 9 6 6 6-6" />
          </svg>
        )}
      </button>

      {expanded && (
        <div className="px-3.5 pb-3.5">
          <div className="label mb-1.5 text-[10px]">{tt('Для чего это')}</div>
          <ul className="space-y-1.5 text-[13px] leading-snug text-fog">
            {points.map((p, i) => (
              <li key={i} className="flex gap-2">
                <span className="mt-[7px] h-1 w-1 shrink-0 bg-gold" aria-hidden />
                <span className="min-w-0">{p}</span>
              </li>
            ))}
          </ul>
          <div className="mt-2.5 rounded border border-gold/25 bg-[#161D2B] p-3">
            <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-gold">{rewardLabel}</div>
            <div className="mt-1.5">{reward}</div>
          </div>
        </div>
      )}
    </section>
  );
}

/** Строка «награда — сумма» внутри брифинга */
export function RewardRow({ label, value, accent }: { label: ReactNode; value: ReactNode; accent?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-t border-white/[0.06] py-[3px] text-xs first:border-t-0">
      <span className="min-w-0 text-mute">{label}</span>
      <span className={clsx('num shrink-0 font-bold', accent ? 'text-gold' : 'text-fog')}>{value}</span>
    </div>
  );
}

/** Плавный «живой» счётчик суммы: при обновлении значения число докручивается */
export function LiveAmount({ cents, format, className }: { cents: number; format: (c: number) => string; className?: string }) {
  const [shown, setShown] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    const start = performance.now();
    const a = from.current;
    const b = cents;
    if (a === b) return;
    let raf = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - start) / 900);
      const v = Math.round(a + (b - a) * (1 - Math.pow(1 - k, 3)));
      setShown(v);
      if (k < 1) raf = requestAnimationFrame(tick);
      else from.current = b;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [cents]);
  return <span className={clsx('num', className)}>{format(shown)}</span>;
}
