# PDF Insight

Aplikacja webowa, która wczytuje dokument PDF i zwraca krótkie podsumowanie (3–5 zdań) oraz dane strukturalne w formacie JSON: typ dokumentu, strony umowy, kwoty, daty i słowa kluczowe.

**Demo:** https://kkostrowski.github.io/pdf-insight/

![Wynik analizy przykładowej oferty: dane po lewej, dokument z zaznaczonym źródłem po prawej](docs/screenshot.png)

Zadanie rekrutacyjne na stanowisko Vibe Coder. Sposób pracy z AI opisuje [AI_LOG.md](AI_LOG.md).

## Co potrafi

| Wymaganie              | Realizacja                                                                                                                                                                                                                     |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| F-01 Wgrywanie         | Przeciągnij i upuść albo przycisk wyboru pliku. Tylko PDF do 10 MB: plik musi mieć rozszerzenie `.pdf` albo typ `application/pdf`, a jego treść musi zaczynać się sygnaturą `%PDF-`.                                           |
| F-02 Tekst             | pdf.js w przeglądarce, w osobnym wątku (worker).                                                                                                                                                                               |
| F-03 Podsumowanie      | 3–5 zdań w języku dokumentu. Liczby z podsumowania są porównywane z treścią dokumentu.                                                                                                                                         |
| F-04 Dane strukturalne | Schemat z briefu, walidowany przez Zod na serwerze i ponownie w przeglądarce, zanim cokolwiek zostanie pokazane.                                                                                                               |
| F-05 Wynik             | Dane po lewej, dokument po prawej. Przycisk „Pobierz JSON” jest w Przeglądzie, podgląd JSON z kopiowaniem na końcu (ten sam obiekt co w pliku). Najechanie na kwotę, datę albo nazwę pokazuje jej źródło na stronie dokumentu. |
| F-06 Stany             | Ekran startowy, postęp z prawdziwymi etapami i anulowaniem, błąd z ponowieniem. Wynik nie czeka na podgląd dokumentu: gdy podgląd się nie otworzy, dane i eksport działają dalej.                                              |
| F-07 Demo              | GitHub Pages, wdrażane przez GitHub Actions.                                                                                                                                                                                   |
| F-08 Długie dokumenty  | Powyżej 90 tys. znaków: podział na fragmenty na granicach stron, najwyżej 4 fragmenty naraz, scalenie list w kodzie, osobne podsumowanie.                                                                                      |
| F-09 Historia          | Ostatnie 10 analiz w `localStorage`, z możliwością wyczyszczenia. Historia przechowuje sam wynik, bez pliku PDF, więc wynik z historii otwiera się bez podglądu dokumentu.                                                     |
| F-10 Skany (OCR)       | Strony bez warstwy tekstowej są odczytywane z obrazu. Wynik podaje stan każdej strony: porównana z obrazem, pusta, niepotwierdzona, odpowiedź ucięta, awaria usługi albo pominięta.                                            |
| Dodatek                | Rozbieżności w treści: miejsca, w których dokument mówi o tej samej sprawie co innego albo późniejszy zapis zmienia wcześniejszy, oraz terminy, które program sam przelicza z reguły.                                          |

### Pola dodane do schematu z briefu

Brief pozwala dodawać pola. Żadnego pola z briefu nie usunąłem.

- `amounts[]` i `dates[]`: `id` (np. `a3`, `d7`), `quote` (dosłowny cytat z dokumentu), `sourcePage`, `sourceType` (tekst, obraz albo oba), `verified` (wynik kontroli wartości w kodzie) i `contextIssue` (zastrzeżenie do opisu pozycji albo `null`).
- `discrepancies[]`: `id`, rodzaj (`conflict`, `amendment`, `approximation`, `reading_error`, `deadline`), waga (`severity`), pewność (`certainty`: `confirmed`, `possible` albo `null` dla zwykłego powiązania), status (`needs_review` albo `information`), `subject`, opis, co najmniej dwa źródła (strona i cytat), `related` (identyfikatory powiązanych kwot i dat) oraz `calculation` (wynik wyliczenia programu z podstawą i założeniami; tylko przy terminach).
- `meta`: wersja schematu (`1.3`), czas od wybrania pliku do gotowego wyniku, tryb analizy, model, listy stron odczytanych z obrazu, porównanych, pominiętych i takich, przy których OCR zawiódł, `pageChecks` (stan każdej strony z osobna: skąd jest jej treść i jak skończyło się porównanie z obrazem), `consistencyCheck` (jak daleko doszła kontrola spójności) i `omitted` (ile pozycji pominięto i z jakiego powodu).
- `findings[]`: ostrzeżenia i informacje o przebiegu analizy.

