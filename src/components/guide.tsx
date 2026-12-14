import clsx from 'clsx';
import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { useAsync } from '../hooks/useAsync';
import { money, num } from '../lib/format';
import { DEFAULT_TIER_PCTS } from '../lib/tiers';
import { SectionIcon } from './icons';

/*
 * Приветствие при входе и общие данные гида «Как играть».
 * Все цифры (цена подписки, бонусы стажа, фонд сезона и приз за 1-е место) берутся из базы,
 * доли тиров — по умолчанию лестницы 0–4 ошибок (точные значения каждого турнира — в его банке).
 */

const HIDE_KEY = 'pickem.welcome.hide';
const SEEN_KEY = 'pickem.welcome.seen';

const store = {
  get(k: string, session = false) {
    try {
      return (session ? sessionStorage : localStorage).getItem(k);
    } catch {
      return null;
    }
  },
  set(k: string, v: string | null, session = false) {
    try {
      const s = session ? sessionStorage : localStorage;
      if (v === null) s.removeItem(k);
      else s.setItem(k, v);
    } catch {
      /* приватный режим — просто не запоминаем */
    }
  },
};

/** Живые цифры платформы для приветствия и гида */
export function useGuideFacts() {
  const plans = useAsync(() => api.listPlans(), []);
  const tiers = useAsync(() => api.listTiers(), []);
  const seasons = useAsync(() => api.listSeasons(), []);
  const plan = (plans.data ?? []).filter((p) => p.is_active).sort((a, b) => a.sort - b.sort)[0];
  const season = (seasons.data ?? []).find((s) => s.status === 'active') ?? seasons.data?.[0];
  const fund = season ? season.prize_fund_cents + season.rollover_cents : 0;
  const t = (k: string) => tiers.data?.find((x) => x.tier === k);
  return {
    price: plan ? money(plan.price_cents, plan.currency) : '19,99 $',
    tiers: tiers.data ?? [],
    shieldFrom: t('elite')?.min_months ?? 4,
    legendFrom: t('legend')?.min_months ?? 7,
    maxBonus: Math.max(0, ...(tiers.data ?? []).map((x) => x.season_bonus_pct)) || 30,
    season,
    fund,
    firstPrize: season ? Math.floor((fund * (season.payout_table[0] ?? 0)) / 100) : 0,
    paidPlaces: season?.payout_table.length ?? 10,
    pcts: DEFAULT_TIER_PCTS,
  };
}

// ======================================================================= приветствие

/**
 * Автооткрывается при входе на сайт (раз за визит), если не отмечено «Больше не показывать».
 * Снова открыть: кнопка «?» в шапке или «Показать приветствие» во вкладке гида.
 */
export function WelcomeHost({ auto = true }: { auto?: boolean }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!auto || store.get(HIDE_KEY) === '1' || store.get(SEEN_KEY, true) === '1') return;
    const id = setTimeout(() => setOpen(true), 400);
    return () => clearTimeout(id);
  }, [auto]);
  useEffect(() => {
    const on = () => setOpen(true);
    window.addEventListener('pickem:welcome', on);
    return () => window.removeEventListener('pickem:welcome', on);
  }, []);
  return <WelcomeModal open={open} onClose={() => (store.set(SEEN_KEY, '1', true), setOpen(false))} />;
}

/** Открыть приветствие из любого места */
export const openWelcome = () => window.dispatchEvent(new Event('pickem:welcome'));

function WelcomeModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const nav = useNavigate();
  const f = useGuideFacts();
  const [hide, setHide] = useState(() => store.get(HIDE_KEY) === '1');

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const toggleHide = (v: boolean) => {
    setHide(v);
    store.set(HIDE_KEY, v ? '1' : null);
  };
  const go = (to: string) => {
    onClose();
    nav(to);
  };

  const blocks: { icon: 'tournaments' | 'season' | 'club' | 'payouts' | 'guide'; title: string; body: ReactNode }[] = [
    {
      icon: 'guide',
      title: 'Что это',
      body: <>Pick'Em-хаб турниров CS2: прогнозы по этапам и сезонная гонка за призами.</>,
    },
    {
      icon: 'tournaments',
      title: 'Что делать',
      body: (
        <>
          Открой этап и разложи команды по слотам <b className="text-white">3-0</b>, <b className="text-white">3-1/3-2</b>, <b className="text-white">0-3</b> (в плей-офф — победителей)
          до заморозки. Дальше следи за итогами.
        </>
      ),
    },
    {
      icon: 'club',
      title: `Подписка · ${f.price}/мес`,
      body: (
        <>
          Игра за деньги во всех турнирах — <b className="text-white">90% банка</b> идёт игрокам. Каждый месяц подряд растит стаж:{' '}
          <span className="whitespace-nowrap text-fog">Contender → Veteran → Elite → Legend</span> — до <b className="text-emerald">+{num(f.maxBonus)}%</b> к очкам, с {f.shieldFrom} мес.{' '}
          <b className="text-sky">защита от 1 ошибки</b>. Отмена <b className="text-red-300">сбрасывает</b> стаж.
        </>
      ),
    },
    {
      icon: 'season',
      title: 'Призы',
      body: (
        <>
          <b className="text-gold">Куш за 0 ошибок</b> — {f.pcts[0]}% банка; если никто не угадал, он копится в следующий турнир. За 1–4 ошибки — {f.pcts.slice(1).join(' / ')}%. Очки идут в сезон:
          топ-{f.paidPlaces} делит фонд{f.firstPrize > 0 && <>, чемпиону — <b className="text-gold">{money(f.firstPrize)}</b></>}.
        </>
      ),
    },
  ];

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-[95] flex items-end justify-center bg-black/80 pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)] sm:items-center sm:p-6"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          role="dialog"
          aria-modal="true"
          aria-labelledby="welcome-title"
        >
          <motion.div
            className="tac-corners relative flex max-h-[90dvh] w-full max-w-[560px] flex-col overflow-hidden rounded-t-lg border border-gold/40 bg-[#11161F] shadow-2xl sm:rounded-lg"
            initial={{ y: 24, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 24, opacity: 0 }}
            transition={{ duration: 0.22 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="relative shrink-0 border-b border-line px-4 pb-3 pt-4 sm:px-5" style={{ background: 'radial-gradient(90% 140% at 100% 0%, rgb(245 158 11 / 0.14), transparent 60%)' }}>
              <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.2em] text-gold">
                <span className="h-1.5 w-1.5 rounded-full bg-gold" />
                Добро пожаловать в Pick'Em Club
              </div>
              <h2 id="welcome-title" className="mt-1 font-display text-[22px] font-semibold uppercase leading-tight tracking-[0.03em] text-white sm:text-[26px]">
                Угадывай этапы CS2 — забирай призы
              </h2>
              <button onClick={onClose} className="absolute right-3 top-3 grid h-8 w-8 place-items-center rounded-sm text-mute hover:text-white" aria-label="Закрыть">
                ✕
              </button>
            </div>

            <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto overscroll-contain px-4 py-3 sm:px-5">
              {blocks.map((b) => (
                <section key={b.title} className="flex gap-3 rounded border border-line bg-[#161D2B] px-3 py-2.5">
                  <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-sm border border-gold/30 bg-gold/10 text-gold">
                    <SectionIcon name={b.icon} className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <h3 className="font-display text-[14px] font-semibold uppercase tracking-[0.04em] text-white">{b.title}</h3>
                    <p className="mt-0.5 text-[13px] leading-snug text-fog">{b.body}</p>
                  </div>
                </section>
              ))}
            </div>

            <div className="shrink-0 border-t border-line px-4 pb-4 pt-3 sm:px-5">
              <div className="flex flex-col gap-2 sm:flex-row">
                <button
                  onClick={() => go('/tournaments')}
                  className="flex h-11 flex-1 items-center justify-center whitespace-nowrap rounded bg-gold font-display text-[15px] font-semibold uppercase tracking-[0.06em] text-ink hover:bg-amber-400"
                >
                  Перейти к прогнозам
                </button>
                <button
                  onClick={() => go('/guide')}
                  className="flex h-11 items-center justify-center whitespace-nowrap rounded border border-line-2 px-4 font-display text-[14px] font-semibold uppercase tracking-[0.06em] text-fog hover:border-gold/60 hover:text-white"
                >
                  Открыть «Как играть»
                </button>
              </div>
              <label className="mt-2.5 flex cursor-pointer items-center gap-2 text-[12px] text-mute">
                <input type="checkbox" className="h-4 w-4 accent-[#F59E0B]" checked={hide} onChange={(e) => toggleHide(e.target.checked)} />
                Больше не показывать при входе
                <span className="ml-auto hidden text-[11px] sm:inline">правила всегда во вкладке «Как играть»</span>
              </label>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

// ======================================================================= гид «Как играть»

export type GuideChapter = { id: string; title: string; nav?: string; body: ReactNode };

/** Главы полного гида — общие для сайта и предпросмотра в админке */
export function useGuideChapters(): GuideChapter[] {
  const f = useGuideFacts();
  const li = (x: ReactNode, i: number) => (
    <li key={i} className="flex gap-2">
      <span className="mt-[7px] h-1 w-1 shrink-0 bg-gold" aria-hidden />
      <span className="min-w-0">{x}</span>
    </li>
  );
  const list = (items: ReactNode[]) => <ul className="space-y-1.5">{items.map(li)}</ul>;
  return [
    {
      id: 'about',
      title: 'Что это за сайт',
      body: list([
        <>Pick'Em-хаб турниров CS2 в духе Major: прогнозы по этапам, призы за точность и сезонная гонка.</>,
        <>Ставок на коэффициенты нет — побеждает тот, кто ошибся меньше всех.</>,
      ]),
    },
    {
      id: 'play',
      title: 'Как собрать прогноз',
      nav: 'Прогноз',
      body: list([
        <>Турнир идёт по этапам: Этап I → II → III → Плей-офф. У каждого свой таймер заморозки.</>,
        <>
          В открытом этапе разложи команды: <b className="text-white">3-0</b> (без поражений), <b className="text-white">3-1 / 3-2</b> (прошли),{' '}
          <b className="text-white">0-3</b> (без побед). В плей-офф — победителей каждой пары до чемпиона.
        </>,
        <>Нажми «Зафиксировать». Менять сетку можно до заморозки этапа.</>,
        <>Следующий этап открывается, когда известны его участники — после итогов предыдущего.</>,
        <>Пропустил этап — его слоты засчитаются ошибками, но в турнире ты остаёшься.</>,
      ]),
    },
    {
      id: 'prizes',
      title: 'Ошибки и призы',
      body: (
        <div className="space-y-2">
          {list([
            <>Ошибка — неверная или пустая команда в слоте. Ошибки всех этапов турнира складываются.</>,
            <>Банк турнира = взнос каждого игрока с подпиской, 90% идёт в призы.</>,
          ])}
          <div className="grid grid-cols-3 gap-px overflow-hidden rounded border border-line bg-line text-center text-[12px] sm:grid-cols-6">
            {['0 ошибок', '1 ошибка', '2 ошибки', '3 ошибки', '4 ошибки', '5 ошибок'].map((l, i) => (
              <div key={l} className="bg-[#0b0f17] px-1 py-1.5">
                <div className="text-mute">{l}</div>
                <div className={clsx('num font-bold', i === 0 ? 'text-gold' : i === 5 ? 'text-sky' : 'text-emerald')}>{i < 5 ? `${f.pcts[i]}%` : 'очки'}</div>
              </div>
            ))}
          </div>
          {list([
            <>Приз тира делится поровну между всеми, кто в нём оказался.</>,
            <>
              <b className="text-gold">Куш за 0 ошибок</b>: если никто не угадал всё, сумма копится и добавляется к кушу следующего турнира.
            </>,
            <>Пустой тир 1–3 ошибок передаёт деньги следующему тиру, пустой тир 4 ошибок — в куш следующего турнира.</>,
            <>За ровно 5 ошибок — бонус сезонных очков вместо денег.</>,
          ])}
        </div>
      ),
    },
    {
      id: 'club',
      title: `Подписка и стаж · ${f.price}/мес`,
      nav: 'Подписка и стаж',
      body: (
        <div className="space-y-2">
          {list([
            <>Подписка открывает игру за деньги во всех турнирах месяца, сезонный рейтинг и вывод призов.</>,
            <>Каждый оплаченный месяц подряд увеличивает стаж и ранг.</>,
          ])}
          <div className="grid grid-cols-2 gap-px overflow-hidden rounded border border-line bg-line text-[12px] sm:grid-cols-4">
            {(f.tiers.length
              ? f.tiers
              : [
                  { tier: 'contender', title: 'Contender', min_months: 1, season_bonus_pct: 0, shields_per_season: 0, vip_access: false },
                  { tier: 'veteran', title: 'Veteran', min_months: 2, season_bonus_pct: 10, shields_per_season: 0, vip_access: false },
                  { tier: 'elite', title: 'Elite', min_months: 4, season_bonus_pct: 20, shields_per_season: 1, vip_access: false },
                  { tier: 'legend', title: 'Major Legend', min_months: 7, season_bonus_pct: 30, shields_per_season: 1, vip_access: true },
                ]
            ).map((t) => (
              <div key={t.tier} className="bg-[#0b0f17] px-2 py-1.5">
                <div className="font-bold text-white">{t.title}</div>
                <div className="text-mute">с {t.min_months} мес.</div>
                <div className="num text-emerald">{t.season_bonus_pct ? `+${num(t.season_bonus_pct)}% к очкам` : 'базовые очки'}</div>
                {t.shields_per_season > 0 && <div className="text-sky">защита от 1 ошибки</div>}
                {t.vip_access && <div className="text-gold">VIP-турниры</div>}
              </div>
            ))}
          </div>
          {list([
            <>
              <b className="text-sky">Защита от 1 ошибки</b> (стаж {f.shieldFrom}+ мес.) в каждом турнире снимает одну ошибку — ты поднимаешься на тир выше.
            </>,
            <>
              Отмена или пропуск продления <b className="text-red-300">сбрасывает стаж</b> до Contender. Продление без перерыва его сохраняет.
            </>,
          ])}
        </div>
      ),
    },
    {
      id: 'season',
      title: 'Сезонный рейтинг',
      body: list([
        <>Очки всех турниров сезона складываются в одну таблицу; бонус стажа увеличивает очки.</>,
        <>
          В конце сезона топ-{f.paidPlaces} делит сезонный фонд{f.fund > 0 && <> (сейчас <b className="text-white">{money(f.fund)}</b>)</>}.
          {f.firstPrize > 0 && (
            <>
              {' '}
              Чемпиону сезона — <b className="text-gold">{money(f.firstPrize)}</b>.
            </>
          )}
        </>,
      ]),
    },
    {
      id: 'payouts',
      title: 'Выплаты',
      body: list([
        <>Призы начисляются на баланс автоматически после расчёта турнира или сезона.</>,
        <>Для вывода привяжи Steam ID и кошелёк в профиле — это защита от мультиаккаунтов.</>,
        <>Создай заявку во «Выплатах»; её статус (Новая → В работе → Завершена) виден в истории.</>,
      ]),
    },
  ];
}
