import clsx from 'clsx';
import { useRef, useState, type ReactNode } from 'react';
import { TeamLogo } from '../../components/TeamLogo';
import { Glyph } from '../../components/icons';
import { useApp } from '../../lib/app-context';
import type { Stage, Team, TournamentBundle } from '../../lib/types';
import { t as tt } from '../../i18n';
import { changes, rebase } from './logic';

export interface StageProps {
  stage: Stage;
  b: TournamentBundle;
  teams: Team[];
  teamMap: Map<string, Team>;
  reload: () => Promise<unknown>;
}

/**
 * Одно действие за раз: повторное нажатие, пока сервер отвечает, ничего не делает.
 * fn возвращает текст об успехе или undefined, если показывать нечего (передумали).
 * reload — и после ошибки: часть действия могла пройти, на экране должно быть то, что в базе.
 */
export function useRun(reload?: () => Promise<unknown>) {
  const { toast, fail } = useApp();
  const [busy, setBusy] = useState<string | null>(null);
  const on = useRef(false);
  const run = async (key: string, fn: () => Promise<string | void>): Promise<boolean> => {
    if (on.current) return false;
    on.current = true;
    setBusy(key);
    let ok = true;
    try {
      const text = await fn();
      if (text) toast(text, 'success');
    } catch (e) {
      ok = false;
      fail(e);
    }
    await reload?.();
    on.current = false;
    setBusy(null);
    return ok;
  };
  return { busy, run };
}

/**
 * Набранное и не сохранённое переживает уход на соседнюю вкладку и к другому турниру: вернулись — оно на месте.
 * Живёт до перезагрузки страницы, у каждого админа своё: в этой же вкладке мог войти другой.
 */
const kept = new Map<string, unknown>();
export function useKept<T>(name: string, initial: T) {
  const key = `${useApp().session?.userId}|${name}`;
  const [, render] = useState(0);
  const now = () => (kept.has(key) ? kept.get(key) : initial) as T;
  /** поправить черновик по ходу отрисовки: новые данные уже на экране, второй раз рисовать нечего */
  const put = (v: T) => void kept.set(key, v);
  // пишем в хранилище сразу: после сохранения форма бывает уже снята с экрана, а черновик надо убрать
  const set = (x: T | ((v: T) => T)) => {
    put(typeof x === 'function' ? (x as (v: T) => T)(now()) : x);
    render((n) => n + 1);
  };
  return [now(), set, put] as const;
}

interface Edit<T> {
  /** что было на сервере, когда правили */
  was: T;
  v: Partial<T>;
  sent?: Partial<T>;
  clash?: boolean;
}
/** Правка полей строки: v — только то, что тронули и что отличается от сервера, остальное следует за ним. Что бывает при чужом изменении — в rebase */
export function useEdit<T extends object>(key: string, server: T, rules: { drop?: (keyof T)[]; locked?: (keyof T)[] } = {}) {
  const [d, setD, put] = useKept<Edit<T> | null>(key, null);
  let live = d;
  if (d) {
    const r = rebase(d.was, d.v, server, { ...rules, sent: d.sent });
    live = Object.keys(r.v).length ? { was: server, v: r.v, sent: d.sent, clash: d.clash || r.clash } : null;
    put(live);
  }
  const v: Partial<T> = live?.v ?? {};
  return {
    v,
    /** тронутое поле поменяли и на сервере: проверить перед сохранением */
    clash: !!live?.clash,
    set: (x: Partial<T>) => setD((e) => ({ ...e, was: server, v: changes(server, { ...e?.v, ...x }) })),
    reset: () => setD(null),
    /** это уходит на сервер — вызвать до перечитывания */
    sent: () => setD((e) => e && { ...e, sent: v }),
    /** и после него: отправленное снимается, набранное за это время остаётся. sent ещё нужен: новые данные могут быть не нарисованы */
    done: () => setD((e) => e && { was: e.was, v: changes(e.sent ?? {}, e.v), sent: e.sent }),
  };
}

