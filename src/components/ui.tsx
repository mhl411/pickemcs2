import { AnimatePresence, motion } from 'framer-motion';
import clsx from 'clsx';
import { useId, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Glyph } from './icons';
import { t as tt } from '../i18n';
import { useDialog } from '../hooks/useDialog';
import { useApp } from '../lib/app-context';
import { errorText } from '../lib/errors';
import { ask, fromLocalInput, num, toLocalInput } from '../lib/format';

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

/** Данные не пришли: это не «пусто» — говорим об ошибке и даём повторить */
export function LoadError({ error, retry, title, className }: { error?: unknown; retry: () => unknown; title?: string; className?: string }) {
  const { club } = useApp();
  const [busy, setBusy] = useState(false);
  return (
    <div role="alert" className={clsx('flex flex-wrap items-center justify-between gap-3 rounded-md border border-ruby/40 bg-ruby/10 px-4 py-3', className)}>
      <div className="min-w-0 text-sm">
        <div className="font-semibold text-white">{title ?? tt('Не удалось загрузить')}</div>
        {!!error && <div className="mt-0.5 text-[13px] text-red-200">{errorText(error, !!club?.is_admin)}</div>}
      </div>
      <Button
        size="sm"
        variant="outline"
        loading={busy}
        onClick={async () => {
          setBusy(true);
          await retry();
          setBusy(false);
        }}
      >
        {tt('Повторить')}
      </Button>
    </div>
  );
}

/** Результат useAsync: ошибка → LoadError, ещё не пришло → загрузка, пришло → содержимое */
export function Loaded<T>({ of: q, title, children }: { of: { data: T | undefined; error: unknown; reload: () => unknown }; title?: string; children: (data: T) => ReactNode }) {
  if (q.data !== undefined) return <>{children(q.data)}</>;
  return q.error ? <LoadError error={q.error} retry={q.reload} title={title} /> : <Loader />;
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

interface InputBase {
  className?: string;
  disabled?: boolean;
  placeholder?: string;
  'aria-label'?: string;
}

/** Поле с текстом ошибки под ним. Пока в поле ошибка, onChange не вызывается, а formOk() не пускает к сохранению */
function Checked({ error, className, ...rest }: React.InputHTMLAttributes<HTMLInputElement> & { error: string | null }) {
  const id = useId();
  return (
    <>
      <input {...rest} className={clsx(className ?? 'field', error && 'border-ruby/70')} aria-invalid={!!error} aria-describedby={error ? id : undefined} />
      {error && (
        <span id={id} className="mt-1 block text-xs text-red-300">
          {error}
        </span>
      )}
    </>
  );
}

/**
 * Число: принимает и точку, и запятую, не ломает набор «24.99».
 * scale — сколько единиц хранения в одной показанной: центы → доллары 100, базисные пункты → проценты 100.
 * min и max — в показанных единицах; digits — знаков после запятой; optional — пустое поле это null.
 */
export function NumberField({
  value,
  onChange,
  scale = 1,
  digits = scale === 1 ? 0 : 2,
  min = 0,
  max,
  optional,
  ...rest
}: InputBase & { value: number | null | undefined; onChange: (v: any) => void; scale?: number; digits?: number; min?: number; max?: number; optional?: boolean }) {
  const show = (v: number | null | undefined) => (v == null ? '' : String(Number((v / scale).toFixed(digits))));
  const parse = (text: string): { v?: number | null; error: string | null } => {
    const s = text.replace(/\s/g, '').replace(',', '.');
    if (!s) return optional ? { v: null, error: null } : { error: tt('Заполните поле') };
    const n = Number(s);
    if (!/^-?\d*\.?\d*$/.test(s) || !Number.isFinite(n)) return { error: tt('Введите число') };
    if ((s.split('.')[1] ?? '').length > digits) return { error: digits ? tt('Не больше {n} знаков после запятой', { n: digits }) : tt('Нужно целое число') };
    if (n < min || (max != null && n > max)) return { error: max == null ? tt('Не меньше {min}', { min: num(min) }) : tt('От {min} до {max}', { min: num(min), max: num(max) }) };
    return { v: Number((n * scale).toFixed(scale === 1 ? digits : 0)), error: null };
  };
  const [raw, setRaw] = useState(() => show(value));
  const [seen, setSeen] = useState(value);
  // значение сменилось снаружи (сохранили, открыли другую запись), а не этим вводом
  if (!Object.is(seen, value)) {
    setSeen(value);
    if (parse(raw).v !== value) setRaw(show(value));
  }
  const { error } = parse(raw);
  return (
    <Checked
      {...rest}
      inputMode={digits ? 'decimal' : 'numeric'}
      autoComplete="off"
      value={raw}
      error={rest.disabled ? null : error}
      onChange={(e) => {
        setRaw(e.target.value);
        const r = parse(e.target.value);
        if (r.error === null && r.v !== value) onChange(r.v);
      }}
      onBlur={() => error === null && setRaw(show(parse(raw).v))}
    />
  );
}

/** Дата и время в поясе устройства; наружу — ISO. optional — пустое поле это null */
export function DateTimeField({ value, onChange, optional, ...rest }: InputBase & { value: string | null | undefined; onChange: (iso: any) => void; optional?: boolean }) {
  const [raw, setRaw] = useState(() => toLocalInput(value));
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    if (fromLocalInput(raw) !== value) setRaw(toLocalInput(value));
  }
  const iso = fromLocalInput(raw);
  const error = !raw ? (optional ? null : tt('Укажите дату и время')) : iso ? null : tt('Проверьте дату: год — от 2020 до 2099');
  return (
    <Checked
      {...rest}
      type="datetime-local"
      min="2020-01-01T00:00"
      max="2099-12-31T23:59"
      value={raw}
      error={rest.disabled ? null : error}
      onChange={(e) => {
        const v = e.target.value;
        setRaw(v);
        const next = fromLocalInput(v);
        if (next ? next !== value : !v && optional && value != null) onChange(next);
      }}
    />
  );
}

