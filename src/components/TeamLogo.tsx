import { t as tt } from '../i18n';
import clsx from 'clsx';
import { memo, useState } from 'react';
import type { Team } from '../lib/types';
import { localLogo } from '../lib/team-logos';

/**
 * Эмблема команды. Источники по очереди: logo_url из базы (админка) → локальный файл
 * из src/assets/team-logos → тактический щит с тегом в цвете команды.
 * Если картинка не загрузилась (onError) — переходим к следующему источнику, битой иконки не бывает.
 * Растровые/векторные эмблемы лежат на светлой стальной подложке, чтобы тёмные логотипы читались на графите.
 */
export const TeamLogo = memo(function TeamLogo({
  team,
  size = 40,
  className,
  plate = true,
}: {
  team: Pick<Team, 'tag' | 'color' | 'logo_url' | 'name'> | null | undefined;
  size?: number;
  className?: string;
  /** подложка под картинку (по умолчанию включена) */
  plate?: boolean;
}) {
  const [failed, setFailed] = useState<string[]>([]);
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
  const src = [team.logo_url, localLogo(team)].find((u): u is string => !!u && !failed.includes(u));
  if (src) {
    const pad = Math.max(2, Math.round(size * 0.12));
    return (
      <span
        className={clsx('relative inline-grid shrink-0 place-items-center overflow-hidden', plate && 'rounded-[22%] ring-1 ring-white/10', className)}
        style={{
          width: size,
          height: size,
          padding: plate ? pad : 0,
          // светлая сталь в центре + цветной отсвет команды: тёмные и чёрно-белые логотипы не сливаются с фоном
          background: plate ? `radial-gradient(circle at 50% 40%, #3a4558 0%, #232c3b 62%, ${team.color}33 100%)` : undefined,
        }}
        title={team.name}
      >
        <img
          src={src}
          alt={tt('Логотип команды {name}', { name: team.name })}
          width={size}
          height={size}
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => setFailed((f) => [...f, src])}
          className="h-full w-full object-contain"
          style={{ filter: plate ? 'drop-shadow(0 0 0.5px rgb(255 255 255 / 0.55)) drop-shadow(0 1px 2px rgb(0 0 0 / 0.45))' : undefined }}
        />
      </span>
    );
  }
  const id = `g-${team.tag}`;
  const fs = team.tag.length > 3 ? 16 : 20;
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} className={clsx('shrink-0', className)} role="img" aria-label={tt('Логотип команды {name}', { name: team.name })}>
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
