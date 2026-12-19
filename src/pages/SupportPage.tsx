import { useSeo } from '../seo/useSeo';
import { useApp } from '../lib/app-context';
import { Loader } from '../components/ui';
import { ChatView, useSupportChat } from '../components/SupportChat';
import { SupportDesk } from '../components/support';
import { t as tt } from '../i18n';

/** Поддержка: онлайн-чат на всю страницу + история обращений (для вошедших) */
export function SupportPage() {
  useSeo({ kind: 'support' });
  const { ready } = useApp();
  if (!ready) return <Loader />;
  return <SupportPanel />;
}

export function SupportPanel() {
  const { session } = useApp();
  const chat = useSupportChat(true);
  return (
    <div className="mx-auto w-full max-w-3xl space-y-3 py-1">
      <div>
        <h1 className="font-display text-xl font-semibold uppercase tracking-[0.03em] text-white sm:text-2xl">{tt('Поддержка')}</h1>
        <p className="mt-1 text-[13px] leading-relaxed text-[#9CA3AF]">{tt('Онлайн-чат с оператором. Если оператора нет на линии, ответ придёт сюда и на вашу почту.')}</p>
      </div>
      <ChatView chat={chat} inline />
      {session && (chat.tickets?.length ?? 0) > 1 && (
        <details className="rounded-md border border-line bg-[#121824] px-3 py-2">
          <summary className="cursor-pointer text-[13px] font-semibold text-fog">{tt('История обращений')}</summary>
          <div className="mt-2">
            <SupportDesk hideCreate />
          </div>
        </details>
      )}
    </div>
  );
}