/**
 * Можно ли сохранять: ищет поле с ошибкой в ближайшем [data-form] вокруг кнопки и переводит на него фокус.
 * Вызывать в начале обработчика: if (!formOk(e.currentTarget)) return;
 */
export function formOk(from: Element): boolean {
  const bad = (from.closest('[data-form]') ?? from.parentElement)?.querySelector<HTMLElement>('[aria-invalid="true"]:not(:disabled)');
  bad?.focus();
  return !bad;
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex items-center gap-3 text-left text-sm text-fog"
    >
      <span className={clsx('relative h-6 w-11 shrink-0 rounded-full border transition', checked ? 'border-gold bg-gold/30' : 'border-line bg-ink')}>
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
  dirty,
  sticky,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  wide?: boolean;
  /** внутри есть несохранённый ввод: перед закрытием спросить */
  dirty?: boolean;
  /** щелчок мимо окна его не закрывает: случайного ответа быть не должно */
  sticky?: boolean;
}) {
  const close = () => {
    if (!dirty || ask(tt('Закрыть без сохранения? Введённое пропадёт.'))) onClose();
  };
  const box = useDialog(open, close);

  // в конец body: окно внутри окна не должно зависеть от размеров первого
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-[90] flex items-end justify-center bg-black/75 sm:items-center sm:p-6"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onMouseDown={(e) => !sticky && e.target === e.currentTarget && close()}
        >
          <motion.div
            ref={box}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label={title}
            initial={{ transform: 'translateY(24px)', opacity: 0 }}
            animate={{ transform: 'translateY(0px)', opacity: 1 }}
            exit={{ transform: 'translateY(12px)', opacity: 0, transition: { duration: 0.16 } }}
            transition={{ duration: 0.26, ease: [0.23, 1, 0.32, 1] }}
            className={clsx(
              'panel tac-corners max-h-[92dvh] w-full overflow-y-auto rounded-b-none p-5 outline-none safe-bottom sm:rounded-b-md sm:p-6',
              wide ? 'sm:max-w-3xl' : 'sm:max-w-lg',
            )}
          >
            <div className="mb-4 flex items-start justify-between gap-4">
              <h3 className="font-display text-lg text-white">{title}</h3>
              <button type="button" onClick={close} className="press -mr-2 -mt-2 grid h-10 w-10 shrink-0 place-items-center rounded-sm text-mute hover:bg-white/5 hover:text-white" aria-label={tt('Закрыть')}>
                <Glyph name="close" className="h-5 w-5" />
              </button>
            </div>
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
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
