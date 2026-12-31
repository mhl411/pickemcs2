import clsx from 'clsx';
import { useEffect, useState } from 'react';
import { serverNow } from '../lib/stage-phase';
import { Glyph } from './icons';
import { t as tt } from '../i18n';

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * Обратный отсчёт до закрытия приёма по часам сервера. Без рамки и анимации: это рабочие данные, а не украшение.
 * Последний час — красный. Сервер всё равно проверяет lock_at сам.
 */
export function LockClock({ lockAt, forcedLocked, className }: { lockAt: string; forcedLocked?: boolean; className?: string }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((x) => x + 1), 1000);
    return () => clearInterval(id);
  }, []);
  const left = Math.max(0, Date.parse(lockAt) - serverNow() || 0);
  if (forcedLocked || !left) {
    return (
      <span className={clsx('inline-flex items-center gap-1.5 whitespace-nowrap font-semibold text-red-300', className)}>
        <Glyph name="lock" className="h-[0.9em] w-[0.9em]" />
        {tt('Приём закрыт')}
      </span>
    );
  }
  const days = Math.floor(left / 86_400_000);
  return (
    <span className={clsx('num whitespace-nowrap font-bold', left < 3_600_000 ? 'text-red-300' : 'text-white', className)} aria-live="off">
      {days > 0 && tt('{days}д ', { days })}
      {pad(Math.floor(left / 3_600_000) % 24)}:{pad(Math.floor(left / 60_000) % 60)}:{pad(Math.floor(left / 1000) % 60)}
    </span>
  );
}

/** Отсчёт в рамке — для строк, где рядом нет подписи */
export function LockTimer({ lockAt, forcedLocked, compact }: { lockAt: string; forcedLocked?: boolean; compact?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2 rounded-sm border border-line bg-ink px-2 py-1 text-[12px]">
      {!compact && <span className="text-mute">{tt('Приём закроется через')}</span>}
      <LockClock lockAt={lockAt} forcedLocked={forcedLocked} />
    </span>
  );
}

export function LockIcon({ className }: { className?: string }) {
  return <Glyph name="lock" className={className} />;
}
