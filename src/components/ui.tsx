import { AnimatePresence, motion } from 'framer-motion';
import clsx from 'clsx';
import { useEffect, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Glyph } from './icons';
import { t as tt } from '../i18n';

type Variant = 'gold' | 'ghost' | 'danger' | 'emerald' | 'outline';

export function Button({
  variant = 'gold',
  size = 'md',
  loading,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' | 'lg'; loading?: boolean }) {
  return (
    <button
      {...rest}
      disabled={rest.disabled || loading}
      className={clsx(
        'relative inline-flex items-center justify-center gap-2 whitespace-nowrap rounded font-display font-semibold uppercase tracking-[0.04em] press',
        'disabled:cursor-not-allowed',
        variant === 'gold' ? 'disabled:bg-steel disabled:text-mute' : 'disabled:opacity-45',
        size === 'sm' && 'h-9 px-3 text-xs',
        size === 'md' && 'h-11 px-5 text-sm',
        size === 'lg' && 'h-13 px-7 text-base',
        variant === 'gold' &&
          'bg-gold text-ink hover:bg-amber-400 active:bg-ember',
        variant === 'emerald' && 'bg-emerald text-ink hover:brightness-110',
        variant === 'danger' && 'border border-ruby/50 bg-ruby/10 text-red-300 hover:bg-ruby/20',
        variant === 'ghost' && 'text-fog hover:bg-white/5',
        variant === 'outline' && 'border border-line-2 bg-carbon-2 text-fog hover:border-fog/50 hover:text-white',
        className,
      )}
    >
      {loading && <Spinner className="h-4 w-4" />}
      {children}
    </button>
  );
}

export function Spinner({ className }: { className?: string }) {
  return (
    <svg className={clsx('animate-spin', className ?? 'h-5 w-5')} viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.2" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export function Panel({ className, children, corners }: { className?: string; children: ReactNode; corners?: boolean }) {
  return <div className={clsx('panel', corners && 'tac-corners', className)}>{children}</div>;
}

export function Badge({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={clsx(
        'inline-flex items-center gap-1 whitespace-nowrap rounded-sm border px-2 py-0.5 text-[11px] font-semibold',
        className ?? 'border-line bg-carbon-2 text-mute',
      )}
    >
      {children}
    </span>
  );
}

export function SectionTitle({ kicker, title, right }: { kicker?: string; title: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <div className="flex min-w-0 items-baseline gap-3">
        <h2 className="font-display text-xl leading-none text-white sm:text-2xl">{title}</h2>
        {kicker && <div className="hidden truncate text-[13px] text-mute sm:block">{kicker}</div>}
      </div>
      {right}
    </div>
  );
}

export function Loader({ label = tt('Загрузка…') }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-3 py-16 text-mute">
      <Spinner />
      <span className="text-[13px]">{label}</span>
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-md border border-dashed border-line-2 px-6 py-12 text-center">
      <div className="font-display text-lg text-fog">{title}</div>
      {children && <div className="mt-2 text-sm text-mute">{children}</div>}
    </div>
  );
}

export function Field({ label, hint, children, className }: { label: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <label className={clsx('block', className)}>
      <span className="label mb-1.5 block">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-mute">{hint}</span>}
    </label>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex items-center gap-3 text-sm text-fog"
    >
      <span className={clsx('relative h-6 w-11 rounded-full border transition', checked ? 'border-gold bg-gold/30' : 'border-line bg-ink')}>
        <span
          className={clsx('absolute top-0.5 h-4.5 w-4.5 rounded-full transition-all', checked ? 'left-[22px] bg-gold' : 'left-0.5 bg-mute')}
        />
      </span>
      {label}
    </button>
  );
}

export function Modal({
  open,
  onClose,
  title,
  children,
  wide,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-[90] flex items-end justify-center bg-black/75 sm:items-center sm:p-6"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onMouseDown={(e) => e.target === e.currentTarget && onClose()}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={title}
            initial={{ transform: 'translateY(24px)', opacity: 0 }}
            animate={{ transform: 'translateY(0px)', opacity: 1 }}
            exit={{ transform: 'translateY(12px)', opacity: 0, transition: { duration: 0.16 } }}
            transition={{ duration: 0.26, ease: [0.23, 1, 0.32, 1] }}
            className={clsx(
              'panel tac-corners max-h-[92dvh] w-full overflow-y-auto rounded-b-none p-5 safe-bottom sm:rounded-b-md sm:p-6',
              wide ? 'sm:max-w-3xl' : 'sm:max-w-lg',
            )}
          >
            <div className="mb-4 flex items-start justify-between gap-4">
              <h3 className="font-display text-lg text-white">{title}</h3>
              <button onClick={onClose} className="press -mr-2 -mt-2 grid h-10 w-10 shrink-0 place-items-center rounded-sm text-mute hover:bg-white/5 hover:text-white" aria-label={tt('Закрыть')}>
                <Glyph name="close" className="h-5 w-5" />
              </button>
            </div>
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function Tabs<K extends string>({
  items,
  value,
  onChange,
  className,
}: {
  items: { key: K; label: ReactNode; badge?: ReactNode }[];
  value: K;
  onChange: (k: K) => void;
  className?: string;
}) {
  return (
    <div className={clsx('no-scrollbar -mx-1 flex gap-1 overflow-x-auto border-b border-line px-1', className)} role="tablist">
      {items.map((it) => (
        <button
          key={it.key}
          role="tab"
          aria-selected={value === it.key}
          onClick={() => onChange(it.key)}
          className={clsx(
            'relative flex shrink-0 items-center gap-2 whitespace-nowrap px-3.5 py-2.5 text-sm font-semibold transition',
            value === it.key ? 'text-white' : 'text-mute hover:text-fog',
          )}
        >
          {value === it.key && <span className="absolute inset-x-1 -bottom-px h-0.5 bg-gold" />}
          <span className="relative">{it.label}</span>
          {it.badge != null && <span className="relative">{it.badge}</span>}
        </button>
      ))}
    </div>
  );
}

export function Stat({ label, value, accent }: { label: string; value: ReactNode; accent?: string }) {
  return (
    <div className="rounded border border-line bg-ink/60 px-3 py-2">
      <div className="label">{label}</div>
      <div className={clsx('num mt-1 text-xl font-bold', accent ?? 'text-white')}>{value}</div>
    </div>
  );
}
