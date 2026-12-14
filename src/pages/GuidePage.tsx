import clsx from 'clsx';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { SectionIcon } from '../components/icons';
import { Briefing, BriefingLayout, RewardRow } from '../components/Briefing';
import { openWelcome, useGuideChapters, useGuideFacts } from '../components/guide';
import { money, num } from '../lib/format';

/** Вкладка «Как играть»: полный разбор механик; на телефоне — главы-чипы и одна прокручиваемая панель */
export function GuidePage() {
  const chapters = useGuideChapters();
  const f = useGuideFacts();
  const [active, setActive] = useState(chapters[0].id);
  const cur = chapters.find((c) => c.id === active) ?? chapters[0];

  const briefing = (
    <Briefing
      title="Коротко о главном"
      headline={<>Подписка {f.price}/мес · 90% банка — игрокам</>}
      points={[<>Угадай этапы турнира — меньше ошибок, больше приз.</>, <>Стаж подписки даёт бонус к очкам и защиту от ошибки.</>, <>Очки копятся в сезон — топ делит фонд.</>]}
      rewardLabel="Что можно забрать"
      reward={
        <>
          <RewardRow label="Куш за 0 ошибок" value={`${f.pcts[0]}% банка + перенос`} accent />
          <RewardRow label="1–4 ошибки" value={`${f.pcts.slice(1).join(' / ')}%`} />
          <RewardRow label="Бонус стажа" value={`до +${num(f.maxBonus)}%`} />
          {f.firstPrize > 0 && <RewardRow label="Чемпион сезона" value={money(f.firstPrize)} accent />}
          <button onClick={openWelcome} className="mt-2.5 h-9 w-full rounded border border-line-2 text-[12px] font-semibold uppercase tracking-[0.06em] text-fog hover:border-gold/60 hover:text-white">
            Показать приветствие
          </button>
        </>
      }
    />
  );

  return (
    <div className="phone-fit gap-1.5 lg:gap-3">
      <div className="flex shrink-0 items-center gap-2">
        <SectionIcon name="guide" className="h-4 w-4 text-gold sm:h-5 sm:w-5" />
        <h1 className="font-display text-[15px] font-semibold uppercase leading-none tracking-[0.03em] text-white sm:text-2xl">Как играть</h1>
        <Link to="/tournaments" className="ml-auto whitespace-nowrap text-[12px] font-semibold text-gold hover:underline">
          К прогнозам →
        </Link>
      </div>
      <BriefingLayout fit briefing={briefing}>
        <div className="flex min-h-0 flex-1 flex-col gap-2 md:grid md:grid-cols-[220px_minmax(0,1fr)] md:grid-rows-[minmax(0,1fr)] md:gap-3">
          <nav className="no-scrollbar flex shrink-0 gap-1 overflow-x-auto md:flex-col md:overflow-visible" aria-label="Главы гида">
            {chapters.map((c, i) => (
              <button
                key={c.id}
                onClick={() => setActive(c.id)}
                className={clsx(
                  'flex min-w-0 shrink-0 items-center gap-2 whitespace-nowrap rounded-sm border px-2.5 py-1.5 text-left text-[12px] font-semibold transition md:text-[13px]',
                  active === c.id ? 'border-gold/60 bg-gold/10 text-gold' : 'border-line text-mute hover:text-white',
                )}
              >
                <span className="num text-[10px] opacity-70">{String(i + 1).padStart(2, '0')}</span>
                <span className="min-w-0 truncate">{c.nav ?? c.title}</span>
              </button>
            ))}
          </nav>
          <article className="phone-scroll rounded-md border border-line bg-[#11161F] p-3 text-[13px] leading-relaxed text-fog sm:p-4 sm:text-sm" aria-live="polite">
            <h2 className="mb-2 font-display text-[17px] font-semibold uppercase tracking-[0.03em] text-white sm:text-xl">{cur.title}</h2>
            {cur.body}
          </article>
        </div>
      </BriefingLayout>
    </div>
  );
}
