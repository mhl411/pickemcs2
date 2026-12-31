import { track } from '../analytics';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useSeo } from '../seo/useSeo';
import { emailLink } from '../seo/boot';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { forgetSent, lastSent, linkAlive, peekNext, rememberSent, takeNext } from '../lib/next';
import { useApp } from '../lib/app-context';
import { useCountdown } from '../hooks/useCountdown';
import { errorText } from '../lib/errors';
import { Button, Field, LoadError, Loader, Panel } from '../components/ui';
import { Logo } from '../components/Layout';
import { t as tt, tr } from '../i18n';

/** Чаще раза в минуту Supabase письма не шлёт */
const RESEND_MS = 60_000;

/** Вход и регистрация: одноразовая ссылка на e-mail. Паролей на сайте нет, сбрасывать нечего */
export function LoginPage() {
  useSeo({ kind: 'login' });
  const { session, ready, authError, retryAuth, toast, fail } = useApp();
  const nav = useNavigate();
  const [badLink, setBadLink] = useState(emailLink.error);
  const [email, setEmail] = useState(() => lastSent()?.email ?? '');
  const [sent, setSent] = useState(() => (emailLink.error || !linkAlive(lastSent()) ? null : lastSent()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const wait = useCountdown(sent && new Date(sent.at + RESEND_MS).toISOString());

  // вошёл, пока страница открыта (ссылка в соседней вкладке, демо), или открыл старую ссылку, уже будучи в аккаунте
  const waiting = useRef(false);
  const back = useRef<string | null>(null);
  useEffect(() => {
    if (!ready) return;
    if (!session) {
      waiting.current = true;
      back.current = peekNext();
    } else if (waiting.current || emailLink.error) {
      emailLink.error = null;
      // сохранённый путь нужен вкладке, которую открыла ссылка из письма: она про вход узнаёт одновременно с этой
      nav((waiting.current && api.mode !== 'demo' ? back.current : takeNext()) ?? '/', { replace: true });
    }
  }, [ready, session, nav]);

  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.signIn(email.trim());
      if (api.mode === 'demo') {
        track('login', { method: 'demo' });
        toast(tt('Демо-вход выполнен'), 'success');
        return;
      }
      emailLink.error = null;
      setBadLink(null);
      if (sent) toast(tt('Новое письмо отправлено'), 'success');
      setSent(rememberSent(email.trim()));
    } catch (err) {
      // сломанную почту сервер входа называет по-английски и без кода
      setError(errorText(/error sending|unexpected_failure/i.test(String(err)) ? 'AUTH_EMAIL_FAILED' : err));
      if (sent && /AUTH_TOO_OFTEN/.test(String(err))) setSent({ ...sent, at: Date.now() });
    } finally {
      setBusy(false);
    }
  };
  const problem = error && (
    <p role="alert" className="rounded border border-ruby/40 bg-ruby/10 px-3 py-2 text-sm text-red-200">
      {error}
    </p>
  );

  return (
    <div className="mx-auto max-w-md py-6">
      <Panel corners className="p-6 sm:p-8">
        <div className="mb-6">
          <Logo />
        </div>
        {!session && authError ? (
          <LoadError title={tt('Не удалось проверить вход')} error={authError} retry={retryAuth} />
        ) : !ready || (session && (waiting.current || badLink)) ? (
          <Loader />
        ) : session ? (
          <div className="space-y-4">
            <h1 className="font-display text-2xl text-white">{tt('Вход в клуб')}</h1>
            <div className="text-sm text-fog">{tr('Вы вошли как {v}', { v: <b className="wrap-anywhere text-white">{session.email}</b> })}</div>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => nav('/')}>{tt('К турнирам')}</Button>
              <Button variant="outline" onClick={() => api.signOut().catch(fail)}>{tt('Выйти')}</Button>
            </div>
          </div>
        ) : sent ? (
          <div className="space-y-4">
            <div>
              <h1 className="font-display text-2xl text-white">{tt('Проверьте почту')}</h1>
              <p className="mt-2 text-sm leading-relaxed text-fog">{tr('Отправили ссылку для входа на {v}.', { v: <b className="wrap-anywhere text-white">{sent.email}</b> })}</p>
              <button
                type="button"
                onClick={() => {
                  forgetSent();
                  setSent(null);
                  setError(null);
                }}
                className="mt-0.5 inline-flex min-h-10 items-center text-sm text-gold underline-offset-2 hover:underline"
              >
                {tt('Изменить адрес')}
              </button>
            </div>
            <ul className="list-disc space-y-1.5 ps-4 text-[13px] leading-relaxed text-fog marker:text-mute">
              <li>{tt('Ссылка работает один раз и в течение часа. Откройте её на этом устройстве.')}</li>
              <li>{tt('Если писем несколько, подойдёт только последнее.')}</li>
              <li>{tt('Письма нет? Проверьте папку «Спам» или отправьте его ещё раз.')}</li>
              <li>{tt('Если вход запросили не вы, ничего не делайте: без письма в аккаунт не войти.')}</li>
            </ul>
            {problem}
            <Button variant="outline" className="w-full" loading={busy} disabled={!wait.done} onClick={() => void send()}>
              {wait.done ? tt('Отправить ещё раз') : <span>{tr('Отправить ещё раз через {n} с', { n: <span className="num">{Math.min(RESEND_MS / 1000, Math.ceil(wait.total / 1000))}</span> })}</span>}
            </Button>
            <Link to="/support" className="inline-flex min-h-10 items-center text-[13px] text-fog underline underline-offset-2 hover:text-white">
              {tt('Написать в поддержку')}
            </Link>
          </div>
        ) : (
          <form onSubmit={send} className="space-y-4">
            {badLink ? (
              <div role="alert">
                <h1 className="font-display text-2xl text-white">{badLink === 'otp_expired' ? tt('Ссылка больше не действует') : tt('Войти по ссылке не получилось')}</h1>
                <p className="mt-2 text-sm leading-relaxed text-fog">
                  {badLink === 'user_banned'
                    ? tt('Аккаунт заблокирован')
                    : badLink === 'otp_expired'
                      ? tt('Она работает один раз и в течение часа: эта уже использована или устарела. Запросите новую — придёт письмо со свежей ссылкой.')
                      : tt('Запросите новую ссылку. Если ошибка повторится, напишите в поддержку.')}
                </p>
              </div>
            ) : (
              <div>
                <h1 className="font-display text-2xl text-white">{tt('Вход в клуб')}</h1>
                <p className="mt-2 text-sm leading-relaxed text-fog">
                  {tt('Пароля на сайте нет, поэтому забыть или сбросить его нельзя. Для каждого входа присылаем на e-mail новую одноразовую ссылку, она действует час. Аккаунт создаётся при первом входе.')}
                </p>
              </div>
            )}
            <Field label="E-mail">
              <input className="field" type="email" name="email" autoComplete="email" maxLength={254} required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
            </Field>
            {problem}
            <Button type="submit" className="w-full" loading={busy}>
              {api.mode === 'demo' ? tt('Войти (демо)') : badLink ? tt('Запросить новую ссылку') : tt('Получить ссылку')}
            </Button>
          </form>
        )}
      </Panel>
    </div>
  );
}