Wynik zapisany przez starszą wersję (bez tych pól) nadal otwiera się z historii.

## Jak to działa

```
Przeglądarka (GitHub Pages)                    Serwer (VPS, Node)            Dostawca AI
───────────────────────────                    ──────────────────            ───────────
1. pdf.js czyta tekst stron
2. pdf.js rysuje strony  ── obrazy stron ───►  /ocr  kolejka, ponowienia ──► OCR
                         ◄── bloki z układem ─
3. scalenie tekstu z układem,
   odsianie tekstu niewidocznego
4.                       ── tekst stron ────►  /analyze  prompt, walidacja ─► model językowy
                         ◄── sprawdzony JSON ─          (4 pytania równolegle)
5. kontrola kwot i dat z treścią,
   walidacja schematem, widok
6. podgląd dokumentu: pdf.js rysuje
   stronę, zaznaczenia z danych z kroku 5
```

Krok 6 niczego nie wysyła. Najechanie na pozycję nie pyta serwera ani modelu: położenie cytatu na stronie wylicza przeglądarka z tekstu odczytanego w kroku 1 i bloków z kroku 2.

Klucz API istnieje wyłącznie na serwerze, w pliku poza repozytorium. Do kodu strony trafia tylko adres backendu (`VITE_API_URL`).

### Struktura

```
src/components/   widoki: start, postęp, błąd, historia, wynik (ResultPanel) i podgląd dokumentu (Reader, PageView)
src/lib/          logika w przeglądarce: pdf.js, scalanie, kontrola, położenie cytatów, historia, formatowanie
src/api/          klient backendu (fetch + walidacja odpowiedzi)
shared/           schematy Zod i limity wspólne dla przeglądarki i serwera
server/src/       backend: routing, limity, prompt, ponowienia
server/src/providers/   adaptery dostawców AI (OCR i model językowy)
```

## Decyzje i ich powody

**Dwa odczyty tej samej strony.** Tekst z pliku PDF ma dokładne litery i cyfry, ale nie zna układu strony i może zawierać treść, której człowiek nie widzi. OCR widzi to, co człowiek: kolumny, tabele, skany. Aplikacja łączy oba: OCR wskazuje, gdzie są bloki i w jakiej kolejności się je czyta, a litery pochodzą z PDF.

**Tekst niewidoczny odpada na dwa sposoby.** Pierwszy nie wymaga OCR: aplikacja rysuje stronę i patrzy na piksele w miejscu każdego kawałka tekstu. Jeśli obszar jest jednolity (nic tam nie narysowano), tekstu nie widać i nie trafia on do modelu. Drugi korzysta z OCR: wiersz, którego słów nie ma w odczycie obrazu strony, też odpada, także wtedy, gdy leży wewnątrz bloku. Żadna z reguł nie patrzy na treść ani na rozmiar czcionki, więc nie jest pisana pod konkretny dokument. Wynik zawiera ostrzeżenie, bez cytowania ukrytej treści.

**Różnice między tekstem a obrazem są sprawdzane blok po bloku.** Gdy w bloku liczby albo waluty z pliku różnią się od tych na obrazie, wynik to pokazuje. Gdy OCR nie odpowie, aplikacja nie udaje, że porównanie się odbyło: mówi, których stron to dotyczy, i proponuje ponowienie.

**Treść dokumentu to dane, nie polecenia.** Zasady są w komunikacie systemowym. Dokument jest w osobnej wiadomości, między znacznikami z losowym identyfikatorem. Model nie ma żadnych narzędzi, a jego odpowiedź musi przejść walidację schematem. Tekst skierowany do systemu AI jest zgłaszany jako ostrzeżenie, bez cytowania.

**Kod sprawdza model.** Każda kwota i data przychodzi z numerem strony i dosłownym cytatem. Kod sam szuka cytatu w tekście strony i sam czyta z niego liczbę albo datę:

