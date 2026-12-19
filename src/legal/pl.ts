import type { LegalContent } from './types';

const pl: LegalContent = {
  updatedLabel: 'Ostatnia aktualizacja',
  tocLabel: 'Spis treści',
  privacy: {
    title: 'Polityka prywatności',
    intro:
      'Ta polityka wyjaśnia, jakie dane {entity} („my”) przetwarza w serwisie {site}, w jakim celu, na jakiej podstawie prawnej i jak możesz zarządzać swoimi danymi. Stosujemy unijne ogólne rozporządzenie o ochronie danych (RODO) i zbieramy tylko to, co potrzebne do działania serwisu.',
    sections: [
      { h: 'Kto odpowiada za dane', p: ['Administratorem danych jest {entity}. W sprawach dotyczących danych pisz do {support}.'] },
      {
        h: 'Jakie dane przetwarzamy',
        list: [
          'Konto: adres e-mail do logowania jednorazowym linkiem, nick, data rejestracji.',
          "Dane gry: twoje typy Pick'Em, odpowiedzi na pytania bonusowe, punkty, miejsca w rankingach i staż subskrypcji.",
          'Dane do wypłat: Steam ID i dane do wypłaty (w bazie przechowujemy hash do sprawdzania unikalności; pełny adres widzisz tylko ty i administrator przy sprawdzaniu wniosku), historia naliczeń i wniosków.',
          'Dane płatnicze przetwarza operator płatności; nie otrzymujemy ani nie przechowujemy numerów kart.',
          'Dane techniczne: logi serwera, informacje o przeglądarce i urządzeniu, sesja logowania.',
          'Analityka i reklama — tylko za twoją zgodą: anonimowe statystyki odwiedzin (Google Analytics 4) i pomiar konwersji reklam (Google Ads).',
        ],
      },
      {
        h: 'W jakim celu i na jakiej podstawie',
        list: [
          'Działanie konta, typów, rankingów, subskrypcji i wypłat — wykonanie umowy (Regulamin).',
          'Ochrona przed multikontami, oszustwami i nadużyciami — nasz prawnie uzasadniony interes.',
          'Ewidencja księgowa i podatkowa wypłat — obowiązek prawny.',
          'Analityka odwiedzin i pomiar reklam — twoja zgoda, którą możesz w każdej chwili wycofać.',
        ],
      },
      {
        h: 'Pliki cookie i pamięć lokalna',
        p: [
          'Niezbędne: sesja logowania, wybrany język, twój wybór dotyczący cookie i ustawienia interfejsu. Bez nich serwis nie działa, dlatego nie wymagają zgody.',
          'Analityczne i reklamowe cookie Google są używane dopiero po kliknięciu „Akceptuj wszystkie”. Korzystamy z Google Consent Mode v2: do czasu wyrażenia zgody ad_storage, analytics_storage, ad_user_data i ad_personalization są odrzucone. Wybór możesz zmienić przez link „Ustawienia cookie” na dole każdej strony.',
        ],
      },
      {
        h: 'Komu przekazujemy dane',
        list: [
          'Hosting i baza danych (Supabase) — do przechowywania konta i danych gry.',
          'Operator płatności — do obsługi płatności za subskrypcję.',
          'Google (Analytics, Ads) — tylko za twoją zgodą.',
          'Organy publiczne — tylko gdy wymaga tego prawo.',
        ],
        p: ['Nie sprzedajemy danych osobowych. Przy przekazywaniu danych poza EOG stosujemy standardowe klauzule umowne UE lub inne zgodne z prawem mechanizmy.'],
      },
      {
        h: 'Jak długo przechowujemy dane',
        p: [
          'Dane konta i gry — przez czas istnienia konta i do 12 miesięcy po jego usunięciu, w celu rozstrzygania sporów. Ewidencja naliczeń i wypłat — tak długo, jak wymagają przepisy podatkowe i księgowe. Dane analityczne — zgodnie z ustawieniami Google, nie dłużej niż 14 miesięcy.',
        ],
      },
      {
        h: 'Twoje prawa',
        list: [
          'Dostęp do danych i otrzymanie ich kopii (przenoszalność).',
          'Sprostowanie nieprawidłowych danych.',
          'Usunięcie danych, gdy nie ma podstawy prawnej do ich przechowywania.',
          'Ograniczenie przetwarzania lub sprzeciw wobec niego.',
          'Wycofanie zgody na analitykę i reklamę — nie wpływa to na zgodność z prawem wcześniejszego przetwarzania.',
          'Wniesienie skargi do krajowego organu ochrony danych (w Polsce — Prezes UODO).',
        ],
        p: ['Aby skorzystać z praw, napisz do {support}. Odpowiadamy w ciągu 30 dni.'],
      },
      {
        h: 'Bezpieczeństwo',
        p: [
          'Dostęp do danych jest ograniczony na poziomie bazy (zasady na poziomie wierszy), operacje pieniężne są wykonywane wyłącznie na serwerze, a logowanie odbywa się jednorazowymi linkami bez haseł. Żaden system nie jest w pełni bezpieczny, ale stale ograniczamy ryzyko.',
        ],
      },
      { h: 'Ograniczenia wiekowe', p: ['Gra o nagrody i wypłaty są dostępne wyłącznie dla osób, które ukończyły 18 lat. Nie zbieramy świadomie danych dzieci.'] },
      { h: 'Zmiany polityki', p: ['Możemy aktualizować tę politykę. Data na górze strony wskazuje aktualną wersję; o istotnych zmianach poinformujemy w serwisie lub e-mailem.'] },
    ],
  },
  terms: {
    title: 'Regulamin',
    intro:
      "Ten regulamin określa zasady korzystania z serwisu {site} prowadzonego przez {entity}. Rejestrując się lub biorąc udział w Pick'Em, akceptujesz go. Jeśli się nie zgadzasz, nie korzystaj z serwisu.",
    sections: [
      {
        h: 'Niezależny projekt',
        p: [
          "CS2 Pick'Em Club to niezależny projekt fanowski. Nie jest powiązany z Valve Corporation ani przez nią zatwierdzony i nie jest oficjalną platformą Counter-Strike 2 ani turniejów PGL / Major. Counter-Strike, Counter-Strike 2 i powiązane oznaczenia są znakami towarowymi Valve Corporation; nazwy i logotypy drużyn oraz turniejów należą do ich właścicieli i są używane wyłącznie w celach identyfikacji.",
        ],
      },
      {
        h: 'Kto może brać udział',
        list: [
          'Masz ukończone 18 lat, a konkursy typowania z nagrodami są legalne w twoim kraju.',
          'Jedna osoba — jedno konto i jeden Steam ID. Multikonta są blokowane, a ich naliczenia anulowane.',
          'Podajesz prawdziwe dane i odpowiadasz za bezpieczeństwo dostępu do swojej poczty.',
        ],
      },
      {
        h: "Jak działa Pick'Em",
        list: [
          'Każdy etap turnieju ma termin (lock). Do tego czasu możesz zmieniać typy, potem zostają zamrożone.',
          'Punkty i błędy liczone są według zasad opublikowanych na stronie „Jak grać” i na stronie turnieju w chwili startu etapu.',
          'Wyniki meczów wprowadza administracja na podstawie oficjalnych wyników turniejów. Po rozliczeniu turnieju wyniki są ostateczne, z wyjątkiem oczywistych błędów technicznych.',
          "Pick'Em to konkurs trafności typów, a nie zakłady: nie ma kursów, a na wynik wpływa wyłącznie twoja wiedza o grze.",
        ],
      },
      {
        h: 'Subskrypcja klubowa',
        list: [
          'Cena i okres subskrypcji są podane na stronie Subskrypcja klubowa i przy płatności (obecnie $19,99 miesięcznie; cena może być pokazana w walucie lokalnej).',
          'Przy płatności kartą, Apple Pay, Google Pay lub PayPal subskrypcja odnawia się automatycznie: na początku każdego nowego okresu cena planu jest pobierana z tej samej metody płatności, dopóki nie anulujesz subskrypcji. Data następnego okresu jest widoczna w profilu.',
          'Płatności kryptowalutą, przelewem i innymi metodami jednorazowymi nie odnawiają się automatycznie — kolejny okres opłacasz ręcznie.',
          'Subskrypcję możesz anulować w każdej chwili na stronie Subskrypcja klubowa (link „Zarządzaj subskrypcją” w profilu): automatyczne obciążenia ustają, dostęp zostaje do końca opłaconego okresu, a potem staż się zeruje.',
          'Zwroty odbywają się zgodnie z prawem ochrony konsumentów twojego kraju i zasadami operatora płatności.',
        ],
      },
      {
        h: 'Nagrody, rankingi i wypłaty',
        list: [
          '90% puli każdego turnieju dzielone jest między graczy z subskrypcją według progów błędów; zasady podziału i przeniesienia są pokazane na stronie turnieju.',
          'Fundusz sezonu dzielony jest między najlepszych graczy sezonu według opublikowanej tabeli udziałów.',
          'Puchar $10 000 finansuje platforma; jest losowany co kwartał wśród graczy VIP, którzy zakończyli co najmniej jeden turniej z 0 lub 1 błędem. Jeśli nie ma kandydatów, fundusz przechodzi na następny kwartał.',
          'Wszystkie naliczenia wykonuje serwer. Wypłata następuje na wniosek po weryfikacji konta (Steam, dane do wypłaty, brak multikont); minimalna kwota jest podana na stronie wypłat.',
          'Samodzielnie odpowiadasz za podatki od nagród, jeśli wymaga tego prawo twojego kraju.',
        ],
      },
      {
        h: 'Uczciwa gra',
        p: [
          'Zabronione są multikonta, automatyzacja, wykorzystywanie luk, zmowa i próby wpływania na wyniki. W razie naruszeń możemy anulować naliczenia, zablokować wypłaty i zamknąć konto.',
        ],
      },
      {
        h: 'Ograniczenie odpowiedzialności',
        p: [
          'Serwis jest udostępniany w stanie „takim, jaki jest”. Nie odpowiadamy za przełożenie, odwołanie lub zmianę wyników przez organizatorów turniejów ani za przerwy w działaniu usług zewnętrznych (hosting, płatności, e-mail). Nasza odpowiedzialność jest ograniczona do kwoty zapłaconej za subskrypcję w ciągu ostatnich 12 miesięcy, chyba że prawo stanowi inaczej.',
        ],
      },
      { h: 'Zakończenie korzystania', p: ['Możesz usunąć konto, pisząc do {support}. Pozostałe saldo zostanie wypłacone na ogólnych zasadach, jeśli konto nie naruszało regulaminu.'] },
      { h: 'Zmiany regulaminu', p: ['Możemy aktualizować regulamin. Data na górze strony wskazuje aktualną wersję; korzystając z serwisu po zmianach, akceptujesz je.'] },
      { h: 'Kontakt', p: ['Pytania o regulamin, nagrody i wypłaty — napisz do {support}.'] },
    ],
  },
};
export default pl;
