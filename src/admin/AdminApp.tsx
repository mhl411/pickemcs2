import { useSeo } from '../seo/useSeo';
import { LangSwitcher } from '../components/LangSwitcher';
import { SiteFooter } from '../components/SiteFooter';
import { AdminCup } from './AdminCup';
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
import { t as tt, tr } from '../i18n';

/**
 * Зеркальная админ-панель: вкладки строятся из того же массива SECTIONS,
 * что и навигация сайта, поэтому названия совпадают буква в букву.
 * Доступ проверяется сервером (RLS + is_admin() в RPC); здесь — только UX-гейт.
 */
export default function AdminApp() {
  const { ready, session, club } = useApp();
  useSeo({ kind: 'admin' }); // noindex, закрыто и в robots.txt

  return (
    <div className="min-h-dvh">
      {api.mode === 'demo' && <DemoBanner />}
      <header className="sticky top-0 z-40 border-b border-line bg-[#0b0f17]">
        <ScrollReset />
        <div className="safe-x mx-auto flex max-w-[1640px] items-center gap-4 py-3">
          <Logo />
          <span className="hidden rounded-sm border border-gold/60 bg-gold/10 px-2 py-0.5 text-[10px] min-[400px]:inline font-bold uppercase tracking-[0.2em] text-gold">Admin</span>
          <LangSwitcher className="ml-auto" />
          <Link to="/tournaments" className="whitespace-nowrap text-xs font-bold uppercase tracking-wider text-mute hover:text-white" title={tt('← На сайт')} aria-label={tt('← На сайт')}>
            <span className="sm:hidden">←</span>
            <span className="hidden sm:inline">{tt('← На сайт')}</span>
          </Link>
        </div>
        <div className="safe-x mx-auto hidden max-w-[1640px] pb-2 lg:block">
          <SectionNav base="/admin" />
        </div>
      </header>
      <main className="safe-x mx-auto max-w-[1640px] py-3 pb-[calc(64px+env(safe-area-inset-bottom))] sm:py-4 md:pb-[max(1rem,env(safe-area-inset-bottom))]">
        {!ready ? (
          <Loader />
        ) : !session || !club?.is_admin ? (
          <Empty title={tt('Доступ только для администраторов')}>{tr('Войдите под учётной записью из таблицы <0>admins</0>. <1>Войти</1>', {}, [<code className="font-mono" />, <Link to="/login" className="text-gold" />])}</Empty>
        ) : (
          <Routes>
            <Route index element={<Navigate to="tournaments" replace />} />
            <Route path="tournaments" element={<AdminTournaments />} />
            <Route path="season" element={<AdminSeason />} />
            <Route path="cup" element={<AdminCup />} />
            <Route path="club" element={<AdminClub />} />
            <Route path="payment" element={<Navigate to="../club" replace />} />
            <Route path="payouts" element={<AdminPayouts />} />
            <Route path="tournaments/teams" element={<AdminTeams />} />
            <Route path="guide" element={<AdminGuide />} />
            {/* адрес абсолютный: относительный внутри path="*" дописывается к неверному пути и зацикливается */}
            <Route path="*" element={<Navigate to="/admin/tournaments" replace />} />
          </Routes>
        )}
      </main>
      <div className="pb-[calc(54px+env(safe-area-inset-bottom))] lg:pb-0">
        <SiteFooter />
      </div>
      <PhoneTabBar base="/admin" fixed />
      <WelcomeHost auto={false} />
    </div>
  );
}
