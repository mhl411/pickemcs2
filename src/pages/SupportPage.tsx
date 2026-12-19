import { Link } from 'react-router-dom';
import { useApp } from '../lib/app-context';
import { useSeo } from '../seo/useSeo';
import { useSubscription } from '../hooks/useSubscription';
import { Loader } from '../components/ui';
import { SupportDesk } from '../components/support';
import { ProBadge } from '../components/pro';
import { rememberNext } from '../lib/next';
import { t as tt } from '../i18n';

/** Техподдержка: отдельная страница (ссылка в подвале). Без входа — объяснение и вход с возвратом сюда. */
export function SupportPage() {
  useSeo({ kind: 'support' });
  const { session, ready } = useApp();
  const { hasProAccess } = useSubscription();
  if (!ready) return <Loader />;
  return (
    <div className="mx-auto w-full max-w-3xl space-y-3 overflow-y-auto py-2">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="font-display text-xl font-semibold uppercase tracking-[0.03em] text-white sm:text-2xl">{tt('Поддержка')}</h1>
        {hasProAccess && (
          <span className="flex items-center gap-1.5 rounded-sm border border-[#10B981]/60 px-1.5 py-px text-[11px] font-semibold text-[#10B981]">
            <ProBadge /> {tt('Приоритетная поддержка')}
          </span>
        )}
      </div>
      <p className="text-[13px] leading-relaxed text-[#9CA3AF]">{tt('Напишите нам здесь — ответ придёт в эту же переписку. Обычно отвечаем в течение суток.')}</p>
      {session ? (
        <SupportDesk />
      ) : (
        <div className="rounded-md border border-line bg-[#121824] p-4 text-[14px] text-fog">
          <p>{tt('Чтобы написать в поддержку и получить ответ, войдите в аккаунт — это займёт минуту.')}</p>
          <Link
            to="/login"
            onClick={() => rememberNext('/support')}
            className="mt-3 inline-flex h-10 items-center rounded bg-gold px-4 font-display text-[13px] font-semibold uppercase text-ink"
          >
            {tt('Войти и написать')}
          </Link>
        </div>
      )}
    </div>
  );
}
