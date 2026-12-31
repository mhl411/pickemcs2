import type { SectionKey } from '../lib/constants';

/** Тематические иконки разделов: прицел-сетка, лидерборд, пропуск клуба, сейф выплат, щит команды */
export function SectionIcon({ name, className }: { name: SectionKey | 'payment'; className?: string }) {
  const p = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'square' as const, strokeLinejoin: 'miter' as const };
  return (
    <svg viewBox="0 0 24 24" className={className ?? 'h-4 w-4'} aria-hidden>
      {name === 'tournaments' && (
        <>
          <path {...p} d="M3 5h5v4H3zM3 15h5v4H3zM16 10h5v4h-5z" />
          <path {...p} d="M8 7h3v10H8M11 12h5" />
        </>
      )}
      {name === 'season' && (
        <>
          <path {...p} d="M4 20V13h4v7M10 20V8h4v12M16 20v-9h4v9" />
          <path {...p} d="M10.5 4.5 12 3l1.5 1.5" />
        </>
      )}
      {name === 'club' && (
        <>
          <rect {...p} x="3" y="6" width="18" height="13" rx="1.5" />
          <path {...p} d="M3 10h18M7 15h4" />
          <path {...p} d="m16 13.5 1 2 2 .3-1.5 1.4.4 2-1.9-1-1.9 1 .4-2-1.5-1.4 2-.3Z" strokeWidth={1.2} />
        </>
      )}
      {name === 'cup' && (
        <>
          <path {...p} d="M7 4h10v5a5 5 0 0 1-10 0V4Z" />
          <path {...p} d="M7 6H4v1.5A3.5 3.5 0 0 0 7.5 11M17 6h3v1.5A3.5 3.5 0 0 1 16.5 11M12 14v3M8.5 20h7M10 17h4l.5 3h-5z" />
        </>
      )}
      {name === 'guide' && (
        <>
          <path {...p} d="M4 5.5C6.5 4.5 9 4.5 12 6c3-1.5 5.5-1.5 8-.5V19c-2.5-1-5-1-8 .5-3-1.5-5.5-1.5-8-.5Z" />
          <path {...p} d="M12 6v13.5" />
        </>
      )}
      {name === 'payment' && (
        <>
          <path {...p} d="M4 7h15v12H4zM4 7l11-3v3" />
          <path {...p} d="M15 11.5h4v3h-4z" />
        </>
      )}
      {name === 'payouts' && (
        <>
          <rect {...p} x="3" y="5" width="18" height="14" rx="1.5" />
          <circle {...p} cx="14" cy="12" r="3" />
          <path {...p} d="M14 9v-1M14 16v-1M6 9v6" />
        </>
      )}
    </svg>
  );
}

export type GlyphName = 'check' | 'close' | 'arrow' | 'refresh' | 'info' | 'lock' | 'unlock' | 'share' | 'chevron' | 'shield' | 'help' | 'warn' | 'edit';

const GLYPHS: Record<GlyphName, string> = {
  check: 'm5 12.5 4.5 4.5L19 7.5',
  close: 'M6 6l12 12M18 6 6 18',
  arrow: 'M5 12h13M13 6l6 6-6 6',
  refresh: 'M19.5 12a7.5 7.5 0 1 1-2.2-5.3L20 9M20 4v5h-5',
  info: 'M12 11v6M12 7.2v.1M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  lock: 'M5 11h14v9H5zM8 11V8a4 4 0 0 1 8 0v3',
  unlock: 'M5 11h14v9H5zM8 11V8a4 4 0 0 1 7.6-1.7',
  share: 'M12 15V4M8 7.5 12 3.5l4 4M5 12v8h14v-8',
  chevron: 'm6 9 6 6 6-6',
  shield: 'M12 3 19 6v5.5c0 4.3-2.9 7.9-7 9.5-4.1-1.6-7-5.2-7-9.5V6ZM8.8 12.2l2.3 2.3 4.2-4.6',
  help: 'M9 9.2A3 3 0 1 1 13.2 12c-.8.4-1.2 1-1.2 1.9v.4M12 17.6v.1',
  warn: 'M12 4 21 19.5H3ZM12 10v4.5M12 16.8v.1',
  edit: 'M4 20v-4L15.5 4.5l4 4L8 20ZM13 7l4 4',
};

/** Служебные знаки интерфейса одним штрихом — вместо символов ✓ ✕ ▸ ↻ из шрифта */
export function Glyph({ name, className }: { name: GlyphName; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className ?? 'h-4 w-4'} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square" aria-hidden>
      <path d={GLYPHS[name]} />
    </svg>
  );
}

export function UserIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className ?? 'h-4 w-4'} fill="none" stroke="currentColor" strokeWidth={1.8} aria-hidden>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" />
    </svg>
  );
}

/** Пункт проверки: выполнено — галочка, нет — пустой круг */
export function CheckMark({ ok }: { ok: boolean }) {
  return ok ? <Glyph name="check" className="h-3.5 w-3.5 shrink-0" /> : <span className="mx-px h-3 w-3 shrink-0 rounded-full border border-current" aria-hidden />;
}