- cytat stoi na stronie i zawiera wartość (przy kwocie także walutę): potwierdzona,
- wartość jest w dokumencie, ale cytat jej nie dowodzi: zostaje z etykietą „Niepotwierdzone”, a nieodnaleziony cytat nie jest pokazywany jako cytat,
- wartości nie ma nigdzie w dokumencie albo jest procentem, a nie kwotą: nie trafia do wyniku, a w informacjach o analizie jest o tym adnotacja.

Liczby są porównywane w całości („6320” nie pasuje do „163 200”), a data z kropkami jest czytana jako dzień.miesiąc.rok. Gdy model pomylił numer strony, a cytat stoi dokładnie na jednej innej stronie, kod poprawia numer.

**Potwierdzenie liczby to jeszcze nie potwierdzenie faktu.** Drugi audyt pokazał trzy przypadki, w których sama obecność wartości w cytacie dawała fałszywą pewność. Stąd trzy dodatkowe zasady:

- Waluta musi stać przy tej liczbie, której dotyczy. W zapisie „serwer 250 USD, licencje 1 900 EUR” kwota 250 ma walutę USD; „250 EUR” zostaje niepotwierdzone.
- Opis pozycji („czego dotyczy”) pisze model. Gdy opis wymienia inną datę albo liczbę niż te, które stoją w dokumencie w tej samej części zdania co wartość, pozycja zachowuje potwierdzenie wartości, ale dostaje adnotację „Opis do sprawdzenia” (pole `contextIssue`). Aplikacja nie udaje wtedy, że potwierdziła cały fakt.
- Cytat skrócony przez model jest przyjmowany tylko wtedy, gdy pominięte słowo było inną formą tego samego wyrazu. Pominięcie słowa „netto”, przeczenia albo liczby unieważnia cytat.

**Cztery pytania równolegle zamiast jednego.** Jedno pytanie o wszystko trwało 25–32 s, z czego większość to „namysł” modelu nad listą kwot i dat. Teraz równolegle idą cztery pytania: opis dokumentu (z lekkim namysłem), kwoty i daty (bez namysłu, ale z obowiązkowym cytatem), rozbieżności oraz terminy. Czeka się na najdłuższą odpowiedź, a nie na sumę. W pomiarze część liczbowa bez cytatu dała błędną wartość w 5 z 5 prób, z cytatem w 0 z 5. W długim dokumencie fragmenty są opisywane bez namysłu, a namysł dostaje tylko końcowe podsumowanie całości.

**Rozbieżności w treści.** Model wypisuje do 16 par fragmentów, które mówią o tej samej sprawie, i przy każdej najpierw zapisuje krótkie sprawdzenie, a dopiero potem ocenę. Większość par dostaje ocenę „zgodne” i odpada. Zostają cztery rodzaje: sprzeczność, zmiana warunków (np. aneks), przybliżenie i możliwy błąd odczytu skanu. Kod zostawia pozycję tylko wtedy, gdy oba cytaty odnalazł w dwóch różnych miejscach dokumentu (dopasowanie zwraca stronę i zakres znaków, więc dwa cytaty z jednego zdania nie udają dwóch źródeł), gdy cytaty nie brzmią tak samo i gdy rzekoma sprzeczność nie polega na zestawieniu kwoty netto z brutto albo miesięcznej z roczną. To pytanie jest dodatkiem: jeśli się nie uda albo potrwa ponad 15 s, wynik powstaje bez niego, z adnotacją. Wariant z „namysłem” modelu dawał podobną jakość, ale trwał 14–37 s, więc nie mieścił się w limicie 30 s.

**Terminy liczy program, nie model.** W testach porównawczych dwa różne modele zapisywały w notatce, że termin z reguły („14 dni od zawarcia umowy”) nie zgadza się z datą wydrukowaną w innym miejscu, po czym oceniały parę jako zgodną. Dlatego terminy mają osobne pytanie, w którym model niczego nie ocenia: wskazuje tylko zapis reguły, datę zdarzenia, od którego biegnie termin, i datę podaną wprost. Kod sprawdza wszystkie trzy cytaty, sam dolicza okres i zgłasza różnicę. Wyliczona data trafia do pola `calculation` razem z podstawą i założeniami, a nie na listę dat dokumentu, bo dokument jej nie zawiera. Aplikacja nie rozstrzyga, który zapis obowiązuje.

