import { AnimatePresence, motion } from 'framer-motion';
import clsx from 'clsx';
import { useEffect, type ButtonHTMLAttributes, type ReactNode } from 'react';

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
        'relative inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl font-bold uppercase tracking-wider transition',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold disabled:cursor-not-allowed disabled:opacity-45',
        size === 'sm' && 'h-9 px-3 text-[11px]',
        size === 'md' && 'h-11 px-5 text-xs',
        size === 'lg' && 'h-13 px-7 text-sm',
        variant === 'gold' &&
          'bg-gradient-to-b from-gold to-ember text-ink shadow-[0_0_0_1px_rgb(245_158_11/0.5),0_10px_30px_-10px_rgb(234_88_12/0.7)] hover:brightness-110 active:brightness-95',
        variant === 'emerald' && 'bg-emerald text-ink hover:brightness-110',
        variant === 'danger' && 'border border-ruby/50 bg-ruby/10 text-red-300 hover:bg-ruby/20',
        variant === 'ghost' && 'text-fog hover:bg-white/5',
        variant === 'outline' && 'border border-line bg-carbon-2 text-fog hover:border-gold/60 hover:text-white',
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
        'inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-widest',
        className ?? 'border-line bg-carbon-2 text-mute',
      )}
    >
      {children}
    </span>
  );
}

export function SectionTitle({ kicker, title, right }: { kicker?: string; title: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div>
        {kicker && <div className="label mb-1 text-gold/80">{kicker}</div>}
        <h2 className="font-display text-xl leading-tight text-white sm:text-2xl">{title}</h2>
      </div>
      {right}
    </div>
  );
}

export function Loader({ label = 'Загрузка…' }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-3 py-16 text-mute">
      <Spinner />
      <span className="label">{label}</span>
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="grid-glow rounded-xl border border-dashed border-line px-6 py-12 text-center">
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
          onMouseDown={(e) => e.target === e.currentTarget && onClose()}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={title}
            initial={{ y: 40, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 30, opacity: 0 }}
            transition={{ type: 'spring', damping: 26, stiffness: 320 }}
            className={clsx(
              'panel tac-corners max-h-[92dvh] w-full overflow-y-auto rounded-b-none p-5 safe-bottom sm:rounded-b-[14px] sm:p-6',
              wide ? 'sm:max-w-3xl' : 'sm:max-w-lg',
            )}
          >
            <div className="mb-4 flex items-start justify-between gap-4">
              <h3 className="font-display text-lg text-white">{title}</h3>
              <button onClick={onClose} className="-mr-2 -mt-1 rounded-lg p-2 text-mute hover:bg-white/5 hover:text-white" aria-label="Закрыть">
                ✕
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
    <div className={clsx('no-scrollbar -mx-1 flex gap-1 overflow-x-auto px-1', className)} role="tablist">
      {items.map((it) => (
        <button
          key={it.key}
          role="tab"
          aria-selected={value === it.key}
          onClick={() => onChange(it.key)}
          className={clsx(
            'relative flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-3.5 py-2 text-sm font-semibold transition',
            value === it.key ? 'text-white' : 'text-mute hover:text-fog',
          )}
        >
          {value === it.key && (
            <motion.span layoutId={`tabs-${items.map((i) => i.key).join('')}`} className="absolute inset-0 rounded-lg border border-gold/40 bg-gold/10" />
          )}
          <span className="relative">{it.label}</span>
          {it.badge != null && <span className="relative">{it.badge}</span>}
        </button>
      ))}
    </div>
  );
}

export function Stat({ label, value, accent }: { label: string; value: ReactNode; accent?: string }) {
  return (
    <div className="rounded-xl border border-line bg-ink/60 px-4 py-3">
      <div className="label">{label}</div>
      <div className={clsx('mt-1 font-display text-xl tabular-nums', accent ?? 'text-white')}>{value}</div>
    </div>
  );
}
