# PDF Insight

Aplikacja webowa, która wczytuje dokument PDF i zwraca krótkie podsumowanie (3–5 zdań) oraz dane strukturalne w formacie JSON: typ dokumentu, strony umowy, kwoty, daty i słowa kluczowe.

**Demo:** https://kkostrowski.github.io/pdf-insight/

![Wynik analizy przykładowej oferty](docs/screenshot.png)

Zadanie rekrutacyjne na stanowisko Vibe Coder. Sposób pracy z AI opisuje [AI_LOG.md](AI_LOG.md).

## Co potrafi

| Wymaganie              | Realizacja                                                                                                                                                                           |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| F-01 Wgrywanie         | Przeciągnij i upuść albo przycisk wyboru pliku. Tylko PDF do 10 MB: plik musi mieć rozszerzenie `.pdf` albo typ `application/pdf`, a jego treść musi zaczynać się sygnaturą `%PDF-`. |
| F-02 Tekst             | pdf.js w przeglądarce, w osobnym wątku (worker).                                                                                                                                     |
| F-03 Podsumowanie      | 3–5 zdań w języku dokumentu. Liczby z podsumowania są porównywane z treścią dokumentu.                                                                                               |
| F-04 Dane strukturalne | Schemat z briefu, walidowany przez Zod na serwerze i ponownie w przeglądarce, zanim cokolwiek zostanie pokazane.                                                                     |
| F-05 Wynik             | Czytelny widok, podgląd JSON, kopiowanie, pobranie pliku `.json` (ten sam obiekt co w podglądzie).                                                                                   |
| F-06 Stany             | Ekran startowy, postęp z prawdziwymi etapami i anulowaniem, błąd z ponowieniem.                                                                                                      |
| F-07 Demo              | GitHub Pages, wdrażane przez GitHub Actions.                                                                                                                                         |
| F-08 Długie dokumenty  | Powyżej 90 tys. znaków: podział na fragmenty na granicach stron, najwyżej 4 fragmenty naraz, scalenie list w kodzie, osobne podsumowanie.                                            |
| F-09 Historia          | Ostatnie 10 analiz w `localStorage`, z możliwością wyczyszczenia.                                                                                                                    |
| F-10 Skany (OCR)       | Strony bez warstwy tekstowej są odczytywane z obrazu.                                                                                                                                |
| Dodatek                | Rozbieżności w treści: miejsca, w których dokument mówi o tej samej sprawie co innego albo późniejszy zapis zmienia wcześniejszy.                                                    |

### Pola dodane do schematu z briefu

Brief pozwala dodawać pola. Żadnego pola z briefu nie usunąłem.

- `amounts[]` i `dates[]`: `quote` (dosłowny cytat z dokumentu), `sourcePage`, `sourceType` (tekst, obraz albo oba) i `verified` (wynik kontroli w kodzie).
- `discrepancies[]`: rodzaj (`conflict`, `amendment`, `approximation`, `reading_error`), opis i co najmniej dwa źródła (strona i cytat).
- `meta`: wersja schematu, czas i tryb analizy, model, listy stron odczytanych z obrazu, porównanych, pominiętych i takich, przy których OCR zawiódł.
- `findings[]`: ostrzeżenia i informacje o przebiegu analizy.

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
                         ◄── sprawdzony JSON ─          (3 pytania równolegle)
5. kontrola kwot i dat z treścią,
   walidacja schematem, widok
```

Klucz API istnieje wyłącznie na serwerze, w pliku poza repozytorium. Do kodu strony trafia tylko adres backendu (`VITE_API_URL`).

### Struktura

```
src/components/   widoki: wgrywanie, postęp, wynik, błąd, historia
src/lib/          logika w przeglądarce: pdf.js, scalanie, kontrola, historia, formatowanie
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

