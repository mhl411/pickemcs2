import { useLocation } from 'react-router-dom';
import { readConsent } from '../analytics/consent';
import clsx from 'clsx';
import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { useAsync } from '../hooks/useAsync';
import { money, num } from '../lib/format';
import { DEFAULT_TIER_PCTS } from '../lib/tiers';
import { SectionIcon } from './icons';
import { t as tt, tr } from '../i18n';
import { LangSwitcher } from './LangSwitcher';
import { faqItems } from '../seo/meta';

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
// окно переживает перемонтирование при смене языка (переключатель есть внутри окна)
let welcomeOpenNow = false;
const PV_KEY = 'pickem.pageviews';

/** Посадка из рекламы определяется по первому адресу сессии */
function isAdLanding(): boolean {
  try {
    const k = 'pickem.adland';
    let v = sessionStorage.getItem(k);
    if (v == null) {
      const q = new URLSearchParams(location.search);
      v = q.has('gclid') || q.has('gbraid') || q.has('wbraid') || /^(cpc|ppc|paid)/i.test(q.get('utm_medium') ?? '') ? '1' : '0';
      sessionStorage.setItem(k, v);
    }
    return v === '1';
  } catch {
    return false;
  }
}

export function WelcomeHost({ auto = true }: { auto?: boolean }) {
  const [open, setOpenState] = useState(() => welcomeOpenNow);
  const setOpen = (v: boolean) => {
    welcomeOpenNow = v;
    setOpenState(v);
  };
  // Не мешает первому взаимодействию (требование Google Ads к посадочным): окно не открывается на первом экране,
  // пока не сделан выбор по cookie, и никогда — для перехода из рекламы (gclid / gbraid / wbraid / utm_medium=cpc).
  const loc = useLocation();
  const [consentSet, setConsentSet] = useState(() => !!readConsent());
  useEffect(() => {
    const on = () => setConsentSet(true);
    window.addEventListener('pickem:consent-set', on);
    return () => window.removeEventListener('pickem:consent-set', on);
  }, []);
  useEffect(() => {
    isAdLanding(); // запомнить источник по первому адресу сессии
    const pv = Number(store.get(PV_KEY, true) || '0') + 1;
    store.set(PV_KEY, String(pv), true);
  }, [loc.pathname]);
  useEffect(() => {
    if (welcomeOpenNow || !auto || !consentSet || isAdLanding() || store.get(HIDE_KEY) === '1' || store.get(SEEN_KEY, true) === '1') return;
    if (Number(store.get(PV_KEY, true) || '0') < 2) return;
    const id = setTimeout(() => setOpen(true), 600);
    return () => clearTimeout(id);
  }, [auto, consentSet, loc.pathname]);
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

  const blocks: { icon: 'tournaments' | 'season' | 'cup' | 'club' | 'payouts' | 'guide'; title: string; body: ReactNode }[] = [
    {
      icon: 'guide',
      title: tt('Что это'),
      body: <>{tt('Pick\'Em-хаб турниров CS2: прогнозы по этапам и сезонная гонка за призами.')}</>,
    },
    {
      icon: 'tournaments',
      title: tt('Что делать'),
      body: (
        <>{tr('Открой этап и разложи команды по слотам <0>3-0</0>, <1>3-1/3-2</1>, <2>0-3</2> (в плей-офф — победителей) до заморозки. Дальше следи за итогами.', {}, [<b className="text-white" />, <b className="text-white" />, <b className="text-white" />])}</>
      ),
    },
    {
      icon: 'club',
      title: tt('Подписка · {price}/мес', { price: f.price }),
      body: (
        <>{tr('Игра за деньги во всех турнирах — <0>90% банка</0> идёт игрокам. Каждый месяц подряд растит стаж: <1>Contender → Veteran → Elite → Legend</1> — до <2>+{maxBonus}%</2> к очкам, с {shieldFrom} мес. <3>защита от 1 ошибки</3>. Отмена <4>сбрасывает</4> стаж.', { maxBonus: num(f.maxBonus), shieldFrom: f.shieldFrom }, [<b className="text-white" />, <span className="whitespace-nowrap text-fog" />, <b className="text-emerald" />, <b className="text-sky" />, <b className="text-red-300" />])}</>
      ),
    },
    {
      icon: 'season',
      title: tt('Призы'),
      body: (
        <>{tr('<0>Куш за 0 ошибок</0> — {v}% банка; если никто не угадал, он копится в следующий турнир. За 1–4 ошибки — {join}%. Очки идут в сезон: топ-{paidPlaces} делит фонд{v2}.', { v: f.pcts[0], join: f.pcts.slice(1).join(' / '), paidPlaces: f.paidPlaces, v2: f.firstPrize > 0 && <>{tr(', чемпиону — {v}', { v: <b className="text-gold">{money(f.firstPrize)}</b> })}</> }, [<b className="text-gold" />])}</>
      ),
    },
    {
      icon: 'cup',
      title: tt('Кубок $10 000'),
      body: <>{tr('Раз в квартал — розыгрыш <0>$10 000</0> среди VIP-игроков, закрывших хотя бы один турнир на 0 или 1 ошибку.', {}, [<b className="text-gold" />])}</>,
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
            <div className="relative shrink-0 border-b border-line px-4 pb-3 pr-28 pt-4 sm:px-5 sm:pr-28" style={{ background: 'radial-gradient(90% 140% at 100% 0%, rgb(245 158 11 / 0.14), transparent 60%)' }}>
              <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.2em] text-gold">{tr('{v}Добро пожаловать в Pick\'Em Club', { v: <span className="h-1.5 w-1.5 rounded-full bg-gold" /> })}</div>
              <h2 id="welcome-title" className="mt-1 font-display text-[22px] font-semibold uppercase leading-tight tracking-[0.03em] text-white sm:text-[26px]">{tt('Угадывай этапы CS2 — забирай призы')}</h2>
              <div className="absolute right-3 top-3 flex items-center gap-1">
                <LangSwitcher />
                <button onClick={onClose} className="grid h-8 w-8 place-items-center rounded-sm text-mute hover:text-white" aria-label={tt('Закрыть')}>
                  ✕
                </button>
              </div>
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
                  className="flex h-11 shrink-0 items-center justify-center whitespace-nowrap rounded bg-gold sm:flex-1 font-display text-[15px] font-semibold uppercase tracking-[0.06em] text-ink hover:bg-amber-400"
                >{tt('Перейти к прогнозам')}</button>
                <button
                  onClick={() => go('/guide')}
                  className="flex h-11 items-center justify-center whitespace-nowrap rounded border border-line-2 px-4 font-display text-[14px] font-semibold uppercase tracking-[0.06em] text-fog hover:border-gold/60 hover:text-white"
                >{tt('Открыть «Как играть»')}</button>
              </div>
              <label className="mt-2.5 flex cursor-pointer items-center gap-2 text-[12px] text-mute">{tr('{v}Больше не показывать при входе<0>правила всегда во вкладке «Как играть»</0>', { v: <input type="checkbox" className="h-4 w-4 accent-[#F59E0B]" checked={hide} onChange={(e) => toggleHide(e.target.checked)} /> }, [<span className="ml-auto hidden text-[11px] sm:inline" />])}</label>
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
      title: tt('Что это за сайт'),
      body: list([
        <>{tt('Pick\'Em-хаб турниров CS2 в духе Major: прогнозы по этапам, призы за точность и сезонная гонка.')}</>,
        <>{tt('Ставок на коэффициенты нет — побеждает тот, кто ошибся меньше всех.')}</>,
      ]),
    },
    {
      id: 'play',
      title: tt('Как собрать прогноз'),
      nav: tt('Прогноз'),
      body: list([
        <>{tt('Турнир идёт по этапам: Этап I → II → III → Плей-офф. У каждого свой таймер заморозки.')}</>,
        <>{tr('В открытом этапе разложи команды: <0>3-0</0> (без поражений), <1>3-1 / 3-2</1> (прошли), <2>0-3</2> (без побед). В плей-офф — победителей каждой пары до чемпиона.', {}, [<b className="text-white" />, <b className="text-white" />, <b className="text-white" />])}</>,
        <>{tt('Нажми «Зафиксировать». Менять сетку можно до заморозки этапа.')}</>,
        <>{tt('Следующий этап открывается, когда известны его участники — после итогов предыдущего.')}</>,
        <>{tt('Пропустил этап — его слоты засчитаются ошибками, но в турнире ты остаёшься.')}</>,
      ]),
    },
    {
      id: 'prizes',
      title: tt('Ошибки и призы'),
      body: (
        <div className="space-y-2">
          {list([
            <>{tt('Ошибка — неверная или пустая команда в слоте. Ошибки всех этапов турнира складываются.')}</>,
            <>{tt('Банк турнира = взнос каждого игрока с подпиской, 90% идёт в призы.')}</>,
          ])}
          <div className="grid grid-cols-3 gap-px overflow-hidden rounded border border-line bg-line text-center text-[12px] sm:grid-cols-6">
            {[tt('0 ошибок'), tt('1 ошибка'), tt('2 ошибки'), tt('3 ошибки'), tt('4 ошибки'), tt('5 ошибок')].map((l, i) => (
              <div key={l} className="bg-[#0b0f17] px-1 py-1.5">
                <div className="text-mute">{l}</div>
                <div className={clsx('num font-bold', i === 0 ? 'text-gold' : i === 5 ? 'text-sky' : 'text-emerald')}>{i < 5 ? `${f.pcts[i]}%` : tt('очки')}</div>
              </div>
            ))}
          </div>
          {list([
            <>{tt('Приз тира делится поровну между всеми, кто в нём оказался.')}</>,
            <>{tr('<0>Куш за 0 ошибок</0>: если никто не угадал всё, сумма копится и добавляется к кушу следующего турнира.', {}, [<b className="text-gold" />])}</>,
            <>{tt('Пустой тир 1–3 ошибок передаёт деньги следующему тиру, пустой тир 4 ошибок — в куш следующего турнира.')}</>,
            <>{tt('За ровно 5 ошибок — бонус сезонных очков вместо денег.')}</>,
          ])}
        </div>
      ),
    },
    {
      id: 'club',
      title: tt('Подписка и стаж · {price}/мес', { price: f.price }),
      nav: tt('Подписка и стаж'),
      body: (
        <div className="space-y-2">
          {list([
            <>{tt('Подписка открывает игру за деньги во всех турнирах месяца, сезонный рейтинг и вывод призов.')}</>,
            <>{tt('Каждый оплаченный месяц подряд увеличивает стаж и ранг.')}</>,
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
                <div className="text-mute">{tr('с {min_months} мес.', { min_months: t.min_months })}</div>
                <div className="num text-emerald">{t.season_bonus_pct ? tt('+{season_bonus_pct}% к очкам', { season_bonus_pct: num(t.season_bonus_pct) }) : tt('базовые очки')}</div>
                {t.shields_per_season > 0 && <div className="text-sky">{tt('защита от 1 ошибки')}</div>}
                {t.vip_access && <div className="text-gold">{tt('VIP-турниры')}</div>}
              </div>
            ))}
          </div>
          {list([
            <>{tr('<0>Защита от 1 ошибки</0> (стаж {shieldFrom}+ мес.) в каждом турнире снимает одну ошибку — ты поднимаешься на тир выше.', { shieldFrom: f.shieldFrom }, [<b className="text-sky" />])}</>,
            <>{tr('Отмена или пропуск продления <0>сбрасывает стаж</0> до Contender. Продление без перерыва его сохраняет.', {}, [<b className="text-red-300" />])}</>,
          ])}
        </div>
      ),
    },
    {
      id: 'season',
      title: tt('Сезонный рейтинг'),
      body: list([
        <>{tt('Очки всех турниров сезона складываются в одну таблицу; бонус стажа увеличивает очки.')}</>,
        <>{tr('В конце сезона топ-{paidPlaces} делит сезонный фонд{v}.{v2}', { paidPlaces: f.paidPlaces, v: f.fund > 0 && <>{tr(' (сейчас {v})', { v: <b className="text-white">{money(f.fund)}</b> })}</>, v2: f.firstPrize > 0 && (
            <>{tr(' Чемпиону сезона — {v}.', { v: <b className="text-gold">{money(f.firstPrize)}</b> })}</>
          ) })}</>,
      ]),
    },
    {
      id: 'cup',
      title: tt('Кубок $10 000'),
      body: list([
        <>{tt('Каждые 3 месяца (квартал) платформа разыгрывает фонд $10 000 — сверх призов турниров и сезона.')}</>,
        <>{tr('Претендент — VIP-игрок с активной подпиской на финал квартала, закрывший хотя бы один турнир на <0>0</0> или <1>1</1> ошибку (после «Защиты от 1 ошибки»).', {}, [<b className="text-gold" />, <b className="text-emerald" />])}</>,
        <>{tt('Фонд делится по долям: 0 ошибок — 2 доли, 1 ошибка — 1 доля (настраивается администратором).')}</>,
        <>{tt('Если претендентов нет, весь фонд переходит в следующий квартал. Выплаты никогда не превышают фонд.')}</>,
        <>{tt('Доли зачисляются на баланс один раз после финала квартала и видны в истории начислений.')}</>,
      ]),
    },
    {
      id: 'payouts',
      title: tt('Выплаты'),
      body: list([
        <>{tt('Призы начисляются на баланс автоматически после расчёта турнира или сезона.')}</>,
        <>{tt('Для вывода привяжи Steam ID и кошелёк в профиле — это защита от мультиаккаунтов.')}</>,
        <>{tt('Создай заявку во «Выплатах»; её статус (Новая → В работе → Завершена) виден в истории.')}</>,
      ]),
    },
    {
      id: 'faq',
      title: tt('Частые вопросы'),
      nav: tt('FAQ'),
      // те же вопросы и ответы размечены на странице как FAQPage (src/seo/meta.ts)
      body: (
        <div className="space-y-2.5">
          {faqItems().map(({ q, a }) => (
            <div key={q}>
              <h3 className="font-semibold text-white">{q}</h3>
              <p className="mt-0.5 text-fog">{a}</p>
            </div>
          ))}
        </div>
      ),
    },
  ];
}
