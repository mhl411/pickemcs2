import clsx from 'clsx';
import { memo, useState } from 'react';
import type { Team } from '../lib/types';

/**
 * Эмблема команды. Если в базе указан logo_url — показываем его,
 * иначе рисуем тактический щит с тегом в цвете команды.
 */
export const TeamLogo = memo(function TeamLogo({ team, size = 40, className }: { team: Pick<Team, 'tag' | 'color' | 'logo_url' | 'name'> | null | undefined; size?: number; className?: string }) {
  const [broken, setBroken] = useState(false);
  if (!team) {
    return (
      <div
        className={clsx('grid place-items-center rounded-lg border border-dashed border-line text-mute', className)}
        style={{ width: size, height: size }}
        aria-hidden
      >
        ?
      </div>
    );
  }
  if (team.logo_url && !broken) {
    return (
      <img
        src={team.logo_url}
        alt={team.name}
        width={size}
        height={size}
        loading="lazy"
        onError={() => setBroken(true)}
        className={clsx('object-contain', className)}
        style={{ width: size, height: size }}
      />
    );
  }
  const id = `g-${team.tag}`;
  const fs = team.tag.length > 3 ? 16 : 20;
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} className={clsx('shrink-0', className)} role="img" aria-label={team.name}>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={team.color} stopOpacity="0.95" />
          <stop offset="1" stopColor={team.color} stopOpacity="0.35" />
        </linearGradient>
      </defs>
      <path d="M32 3 57 12v20c0 15-11 25-25 29C18 57 7 47 7 32V12Z" fill="#0B0E14" stroke={`url(#${id})`} strokeWidth="3" />
      <path d="M32 10 51 17v15c0 11-8 19-19 22-11-3-19-11-19-22V17Z" fill={`url(#${id})`} opacity="0.18" />
      <path d="M14 20h36" stroke={team.color} strokeOpacity="0.5" strokeWidth="1.5" />
      <text
        x="32"
        y="40"
        textAnchor="middle"
        fontFamily="Oswald, Arial Narrow, sans-serif" fontWeight="600"
        fontSize={fs}
        fill="#fff"
        style={{ letterSpacing: '0.5px' }}
      >
        {team.tag}
      </text>
    </svg>
  );
});