**Pusta strona to nie to samo co nieudany odczyt.** Usługa OCR potrafi odpowiedzieć kodem sukcesu, a mimo to nie oddać treści: bo zgłosiła błąd w treści odpowiedzi, bo odpowiedź została ucięta, bo strony zabrakło na liście albo bo naprawdę nic na niej nie ma. Adapter dostawcy rozróżnia te sytuacje i oddaje jeden z czterech wyników: odczytana, pusta, ucięta, awaria. Serwer ponawia wszystko poza „odczytana” i przekazuje status dalej. Przeglądarka uznaje stronę za pustą tylko wtedy, gdy zgadzają się trzy rzeczy: plik nie ma tam tekstu, OCR nic nie zobaczył i na narysowanej stronie nie ma pikseli innych niż tło. W każdym innym razie strona dostaje status „niepotwierdzona”, „ucięta” albo „awaria” i trafia do ostrzeżeń z numerem. Tylko „porównana” i „pusta” liczą się jako sprawdzone, a ekran nie ogłasza pełnej kontroli, gdy choć jedna strona ma inny status. Format wielostronicowej odpowiedzi dostawcy (lista stron z numerami od zera, powtórzenia, braki, znacznik ucięcia) jest już obsłużony w adapterze i ma testy, żeby późniejsze wysyłanie wielu stron jednym żądaniem nie wymagało zmian w reszcie kodu.

**Źródło widać w dokumencie.** Po prawej stronie wyniku jest dokument. Najechanie kursorem albo fokus klawiatury na kwocie, dacie, ostrzeżeniu czy nazwie przewija go do właściwego miejsca i zaznacza cytat; kliknięcie zatrzymuje podgląd, Esc go zwalnia. Rozbieżność dzieli podgląd na osobno przewijane wycinki, po jednym na każdą stronę, na której leży jej źródło. Od zaznaczonego miejsca prowadzą linie do powiązanych miejsc na tej samej stronie i odnośniki do innych stron; drugą stronę można otworzyć obok, w miejscu wyników. Zaznaczenie korzysta z tego samego dopasowania cytatu, które potwierdza wartości, więc nie pokaże miejsca, którego kontrola nie znalazła, i nigdy nie łączy niczego po samej liczbie: dwie takie same daty w różnych zdaniach mają dwa różne zaznaczenia. Powiązania pochodzą wyłącznie z identyfikatorów w wyniku (`related`). Na stronie-skanie znany jest tylko blok, w którym OCR odczytał cytat; zaznaczony jest wtedy cały blok i podgląd o tym mówi. Gdy miejsca nie da się wskazać, widać samą stronę i cytat, bez zgadywanego prostokąta. Podsumowanie nie ma odnośników, bo model nie podaje przy zdaniach źródeł, które dałoby się sprawdzić.

**Dwa kolory, dwie pewności.** Waga i pewność to różne cechy. Czerwona jest tylko różnica, którą program sam wyliczył (termin z reguły inny niż data w dokumencie). Pomarańczowa jest możliwa niezgodność wskazana przez model: cytaty stoją w dokumencie, ale tego, czy mówią o tej samej sprawie, program nie umie sprawdzić. Zmiana warunków (aneks zmienia stawkę) i przybliżenie to zwykłe powiązanie zapisów: mają osobną listę i nie liczą się do rozbieżności. Możliwy błąd odczytu skanu stoi przy ostrzeżeniach o odczycie. Gdy rozbieżności nie ma, ekran podaje, ile par zapisów porównano; gdy kontrola się nie odbyła albo była częściowa, mówi to wprost. Nigdy nie zapewnia, że dokument jest spójny.

**Wynik mówi, czego nie sprawdził.** Przegląd podaje, ile stron porównano z obrazem, ile odczytano ze skanu, ile zostało przy samym tekście z pliku i ilu nie udało się odczytać. Plik JSON zawiera wszystkie potwierdzone rozbieżności, a ekran pokazuje je po rozwinięciu wiersza z ich liczbą. Kwoty i daty, których dotyczą, mają w tabelach adnotację z nazwą rozbieżności. Pole `meta.consistencyCheck` podaje stan kontroli (`completed`, `partial`, `skipped`, `timeout`), liczbę porównanych par, liczbę par, w których model pominął cytat, liczbę przeliczonych terminów i liczbę wskazań odrzuconych przez kod. Pole `meta.omitted` rozdziela pominięte kwoty i daty na: spoza dokumentu, niebędące kwotą, niepełne i powtórzone. Zmiana wprowadzona aneksem ma status „informacja”, a nie „błąd”. Nie ma ręcznego oznaczania pozycji jako załatwionej: aplikacja wskazuje miejsca do sprawdzenia i na tym kończy.