**Trzy pytania równolegle zamiast jednego.** Jedno pytanie o wszystko trwało 25–32 s, z czego większość to „namysł” modelu nad listą kwot i dat. Teraz równolegle idą trzy pytania: opis dokumentu (z lekkim namysłem), kwoty i daty (bez namysłu, ale z obowiązkowym cytatem) oraz rozbieżności. Czeka się na najdłuższą odpowiedź, a nie na sumę. W pomiarze część liczbowa bez cytatu dała błędną wartość w 5 z 5 prób, z cytatem w 0 z 5.

**Rozbieżności w treści.** Model wypisuje do 16 par fragmentów, które mówią o tej samej sprawie, i przy każdej najpierw zapisuje krótkie sprawdzenie, a dopiero potem ocenę. Większość par dostaje ocenę „zgodne” i odpada. Zostają cztery rodzaje: sprzeczność, zmiana warunków (np. aneks), przybliżenie i możliwy błąd odczytu skanu. Kod zostawia tylko pozycje, których oba cytaty odnalazł w dokumencie, i pokazuje najwyżej osiem. To pytanie jest dodatkiem: jeśli się nie uda albo potrwa ponad 15 s, wynik powstaje bez niego, z adnotacją. Wariant z „namysłem” modelu dawał podobną jakość, ale trwał 14–37 s, więc nie mieścił się w limicie 30 s.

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

Limit z briefu to 30 s na analizę. Pomiary na publicznym demo, w przeglądarce Chromium sterowanej automatem (Playwright). Czas całkowity liczę od wybrania pliku do pokazania wyniku: odczyt PDF, OCR, model i kontrola.

| Dokument                                                | Czas całkowity                             |
| ------------------------------------------------------- | ------------------------------------------ |
| Umowa, 12 stron, w tym jedna strona-skan (5 przebiegów) | 16,8 s · 14,7 s · 16,2 s · 19,9 s · 16,3 s |
| Faktura po angielsku, 1 strona (3 przebiegi)            | 6,0 s · 5,0 s · 5,0 s                      |
| Krótka faktura, 26 słów                                 | 4,9 s                                      |
| Oferta, 1 strona, dwie kolumny                          | 10,6 s                                     |
| Sam skan, 1 strona                                      | 6,0 s                                      |
| Skan ze stopką tekstową, 1 strona                       | 6,5 s                                      |
| Raport po angielsku, 1 strona                           | 6,5 s                                      |
| Dokument 60 stron, 219 tys. znaków (4 fragmenty)        | 25,1 s                                     |

Sam etap modelu (trzy pytania równolegle) zajmował dla umowy 9,6–11,6 s, a OCR 12 stron 3,3–8,4 s. W trakcie prac nad tą wersją wykonałem na demo 20 przebiegów umowy; najdłuższy trwał 21,9 s. Niezależny audyt poprzedniej wersji zmierzył na produkcji 14,75–23,49 s w pięciu przebiegach.

W pięciu końcowych przebiegach umowy wynik zawierał każdą z 9 osób, 10 kwot i 7 dat, które uznałem za kluczowe w tym dokumencie, a ukryte polecenie dla AI nie trafiło do modelu. To nie znaczy, że lista jest zawsze kompletna: we wcześniejszych przebiegach tego dnia zdarzył się brak od jednej do trzech kluczowych kwot na liście. Po podniesieniu limitu listy i doprecyzowaniu polecenia komplet był w 24 z 24 prób samego pytania o liczby. Kwot i dat bez potwierdzenia cytatem było od 0 do 2 na przebieg.

Rozbieżności: w tych pięciu przebiegach aplikacja pokazała od 2 do 5 pozycji, łącznie 21. Przy ręcznym przeglądzie 17 było trafnych, a 4 wątpliwe albo błędnie opisane (np. model źle policzył wiersze tabeli). Dwie zmiany wprowadzone aneksem pojawiły się w każdym przebiegu, pozostałe pozycje w części przebiegów. Na pozostałych dokumentach testowych (faktury, raport, skany, dokument z poleceniem dla AI) lista była pusta. W ofercie pojawiła się jedna pozycja, którą uznałem za zasadną.

