/**
 * Блог: гайды и разборы CS2. Статья = общие поля + тексты на 5 языках.
 * Блок 'cta' рендерится ссылкой на актуальный открытый турнир и на страницу создания Pick'Em.
 * Новую статью добавьте в POSTS — она попадёт в /{lang}/blog, sitemap и пререндер автоматически.
 */
import type { Lang } from '../i18n';

export type Block =
  | { t: 'p'; text: string }
  | { t: 'h2'; text: string }
  | { t: 'h3'; text: string }
  | { t: 'ul'; items: string[] }
  | { t: 'cta' };

export interface PostText {
  title: string;
  description: string;
  tag: string;
  body: Block[];
}

export interface Post {
  slug: string;
  published: string;
  modified: string;
  readMinutes: number;
  i18n: Record<Lang, PostText>;
}

export const POSTS: Post[] = [
  {
    slug: 'major-pickem-strategy',
    published: '2026-12-17',
    modified: '2026-12-31',
    readMinutes: 4,
    i18n: {
      ru: {
        title: "Как собрать Pick'Em на Major: стратегия 3-0, 3-1/3-2 и 0-3",
        description: "Разбор швейцарской системы CS2 Major: кого ставить в 3-0 и 0-3, как набирать слоты 3-1/3-2 и почему пустой слот — тоже ошибка.",
        tag: 'Гайд',
        body: [
          { t: 'p', text: "Этапы Major в Counter-Strike 2 играются по швейцарской системе: команды встречаются с соперниками с таким же счётом, пока не наберут 3 победы или 3 поражения. Pick'Em просит угадать не каждый матч, а итог этапа — кто пройдёт без поражений, кто выйдет дальше и кто вылетит без побед." },
          { t: 'h2', text: 'Слоты 3-0 и 0-3: самые рискованные' },
          { t: 'p', text: 'В 3-0 попадают только две команды этапа, и им нужно выиграть все три матча, обычно включая встречу с другим фаворитом. Ставьте сюда команды с запасом по рейтингу и стабильным маппулом, а не просто громкие названия.' },
          { t: 'ul', items: ['Смотрите посев: в первом раунде фавориты играют со слабейшими.', 'Учитывайте карты: у команды с одной сильной картой шанс на 3-0 ниже.', 'В 0-3 ставьте не «худшую» команду, а ту, у которой самый тяжёлый путь по сетке.'] },
          { t: 'h2', text: 'Слоты 3-1/3-2: где набираются очки' },
          { t: 'p', text: 'Шесть мест для команд, которые проходят дальше с одним или двумя поражениями. Здесь ошибаются реже: неважно, будет счёт 3-1 или 3-2. Но если команда пройдёт без поражений, со счётом 3-0, этот слот — ошибка. Заполните все слоты: пустой тоже засчитывается как ошибка.' },
          { t: 'h3', text: 'Не забывайте о дедлайне' },
          { t: 'p', text: 'У каждого этапа свой lock. До него сетку можно менять — например, после новостей о заменах в составах. Сохранённый прогноз фиксируется кнопкой «Зафиксировать».' },
          { t: 'cta' },
        ],
      },
      en: {
        title: "How to build a Major Pick'Em: 3-0, 3-1/3-2 and 0-3 strategy",
        description: "A breakdown of the CS2 Major Swiss system: who to put in 3-0 and 0-3, how to fill 3-1/3-2 slots, and why an empty slot is an error too.",
        tag: 'Guide',
        body: [
          { t: 'p', text: "Counter-Strike 2 Major stages are played in the Swiss system: teams face opponents with the same record until they reach 3 wins or 3 losses. Pick'Em asks you to call the stage outcome rather than every match — who goes unbeaten, who advances and who goes out without a win." },
          { t: 'h2', text: 'The 3-0 and 0-3 slots: the riskiest picks' },
          { t: 'p', text: 'Only two teams per stage finish 3-0, and they must win all three matches, usually including one against another favourite. Put teams here with a clear rating edge and a stable map pool, not just big names.' },
          { t: 'ul', items: ['Check the seeding: in round one, favourites face the weakest teams.', 'Consider maps: a team with one strong map has a lower chance of going 3-0.', 'For 0-3, pick not the "worst" team but the one with the hardest path through the bracket.'] },
          { t: 'h2', text: 'The 3-1/3-2 slots: where points are made' },
          { t: 'p', text: 'Six places for teams that advance with one or two losses. Errors are rarer here: it does not matter whether the record is 3-1 or 3-2. But if the team goes through unbeaten, 3-0, this slot is an error. Fill every slot — an empty one counts as an error too.' },
          { t: 'h3', text: "Don't miss the deadline" },
          { t: 'p', text: 'Each stage has its own lock. Until then you can change your bracket — for example, after roster change news. Press "Lock in" to save your prediction.' },
          { t: 'cta' },
        ],
      },
      'pt-BR': {
        title: "Como montar o Pick'Em do Major: estratégia 3-0, 3-1/3-2 e 0-3",
        description: 'Entenda o sistema suíço do Major de CS2: quem colocar no 3-0 e no 0-3, como preencher os slots 3-1/3-2 e por que slot vazio também é erro.',
        tag: 'Guia',
        body: [
          { t: 'p', text: "As etapas do Major de Counter-Strike 2 são jogadas no sistema suíço: os times enfrentam adversários com a mesma campanha até somar 3 vitórias ou 3 derrotas. O Pick'Em pede o resultado da etapa, não de cada partida — quem passa invicto, quem se classifica e quem cai sem vencer." },
          { t: 'h2', text: 'Slots 3-0 e 0-3: os palpites mais arriscados' },
          { t: 'p', text: 'Só dois times por etapa terminam 3-0, e precisam vencer as três partidas, normalmente incluindo um jogo contra outro favorito. Coloque aqui times com vantagem clara no ranking e map pool estável, não só nomes famosos.' },
          { t: 'ul', items: ['Veja o seed: na primeira rodada, os favoritos pegam os mais fracos.', 'Considere os mapas: um time com só um mapa forte tem menos chance de 3-0.', 'No 0-3, escolha não o "pior" time, mas o que tem o caminho mais difícil na chave.'] },
          { t: 'h2', text: 'Slots 3-1/3-2: onde se ganham os pontos' },
          { t: 'p', text: 'Seis vagas para times que avançam com uma ou duas derrotas. Aqui se erra menos: tanto faz se a campanha for 3-1 ou 3-2. Mas se o time passar invicto, por 3-0, este slot é um erro. Preencha todos os slots — slot vazio também conta como erro.' },
          { t: 'h3', text: 'Não perca o prazo' },
          { t: 'p', text: 'Cada etapa tem seu lock. Até lá dá para mudar a chave — por exemplo, depois de notícias de troca de elenco. Clique em "Confirmar" para salvar o palpite.' },
          { t: 'cta' },
        ],
      },
      'zh-CN': {
        title: 'Major Pick\'Em 怎么填：3-0、3-1/3-2 与 0-3 策略',
        description: '解析 CS2 Major 瑞士轮：3-0 和 0-3 该放谁、3-1/3-2 位置怎么填，以及为什么空位也算错误。',
        tag: '指南',
        body: [
          { t: 'p', text: 'Counter-Strike 2 Major 的各阶段采用瑞士轮：战绩相同的队伍相互交手，直到拿下 3 胜或 3 负。Pick\'Em 不要求猜每一场比赛，而是猜阶段结果——谁全胜、谁晋级、谁全败出局。' },
          { t: 'h2', text: '3-0 与 0-3：风险最高的位置' },
          { t: 'p', text: '每个阶段只有两支队伍能以 3-0 晋级，它们需要连赢三场，通常还要击败另一支强队。这里应放排名优势明显、图池稳定的队伍，而不只是名气大的队伍。' },
          { t: 'ul', items: ['看种子排位：首轮强队对阵最弱的队伍。', '考虑地图：只有一张强势图的队伍打出 3-0 的机会更低。', '0-3 不要选“最弱”的队，而是选晋级路径最艰难的队。'] },
          { t: 'h2', text: '3-1/3-2：得分的主要来源' },
          { t: 'p', text: '六个位置留给输一到两场后晋级的队伍。这里出错更少：战绩是 3-1 还是 3-2 都算猜中。但如果该队以 3-0 不败晋级，这个位置就算错误。请填满所有位置——空位也算一次错误。' },
          { t: 'h3', text: '别错过截止时间' },
          { t: 'p', text: '每个阶段都有自己的截止时间（lock）。截止前可以修改竞猜，例如在阵容变动消息之后。点击“锁定竞猜”保存你的预测。' },
          { t: 'cta' },
        ],
      },
      pl: {
        title: "Jak ułożyć Pick'Em na Majora: strategia 3-0, 3-1/3-2 i 0-3",
        description: 'Rozbiór systemu szwajcarskiego na Majorze CS2: kogo dać do 3-0 i 0-3, jak wypełnić sloty 3-1/3-2 i dlaczego pusty slot to też błąd.',
        tag: 'Poradnik',
        body: [
          { t: 'p', text: "Etapy Majora w Counter-Strike 2 rozgrywane są systemem szwajcarskim: drużyny grają z rywalami o tym samym bilansie, aż zdobędą 3 wygrane lub 3 porażki. Pick'Em nie pyta o każdy mecz, tylko o wynik etapu — kto przejdzie bez porażki, kto awansuje, a kto odpadnie bez wygranej." },
          { t: 'h2', text: 'Sloty 3-0 i 0-3: najbardziej ryzykowne' },
          { t: 'p', text: 'Tylko dwie drużyny w etapie kończą z bilansem 3-0 i muszą wygrać wszystkie trzy mecze, zwykle także z innym faworytem. Wstawiaj tu drużyny z wyraźną przewagą w rankingu i stabilną pulą map, a nie tylko głośne nazwy.' },
          { t: 'ul', items: ['Sprawdź rozstawienie: w pierwszej rundzie faworyci grają z najsłabszymi.', 'Uwzględnij mapy: drużyna z jedną mocną mapą ma mniejsze szanse na 3-0.', 'Do 0-3 wybierz nie „najsłabszą” drużynę, tylko tę z najtrudniejszą drogą w drabince.'] },
          { t: 'h2', text: 'Sloty 3-1/3-2: tu zdobywa się punkty' },
          { t: 'p', text: 'Sześć miejsc dla drużyn, które awansują z jedną lub dwiema porażkami. Tu błędy zdarzają się rzadziej: nieważne, czy bilans będzie 3-1, czy 3-2. Ale jeśli drużyna przejdzie bez porażki, z bilansem 3-0, ten slot jest błędem. Wypełnij wszystkie sloty — pusty też liczy się jako błąd.' },
          { t: 'h3', text: 'Pilnuj terminu' },
          { t: 'p', text: 'Każdy etap ma własny lock. Do tego czasu możesz zmieniać drabinkę — np. po wieściach o zmianach w składach. Kliknij „Zatwierdź”, aby zapisać typy.' },
          { t: 'cta' },
        ],
      },
    },
  },
  {
    slug: 'cup-10000-quarter',
    published: '2026-12-17',
    modified: '2026-12-31',
    readMinutes: 3,
    i18n: {
      ru: {
        title: 'Кубок $10 000: как попасть в претенденты за квартал',
        description: 'Как работает квартальный Кубок $10 000 в CS2 Pick\'Em: условия допуска, доли за 0 и 1 ошибку, «Защита от 1 ошибки» и перенос фонда.',
        tag: 'Разбор',
        body: [
          { t: 'p', text: 'Раз в 3 месяца платформа отдаёт игрокам $10 000 сверх призов турниров и сезона. Жребия нет: фонд делят по долям игроки с подпиской, у которых за квартал есть хотя бы один турнир Counter-Strike 2 с 0 или 1 ошибкой.' },
          { t: 'h2', text: 'Три условия' },
          { t: 'ul', items: ['Клубная подписка активна в последний день квартала.', 'Прогнозы зафиксированы до дедлайна каждого этапа.', 'Хотя бы один турнир закончен с 0 или 1 ошибкой, и на его первый дедлайн подписка была активна.'] },
          { t: 'h2', text: 'Как делится фонд' },
          { t: 'p', text: 'Результат с 0 ошибок даёт 2 доли, с 1 ошибкой — 1 долю. Ваша часть равна фонду, умноженному на ваши доли и делённому на доли всех претендентов. Если претендентов нет, все $10 000 переходят в следующий квартал.' },
          { t: 'h3', text: 'Роль стажа подписки' },
          { t: 'p', text: '«Защита от 1 ошибки» снимает одну ошибку в каждом турнире до подсчёта: турнир на 2 ошибки превращается в результат с 1 ошибкой и открывает дорогу в Кубок. С какого стажа она доступна, показано на странице «Клубная подписка».' },
          { t: 'cta' },
        ],
      },
      en: {
        title: 'The $10,000 Cup: how to become a contender in a quarter',
        description: "How the quarterly $10,000 Cup works in CS2 Pick'Em: entry conditions, shares for 0 and 1 error, the 1-Error Shield and fund carryover.",
        tag: 'Breakdown',
        body: [
          { t: 'p', text: 'Every 3 months the platform pays players $10,000 on top of tournament and season prizes. Nothing is drawn by lot: the fund is split by shares among subscribed players who finished at least one Counter-Strike 2 tournament in the quarter with 0 or 1 error.' },
          { t: 'h2', text: 'Three conditions' },
          { t: 'ul', items: ['An active Club Subscription on the final day of the quarter.', 'Predictions locked in before each stage deadline.', 'At least one tournament finished with 0 or 1 error, with the subscription active at its first deadline.'] },
          { t: 'h2', text: 'How the fund is split' },
          { t: 'p', text: 'A 0-error result gives 2 shares, a 1-error result gives 1 share. Your part equals the fund multiplied by your shares and divided by all contenders\' shares. If there are no contenders, the whole $10,000 moves to the next quarter.' },
          { t: 'h3', text: 'Why subscription tenure matters' },
          { t: 'p', text: 'The 1-Error Shield removes one error in every tournament before counting: a 2-error tournament becomes a 1-error result and opens the way to the Cup. The Club Subscription page shows the tenure it requires.' },
          { t: 'cta' },
        ],
      },
      'pt-BR': {
        title: 'Copa $10.000: como virar candidato no trimestre',
        description: "Como funciona a Copa trimestral de $10.000 no CS2 Pick'Em: condições, cotas por 0 e 1 erro, Escudo de 1 Erro e acúmulo do fundo.",
        tag: 'Análise',
        body: [
          { t: 'p', text: 'A cada 3 meses a plataforma paga aos jogadores $10.000 além dos prêmios de torneios e da temporada. Não há sorteio: o fundo é dividido por cotas entre jogadores com assinatura que fecharam pelo menos um torneio de Counter-Strike 2 no trimestre com 0 ou 1 erro.' },
          { t: 'h2', text: 'Três condições' },
          { t: 'ul', items: ['Assinatura do Clube ativa no último dia do trimestre.', 'Palpites confirmados antes do prazo de cada etapa.', 'Pelo menos um torneio fechado com 0 ou 1 erro, com a assinatura ativa no primeiro prazo dele.'] },
          { t: 'h2', text: 'Como o fundo é dividido' },
          { t: 'p', text: 'Um resultado com 0 erros vale 2 cotas, com 1 erro vale 1 cota. Sua parte é o fundo multiplicado pelas suas cotas e dividido pelas cotas de todos os candidatos. Se não houver candidatos, os $10.000 passam para o próximo trimestre.' },
          { t: 'h3', text: 'Por que o tempo de assinatura importa' },
          { t: 'p', text: 'O Escudo de 1 Erro tira um erro em cada torneio antes da contagem: um torneio com 2 erros vira resultado com 1 erro e abre caminho para a Copa. A página Assinatura do Clube mostra o tempo de assinatura necessário.' },
          { t: 'cta' },
        ],
      },
      'zh-CN': {
        title: '$10,000 季度杯：如何在一个季度内入围',
        description: 'CS2 Pick\'Em 的 $10,000 季度杯如何运作：入围条件、0 错与 1 错的份额、免错护盾以及奖金滚存。',
        tag: '解析',
        body: [
          { t: 'p', text: '平台每 3 个月向玩家发放 $10,000，独立于赛事和赛季奖金之外。这不是抽奖：奖金由本季度至少有一场 Counter-Strike 2 赛事为 0 或 1 错的订阅玩家按份额分配。' },
          { t: 'h2', text: '三个条件' },
          { t: 'ul', items: ['季度最后一天俱乐部订阅仍有效。', '在每个阶段截止前锁定竞猜。', '至少一场赛事的结果为 0 或 1 错，且该赛事首个截止时间订阅有效。'] },
          { t: 'h2', text: '奖金如何分配' },
          { t: 'p', text: '0 错结果计 2 份，1 错结果计 1 份。你的所得 = 奖金 × 你的份数 ÷ 全部入围者的份数。若无人入围，全部 $10,000 滚存至下一季度。' },
          { t: 'h3', text: '订阅资历的作用' },
          { t: 'p', text: '免错护盾会在计算前为每场赛事抵消一次错误：2 错的赛事变为 1 错，从而获得入围资格。所需的订阅资历见“俱乐部订阅”页面。' },
          { t: 'cta' },
        ],
      },
      pl: {
        title: 'Puchar $10 000: jak zostać kandydatem w kwartale',
        description: "Jak działa kwartalny Puchar $10 000 w CS2 Pick'Em: warunki, udziały za 0 i 1 błąd, Tarcza 1 błędu i przeniesienie funduszu.",
        tag: 'Analiza',
        body: [
          { t: 'p', text: 'Co 3 miesiące platforma wypłaca graczom $10 000 ponad nagrody z turniejów i sezonu. To nie losowanie: fundusz dzielą według udziałów gracze z subskrypcją, którzy w kwartale zakończyli co najmniej jeden turniej Counter-Strike 2 z 0 lub 1 błędem.' },
          { t: 'h2', text: 'Trzy warunki' },
          { t: 'ul', items: ['Aktywna Subskrypcja klubowa w ostatnim dniu kwartału.', 'Typy zatwierdzone przed terminem każdego etapu.', 'Co najmniej jeden turniej zakończony z 0 lub 1 błędem, przy subskrypcji aktywnej w jego pierwszym terminie.'] },
          { t: 'h2', text: 'Jak dzielony jest fundusz' },
          { t: 'p', text: 'Wynik z 0 błędami daje 2 udziały, z 1 błędem — 1 udział. Twoja część to fundusz pomnożony przez twoje udziały i podzielony przez udziały wszystkich kandydatów. Jeśli nie ma kandydatów, całe $10 000 przechodzi na następny kwartał.' },
          { t: 'h3', text: 'Po co staż subskrypcji' },
          { t: 'p', text: 'Tarcza 1 błędu usuwa jeden błąd w każdym turnieju przed liczeniem: turniej z 2 błędami staje się wynikiem z 1 błędem i otwiera drogę do Pucharu. Wymagany staż pokazuje strona Subskrypcja klubowa.' },
          { t: 'cta' },
        ],
      },
    },
  },
];

export const findPost = (slug: string) => POSTS.find((p) => p.slug === slug) ?? null;