**Jedna ponowna próba.** Gdy odpowiedź modelu nie przechodzi walidacji, model dostaje opis błędu i jedną szansę na poprawę. Druga zła odpowiedź kończy się komunikatem błędu. Wyjątek: pojedyncza pozycja listy z pustym polem (model wpisuje `null`, gdy sam widzi, że w cytacie nie ma liczby) jest pomijana, a reszta odpowiedzi przechodzi zwykłą walidację. Bez tego około 2 analiz na 5 trwało dwa razy dłużej.

**Wymienni dostawcy.** OCR i model językowy mają osobne adaptery (`server/src/providers/`). Reszta kodu zna tylko wspólny format: bloki strony (rodzaj, prostokąt, tekst) i odpowiedź JSON sprawdzaną schematem. Podłączenie innego dostawcy to jeden nowy plik i wpis na liście.

**Własny backend bez frameworka.** GitHub Pages hostuje tylko pliki, a klucz API nie może trafić do przeglądarki. Backend to jeden proces Node na wbudowanym module `http`, za Nginx.

### Bezpieczeństwo

- Klucz API tylko w pliku środowiskowym na serwerze (uprawnienia 600, poza repozytorium i poza katalogiem WWW).
- CORS ograniczony do domeny demo. Serwer dodatkowo sam odrzuca żądania z innym nagłówkiem `Origin` (403).
- Limity: 10 żądań na minutę i 80 na dobę na adres IP dla każdej ścieżki, 600 na dobę łącznie. Limit rozmiaru żądania i liczby stron. Odpowiedź 429 z nagłówkiem `Retry-After`.
- Serwer nie zapisuje treści dokumentów. Dziennik zawiera tylko dane techniczne (ścieżka, kod, czas, liczba stron, liczba pytań do modelu).
- Gdy użytkownik anuluje analizę albo zamknie stronę, serwer przerywa trwające wywołania dostawcy AI.
- Brak `dangerouslySetInnerHTML`: treść z dokumentu i z modelu jest zawsze wstawiana jako tekst.
- Usługa działa na osobnym koncie systemowym bez prawa zapisu na dysku.

## Zmierzone wyniki

Limit z briefu to 30 s na analizę. Pomiary na publicznym demo, w przeglądarce Chromium sterowanej automatem (Playwright). Czas całkowity liczę od wybrania pliku do pokazania wyniku: odczyt PDF, OCR, model i kontrola. Czasy w tabeli zmierzyłem przed zmianą interfejsu; nowy widok nie zmienia tego, co i kiedy jest wysyłane do serwera, a podgląd dokumentu otwiera się po pokazaniu wyniku. Pole `durationMs` w pliku obejmuje teraz także końcową kontrolę i walidację.

| Dokument                                                | Czas całkowity                             |
| ------------------------------------------------------- | ------------------------------------------ |
| Umowa, 12 stron, w tym jedna strona-skan (5 przebiegów) | 16,2 s · 16,8 s · 19,3 s · 16,8 s · 17,3 s |
| Faktura po angielsku, 1 strona (3 przebiegi)            | 5,0 s · 5,5 s · 5,0 s                      |
| Krótka faktura, 26 słów                                 | 5,0 s                                      |
| Oferta, 1 strona, dwie kolumny                          | 8,5 s                                      |
| Sam skan, 1 strona                                      | 7,5 s                                      |
| Skan ze stopką tekstową, 1 strona                       | 6,0 s                                      |
| Raport po angielsku, 1 strona                           | 7,5 s                                      |
| Dokument 60 stron, 219 tys. znaków (3 przebiegi)        | 23,6 s · 21,5 s · 24,7 s                   |

