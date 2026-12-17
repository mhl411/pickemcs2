import { Link } from 'react-router-dom';
import { useSeo } from '../seo/useSeo';
import { t as tt } from '../i18n';

/**
 * Честный 404: на хостинге неизвестный адрес отдаёт 404.html со статусом 404,
 * приложение показывает этот экран (noindex) вместо тихого редиректа на главную.
 */
export function NotFoundPage() {
  useSeo({ kind: 'notfound' });
  return (
    <div className="grid h-full place-items-center p-4">
      <div className="max-w-md text-center">
        <div className="num font-display text-[72px] font-bold leading-none text-gold">404</div>
        <h1 className="mt-2 font-display text-xl font-semibold uppercase tracking-[0.03em] text-white sm:text-2xl">{tt('Страница не найдена')}</h1>
        <p className="mt-2 text-sm text-fog">{tt('Такой страницы нет или турнир удалён. Вернитесь к списку турниров Counter-Strike 2.')}</p>
        <Link to="/" className="mt-4 inline-flex h-11 items-center justify-center rounded bg-gold px-5 font-display text-sm font-semibold uppercase tracking-[0.06em] text-ink hover:brightness-110">
          {tt('На главную')}
        </Link>
      </div>
    </div>
  );
}
