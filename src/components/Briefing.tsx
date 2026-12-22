import { useEffect, useRef, useState, type ReactNode } from 'react';
import clsx from 'clsx';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { Glyph } from './icons';
import { t as tt } from '../i18n';

/**
 * Раскладка вкладки: рабочая зона слева, справка справа (≥1280px).
 * На узких экранах справка стоит сверху одной строкой и раскрывается по нажатию.
 */
export function BriefingLayout({ briefing, children, fit }: { briefing: ReactNode; children: ReactNode; fit?: boolean }) {
  // fit: на телефоне раскладка тянется на всю высоту вкладки, рабочая зона — flex-1
  return (
    <div
      className={clsx(
        // fit: до xl строго flex-колонка (справка по высоте содержимого, рабочая зона — остаток); grid без fit
        fit
          ? 'flex min-h-0 flex-1 flex-col gap-2 xl:grid xl:grid-cols-[minmax(0,1fr)_300px] xl:grid-rows-[minmax(0,1fr)] xl:gap-6'
          : 'grid grid-cols-1 gap-3 xl:grid-cols-[minmax(0,1fr)_300px] xl:gap-6',
      )}
    >
      <div className={clsx('order-2 min-w-0 xl:order-1', fit && 'flex min-h-0 flex-1 flex-col')}>{children}</div>
      <aside className={clsx('order-1 min-w-0 xl:order-2', fit ? 'shrink-0 xl:min-h-0 xl:overflow-y-auto' : 'xl:sticky xl:top-0 xl:self-start')}>{briefing}</aside>
    </div>
  );
}

/**
 * Справка раздела: 2–3 тезиса и условия наград. Спокойнее рабочей зоны: без рамок внутри рамок и без надзаголовков.
 * headline — короткая строка награды для свёрнутого вида на узком экране.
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
  const wide = useMediaQuery('(min-width: 1280px)');
  const [open, setOpen] = useState(false);
  const expanded = wide || open;
  const body = (
    <>
      <ul className="space-y-2 text-[13px] leading-snug text-fog">
        {points.map((p, i) => (
          <li key={i}>{p}</li>
        ))}
      </ul>
      <h3 className="mt-5 border-t border-line pt-4 text-[13px] font-semibold tracking-normal text-white">{rewardLabel}</h3>
      <div className="mt-2">{reward}</div>
    </>
  );

  if (wide) {
    return (
      <section className="pb-4 pt-1" aria-label={title}>
        <h2 className="mb-3 font-display text-[17px] leading-tight text-white">{title}</h2>
        {body}
      </section>
    );
  }
  return (
    <section className="rounded-md border border-line bg-carbon" aria-label={title}>
      <button type="button" className="flex min-h-11 w-full items-center gap-3 px-3 py-2 text-left" onClick={() => setOpen((v) => !v)} aria-expanded={expanded}>
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-semibold leading-snug text-white">{title}</span>
          {!expanded && headline && <span className="block truncate text-[12px] leading-snug text-mute">{headline}</span>}
        </span>
        <Glyph name="chevron" className={clsx('h-4 w-4 shrink-0 text-mute transition-transform duration-200 ease-out', expanded && 'rotate-180')} />
      </button>
      {expanded && <div className="max-h-[46dvh] overflow-y-auto px-3 pb-3 pt-1">{body}</div>}
    </section>
  );
}

/** Строка «награда — сумма» */
export function RewardRow({ label, value, accent }: { label: ReactNode; value: ReactNode; accent?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1 text-[13px]">
      <span className="min-w-0 text-mute">{label}</span>
      <span className={clsx('num shrink-0 text-right font-bold', accent ? 'text-gold' : 'text-fog')}>{value}</span>
    </div>
  );
}

/** Счётчик суммы: докручивается только при обновлении уже показанного значения; первая загрузка — сразу итог */
export function LiveAmount({ cents, format, className }: { cents: number; format: (c: number) => string; className?: string }) {
  const [shown, setShown] = useState(cents);
  const from = useRef(cents);
  useEffect(() => {
    const a = from.current;
    const b = cents;
    if (a === b) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      from.current = b;
      setShown(b);
      return;
    }
    const start = performance.now();
    let raf = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - start) / 500);
      setShown(Math.round(a + (b - a) * (1 - Math.pow(1 - k, 3))));
      if (k < 1) raf = requestAnimationFrame(tick);
      else from.current = b;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [cents]);
  return <span className={clsx('num', className)}>{format(shown)}</span>;
}