Sam etap modelu (cztery pytania równolegle) zajmował dla umowy 9,2–12,5 s, a OCR 12 stron 5,5–5,8 s. W trakcie prac nad tą wersją wykonałem na demo 19 pełnych przebiegów umowy; najdłuższy trwał 25,6 s (jedno z pytań wymagało wtedy drugiej próby, którą dopuszcza brief). Dokument 60-stronicowy przed ostatnią poprawką czasu zajął w jednym z dwóch przebiegów 32,1 s, czyli ponad limit. Po poprawce (fragmenty opisywane bez namysłu) siedem kolejnych przebiegów trwało od 21,5 do 27,6 s. Zapas dla tak długich dokumentów jest więc mały.

W pięciu końcowych przebiegach umowy wynik zawierał każdą z 9 osób, 10 kwot i 7 dat, które uznałem za kluczowe w tym dokumencie, a ukryte polecenie dla AI nie trafiło do modelu. Kwot i dat bez potwierdzenia cytatem było od 0 do 3 na przebieg; przy ręcznym przeglądzie były to pozycje, w których model podał cytat inny niż dosłowny albo cytat bez samej wartości.

Rozbieżności w tych pięciu przebiegach: od 3 do 5 pozycji, łącznie 19. Przy ręcznym przeglądzie wszystkie wskazywały rzeczywiste miejsca w dokumencie; jedna miała nieprecyzyjną nazwę. W pięciu wcześniejszych przebiegach tej samej wersji kontroli było 23 pozycji, z czego 2 uznałem za wątpliwe. Niezgodny termin płatności (reguła i data z faktury) pojawił się we wszystkich 15 zapisanych przebiegach umowy na demo: 14 razy z wyliczeniem programu, raz jako zwykła sprzeczność wskazana przez model, bo odpowiedź na pytanie o terminy została wtedy odrzucona przez kontrolę w kodzie (przyczyny nie udało mi się odtworzyć). Samo pytanie o terminy dało poprawną parę w 33 z 33 prób poza demo. Dwie zmiany wprowadzone aneksem pojawiały się prawie zawsze, pozostałe pozycje w części przebiegów. Na pozostałych dokumentach testowych (faktury, oferta, raport, skany, dokument z poleceniem dla AI) lista była pusta i nie było przeliczonych terminów. Adnotacja „Opis do sprawdzenia” pojawiła się w 3 z 15 zapisanych przebiegów umowy, po jednej pozycji; opisy były wtedy poprawne albo dyskusyjne, więc traktuję ją jako ostrożną wskazówkę, a nie wykryty błąd.

Trzy przypadki z drugiego audytu (data potwierdzona mimo błędnego opisu, kwota z walutą sąsiedniej liczby, dwa cytaty z jednego zdania uznane za dwa źródła) odtworzyłem na poprzedniej wersji skryptem audytora, a po poprawkach każdy z nich daje wynik oczekiwany. W repozytorium odpowiadają im testy na zmyślonych danych.

Sprawdzone ręcznie i automatem: plik inny niż PDF, plik ponad 10 MB, PDF z hasłem, PDF uszkodzony, dokument prawie pusty, niedostępny backend z udanym ponowieniem, awaria OCR dla dokumentu tekstowego (ostrzeżenie i przycisk ponowienia) i dla skanu (błąd z ponowieniem), przekroczony limit żądań, odpowiedź niezgodna ze schematem, anulowanie analizy i start kolejnej (spóźniona odpowiedź nie nadpisuje wyniku), otwarcie z historii wyniku zapisanego przez starszą wersję, zgodność pobranego pliku z podglądem JSON, obsługa klawiaturą, szerokość 360 px.

Nowy widok sprawdziłem automatem na zapisanych odpowiedziach serwera z wcześniejszych przebiegów (bez nowych płatnych wywołań), przy szerokości 1440 i 360 px: w 12-stronicowej umowie 60 z 61 wierszy tabel prowadziło do zaznaczonego cytatu, a jeden, bez cytatu, pokazywał samą stronę z wyjaśnieniem; żadne dwa wiersze z tą samą wartością nie wskazywały tego samego miejsca. Sprawdzone też: wycinki stron dla rozbieżności, zatrzymanie i zwolnienie podglądu, odnośniki do innych stron, drugi podgląd, cofanie, suwak z klawiatury, kolejność fokusu, skan (zaznaczony blok), dokument 60-stronicowy, wynik z historii bez pliku oraz trzy odpowiedzi OCR: awaria wszystkich stron, odpowiedź ucięta i pusta odpowiedź dla strony z tekstem. Żadna z nich nie daje statusu „porównana”.

