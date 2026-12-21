# PDF Insight

Aplikacja webowa, która wczytuje dokument PDF i zwraca krótkie podsumowanie (3–5 zdań) oraz dane strukturalne w formacie JSON: typ dokumentu, strony umowy, kwoty, daty i słowa kluczowe.

**Demo:** https://kkostrowski.github.io/pdf-insight/

![Wynik analizy przykładowej oferty](docs/screenshot.png)

Zadanie rekrutacyjne na stanowisko Vibe Coder. Sposób pracy z AI opisuje [AI_LOG.md](AI_LOG.md).

## Co potrafi

| Wymaganie              | Realizacja                                                                                                                              |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| F-01 Wgrywanie         | Przeciągnij i upuść albo przycisk wyboru pliku. Tylko PDF do 10 MB; sprawdzane są rozszerzenie, typ i sygnatura `%PDF-` w treści pliku. |
| F-02 Tekst             | pdf.js w przeglądarce, w osobnym wątku (worker).                                                                                        |
| F-03 Podsumowanie      | 3–5 zdań w języku dokumentu. Liczby z podsumowania są porównywane z treścią dokumentu.                                                  |
| F-04 Dane strukturalne | Schemat z briefu, walidowany przez Zod na serwerze i ponownie w przeglądarce, zanim cokolwiek zostanie pokazane.                        |
| F-05 Wynik             | Czytelny widok, podgląd JSON, kopiowanie, pobranie pliku `.json`.                                                                       |
| F-06 Stany             | Ekran startowy, postęp z prawdziwymi etapami i anulowaniem, błąd z ponowieniem.                                                         |
| F-07 Demo              | GitHub Pages, wdrażane przez GitHub Actions.                                                                                            |
| F-08 Długie dokumenty  | Powyżej 90 tys. znaków: podział na fragmenty na granicach stron, analiza równoległa, scalenie list w kodzie, osobne podsumowanie.       |
| F-09 Historia          | Ostatnie 10 analiz w `localStorage`, z możliwością wyczyszczenia.                                                                       |
| F-10 Skany (OCR)       | Strony bez warstwy tekstowej są odczytywane z obrazu.                                                                                   |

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
                         ◄── sprawdzony JSON ─          (2 pytania równolegle)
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

**Dwa odczyty tej samej strony.** Tekst z pliku PDF ma dokładne litery i cyfry, ale nie zna układu strony i może zawierać treść, której człowiek nie widzi. OCR widzi to, co człowiek: kolumny, tabele, skany. Aplikacja łączy oba: OCR wskazuje, gdzie są bloki i w jakiej kolejności się je czyta, a litery pochodzą z PDF. Tekst, który jest w pliku, a nie leży w żadnym bloku i nie występuje w odczycie obrazu, jest niewidoczny na stronie. Taki tekst nie trafia do modelu, a wynik zawiera ostrzeżenie. Reguła nie patrzy na treść ani na rozmiar czcionki, więc nie jest pisana pod konkretny dokument.

**Treść dokumentu to dane, nie polecenia.** Zasady są w komunikacie systemowym. Dokument jest w osobnej wiadomości, między znacznikami z losowym identyfikatorem. Model nie ma żadnych narzędzi, a jego odpowiedź musi przejść walidację schematem. Tekst skierowany do systemu AI jest zgłaszany jako ostrzeżenie, bez cytowania.

**Kod sprawdza model.** Każda kwota i data przychodzi z numerem strony i dosłownym cytatem. Kod sam czyta liczby i daty ze wskazanej strony:

- wartość jest na wskazanej stronie: potwierdzona,
- jest w dokumencie, ale na innej stronie: zostaje z etykietą „Niepotwierdzone”,
- nie ma jej nigdzie w dokumencie: nie trafia do wyniku, a w informacjach o analizie jest o tym adnotacja.

**Dwa pytania równolegle zamiast jednego.** Jedno pytanie o wszystko trwało 25–32 s, z czego większość to „namysł” modelu nad listą kwot i dat. Teraz opis dokumentu powstaje z lekkim namysłem, a kwoty i daty bez namysłu, ale z obowiązkowym cytatem. W pomiarze część liczbowa bez cytatu dała błędną wartość w 5 z 5 prób, z cytatem w 0 z 5.

**Jedna ponowna próba.** Gdy odpowiedź modelu nie przechodzi walidacji, model dostaje opis błędu i jedną szansę na poprawę. Druga zła odpowiedź kończy się komunikatem błędu.