interface Draft<T> {
  own: string;
  salt: string;
  /** что было на сервере, когда начали править */
  was: T;
  v: T;
  clash?: boolean;
}
/**
 * Черновик поверх данных сервера. Не тронут — следует за сервером. Чужое изменение (соседний блок, другой матч) введённое не стирает.
 * На сервере поменялось то же самое — черновик снимается, а если задан merge, правки накладываются на новые данные (clash).
 * salt — к чему ещё привязан черновик (например, команды пары). locked — править больше нельзя: черновик снимается, на экране данные сервера.
 */
export function useDraft<T>(key: string, server: T, { salt = '', merge, locked }: { salt?: string; merge?: (was: T, mine: T, now: T) => T; locked?: boolean } = {}) {
  const own = JSON.stringify(server);
  const [d, setD, put] = useKept<Draft<T> | null>(key, null);
  let live = locked ? null : d;
  if (live && (live.own !== own || live.salt !== salt)) {
    const v = live.salt === salt && merge ? merge(live.was, live.v, server) : server;
    live = JSON.stringify(v) === own ? null : { own, salt, was: server, v, clash: true };
  }
  // без этого старый черновик ожил бы, когда на сервере снова окажется прежнее значение (например, результаты очистили)
  if (live !== d) put(live);
  return {
    value: live ? live.v : server,
    /** поле трогали, даже если вернули прежнее значение */
    touched: !!live,
    dirty: !!live && JSON.stringify(live.v) !== own,
    /** данные сменились, пока правили: на экране новые, свои правки поверх */
    clash: !!live?.clash,
    set: (v: T) => setD({ own, salt, was: server, v, clash: live?.clash }),
    reset: () => setD(null),
  };
}
export const ClashNote = () => <Note tone="warn" className="mt-2">{tt('Данные изменились, пока вы вводили: на экране новые, ваши правки поверх них. Проверьте и сохраните ещё раз.')}</Note>;

/** Одна цифра счёта: лишнее просто не вводится. Сверка с форматом серии — у строки матча */
export function ScoreInput({ value, onChange, bad, digits = 1, className, ...rest }: { value: number | null; onChange: (v: number | null) => void; bad?: boolean; digits?: number; disabled?: boolean; className?: string; 'aria-label': string }) {
  return (
    <input
      {...rest}
      className={clsx('field num h-10 px-1 py-0 text-center', bad && 'border-ruby/70', className ?? 'w-12')}
      inputMode="numeric"
      autoComplete="off"
      aria-invalid={!!bad}
      value={value ?? ''}
      onChange={(e) => {
        const s = e.target.value.replace(/\D/g, '').slice(-digits);
        onChange(s === '' ? null : Number(s));
      }}
    />
  );
}

/** Пояснение рядом с полем или кнопкой: почему нельзя, что проверить */
export function Note({ tone = 'info', children, className }: { tone?: 'info' | 'warn' | 'bad'; children: ReactNode; className?: string }) {
  return (
    <div
      className={clsx(
        'flex items-start gap-2 text-xs leading-relaxed',
        tone === 'info' && 'text-mute',
        tone === 'warn' && 'rounded border border-gold/40 bg-gold/10 px-3 py-2 text-amber-100',
        tone === 'bad' && 'rounded border border-ruby/40 bg-ruby/10 px-3 py-2 text-red-200',
        className,
      )}
    >
      <Glyph name={tone === 'info' ? 'info' : 'warn'} className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** Эмблема и название в строке; длинное название обрезается, а не раздвигает строку */
export function TeamName({ team, size = 20, className }: { team: Team | null | undefined; size?: number; className?: string }) {
  return (
    <span className={clsx('flex min-w-0 items-center gap-2', className)}>
      <TeamLogo team={team} size={size} />
      <span className="truncate">{team?.name ?? tt('? Неизвестно')}</span>
    </span>
  );
}
