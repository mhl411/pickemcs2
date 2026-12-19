import { track } from '../analytics';
import { useState, type FormEvent } from 'react';
import { useSeo } from '../seo/useSeo';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { takeNext } from '../lib/next';
import { useApp } from '../lib/app-context';
import { Button, Field, Panel } from '../components/ui';
import { Logo } from '../components/Layout';
import { t as tt, tr } from '../i18n';

export function LoginPage() {
  useSeo({ kind: 'login' });
  const { session, toast, fail } = useApp();
  const nav = useNavigate();
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.signIn(email.trim());
      if (api.mode === 'demo') {
        track('login', { method: 'demo' });
        toast(tt('Демо-вход выполнен'), 'success');
        nav(takeNext() ?? '/tournaments');
      } else setSent(true);
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-md py-6">
      <Panel corners className="p-6 sm:p-8">
        <div className="mb-6">
          <Logo />
        </div>
        <h1 className="mb-4 font-display text-2xl text-white">{tt('Вход в клуб')}</h1>
        {session ? (
          <div className="space-y-4">
            <div className="text-sm text-fog">{tr('Вы вошли как {v}', { v: <b className="text-white">{session.email}</b> })}</div>
            <Button variant="outline" onClick={() => api.signOut().then(() => nav('/tournaments'))}>{tt('Выйти')}</Button>
          </div>
        ) : sent ? (
          <div className="text-sm leading-relaxed text-fog">{tr('Ссылка для входа отправлена на {v}. Откройте письмо на этом устройстве.', { v: <b className="text-white">{email}</b> })}</div>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <p className="text-sm text-mute">{tt('Без пароля: отправим одноразовую ссылку на e-mail. Steam и реквизиты привязываются в профиле игрока.')}</p>
            <Field label="E-mail">
              <input className="field" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
            </Field>
            <Button type="submit" className="w-full" loading={busy}>
              {api.mode === 'demo' ? tt('Войти (демо)') : tt('Получить ссылку')}
            </Button>
          </form>
        )}
      </Panel>
    </div>
  );
}
