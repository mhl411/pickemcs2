import type { LegalContent } from './types';

const en: LegalContent = {
  updatedLabel: 'Last updated',
  tocLabel: 'Contents',
  privacy: {
    title: 'Privacy Policy',
    intro:
      'This policy explains what data {entity} ("we") processes on {site}, why, on what legal basis, and how you can control your data. We follow the EU General Data Protection Regulation (GDPR) and collect only what the service needs to work.',
    sections: [
      { h: 'Who is responsible for your data', p: ['The data controller is {entity}. For any data questions, write to {support}.'] },
      {
        h: 'What data we process',
        list: [
          'Account: the e-mail address used for one-time link sign-in, nickname, registration date.',
          "Game data: your Pick'Em predictions, bonus question answers, points, standings positions and subscription tenure.",
          'Payout data: Steam ID and withdrawal details (the database stores a hash to check uniqueness; the full address is visible only to you and to the admin reviewing a request), credit and request history.',
          'Payment data is processed by the payment provider; we never receive or store card numbers.',
          'Technical data: server logs, browser and device information, sign-in session.',
          'Analytics and advertising — only with your consent: anonymised visit statistics (Google Analytics 4) and ad conversion measurement (Google Ads).',
        ],
      },
      {
        h: 'Why and on what legal basis',
        list: [
          'Running your account, predictions, standings, subscription and payouts — performance of a contract (Terms of Service).',
          'Preventing multi-accounting, fraud and abuse — our legitimate interest.',
          'Accounting and tax records for payouts — legal obligation.',
          'Visit analytics and ad measurement — your consent, which you can withdraw at any time.',
        ],
      },
      {
        h: 'Cookies and local storage',
        p: [
          'Necessary: sign-in session, chosen language, your cookie choice and interface settings. The site cannot work without them, so they do not require consent.',
          'Google analytics and advertising cookies are set only after you click "Accept all". We use Google Consent Mode v2: until you consent, ad_storage, analytics_storage, ad_user_data and ad_personalization are denied. You can change your choice via the "Cookie settings" link at the bottom of every page.',
        ],
      },
      {
        h: 'Who we share data with',
        list: [
          'Hosting and database (Supabase) — to store your account and game data.',
          'Payment provider — to process subscription payments.',
          'Google (Analytics, Ads) — only with your consent.',
          'Public authorities — only when required by law.',
        ],
        p: ['We do not sell personal data. Where data is transferred outside the EEA, we rely on the EU Standard Contractual Clauses or other lawful mechanisms.'],
      },
      {
        h: 'How long we keep data',
        p: [
          'Account and game data — while your account is active and for up to 12 months after deletion to resolve disputes. Credit and payout records — as long as tax and accounting law requires. Analytics data — according to Google settings, no longer than 14 months.',
        ],
      },
      {
        h: 'Your rights',
        list: [
          'Access your data and get a copy of it (portability).',
          'Correct inaccurate data.',
          'Erase data where there is no lawful reason to keep it.',
          'Restrict or object to processing.',
          'Withdraw consent to analytics and advertising — this does not affect processing carried out before.',
          'Lodge a complaint with your national data protection authority.',
        ],
        p: ['To exercise your rights, write to {support}. We reply within 30 days.'],
      },
      {
        h: 'Security',
        p: [
          'Access to data is restricted at database level (row-level policies), money operations run only on the server, and sign-in uses one-time links without passwords. No system is perfectly secure, but we work to reduce risks.',
        ],
      },
      { h: 'Age restrictions', p: ['Playing for prizes and withdrawals are available only to people aged 18 or older. We do not knowingly collect data from children.'] },
      { h: 'Changes to this policy', p: ['We may update this policy. The date at the top shows the current version; we will announce material changes on the site or by e-mail.'] },
    ],
  },
  terms: {
    title: 'Terms of Service',
    intro:
      "These terms govern the use of {site}, operated by {entity}. By registering or taking part in Pick'Em you accept them. If you do not agree, please do not use the service.",
    sections: [
      {
        h: 'Independent project',
        p: [
          "CS2 Pick'Em Club is an independent fan project. It is not affiliated with, endorsed by or an official platform of Valve Corporation, Counter-Strike 2 or PGL / Major tournaments. Counter-Strike, Counter-Strike 2 and related marks are trademarks of Valve Corporation; team and tournament names and logos belong to their owners and are used for identification only.",
        ],
      },
      {
        h: 'Who can take part',
        list: [
          'You are 18 or older, and prize prediction contests are legal in your country.',
          'One person — one account and one Steam ID. Multiple accounts are blocked and their credits are cancelled.',
          'You provide accurate information and are responsible for keeping access to your e-mail secure.',
        ],
      },
      {
        h: "How Pick'Em works",
        list: [
          'Each tournament stage has a deadline (lock). Until then you can change your prediction; after it, the prediction is frozen.',
          'Points and errors are counted under the rules published on the "How to play" page and the tournament page when the stage starts.',
          'Match results are entered by the administration from official tournament results. Once a tournament is settled, results are final except for obvious technical errors.',
          "Pick'Em is a contest of prediction accuracy, not betting: there are no odds, and only your knowledge of the game affects the outcome.",
        ],
      },
      {
        h: 'Club Subscription',
        list: [
          'The subscription price and period are shown on the Club Subscription page and at checkout (currently $19.99 per month; the price may be shown in your local currency).',
          'When you pay by card, Apple Pay, Google Pay or PayPal, the subscription renews automatically: at the start of each new period the plan price is charged to the same payment method until you cancel. The date of your next period is shown in your profile.',
          'Payments by crypto, bank transfer and other one-time methods do not renew automatically — you pay for the next period manually.',
          'You can cancel at any time on the Club Subscription page (the “Manage subscription” link in your profile): automatic charges stop, access stays until the end of the paid period, after which your tenure resets.',
          'Refunds follow the consumer protection law of your country and the payment provider rules.',
        ],
      },
      {
        h: 'Prizes, standings and payouts',
        list: [
          '90% of each tournament pool is split among subscribed players by error tiers; the split and carryover rules are shown on the tournament page.',
          'The season fund is split among the best players of the season according to the published share table.',
          'The $10,000 Cup is funded by the platform and drawn every quarter among VIP players who finished at least one tournament with 0 or 1 error. If there are no contenders, the fund moves to the next quarter.',
          'All credits are made by the server. Withdrawals are made on request after account checks (Steam, payout details, no multi-accounting); the minimum amount is shown on the payouts page.',
          'You are responsible for paying any taxes on prizes where the law of your country requires it.',
        ],
      },
      {
        h: 'Fair play',
        p: [
          'Multiple accounts, automation, exploiting vulnerabilities, collusion and attempts to influence results are prohibited. If you break these rules we may cancel credits, block withdrawals and close the account.',
        ],
      },
      {
        h: 'Limitation of liability',
        p: [
          'The service is provided "as is". We are not responsible for tournament organisers postponing, cancelling or changing results, or for outages of third-party services (hosting, payments, e-mail). Our liability is limited to the amount you paid for the subscription in the last 12 months, unless the law provides otherwise.',
        ],
      },
      { h: 'Ending access', p: ['You can delete your account by writing to {support}. Any remaining balance is paid out under the standard withdrawal rules, provided the account did not breach these terms.'] },
      { h: 'Changes to these terms', p: ['We may update these terms. The date at the top shows the current version; by continuing to use the service after changes, you accept them.'] },
      { h: 'Contact', p: ['Questions about these terms, prizes and payouts — write to {support}.'] },
    ],
  },
};
export default en;
