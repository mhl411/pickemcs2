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
          'Sign-in log: the time, IP address, browser and device of every sign-in to your account, so that you and the admin can notice someone else signing in.',
          'Support requests: your messages and our replies. If you write without signing in, also the e-mail address for the reply and your IP address, which we use to limit spam.',
          'Technical data: server logs, browser and device information, sign-in session.',
          'Analytics and advertising — only with your consent: anonymised visit statistics (Google Analytics 4) and ad conversion measurement (Google Ads).',
        ],
      },
      {
        h: 'Why and on what legal basis',
        list: [
          'Running your account, predictions, standings, subscription, payouts and support — performance of a contract (Terms of Service).',
          'Preventing multi-accounting, unauthorised sign-ins, fraud and abuse — our legitimate interest.',
          'Accounting and tax records for payouts — legal obligation.',
          'Visit analytics and ad measurement — your consent, which you can withdraw at any time.',
        ],
      },
      {
        h: 'Cookies and local storage',
        p: [
          'Necessary: sign-in session, chosen language, your cookie choice, interface settings, your bracket draft and the key to your support chat. The site cannot work without them, so they do not require consent.',
          'Google analytics and advertising cookies are set only after you click "Accept all". We use Google Consent Mode v2: until you consent, ad_storage, analytics_storage, ad_user_data and ad_personalization are denied. When analytics is enabled, you can change your choice via the "Cookie settings" link at the bottom of every page.',
        ],
      },
      {
        h: 'Who we share data with',
        list: [
          'Database and sign-in (Supabase) — to store your account, game data, support requests and sign-in log, and to send the sign-in link.',
          'Page hosting (GitHub Pages) — receives your IP address and browser information when you open the site.',
          'Fonts (Google Fonts) — loaded from Google servers on every page, so Google receives your IP address and browser information. This does not depend on your analytics consent.',
          'E-mail service (Resend) — sends support e-mails: your e-mail address and the text of the conversation.',
          'Payment provider — to process subscription payments.',
          'Google (Analytics, Ads) — only with your consent.',
          'Public authorities — only when required by law.',
        ],
        p: ['Your nickname, points, standings position and rank are visible to all visitors. We do not sell personal data. Where data is transferred outside the EEA, we rely on the EU Standard Contractual Clauses or other lawful mechanisms.'],
      },
      {
        h: 'How long we keep data',
        p: [
          'Account and game data — while your account is active and for up to 12 months after deletion to resolve disputes. Sign-in log — 180 days. Support requests — for as long as they are needed to reply and resolve disputes, or until you ask us to delete them; the IP address from a request sent without signing in — 7 days. Credit and payout records — as long as tax and accounting law requires. Analytics data — according to Google settings, no longer than 14 months.',
        ],
      },
      {
        h: 'Your rights',
        list: [
          'Access your data and get a copy of it (portability).',
          'Correct inaccurate data.',
          'Delete your account and data on request. We keep only the records the law requires, such as payout records.',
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
          'Each tournament stage has a deadline (lock). Until then you can change your prediction; after it, the prediction is frozen. The only exception is Pick insurance.',
          'Pick insurance on the Pro plan changes a saved prediction after the deadline, but only until the match starts. If the site does not show the match start time, insurance is unavailable. The plan states how many insurances you get per season.',
          'Points and errors are counted under the rules published on the "How to play" page and the tournament page. The prize rules of a tournament do not change after its first deadline.',
          'Match results are entered by the administration from official tournament results. Once a tournament is settled, results are final except for obvious technical errors.',
          "Pick'Em is a contest of prediction accuracy, not betting: there are no odds, and only your knowledge of the game affects the outcome.",
        ],
      },
      {
        h: 'Club Subscription',
        list: [
          'The subscription price and period are shown on the Club Subscription page and at checkout (the price may be shown in your local currency).',
          'When you pay by card, Apple Pay, Google Pay or PayPal, the subscription renews automatically: at the start of each new period the plan price is charged to the same payment method until you cancel. The date of your next period is shown in your profile.',
          'Payments by crypto, bank transfer and other one-time methods do not renew automatically — you pay for the next period manually.',
          'You can cancel at any time on the Club Subscription page (the “Manage subscription” link in your profile): automatic charges stop, and you can keep playing for prizes until the end of the paid period. Your tenure resets as soon as you cancel, and with it you lose the points bonus, the 1-Error Shield and access to VIP tournaments.',
          'If you only turn off auto-renewal in your profile instead of cancelling, your tenure stays until the end of the paid period and is not interrupted if you renew in time.',
          'Refunds follow the consumer protection law of your country and the payment provider rules.',
        ],
      },
      {
        h: 'Prizes, standings and payouts',
        list: [
          'You play for tournament prizes if your subscription is active at the first deadline of that tournament. A subscription bought later counts from the next tournament.',
          'The tournament prize fund is the share of contributions shown on the tournament page plus the carryover from earlier tournaments. It is split by error tiers, and players in the same tier share it equally. The split and carryover rules are shown on the tournament page.',
          'The season fund is split among the best players of the season according to the published share table. Players with equal points and an equal number of correct picks share the money for the places they hold together. The share of a place nobody takes is not paid out.',
          'The $10,000 Cup is a quarterly fund paid for by the platform. Nothing is drawn by lot: it is split, by the shares shown on the Cup page, among players whose subscription is active on the last day of the quarter and who have at least one tournament of that quarter with 0 or 1 error. The subscription must also have been active at the first deadline of that tournament. The Cup page states what happens to the fund if there are no contenders.',
          'All credits are made by the server. Withdrawals are made on request, with an active subscription and after account checks (Steam, payout details, no multi-accounting); the minimum amount is shown on the payouts page. If your subscription has ended, your balance is kept and you can withdraw it once you renew.',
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
      { h: 'Ending access', p: ['You can delete your account by writing to {support}. Any remaining balance is paid out under the standard withdrawal rules (an active subscription and account checks), provided the account did not breach these terms, so please request the withdrawal before deleting the account.'] },
      { h: 'Changes to these terms', p: ['We may update these terms. The date at the top shows the current version; by continuing to use the service after changes, you accept them.'] },
      { h: 'Contact', p: ['Questions about these terms, prizes and payouts — write to {support}.'] },
    ],
  },
};
export default en;
