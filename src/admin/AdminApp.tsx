import { WelcomeHost } from '../components/guide';
import { AdminGuide } from './AdminGuide';
import { Link, Navigate, Route, Routes } from 'react-router-dom';
import { useApp } from '../lib/app-context';
import { api } from '../lib/api';
import { DemoBanner, Logo, PhoneTabBar, ScrollReset, SectionNav } from '../components/Layout';
import { Empty, Loader } from '../components/ui';
import { AdminTournaments } from './AdminTournaments';
import { AdminSeason } from './AdminSeason';
import { AdminClub } from './AdminClub';
import { AdminPayouts } from './AdminPayouts';
import { AdminTeams } from './AdminTeams';

/**
 * Зеркальная админ-панель: вкладки строятся из того же массива SECTIONS,
 * что и навигация сайта, поэтому названия совпадают буква в букву.
 * Доступ проверяется сервером (RLS + is_admin() в RPC); здесь — только UX-гейт.
 */
export default function AdminApp() {
  const { ready, session, club } = useApp();

  return (
    <div className="min-h-dvh">
      {api.mode === 'demo' && <DemoBanner />}
      <header className="sticky top-0 z-40 border-b border-line bg-[#0b0f17]">
        <ScrollReset />
        <div className="safe-x mx-auto flex max-w-[1640px] items-center gap-4 py-3">
          <Logo />
          <span className="rounded-sm border border-gold/60 bg-gold/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.2em] text-gold">Admin</span>
          <div className="hidden min-w-0 flex-1 min-[1560px]:block">
            <SectionNav base="/admin" layoutKey="admin" />
          </div>
          <Link to="/tournaments" className="ml-auto whitespace-nowrap text-xs font-bold uppercase tracking-wider text-mute hover:text-white">
            ← На сайт
          </Link>
        </div>
        <div className="safe-x mx-auto hidden max-w-[1640px] pb-2 md:max-[1559px]:block">
          <SectionNav base="/admin" layoutKey="admin-m" />
        </div>
      </header>
      <main className="safe-x mx-auto max-w-[1640px] py-3 pb-[calc(64px+env(safe-area-inset-bottom))] sm:py-4 md:pb-[max(1rem,env(safe-area-inset-bottom))]">
        {!ready ? (
          <Loader />
        ) : !session || !club?.is_admin ? (
          <Empty title="Доступ только для администраторов">
            Войдите под учётной записью из таблицы <code className="font-mono">admins</code>.{' '}
            <Link to="/login" className="text-gold">
              Войти
            </Link>
          </Empty>
        ) : (
          <Routes>
            <Route index element={<Navigate to="tournaments" replace />} />
            <Route path="tournaments" element={<AdminTournaments />} />
            <Route path="season" element={<AdminSeason />} />
            <Route path="club" element={<AdminClub />} />
            <Route path="payouts" element={<AdminPayouts />} />
            <Route path="tournaments/teams" element={<AdminTeams />} />
            <Route path="guide" element={<AdminGuide />} />
            <Route path="*" element={<Navigate to="tournaments" replace />} />
          </Routes>
        )}
      </main>
      <PhoneTabBar base="/admin" fixed />
      <WelcomeHost auto={false} />
    </div>
  );
}
