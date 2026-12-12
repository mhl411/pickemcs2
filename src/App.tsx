import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { MotionConfig } from 'framer-motion';
import { AppProvider } from './lib/app-context';
import { SiteLayout } from './components/Layout';
import { Loader } from './components/ui';
import { TournamentsPage } from './pages/TournamentsPage';
import { TournamentPage } from './features/pickem/TournamentPage';
import { SeasonPage } from './pages/SeasonPage';
import { ClubPage } from './pages/ClubPage';
import { PayoutsPage } from './pages/PayoutsPage';
import { TeamsPage } from './pages/TeamsPage';
import { LoginPage } from './pages/LoginPage';

// админка грузится отдельным чанком
const AdminApp = lazy(() => import('./admin/AdminApp'));

export function App() {
  return (
    <MotionConfig reducedMotion="user">
      <AppProvider>
        <BrowserRouter>
          <Routes>
            <Route element={<SiteLayout />}>
              <Route index element={<Navigate to="/tournaments" replace />} />
              <Route path="tournaments" element={<TournamentsPage />} />
              <Route path="tournaments/:slug" element={<TournamentPage />} />
              <Route path="season" element={<SeasonPage />} />
              <Route path="club" element={<ClubPage />} />
              <Route path="payouts" element={<PayoutsPage />} />
              <Route path="teams" element={<TeamsPage />} />
              <Route path="login" element={<LoginPage />} />
              <Route path="*" element={<Navigate to="/tournaments" replace />} />
            </Route>
            <Route
              path="admin/*"
              element={
                <Suspense fallback={<Loader />}>
                  <AdminApp />
                </Suspense>
              }
            />
          </Routes>
        </BrowserRouter>
      </AppProvider>
    </MotionConfig>
  );
}
