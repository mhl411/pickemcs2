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
          'Dziennik logowań: czas, adres IP, przeglądarka i urządzenie przy każdym logowaniu na konto — abyś ty i administrator mogli zauważyć cudze logowanie.',
          'Zgłoszenia do wsparcia: twoje wiadomości i nasze odpowiedzi. Jeśli piszesz bez logowania — także e-mail do odpowiedzi i adres IP, dzięki któremu ograniczamy spam.',
          'Dane techniczne: logi serwera, informacje o przeglądarce i urządzeniu, sesja logowania.',
          'Analityka i reklama — tylko za twoją zgodą: anonimowe statystyki odwiedzin (Google Analytics 4) i pomiar konwersji reklam (Google Ads).',
        ],
      },
      {
        h: 'W jakim celu i na jakiej podstawie',
        list: [
          'Działanie konta, typów, rankingów, subskrypcji, wypłat i wsparcia — wykonanie umowy (Regulamin).',
          'Ochrona przed multikontami, cudzymi logowaniami, oszustwami i nadużyciami — nasz prawnie uzasadniony interes.',
          'Ewidencja księgowa i podatkowa wypłat — obowiązek prawny.',
          'Analityka odwiedzin i pomiar reklam — twoja zgoda, którą możesz w każdej chwili wycofać.',
        ],
      },
      {
        h: 'Pliki cookie i pamięć lokalna',
        p: [
          'Niezbędne: sesja logowania, wybrany język, twój wybór dotyczący cookie, ustawienia interfejsu, szkic drabinki i klucz twojej rozmowy ze wsparciem. Bez nich serwis nie działa, dlatego nie wymagają zgody.',
          'Analityczne i reklamowe cookie Google są używane dopiero po kliknięciu „Akceptuj wszystkie”. Korzystamy z Google Consent Mode v2: do czasu wyrażenia zgody ad_storage, analytics_storage, ad_user_data i ad_personalization są odrzucone. Gdy analityka jest włączona, wybór możesz zmienić przez link „Ustawienia cookie” na dole każdej strony.',
        ],
      },
      {
        h: 'Komu przekazujemy dane',
        list: [
          'Baza danych i logowanie (Supabase) — do przechowywania konta, danych gry, zgłoszeń i dziennika logowań oraz do wysyłania linku logowania.',
          'Hosting stron (GitHub Pages) — otrzymuje adres IP i informacje o przeglądarce, gdy otwierasz serwis.',
          'Czcionki (Google Fonts) — są pobierane z serwerów Google na każdej stronie, dlatego Google otrzymuje twój adres IP i informacje o przeglądarce. Nie zależy to od zgody na analitykę.',
          'Usługa pocztowa (Resend) — wysyła e-maile wsparcia: twój adres e-mail i treść rozmowy.',
          'Operator płatności — do obsługi płatności za subskrypcję.',
          'Google (Analytics, Ads) — tylko za twoją zgodą.',
          'Organy publiczne — tylko gdy wymaga tego prawo.',
        ],
        p: ['Nick, punkty, miejsce w rankingach i ranga są widoczne dla wszystkich odwiedzających. Nie sprzedajemy danych osobowych. Przy przekazywaniu danych poza EOG stosujemy standardowe klauzule umowne UE lub inne zgodne z prawem mechanizmy.'],
      },
      {
        h: 'Jak długo przechowujemy dane',
        p: [
          'Dane konta i gry — przez czas istnienia konta i do 12 miesięcy po jego usunięciu, w celu rozstrzygania sporów. Dziennik logowań — 180 dni. Zgłoszenia do wsparcia — tak długo, jak są potrzebne do odpowiedzi i rozstrzygania sporów, albo do czasu, gdy poprosisz o ich usunięcie; adres IP ze zgłoszenia bez logowania — 7 dni. Ewidencja naliczeń i wypłat — tak długo, jak wymagają przepisy podatkowe i księgowe. Dane analityczne — zgodnie z ustawieniami Google, nie dłużej niż 14 miesięcy.',
        ],
      },
      {
        h: 'Twoje prawa',
        list: [
          'Dostęp do danych i otrzymanie ich kopii (przenoszalność).',
          'Sprostowanie nieprawidłowych danych.',
          'Usunięcie konta i danych na twoją prośbę. Zostają tylko zapisy, które musimy przechowywać zgodnie z prawem, np. o wypłatach.',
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
          'Każdy etap turnieju ma termin (lock). Do tego czasu możesz zmieniać typy, potem zostają zamrożone. Jedyny wyjątek to „Ubezpieczenie typu”.',
          '„Ubezpieczenie typu” w planie Pro zmienia zapisany typ po terminie, ale tylko dopóki mecz się nie zaczął. Jeśli serwis nie podaje godziny rozpoczęcia meczu, ubezpieczenie jest niedostępne. Liczbę ubezpieczeń na sezon podaje opis planu.',
          'Punkty i błędy liczone są według zasad opublikowanych na stronie „Jak grać” i na stronie turnieju. Po pierwszym terminie zasady nagród turnieju się nie zmieniają.',
          'Wyniki meczów wprowadza administracja na podstawie oficjalnych wyników turniejów. Po rozliczeniu turnieju wyniki są ostateczne, z wyjątkiem oczywistych błędów technicznych.',
          "Pick'Em to konkurs trafności typów, a nie zakłady: nie ma kursów, a na wynik wpływa wyłącznie twoja wiedza o grze.",
        ],
      },
      {
        h: 'Subskrypcja klubowa',
        list: [
          'Cena i okres subskrypcji są podane na stronie Subskrypcja klubowa i przy płatności (cena może być pokazana w walucie lokalnej).',
          'Przy płatności kartą, Apple Pay, Google Pay lub PayPal subskrypcja odnawia się automatycznie: na początku każdego nowego okresu cena planu jest pobierana z tej samej metody płatności, dopóki nie anulujesz subskrypcji. Data następnego okresu jest widoczna w profilu.',
          'Płatności kryptowalutą, przelewem i innymi metodami jednorazowymi nie odnawiają się automatycznie — kolejny okres opłacasz ręcznie.',
          'Subskrypcję możesz anulować w każdej chwili na stronie Subskrypcja klubowa (link „Zarządzaj subskrypcją” w profilu): automatyczne obciążenia ustają, a gra o nagrody jest dostępna do końca opłaconego okresu. Staż zeruje się od razu po anulowaniu, a wraz z nim znikają bonus do punktów, „Tarcza 1 błędu” i dostęp do turniejów VIP.',
          'Jeśli zamiast anulować wyłączysz tylko automatyczne odnawianie w profilu, staż zostanie do końca opłaconego okresu i nie zostanie przerwany, jeśli odnowisz subskrypcję na czas.',
          'Zwroty odbywają się zgodnie z prawem ochrony konsumentów twojego kraju i zasadami operatora płatności.',
        ],
      },
      {
        h: 'Nagrody, rankingi i wypłaty',
        list: [
          'O nagrody turnieju grają osoby, które mają aktywną subskrypcję w jego pierwszym terminie. Subskrypcja kupiona później działa od następnego turnieju.',
          'Fundusz nagród turnieju to część wkładów podana na stronie turnieju oraz kwota przeniesiona z poprzednich turniejów. Dzieli się go według progów błędów, a gracze z tego samego progu dzielą go po równo. Zasady podziału i przeniesienia są pokazane na stronie turnieju.',
          'Fundusz sezonu dzielony jest między najlepszych graczy sezonu według opublikowanej tabeli udziałów. Gracze z taką samą liczbą punktów i trafnych typów dzielą po równo pieniądze za miejsca, które zajmują wspólnie. Udział miejsca, którego nikt nie zajął, nie jest wypłacany.',
          'Puchar $10 000 to kwartalny fundusz finansowany przez platformę. To nie losowanie: według udziałów podanych na stronie Pucharu dzielą go gracze, którzy mają aktywną subskrypcję w ostatnim dniu kwartału i co najmniej jeden turniej tego kwartału z 0 lub 1 błędem. W pierwszym terminie tego turnieju subskrypcja też musi być aktywna. Co dzieje się z funduszem, gdy nie ma kandydatów, podaje strona Pucharu.',
          'Wszystkie naliczenia wykonuje serwer. Wypłata następuje na wniosek, przy aktywnej subskrypcji i po weryfikacji konta (Steam, dane do wypłaty, brak multikont); minimalna kwota jest podana na stronie wypłat. Jeśli subskrypcja wygasła, saldo pozostaje i można je wypłacić po jej wznowieniu.',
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
      { h: 'Zakończenie korzystania', p: ['Możesz usunąć konto, pisząc do {support}. Pozostałe saldo zostanie wypłacone na ogólnych zasadach (aktywna subskrypcja i weryfikacja konta), jeśli konto nie naruszało regulaminu, dlatego złóż wniosek o wypłatę przed usunięciem konta.'] },
      { h: 'Zmiany regulaminu', p: ['Możemy aktualizować regulamin. Data na górze strony wskazuje aktualną wersję; korzystając z serwisu po zmianach, akceptujesz je.'] },
      { h: 'Kontakt', p: ['Pytania o regulamin, nagrody i wypłaty — napisz do {support}.'] },
    ],
  },
};
export default pl;
