import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { api, type Session } from './api';
import { track } from '../analytics';

/** sign_up / login — один раз на свежий вход (по времени last_sign_in_at), без повторов при перезагрузке */
function trackAuth(s: Session | null) {
  if (!s?.lastSignInAt) return;
  const last = Date.parse(s.lastSignInAt);
  if (Date.now() - last > 120_000) return;
  const key = `pickem.auth.tracked.${s.userId}.${s.lastSignInAt}`;
  try {
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, '1');
  } catch {
    /* ignore */
  }
  const isNew = !!s.createdAt && Math.abs(last - Date.parse(s.createdAt)) < 60_000;
  track(isNew ? 'sign_up' : 'login', { method: 'email_link' });
}
import type { ClubInfo, SubscriptionState } from './types';
import { ERROR_TEXT, errorText } from './errors';
import { t as tt } from '../i18n';

type Tone = 'info' | 'success' | 'error';
interface Toast {
  id: number;
  text: string;
  tone: Tone;
}

interface AppState {
  session: Session | null;
  club: ClubInfo | null;
  /** состояние подписки (тариф free/base/pro, продление, страховки, лиги) — см. useSubscription */
  sub: SubscriptionState | null;
  ready: boolean;
  /** игрок вошёл, но его данные не загрузились: «нет подписки» и «0 $» показывать нельзя */
  clubError: unknown;
  /** не удалось узнать, вошёл ли игрок (сервер входа не отвечает) */
  authError: unknown;
  /** обновляет и клуб, и состояние подписки */
  refreshClub: () => Promise<void>;
  /** повторить проверку входа после authError */
  retryAuth: () => Promise<void>;
  toast: (text: string, tone?: Tone) => void;
  fail: (err: unknown) => void;
}

const Ctx = createContext<AppState | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [club, setClub] = useState<ClubInfo | null>(null);
  const [sub, setSub] = useState<SubscriptionState | null>(null);
  const [ready, setReady] = useState(false);
  const [clubError, setClubError] = useState<unknown>(null);
  const [authError, setAuthError] = useState<unknown>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  /** чьи данные в club и sub; undefined — вход ещё не проверен */
  const owner = useRef<string | null | undefined>(undefined);
  const loadingClub = useRef<Promise<void>>(undefined);
  /** данные игрока не загрузились: повторить, как только вход снова подтвердится */
  const retryClub = useRef(false);
  const admin = useRef(false);
  admin.current = !!club?.is_admin;

  const refreshClub = useCallback(async () => {
    const who = owner.current;
    const [c, s] = await Promise.allSettled([api.getClub(), api.getMySubscription()]);
    if (who !== owner.current) return; // пока ждали, вошёл другой игрок
    // при ошибке остаётся прежнее значение этого же игрока
    if (c.status === 'fulfilled') setClub(c.value);
    if (s.status === 'fulfilled') setSub(s.value);
    setClubError(c.status === 'rejected' ? c.reason : null);
    retryClub.current = [c, s].some((x) => x.status === 'rejected');
  }, []);

  /** Новый вход или выход: чужие данные убираем сразу, свои загружаем один раз */
  const apply = useCallback(
    async (s: Session | null) => {
      setSession(s);
      setAuthError(null);
      const same = owner.current === (s?.userId ?? null);
      if (same && !retryClub.current) return loadingClub.current;
      if (!same) {
        owner.current = s?.userId ?? null;
        setClub(null);
        setSub(null);
        setClubError(null);
      }
      retryClub.current = false;
      loadingClub.current = refreshClub();
      return loadingClub.current;
    },
    [refreshClub],
  );

  const checkAuth = useCallback(async () => {
    try {
      await apply(await api.getSession());
    } catch (e) {
      setAuthError(e);
    }
    setReady(true);
  }, [apply]);

  useEffect(() => {
    void checkAuth();
    return api.onAuthChange((s) => {
      trackAuth(s);
      void apply(s);
    });
  }, [apply, checkAuth]);

  const toast = useCallback((text: string, tone: Tone = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4200);
  }, []);

  const fail = useCallback(
    (err: unknown) => {
      const text = errorText(err, admin.current);
      toast(text, 'error');
      // права пропали, пока админка открыта (второй фактор включили на другом устройстве): она спросит код или закроется
      if (admin.current && text === ERROR_TEXT.FORBIDDEN) void refreshClub();
    },
    [toast, refreshClub],
  );

  // библиотека входа помнит неудачу и на повтор отвечает прежней ошибкой, поэтому страница загружается заново; черновик сетки хранится в браузере
  const retryAuth = useCallback(async () => (navigator.onLine ? location.reload() : fail(new Error('AUTH_OFFLINE'))), [fail]);

  const value = useMemo(
    () => ({ session, club, sub, ready, clubError, authError, refreshClub, retryAuth, toast, fail }),
    [session, club, sub, ready, clubError, authError, refreshClub, retryAuth, toast, fail],
  );

  return (
    <Ctx.Provider value={value}>
      {children}
      <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-0 z-[100] flex flex-col items-center gap-2 safe-bottom px-4 sm:bottom-4 sm:items-end">
        <AnimatePresence>
          {toasts.map((t) => (
            <motion.div
              key={t.id}
              role={t.tone === 'error' ? 'alert' : undefined}
              initial={{ opacity: 0, y: 16, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8 }}
              className={
                'pointer-events-auto w-full max-w-sm rounded-md border px-4 py-3 text-sm font-semibold shadow-2xl shadow-black/60 ' +
                (t.tone === 'error'
                  ? 'border-ruby/50 bg-[#2a1114] text-red-200'
                  : t.tone === 'success'
                    ? 'border-emerald/50 bg-[#0f2a22] text-emerald-200'
                    : 'border-line bg-carbon-2 text-fog')
              }
            >
              {t.text}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </Ctx.Provider>
  );
}

export function useApp(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error(tt('useApp вне AppProvider'));
  return v;
}
