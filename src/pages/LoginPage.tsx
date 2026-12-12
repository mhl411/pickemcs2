import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { Button, Field, Panel } from '../components/ui';
import { Logo } from '../components/Layout';

export function LoginPage() {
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
        toast('Демо-вход выполнен', 'success');
        nav('/tournaments');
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
        {session ? (
          <div className="space-y-4">
            <div className="text-sm text-fog">
              Вы вошли как <b className="text-white">{session.email}</b>
            </div>
            <Button variant="outline" onClick={() => api.signOut().then(() => nav('/tournaments'))}>
              Выйти
            </Button>
          </div>
        ) : sent ? (
          <div className="text-sm leading-relaxed text-fog">
            Ссылка для входа отправлена на <b className="text-white">{email}</b>. Откройте письмо на этом устройстве.
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <h1 className="font-display text-2xl text-white">Вход в клуб</h1>
            <p className="text-sm text-mute">Без пароля: отправим одноразовую ссылку на e-mail. Steam и реквизиты привязываются в профиле игрока.</p>
            <Field label="E-mail">
              <input className="field" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
            </Field>
            <Button type="submit" className="w-full" loading={busy}>
              {api.mode === 'demo' ? 'Войти (демо)' : 'Получить ссылку'}
            </Button>
          </form>
        )}
      </Panel>
    </div>
  );
}