Sprawdzone ręcznie i automatem: plik inny niż PDF, plik ponad 10 MB, PDF z hasłem, PDF uszkodzony, dokument prawie pusty, niedostępny backend z udanym ponowieniem, awaria OCR dla dokumentu tekstowego (ostrzeżenie i przycisk ponowienia) i dla skanu (błąd z ponowieniem), przekroczony limit żądań, odpowiedź niezgodna ze schematem, anulowanie analizy i start kolejnej (spóźniona odpowiedź nie nadpisuje wyniku), otwarcie z historii wyniku zapisanego przez starszą wersję, zgodność pobranego pliku z podglądem JSON, obsługa klawiaturą, szerokość 360 px.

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
- **Lista rozbieżności pochodzi od modelu i nie jest pełna.** Może pominąć sprzeczność i może zgłosić coś, co sprzecznością nie jest. Kod sprawdza tylko, czy oba cytaty stoją w dokumencie, a nie czy ocena jest słuszna. Ten sam dokument może dać w dwóch przebiegach różne listy. W długich dokumentach porównanie odbywa się w obrębie jednego fragmentu, więc różnica między odległymi częściami może zostać niezauważona.
- **OCR obejmuje do 20 stron dokumentu.** W dłuższych dokumentach najpierw idą strony z małą ilością tekstu (skany), potem kolejne od początku. Pozostałe strony są analizowane z samego tekstu PDF, bez rysowania strony, więc bez wykrywania treści niewidocznej; wynik wymienia te strony.
- **Usługa OCR bywa zawodna.** W pomiarach kilka procent wywołań zwracało pustą stronę z kodem sukcesu. Serwer ponawia w ramach 15 s na stronę; strona, której nie udało się odczytać, jest wymieniona w ostrzeżeniu z przyciskiem ponowienia.
- **Kontrola pikseli ma granice.** Tekst w kolorze bardzo zbliżonym do tła, ale nie identycznym, jest traktowany jak widoczny, podobnie jak tekst bardzo mały. Tekst przykryty obrazem nie zostanie wykryty przez piksele; wykrywa go porównanie z OCR.
- **Kontrola kwot czyta cyfry, nie słowa.** Kwota zapisana wyłącznie słownie nie zostanie potwierdzona i nie trafi do wyniku.
- **Waluta jest rozpoznawana po kodzie albo typowym symbolu** (PLN, zł, EUR, €, USD, $, £ i inne kody ISO). Przy nietypowym zapisie waluty kwota zostanie oznaczona jako niepotwierdzona.
- **Nazwy miesięcy są rozumiane po polsku i po angielsku.** Data zapisana słownie w innym języku zostaje jako niepotwierdzona.
- **Cytat rozdzielony między dwie strony** nie zostanie odnaleziony, więc wartość będzie oznaczona jako niepotwierdzona.
- **Kontrola sprawdza obecność wartości w cytacie, nie jej znaczenie.** Opis kwoty („budżet”, „kara umowna”) pochodzi od modelu.
- **Lista kwot ma limit 35 pozycji, lista dat 30.** W dokumencie z większą liczbą wartości model wybiera ważniejsze.
- **Powtórzenia.** Ta sama kwota z akapitu i z tabeli może pojawić się na liście dwa razy.
- **Limity żądań są trzymane w pamięci jednego procesu.** Zerują się po restarcie serwera.
- **Brak strumieniowania odpowiedzi.** Użytkownik widzi etapy pracy, a wynik pojawia się w całości.
- **Historia w `localStorage`** nie jest szyfrowana i jest dostępna dla każdego, kto korzysta z tej samej przeglądarki.
- **PDF z hasłem** nie jest obsługiwany. Limity: 10 MB, 300 stron, 600 tys. znaków, co najmniej 10 słów treści.
- **Testy jednostkowe** (132) obejmują schematy, scalanie, kontrolę pikseli, kontrolę wartości, walidację pliku, klienta API, ponawianie i limity. Komponenty React i pełne przebiegi były sprawdzane automatem poza repozytorium.
- Interfejs jest tylko po polsku.
