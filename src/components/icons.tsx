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

export function UserIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className ?? 'h-4 w-4'} fill="none" stroke="currentColor" strokeWidth={1.8} aria-hidden>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" />
    </svg>
  );
}
