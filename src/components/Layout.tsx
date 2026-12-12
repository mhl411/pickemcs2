import clsx from 'clsx';
import { motion } from 'framer-motion';
import { NavLink, Outlet, Link, useLocation } from 'react-router-dom';
import { SECTIONS } from '../lib/constants';
import { useApp } from '../lib/app-context';
import { api } from '../lib/api';
import { money, plural } from '../lib/format';
import { TierBadge, TierIcon } from './club';

export function Logo() {
  return (
    <Link to="/" className="flex shrink-0 items-center gap-2.5" aria-label="CS2 Pick'Em Club — на главную">
      <svg viewBox="0 0 40 40" className="h-9 w-9" aria-hidden>
        <path d="M20 2 36 11v18L20 38 4 29V11Z" fill="#131822" stroke="#F59E0B" strokeWidth="2.5" />
        <path d="M13 20.5l5 5 9.5-11" fill="none" stroke="#10B981" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <div className="leading-none">
        <div className="font-display text-[17px] tracking-wide text-white">
          PICK<span className="text-gold">’</span>EM
        </div>
        <div className="font-mono text-[9px] font-bold uppercase tracking-[0.3em] text-mute">CS2 Club</div>
      </div>
    </Link>
  );
}

/** Вкладки разделов. Используется и сайтом, и админкой — поэтому названия идентичны. */
export function SectionNav({ base, layoutKey }: { base: string; layoutKey: string }) {
  return (
    <nav className="no-scrollbar flex gap-1 overflow-x-auto" aria-label="Разделы">
      {SECTIONS.map((s) => (
        <NavLink
          key={s.key}
          to={`${base}/${s.path}`}
          className={({ isActive }) =>
            clsx(
              'relative shrink-0 whitespace-nowrap rounded-lg px-3 py-2 text-[13px] font-bold tracking-wide transition',
              isActive ? 'text-white' : 'text-mute hover:text-fog',
            )
          }
        >
          {({ isActive }) => (
            <>
              {isActive && (
                <motion.span
                  layoutId={`nav-${layoutKey}`}
                  className="absolute inset-0 rounded-lg border border-gold/40 bg-gradient-to-b from-gold/15 to-transparent"
                  transition={{ type: 'spring', damping: 30, stiffness: 400 }}
                />
              )}
              <span className="relative">{s.label}</span>
              {isActive && <span className="absolute inset-x-3 -bottom-px h-0.5 rounded-full bg-gold" />}
            </>
          )}
        </NavLink>
      ))}
    </nav>
  );
}

function HeaderClub() {
  const { session, club } = useApp();
  if (!session) {
    return (
      <Link to="/login" className="rounded-xl border border-gold/50 bg-gold/10 px-3 py-2 text-xs font-bold uppercase tracking-wider text-gold hover:bg-gold/20">
        Войти
      </Link>
    );
  }
  return (
    <div className="flex items-center gap-2">
      <Link
        to="/club"
        className={clsx('flex items-center gap-1.5 rounded-xl border bg-carbon px-2 py-1.5 sm:hidden', club?.gold_frame ? 'border-gold/70' : 'border-line')}
        aria-label={`Выслуга: ${club?.streak_months ?? 0} мес.`}
      >
        <span className="font-display text-sm tabular-nums text-white">{club?.streak_months ?? 0}м</span>
        {club?.tier && <TierIcon tier={club.tier} className="h-4 w-4" />}
      </Link>
      <Link
        to="/club"
        className={clsx(
          'hidden items-center gap-2 rounded-xl border bg-carbon px-2.5 py-1.5 sm:flex',
          club?.gold_frame ? 'border-gold/70 shadow-[0_0_18px_-6px_rgb(245_158_11/0.8)]' : 'border-line',
        )}
        title="Непрерывная выслуга"
      >
        <div className="text-right leading-tight">
          <div className="font-display text-sm tabular-nums text-white">
            {club?.streak_months ?? 0}
            <span className="ml-1 font-sans text-[10px] font-semibold text-mute">
              {plural(club?.streak_months ?? 0, ['мес.', 'мес.', 'мес.'])} подряд
            </span>
          </div>
        </div>
        <TierBadge tier={club?.tier} />
      </Link>
      <Link to="/payouts" className="rounded-xl border border-line bg-carbon px-2.5 py-1.5 text-right leading-tight" title="Призовой баланс">
        <div className="font-mono text-[9px] font-bold uppercase tracking-widest text-mute">Баланс</div>
        <div className="font-display text-sm tabular-nums text-emerald">{money(club?.wallet.available_cents ?? 0)}</div>
      </Link>
      {club?.is_admin && (
        <Link to="/admin/tournaments" className="hidden rounded-xl border border-line px-3 py-2 text-xs font-bold uppercase tracking-wider text-fog hover:border-gold/60 md:block">
          Админ
        </Link>
      )}
    </div>
  );
}

export function SiteLayout() {
  const loc = useLocation();
  const { club } = useApp();
  return (
    <div className="min-h-dvh">
      {api.mode === 'demo' && <DemoBanner />}
      <header className="sticky top-0 z-40 border-b border-line bg-ink/95">
        <div className="safe-x mx-auto flex max-w-[1500px] items-center gap-4 py-3">
          <Logo />
          <div className="hidden min-w-0 flex-1 lg:block">
            <SectionNav base="" layoutKey="site" />
          </div>
          <div className="ml-auto">
            <HeaderClub />
          </div>
        </div>
        <div className="safe-x mx-auto max-w-[1500px] pb-2 lg:hidden">
          <SectionNav base="" layoutKey="site-m" />
        </div>
      </header>
      <motion.main
        key={loc.pathname.split('/')[1]}
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25 }}
        className="safe-x mx-auto max-w-[1500px] py-5 safe-bottom sm:py-8"
      >
        <Outlet />
      </motion.main>
      <footer className="safe-x mx-auto max-w-[1500px] border-t border-line py-6 text-xs text-mute safe-bottom">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span>CS2 Pick’Em Club — конкурс прогнозистов по очкам, без букмекерских коэффициентов.</span>
          {club?.is_admin && (
            <Link to="/admin/tournaments" className="text-gold hover:underline md:hidden">
              Админ-панель
            </Link>
          )}
        </div>
      </footer>
    </div>
  );
}

export function DemoBanner() {
  return (
    <div className="relative z-50 border-b border-gold/30 bg-gold/10 text-amber-100">
      <div className="safe-x mx-auto flex max-w-[1500px] items-center gap-3 py-1.5 text-[11px] font-semibold">
        <span className="hazard h-3 w-6 shrink-0 rounded-sm" aria-hidden />
        <span className="truncate">
          Демо-режим: данные в браузере, расчёт призов и вывод недоступны. Подключите Supabase в <code className="font-mono">.env</code>.
        </span>
      </div>
    </div>
  );
}
