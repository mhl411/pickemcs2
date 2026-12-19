import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLang, type Lang, t as tt } from '../i18n';
import { useSeo } from '../seo/useSeo';
import { BRAND, siteUrl } from '../seo/config';
import { Loader } from '../components/ui';
import { dateShort } from '../lib/format';
import { LEGAL_UPDATED, type LegalContent } from '../legal/types';

// тексты грузятся отдельным чанком только при открытии страницы
const LOADERS: Record<Lang, () => Promise<{ default: LegalContent }>> = {
  ru: () => import('../legal/ru'),
  en: () => import('../legal/en'),
  'pt-BR': () => import('../legal/pt-BR'),
  'zh-CN': () => import('../legal/zh-CN'),
  pl: () => import('../legal/pl'),
};

/** Оператор и контакт — только из .env (VITE_LEGAL_ENTITY, VITE_CONTACT_EMAIL) */
function fills() {
  const env = import.meta.env;
  const entity = (env.VITE_LEGAL_ENTITY as string | undefined) || BRAND;
  const email = (env.VITE_CONTACT_EMAIL as string | undefined) || '';
  const site = siteUrl().replace(/^https?:\/\//, '') || 'CS2 Pick\'Em Club';
  return { entity, email, site };
}

function Fill({ text }: { text: string }) {
  const { entity, email, site } = fills();
  return (
    <>
      {text.split(/(\{entity\}|\{email\}|\{support\}|\{site\})/).map((part, i) =>
        part === '{entity}' ? (
          <b key={i} className="font-semibold text-white">{entity}</b>
        ) : part === '{email}' ? (
          email ? <a key={i} href={`mailto:${email}`} className="text-gold hover:underline">{email}</a> : <span key={i} className="text-gold">{tt('e-mail поддержки (укажите VITE_CONTACT_EMAIL)')}</span>
        ) : part === '{support}' ? (
          <Link key={i} to="/account?tab=support" className="text-gold hover:underline">{tt('техподдержку сайта')}</Link>
        ) : part === '{site}' ? (
          <span key={i} className="text-white">{site}</span>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}

export function LegalPage({ doc }: { doc: 'privacy' | 'terms' }) {
  useSeo({ kind: doc });
  const { lang } = useLang();
  const [content, setContent] = useState<LegalContent | null>(null);
  useEffect(() => {
    let alive = true;
    void LOADERS[lang]().then((m) => alive && setContent(m.default));
    return () => {
      alive = false;
    };
  }, [lang]);
  if (!content) return <Loader />;
  const d = content[doc];

  return (
    <div className="phone-fit">
      <article className="phone-scroll mx-auto w-full max-w-3xl rounded-md border border-line bg-[#11161F] p-4 text-[14px] leading-relaxed text-fog sm:p-6 sm:text-[15px]">
        <h1 className="font-display text-2xl font-semibold uppercase tracking-[0.02em] text-white sm:text-3xl">{d.title}</h1>
        <p className="mt-1 text-[12px] text-mute">
          {content.updatedLabel}: <time dateTime={LEGAL_UPDATED}>{dateShort(LEGAL_UPDATED)}</time>
        </p>
        <p className="mt-4"><Fill text={d.intro} /></p>
        <nav aria-label={content.tocLabel} className="mt-4 rounded border border-line bg-[#0f141d] p-3 text-[13px]">
          <div className="label mb-1.5">{content.tocLabel}</div>
          <ol className="list-decimal space-y-0.5 pl-5">
            {d.sections.map((s, i) => (
              <li key={i}>
                <a href={`#s${i + 1}`} className="hover:text-white">{s.h}</a>
              </li>
            ))}
          </ol>
        </nav>
        {d.sections.map((s, i) => (
          <section key={i} id={`s${i + 1}`} className="mt-5 scroll-mt-2">
            <h2 className="font-display text-lg font-semibold text-white">{i + 1}. {s.h}</h2>
            {s.list && (
              <ul className="mt-2 list-disc space-y-1 pl-5 marker:text-gold">
                {s.list.map((x, j) => (
                  <li key={j}><Fill text={x} /></li>
                ))}
              </ul>
            )}
            {s.p?.map((x, j) => (
              <p key={j} className="mt-2"><Fill text={x} /></p>
            ))}
          </section>
        ))}
        <p className="mt-6 border-t border-line pt-3 text-[13px]">
          <Link to={doc === 'privacy' ? '/terms' : '/privacy'} className="text-gold hover:underline">
            {doc === 'privacy' ? tt('Условия использования') : tt('Политика конфиденциальности')} →
          </Link>
        </p>
      </article>
    </div>
  );
}
