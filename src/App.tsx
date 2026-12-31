import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { BrowserRouter, MemoryRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';

// VITE_ROUTER=memory — для встраивания в песочницы (iframe без управляемого URL)
const Router = import.meta.env.VITE_ROUTER === 'memory' ? MemoryRouter : BrowserRouter;
import { MotionConfig } from 'framer-motion';
import { AppProvider, useApp } from './lib/app-context';
import { notePlace } from './lib/next';
import { SiteLayout } from './components/Layout';
import { LoadError, Loader } from './components/ui';
import { TournamentsPage } from './pages/TournamentsPage';
import { TournamentPage } from './features/pickem/TournamentPage';
import { SeasonPage } from './pages/SeasonPage';
import { ClubPage } from './pages/ClubPage';
import { PayoutsPage } from './pages/PayoutsPage';
import { PaymentPage } from './pages/PaymentPage';
import { SupportPage } from './pages/SupportPage';
import { LoginPage } from './pages/LoginPage';
import { AccountPage } from './pages/AccountPage';
import { GuidePage } from './pages/GuidePage';
import { CupPage } from './pages/CupPage';
import { useLang } from './i18n';
import { NotFoundPage } from './pages/NotFoundPage';
// блог и правовые страницы — отдельными чанками
const LegalPage = lazy(() => import('./pages/LegalPage').then((m) => ({ default: m.LegalPage })));
const BlogPage = lazy(() => import('./pages/BlogPage').then((m) => ({ default: m.BlogPage })));
const BlogPostPage = lazy(() => import('./pages/BlogPage').then((m) => ({ default: m.BlogPostPage })));
const lazyEl = (el: ReactNode) => <Suspense fallback={<Loader />}>{el}</Suspense>;
import { routerBase } from './seo/boot';
import { URL_ROUTING } from './seo/config';

// админка грузится отдельным чанком — и только админу
const AdminApp = lazy(() => import('./admin/AdminApp'));

/**
 * Гостя отправляет войти, остальным отвечает «страница не найдена»: код админки они даже не скачивают.
 * Это удобство, а не защита — права проверяет сервер. second_factor приходит только админам: код вводят уже в админке.
 */
function AdminGate() {
  const { ready, session, club, authError, clubError, refreshClub, retryAuth } = useApp();
  if (club?.is_admin || club?.second_factor) return lazyEl(<AdminApp />);
  if (session && !club && clubError) return <SiteLayout><LoadError error={clubError} retry={refreshClub} /></SiteLayout>;
  if (!session && authError) return <SiteLayout><LoadError error={authError} retry={retryAuth} /></SiteLayout>;
  if (!ready || (session && !club)) return <Loader />;
  return session ? <SiteLayout><NotFoundPage /></SiteLayout> : <Navigate to="/login" replace />;
}

/** Запоминает, откуда ушли на вход, — одно место для всех кнопок «Войти» */
function PlaceTracker() {
  const { pathname, search } = useLocation();
  useEffect(() => notePlace(pathname + search), [pathname, search]);
  return null;
}

export function App() {
  // смена языка перемонтирует маршруты (адрес сохраняется) — все тексты, включая константы-геттеры, пересчитываются
  const { lang } = useLang();
  return (
    <MotionConfig reducedMotion="user">
      <AppProvider>
        {/* реальные URL: basename /{язык}; смена языка перемонтирует роутер с новым basename, путь сохраняется */}
        <Router key={URL_ROUTING ? lang : 'memory'} basename={URL_ROUTING ? routerBase(lang) : undefined}>
          <PlaceTracker />
          {/* песочница: перемонтируются только маршруты — текущий экран сохраняется */}
          <Routes key={URL_ROUTING ? 'routes' : lang}>
            <Route element={<SiteLayout />}>
              <Route index element={<TournamentsPage />} />
              <Route path="tournaments" element={<TournamentsPage />} />
              <Route path="tournaments/:slug" element={<TournamentPage />} />
              <Route path="season" element={<SeasonPage />} />
              <Route path="cup" element={<CupPage />} />
              <Route path="club" element={<ClubPage />} />
              <Route path="payment" element={<PaymentPage />} />
              <Route path="payouts" element={<PayoutsPage />} />
              <Route path="account" element={<AccountPage />} />
              <Route path="guide" element={<GuidePage />} />
              <Route path="login" element={<LoginPage />} />
              <Route path="support" element={<SupportPage />} />
              <Route path="blog" element={lazyEl(<BlogPage />)} />
              <Route path="blog/:slug" element={lazyEl(<BlogPostPage />)} />
              <Route path="privacy" element={lazyEl(<LegalPage doc="privacy" />)} />
              <Route path="terms" element={lazyEl(<LegalPage doc="terms" />)} />
              <Route path="*" element={<NotFoundPage />} />
            </Route>
            <Route path="admin/*" element={<AdminGate />} />
          </Routes>
        </Router>
      </AppProvider>
    </MotionConfig>
  );
}
