import clsx from 'clsx';
import { useSeo } from '../seo/useSeo';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Briefing, BriefingLayout, RewardRow } from '../components/Briefing';
import { openWelcome, useGuideChapters, useGuideFacts } from '../components/guide';
import { money, num } from '../lib/format';
import { t as tt } from '../i18n';

/** Вкладка «Как играть»: полный разбор механик; на телефоне — главы-чипы и одна прокручиваемая панель */
export function GuidePage() {
  useSeo({ kind: 'guide' });
  const chapters = useGuideChapters();
  const f = useGuideFacts();
  const [active, setActive] = useState(chapters[0].id);
  const cur = chapters.find((c) => c.id === active) ?? chapters[0];

  const briefing = (
    <Briefing
      title={tt('Коротко о главном')}
      headline={tt('Подписка · {price} / {period}', { price: f.price, period: f.period })}
      points={[<>{tt('Угадай этапы турнира — меньше ошибок, больше приз.')}</>, <>{tt('Стаж подписки даёт бонус к очкам и защиту от ошибки.')}</>, <>{tt('Очки копятся в сезон — топ делит фонд.')}</>]}
      rewardLabel={tt('Что можно забрать')}
      reward={
        <>
          <RewardRow label={tt('Куш за 0 ошибок')} value={tt('{v}% призового фонда + перенос', { v: f.pcts[0] })} accent />
          <RewardRow label={tt('1–4 ошибки')} value={`${f.pcts.slice(1).join(' / ')}%`} />
          <RewardRow label={tt('Бонус стажа')} value={tt('до +{maxBonus}%', { maxBonus: num(f.maxBonus) })} />
          {f.firstPrize > 0 && <RewardRow label={tt('Чемпион сезона')} value={money(f.firstPrize)} accent />}
          <button onClick={openWelcome} className="press mt-3 h-10 w-full rounded-sm border border-line-2 text-[13px] font-semibold text-fog hover:border-fog/50 hover:text-white">{tt('Показать приветствие')}</button>
        </>
      }
    />
  );

  return (
    <div className="phone-fit gap-1.5 lg:gap-3">
      <div className="flex shrink-0 items-center gap-2">
        <h1 className="font-display text-[20px] leading-tight text-white lg:text-[30px] lg:leading-none">{tt('Как играть')}</h1>
        <Link to="/tournaments" className="ml-auto flex min-h-10 items-center whitespace-nowrap text-[13px] font-semibold text-fog underline decoration-line-2 underline-offset-4 hover:text-white">{tt('К прогнозам')}</Link>
      </div>
      <BriefingLayout fit briefing={briefing}>
        <div className="flex min-h-0 flex-1 flex-col gap-2 md:grid md:grid-cols-[220px_minmax(0,1fr)] md:grid-rows-[minmax(0,1fr)] md:gap-8">
          <nav role="tablist" aria-orientation="vertical" className="no-scrollbar flex shrink-0 overflow-x-auto border-b border-line md:flex-col md:self-start md:overflow-visible md:border-b-0" aria-label={tt('Главы гида')}>
            {chapters.map((c) => (
              <button
                key={c.id}
                type="button"
                role="tab"
                id={`tab-${c.id}`}
                aria-selected={active === c.id}
                aria-controls={`guide-${c.id}`}
                onClick={() => setActive(c.id)}
                className={clsx(
                  'relative flex min-h-11 min-w-0 shrink-0 items-center whitespace-nowrap px-3 text-left text-[14px] font-semibold transition-colors duration-150 focus-visible:-outline-offset-2 md:rounded-sm',
                  active === c.id ? 'text-white max-md:after:absolute max-md:after:inset-x-3 max-md:after:bottom-0 max-md:after:h-0.5 max-md:after:bg-gold md:bg-steel' : 'text-mute hover:text-fog',
                )}
              >
                <span className="min-w-0 truncate">{c.nav ?? c.title}</span>
              </button>
            ))}
          </nav>
          {/* все главы в разметке (вкладки) — FAQ и правила доступны поисковикам и скринридерам */}
          {chapters.map((c) => (
            <article
              key={c.id}
              id={`guide-${c.id}`}
              role="tabpanel"
              aria-labelledby={`tab-${c.id}`}
              hidden={c.id !== cur.id}
              className="phone-scroll max-w-[72ch] text-[15px] leading-relaxed text-fog max-lg:pb-16"
            >
              <h2 className="mb-3 font-display text-[20px] text-white sm:text-[26px]">{c.title}</h2>
              {c.body}
            </article>
          ))}
        </div>
      </BriefingLayout>
    </div>
  );
}
