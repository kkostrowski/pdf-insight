# PDF Insight

[Otwórz demo](https://kkostrowski.github.io/pdf-insight/) · [Jak pracowałem z AI](AI_LOG.md) · [Schemat JSON](shared/schema.ts)

Wgraj PDF do 10 MB, przeczytaj krótkie podsumowanie i pobierz uporządkowane dane jako JSON. Wskaż kwotę lub datę, żeby przejść do jej źródła w dokumencie. Przy rozbieżności możesz zestawić ze sobą fragmenty z różnych stron.

![Wynik analizy z podglądem źródła w PDF](docs/screenshot.png)

**Prywatność.** Obrazy stron i odczytany tekst trafiają przez backend do usług DeepSeek. Używaj wyłącznie dokumentów, które możesz tam przekazać. Backend aplikacji nie zapisuje treści dokumentu. Historia w przeglądarce zawiera ostatnie 10 wyników, w tym cytaty. Możesz ją wyczyścić. Sam PDF nie jest w niej przechowywany.

## Jak powstaje wynik

1. **Odczyt.** React, TypeScript i PDF.js działają w przeglądarce. Aplikacja sprawdza plik, odczytuje tekst i renderuje strony. Gotowe paczki obrazów wysyła podczas renderowania kolejnych stron.
2. **Porównanie.** Serwer Node.js składa z obrazów PDF bez warstwy tekstowej. Paczka liczy do 15 stron, a przy większym rozmiarze danych mniej. Przeglądarka porównuje wynik OCR z tekstem i jego położeniem. Status każdej strony trafia do `meta.pageChecks`.
3. **Analiza.** Model dostaje treść jako dane oddzielone od instrukcji. Pytania o opis, kwoty, daty, rozbieżności i terminy idą równolegle. Powyżej 90 tys. znaków aplikacja zbiera kwoty i daty we fragmentach. Do 200 tys. znaków opis i sprawdzenie spójności obejmują cały odczytany tekst. Powyżej tego progu kontrola odbywa się w częściach i wynik wskazuje ograniczony zakres.
4. **Walidacja.** Zod sprawdza odpowiedzi modelu. Po błędzie formatu model dostaje jedną próbę poprawy. Ponowny błąd wymaganej części wywołuje komunikat. Nieudana kontrola dodatkowa jest oznaczana w wyniku. Kod sprawdza też cytaty, daty, kwoty i waluty. Przed wyświetleniem walidowany jest cały wynik.
5. **Eksport.** JSON zawiera informacje o dokumencie, podsumowanie, najważniejsze punkty, organizacje i osoby, kwoty, daty oraz słowa kluczowe. Dodatkowo `discrepancies` przechowuje m.in. porównane zapisy i wyliczenia, `relations` zwykłe powiązania, `findings` ostrzeżenia, a `meta` zakres analizy i czasy etapów.

Kod przeglądarki znajduje się w [src](src/), API i integracje w [server/src](server/src/), a wspólne reguły i limity w [shared](shared/).

## Jak sprawdzić powiązania

W zakładce **Podmioty** wskaż nazwę lub osobę. Czytnik pokaże pasujące fragmenty po cztery strony naraz. Przerywana linia oznacza dopasowanie wymagające sprawdzenia, np. inicjał zamiast pełnego imienia. Kliknięcie zatrzymuje podgląd, a Esc go zwalnia. Samo wystąpienie nazwiska nie potwierdza tożsamości ani złożenia podpisu.

Aplikacja lokalnie wyszukuje też polskie numery NIP, KRS i REGON, niektóre adresy z kodem pocztowym oraz dodatkowe zapisy kwot. W JSON znajdziesz je w `references`. Kolejne wystąpienia tej samej kwoty mogą dotyczyć jednej płatności, więc nie sumuj tych pozycji. `amountLinks` opisuje wykryte powiązania kwot, np. sumę netto i VAT zgodną z kwotą brutto. `referencesLimited` sygnalizuje ograniczenie indeksu do 200 nazw, 100 wystąpień na stronie lub 1000 w dokumencie.

## Dlaczego dwa odczyty

Tekst zapisany w PDF może mieć niewłaściwą kolejność kolumn albo zawierać słowa niewidoczne na obrazie. OCR dostarcza układ, ale potrafi pomylić cyfry. Porównanie pozwala wskazać różnice i pokazać użytkownikowi źródło. Każda strona jest kierowana do obu odczytów, a nieudany odczyt jest odnotowywany.

Kontrola spójności korzysta z szerszego kontekstu niż ekstrakcja liczb, ponieważ zmiana w aneksie może dotyczyć pierwszej strony. Aplikacja nie rozstrzyga, który zapis obowiązuje. Zwykła zmiana warunków nie zwiększa licznika błędów.

## Uruchomienie lokalne

Potrzebujesz Node.js 22 lub nowszego, npm i klucza DeepSeek. Wywołania usług mogą być płatne.

1. W katalogu projektu wykonaj `npm ci`.
2. Skopiuj [.env.example](.env.example) jako `.env` i uzupełnij `DEEPSEEK_API_KEY`. Pozostałe wartości domyślne są przygotowane do pracy lokalnej.
3. Uruchom `npm run dev:server` w pierwszym terminalu.
4. W drugim terminalu uruchom `npm run dev` i otwórz [lokalną stronę](http://localhost:5173/pdf-insight/).

| Zmienna                        | Znaczenie                                                                |
| ------------------------------ | ------------------------------------------------------------------------ |
| `VITE_API_URL`                 | Publiczny adres API używany przy budowaniu strony                        |
| `DEEPSEEK_API_KEY`             | Sekret serwera. Nie dodawaj go do Git ani do zmiennych z prefiksem VITE_ |
| `ALLOWED_ORIGINS`              | Dozwolone źródła żądań przeglądarki, oddzielone przecinkami              |
| `PORT`                         | Port lokalnego serwera, domyślnie 3010                                   |
| `OCR_PROVIDER`, `LLM_PROVIDER` | Adaptery OCR i analizy, obecnie deepseek                                 |
| `LLM_MODEL`, `LLM_EFFORT`      | Model i poziom namysłu przy opisie krótszych dokumentów                  |
| `SPLIT_NUMBERS`                | Wartość 1 dzieli pytanie o kwoty i daty na dwa równoległe                |

## Testy i publikacja

```bash
npm run lint
npm run typecheck
npm test
npm run build:server
npm run build
```

[GitHub Actions](.github/workflows/deploy.yml) po zmianie na `main` wykonuje kontrole i publikuje stronę na GitHub Pages. W repozytorium trzeba ustawić zmienną Actions `VITE_API_URL`. Frontend zakłada ścieżkę `/pdf-insight/`. Backend wdrażany jest osobno. Klucz pozostaje na serwerze. Serwer sprawdza pochodzenie żądania, wielkość danych i limity użycia.

## Wyniki i ograniczenia

Czas mierzyłem w Chromium z rzeczywistym API, od wybrania pliku do pojawienia się podsumowania i przycisku eksportu. Wszystkie pomiary pochodzą z 22 grudnia.

| Wersja                                         | Próbna umowa, 12 stron                                      | Dokument 60 stron |
| ---------------------------------------------- | ----------------------------------------------------------- | ----------------- |
| Jedno pytanie o kwoty i daty, publiczne demo   | 35,4 s, 30,7 s, 17,3 s                                      | 24,0 s            |
| Jedno pytanie o kwoty i daty, lokalnie         | 15–33 s w jedenastu próbach, trzy popołudniowe powyżej 30 s | 15 s              |
| Dwa równoległe pytania, publiczne demo (teraz) | 23,1 s, 20,0 s, 25,6 s, 22,8 s, 17,9 s                      | 26,2 s            |

Po południu usługa modelu odpowiadała około dwa razy wolniej niż rano i pytanie o kwoty i daty zajmowało 23–26 s. Dlatego przy dokumencie, który mieści się w jednym pytaniu (do 90 tys. znaków), serwer zadaje teraz dwa równoległe pytania, osobno o kwoty i osobno o daty. Włącza to zmienna `SPLIT_NUMBERS=1`. Dłuższe dokumenty zbierają kwoty i daty jak wcześniej, we fragmentach. To nie jest gwarancja czasu: odpowiedzi modelu i jego szybkość się zmieniają.

Czas do wyniku to co innego niż kompletność kontroli. Na 14 kwot i 8 dat z listy kontrolnej tej umowy pięć prób z dwoma pytaniami potwierdziło 68 z 70 kwot i 40 z 40 dat (wcześniejszy wariant: 131 ze 140 i 79 z 80 w dziesięciu próbach). Podział ma jednak dwa koszty:

- W dwóch z pięciu prób model podał 4 i 6 dat harmonogramu zamiast 12–13. Daty zawarcia, okresu umowy, zmiany stawki i terminu płatności były w każdej próbie.
- Na pytanie o rozbieżności serwer czeka najwyżej 15 s. Wcześniej spóźniona odpowiedź i tak trafiała do wyniku, bo serwer czekał na wolniejsze pytanie o kwoty. Teraz wynik wychodzi bez niej: w jednej z pięciu prób umowy i w próbie 60-stronicowej zabrakło porównania par zapisów. Ekran i `meta.consistencyCheck` pokazują wtedy niepełny zakres kontroli. Termin wyliczony z reguły był w każdej próbie.

Pozostałe ograniczenia:

- Limit wejścia wynosi 10 MB, do 300 stron i 600 tys. znaków. Przy długim dokumencie, powtórzeniach OCR lub wolniejszej odpowiedzi modelu analiza może trwać ponad 30 sekund. Przed podziałem pytania zdarzało się to także na 12-stronicowej umowie.
- Wynik może pominąć część danych. Model wybiera najważniejsze pozycje, a w trybie fragmentowym może przeoczyć związki między odległymi stronami. Zakres kontroli jest widoczny w szczegółach wyniku.
- `verified` oznacza sprawdzenie wartości w źródle. Treść opisu i interpretacja kontekstu nadal wymagają oceny. Na skanie podświetlenie może obejmować cały blok.
- Kwota zapisana dwuznacznie, np. „2,400” bez innych wskazówek formatu w dokumencie, zostaje oznaczona jako niepotwierdzona, nawet gdy jest poprawna.
- Model czasem opisuje tę samą różnicę dwa razy. Kod usuwa powtórzenia, gdy cytaty wskazują te same wartości. Pozycję opisaną datą, której nie ma w jej cytatach, pomija i pokazuje w zakresie kontroli. Nietypowe powtórzenie może mimo to zostać policzone osobno.
- Różnica wyliczona w kodzie zależy od pokazanych założeń. Koniec okresu wsparcia i ostatni dzień roboczy harmonogramu mogą mieć inne znaczenie. Sprawdź oba cytaty przed podjęciem decyzji.
- Historia przechowuje wynik bez PDF, więc ponowne otwarcie wpisu nie przywraca widoku źródła.