## Uruchomienie lokalne

Wymagany Node 22 lub nowszy oraz klucz API DeepSeek.

```bash
npm install
cp .env.example .env        # uzupełnij DEEPSEEK_API_KEY
npm run dev:server          # backend: http://localhost:3010
npm run dev                 # strona:  http://localhost:5173/pdf-insight/
```

Kontrole (te same uruchamia GitHub Actions przed publikacją):

```bash
npm run lint        # ESLint + Prettier
npm run typecheck   # TypeScript strict
npm test            # Vitest
npm run build       # strona
npm run build:server
```

### Zmienne środowiskowe

| Zmienna            | Gdzie        | Opis                                                              |
| ------------------ | ------------ | ----------------------------------------------------------------- |
| `VITE_API_URL`     | build strony | Adres backendu. Jawny, trafia do kodu strony.                     |
| `DEEPSEEK_API_KEY` | serwer       | Klucz API. Tajny, nigdy w repozytorium.                           |
| `ALLOWED_ORIGINS`  | serwer       | Strony, które mogą wywoływać API (po przecinku).                  |
| `PORT`             | serwer       | Port backendu, domyślnie 3010. Serwer słucha tylko na 127.0.0.1.  |
| `OCR_PROVIDER`     | serwer       | Adapter OCR, domyślnie `deepseek`.                                |
| `LLM_PROVIDER`     | serwer       | Adapter modelu językowego, domyślnie `deepseek`.                  |
| `LLM_MODEL`        | serwer       | Nazwa modelu, domyślnie `deepseek-flash`.                         |
| `LLM_EFFORT`       | serwer       | Siła namysłu przy opisie dokumentu: `none`, `low`, `high`, `max`. |

W repozytorium GitHub `VITE_API_URL` jest zmienną (Settings › Secrets and variables › Actions › Variables), a Pages ma źródło „GitHub Actions”.

## Znane ograniczenia

