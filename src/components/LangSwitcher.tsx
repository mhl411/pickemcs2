import clsx from 'clsx';
import { useEffect, useRef, useState } from 'react';
import { LANGS, t as tt, useLang, type Lang } from '../i18n';
import { useApp } from '../lib/app-context';
import { Glyph } from './icons';
import { Spinner } from './ui';

/** Смена языка пересоздаёт страницу вместе с этой кнопкой: где она стояла — в окне или на странице, — туда и вернуть фокус */
let refocus: 'window' | 'page' | null = null;
const spot = (el: Element | null) => (el?.closest('[role="dialog"]') ? 'window' : 'page');

/** Компактный переключатель языка в шапке: RU / EN / PT / ZH / PL — смена мгновенная, выбор хранится в localStorage */
export function LangSwitcher({ className }: { className?: string }) {
  const { lang, setLang } = useLang();
  const { fail } = useApp();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const cur = LANGS.find((l) => l.code === lang)!;

  useEffect(() => {
    if (refocus !== spot(ref.current)) return;
    refocus = null;
    button.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // список закрывается первым, окно под ним остаётся
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener('mousedown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('mousedown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  const choose = async (code: Lang) => {
    setOpen(false);
    button.current?.focus();
    if (code === lang) return;
    setBusy(true);
    refocus = spot(ref.current);
    try {
      await setLang(code);
    } catch (e) {
      refocus = null;
      fail(e);
    }
    setBusy(false);
  };

  return (
    <div ref={ref} className={clsx('relative', className)} onBlur={(e) => e.relatedTarget && !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}>
      <button
        ref={button}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-busy={busy}
        aria-label={`${tt('Язык интерфейса')}: ${cur.label}`}
        title={tt('Язык интерфейса')}
        className={clsx(
          'press flex h-9 items-center gap-1 rounded-sm border bg-carbon px-2 text-[12px] font-semibold hover:border-line-2 hover:text-white',
          open ? 'border-line-2 text-white' : 'border-line text-fog',
        )}
      >
        {busy ? (
          <Spinner className="h-3.5 w-3.5" />
        ) : (
          <svg viewBox="0 0 24 24" className="hidden h-3.5 w-3.5 min-[400px]:block" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
            <circle cx="12" cy="12" r="9" />
            <path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3Z" />
          </svg>
        )}
        {cur.short}
      </button>
      {open && (
        <ul aria-label={tt('Язык интерфейса')} className="pop-in absolute right-0 top-full z-[60] mt-1 w-44 origin-top-right overflow-hidden rounded-md border border-line-2 bg-carbon-2 py-1 shadow-xl shadow-black/50">
          {LANGS.map((l) => (
            <li key={l.code}>
              <button
                type="button"
                lang={l.code}
                aria-current={l.code === lang || undefined}
                onClick={() => void choose(l.code)}
                className={clsx(
                  'flex min-h-10 w-full items-center gap-2.5 px-3 py-2 text-left text-[13px] hover:bg-white/[0.04] focus-visible:-outline-offset-2',
                  l.code === lang ? 'text-white' : 'text-fog',
                )}
              >
                <span className="num w-6 text-[11px] font-bold">{l.short}</span>
                <span>{l.label}</span>
                {l.code === lang && <Glyph name="check" className="ml-auto h-4 w-4" />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