**Wymienni dostawcy.** OCR i model językowy mają osobne adaptery (`server/src/providers/`). Reszta kodu zna tylko wspólny format: bloki strony (rodzaj, prostokąt, tekst) i odpowiedź JSON sprawdzaną schematem. Podłączenie innego dostawcy to jeden nowy plik i wpis na liście.

**Własny backend bez frameworka.** GitHub Pages hostuje tylko pliki, a klucz API nie może trafić do przeglądarki. Backend to jeden proces Node na wbudowanym module `http`, za Nginx.

### Bezpieczeństwo

- Klucz API tylko w pliku środowiskowym na serwerze (uprawnienia 600, poza repozytorium i poza katalogiem WWW).
- CORS ograniczony do domeny demo. Serwer dodatkowo sam odrzuca żądania z innym nagłówkiem `Origin` (403).
- Limity: 10 żądań na minutę i 80 na dobę na adres IP dla każdej ścieżki, 600 na dobę łącznie. Limit rozmiaru żądania i liczby stron. Odpowiedź 429 z nagłówkiem `Retry-After`.
- Serwer nie zapisuje treści dokumentów. Dziennik zawiera tylko dane techniczne (ścieżka, kod, czas, liczba stron).
- Brak `dangerouslySetInnerHTML`: treść z dokumentu i z modelu jest zawsze wstawiana jako tekst.
- Usługa działa na osobnym koncie systemowym bez prawa zapisu na dysku.

## Zmierzone wyniki

Pomiary na publicznym demo, w przeglądarce Chromium sterowanej automatem (Playwright):

| Dokument                                         | Czas całkowity                                                              |
| ------------------------------------------------ | --------------------------------------------------------------------------- |
| Umowa, 12 stron, w tym jedna strona-skan         | 14,2 s · 17,3 s · 15,3 s · 16,3 s · 14,8 s (pierwszy pomiar to zimny start) |
| Oferta, 1 strona                                 | 10,1 s                                                                      |
| Raport po angielsku, 1 strona                    | 6,5 s                                                                       |
| Dokument 60 stron, 219 tys. znaków (4 fragmenty) | 24,8 s                                                                      |

Sprawdzone ręcznie i automatem: plik inny niż PDF, plik ponad 10 MB, PDF z hasłem, PDF uszkodzony, dokument prawie pusty, niedostępny backend z udanym ponowieniem, przekroczony limit żądań, odpowiedź niezgodna ze schematem, anulowanie analizy i start kolejnej (spóźniona odpowiedź nie nadpisuje wyniku), obsługa klawiaturą, szerokość 360 px.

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
- **OCR obejmuje do 20 stron dokumentu.** W dłuższych dokumentach najpierw idą strony bez tekstu (skany), potem kolejne od początku. Pozostałe strony są analizowane z samego tekstu PDF, bez wykrywania treści niewidocznej; wynik wymienia te strony.
- **Usługa OCR bywa zawodna.** W pomiarach kilka procent wywołań zwracało pustą stronę z kodem sukcesu. Serwer ponawia do trzech razy; strona, której nie udało się odczytać, jest wymieniona w ostrzeżeniu.
- **Tekst widoczny, ale bardzo mały lub blady, jest traktowany jak widoczny.** Granicą jest to, co odczyta OCR.
- **Kontrola kwot czyta cyfry, nie słowa.** Kwota zapisana wyłącznie słownie nie zostanie potwierdzona i nie trafi do wyniku.
- **Kontrola sprawdza obecność wartości na stronie, nie jej znaczenie.** Opis kwoty („budżet”, „kara umowna”) pochodzi od modelu.
- **Sprzeczności wewnątrz dokumentu nie są wykrywane** (np. różne liczby w dwóch miejscach).
- **Powtórzenia.** Ta sama kwota z akapitu i z tabeli może pojawić się na liście dwa razy.
- **Limity żądań są trzymane w pamięci jednego procesu.** Zerują się po restarcie serwera.
- **Brak strumieniowania odpowiedzi.** Użytkownik widzi etapy pracy, a wynik pojawia się w całości.
- **Historia w `localStorage`** nie jest szyfrowana i jest dostępna dla każdego, kto korzysta z tej samej przeglądarki.
- **PDF z hasłem** nie jest obsługiwany. Limity: 10 MB, 300 stron, 600 tys. znaków.
- **Testy jednostkowe** obejmują schematy, scalanie, kontrolę wartości, walidację pliku, ponawianie i limity. Komponenty React i pełne przebiegi były sprawdzane automatem poza repozytorium.
- Interfejs jest tylko po polsku.