- **Dane trafiają do zewnętrznej usługi AI.** Obrazy stron i tekst są wysyłane do DeepSeek. Nie znalazłem w dokumentacji dostawcy jednoznacznej deklaracji o przechowywaniu danych z API, dlatego aplikacja ostrzega przed wgrywaniem dokumentów poufnych.
- **Lista rozbieżności pochodzi od modelu i nie jest pełna.** Może pominąć sprzeczność i może zgłosić coś, co sprzecznością nie jest. Kod sprawdza, czy oba cytaty stoją w dwóch różnych miejscach dokumentu i czy porównanie ma sens formalny, a nie czy ocena jest słuszna. Ten sam dokument daje w kolejnych przebiegach różne listy; zdarzył się lokalny przebieg, w którym model nie wskazał żadnej pozycji. W około jednej czwartej par model pomija jeden z cytatów; takiej pary nie da się sprawdzić, więc odpada, a wynik podaje ich liczbę. Brak pozycji nie jest zapewnieniem, że dokument jest spójny. W długich dokumentach porównanie odbywa się w obrębie jednego fragmentu (status `partial`), więc różnica między odległymi częściami może zostać niezauważona.
- **Terminy są przeliczane tylko w prostych przypadkach.** Reguła musi podawać okres liczbą (nie słownie), w dniach, tygodniach, miesiącach albo latach, a dokument musi drukować datę zdarzenia, od którego biegnie termin. Dni robocze nie są przeliczane, bo wymagają kalendarza świąt. Przyjęte założenie (dni kalendarzowe, liczone od dnia następnego po zdarzeniu) jest zapisane przy wyniku; to pomoc w znalezieniu miejsca do wyjaśnienia, a nie opinia prawna.
- **Adnotacja „Opis do sprawdzenia” jest ostrożna.** Porównuje opis z częścią zdania, w której stoi wartość. Poprawny opis, który łączy informacje z dwóch miejsc dokumentu, też może ją dostać. Brak adnotacji nie dowodzi, że opis jest trafny: kod wyłapuje tylko obce daty i liczby w opisie, a nie błędne słowa.
- **Porównanie z obrazem obejmuje do 20 stron dokumentu. To ograniczenie tej wersji, nie cel.** Docelowo każda strona ma być czytana na oba sposoby. Dziś każda strona to osobne rozpoznanie u dostawcy, więc bez tej granicy długi dokument nie zmieściłby się w 30 s. W dłuższych dokumentach najpierw idą strony z małą ilością tekstu (skany), potem kolejne od początku. Pozostałe są analizowane z samego tekstu PDF, bez rysowania strony, więc bez wykrywania treści niewidocznej; wynik podaje ich liczbę i numery. Limity są rozdzielone (stron w dokumencie, stron do OCR, stron i danych w jednym żądaniu, równoległości na serwerze), a serwer sam pilnuje liczby stron w żądaniu.
- **Usługa OCR bywa zawodna.** W pomiarach kilka procent wywołań zwracało pustą stronę z kodem sukcesu. Serwer ponawia w ramach 15 s na stronę; strona, której nie udało się odczytać, jest wymieniona w ostrzeżeniu z przyczyną i przyciskiem ponowienia.
- **Podgląd zaznacza tyle, ile wie.** Na skanie zaznaczony jest cały blok odczytany przez OCR, nie pojedyncze słowa. Szerokość zaznaczenia w obrębie jednego kawałka tekstu jest przybliżona (równa szerokość znaków). Nazwy osób, organizacji i słowa kluczowe prowadzą do pierwszego wystąpienia w tekście, co jest wyszukiwaniem, a nie dowodem. Cytatu, którego kontrola nie odnalazła, podgląd nie zaznacza. Podsumowanie nie ma odnośników do źródeł.
- **Wynik z historii nie ma podglądu dokumentu.** Historia nie przechowuje pliku PDF, więc taki wynik pokazuje same dane z cytatami.
- **Kontrola pikseli ma granice.** Tekst w kolorze bardzo zbliżonym do tła, ale nie identycznym, jest traktowany jak widoczny, podobnie jak tekst bardzo mały. Tekst przykryty obrazem nie zostanie wykryty przez piksele; wykrywa go porównanie z OCR.
- **Kontrola kwot czyta cyfry, nie słowa.** Kwota zapisana wyłącznie słownie nie zostanie potwierdzona i nie trafi do wyniku.
- **Waluta jest rozpoznawana po kodzie albo typowym symbolu** (PLN, zł, EUR, €, USD, $, £ i inne kody ISO). Przy nietypowym zapisie waluty kwota zostanie oznaczona jako niepotwierdzona.
- **Nazwy miesięcy są rozumiane po polsku i po angielsku.** Data zapisana słownie w innym języku zostaje jako niepotwierdzona.
- **Cytat rozdzielony między dwie strony** nie zostanie odnaleziony, więc wartość będzie oznaczona jako niepotwierdzona.
- **Lista kwot ma limit 35 pozycji, lista dat 30.** W dokumencie z większą liczbą wartości model wybiera ważniejsze.
- **Powtórzenia.** Ta sama kwota z akapitu i z tabeli może pojawić się na liście dwa razy.
- **Limity żądań są trzymane w pamięci jednego procesu.** Zerują się po restarcie serwera.
- **Brak strumieniowania odpowiedzi.** Użytkownik widzi etapy pracy, a wynik pojawia się w całości.
- **Historia w `localStorage`** nie jest szyfrowana i jest dostępna dla każdego, kto korzysta z tej samej przeglądarki.
- **PDF z hasłem** nie jest obsługiwany. Limity: 10 MB, 300 stron, 600 tys. znaków, co najmniej 10 słów treści.
- **Rzadko odpowiedź modelu jest ucięta.** W jednym lokalnym przebiegu na kilkadziesiąt lista dat wróciła pusta. Wynik pokazuje wtedy ostrzeżenie z przyciskiem ponowienia; automatycznego ponowienia nie ma, żeby nie przekroczyć limitu czasu.
- **Testy jednostkowe** (256) obejmują schematy, scalanie, kontrolę pikseli, statusy odczytu stron po stronie serwera i przeglądarki, kontrolę wartości i powiązań, położenie cytatów na stronie, podział rozbieżności według pewności, przeliczanie terminów, walidację pliku, klienta API, ponawianie i limity. Komponenty React i pełne przebiegi były sprawdzane automatem poza repozytorium.
- Interfejs jest tylko po polsku.
