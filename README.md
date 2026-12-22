# PDF Insight

Aplikacja webowa, która wczytuje dokument PDF i zwraca krótkie podsumowanie (3–5 zdań) oraz dane strukturalne w formacie JSON: typ dokumentu, strony umowy, kwoty, daty i słowa kluczowe.

**Demo:** https://kkostrowski.github.io/pdf-insight/

![Wynik analizy przykładowej oferty: dane po lewej, dokument z zaznaczonym źródłem po prawej](docs/screenshot.png)

Zadanie rekrutacyjne na stanowisko Vibe Coder. Sposób pracy z AI opisuje [AI_LOG.md](AI_LOG.md).

## Co potrafi

| Wymaganie              | Realizacja                                                                                                                                                                                                                                                                                                                                          |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F-01 Wgrywanie         | Przeciągnij i upuść albo przycisk wyboru pliku. Tylko PDF do 10 MB: plik musi mieć rozszerzenie `.pdf` albo typ `application/pdf`, a jego treść musi zaczynać się sygnaturą `%PDF-`.                                                                                                                                                                |
| F-02 Tekst             | pdf.js w przeglądarce, w osobnym wątku (worker).                                                                                                                                                                                                                                                                                                    |
| F-03 Podsumowanie      | 3–5 zdań w języku dokumentu. Liczby z podsumowania są porównywane z treścią dokumentu.                                                                                                                                                                                                                                                              |
| F-04 Dane strukturalne | Schemat z briefu, walidowany przez Zod na serwerze i ponownie w przeglądarce, zanim cokolwiek zostanie pokazane.                                                                                                                                                                                                                                    |
| F-05 Wynik             | Dane po lewej, dokument po prawej. Przycisk „Pobierz JSON” jest w Przeglądzie, podgląd JSON z kopiowaniem na końcu (ten sam obiekt co w pliku). Najechanie na kwotę, datę albo nazwę pokazuje jej źródło na stronie dokumentu.                                                                                                                      |
| F-06 Stany             | Ekran startowy, postęp z prawdziwymi etapami i anulowaniem, błąd z ponowieniem. Wynik nie czeka na podgląd dokumentu: gdy podgląd się nie otworzy, dane i eksport działają dalej.                                                                                                                                                                   |
| F-07 Demo              | GitHub Pages, wdrażane przez GitHub Actions.                                                                                                                                                                                                                                                                                                        |
| F-08 Długie dokumenty  | Do 90 tys. znaków: cztery pytania o cały tekst. Do 200 tys.: opis, rozbieżności i terminy nadal na całym tekście, a kwoty i daty z fragmentów po 60 tys. znaków (podział na granicach stron). Powyżej: analiza fragmentami i osobne podsumowanie, a wynik mówi wprost, że kontrola spójności była częściowa. Tekst nigdy nie jest po cichu ucinany. |
| F-09 Historia          | Ostatnie 10 analiz w `localStorage`, z możliwością wyczyszczenia. Historia przechowuje sam wynik, bez pliku PDF, więc wynik z historii otwiera się bez podglądu dokumentu.                                                                                                                                                                          |
| F-10 Skany (OCR)       | Każda strona jest odczytywana także z obrazu, w paczkach po 15 stron; strony bez warstwy tekstowej mają treść tylko z tego odczytu. Wynik podaje stan każdej strony: porównana z obrazem, pusta, niepotwierdzona, odpowiedź ucięta albo awaria usługi.                                                                                              |
| Dodatek                | Rozbieżności w treści: miejsca, w których dokument mówi o tej samej sprawie co innego albo późniejszy zapis zmienia wcześniejszy, oraz terminy, które program sam przelicza z reguły. Osobno, poza licznikiem: ten sam zapis powtórzony w dwóch miejscach dokumentu, z przejściem w obie strony.                                                    |

### Pola dodane do schematu z briefu

Brief pozwala dodawać pola. Żadnego pola z briefu nie usunąłem.

- `amounts[]` i `dates[]`: `id` (np. `a3`, `d7`), `quote` (dosłowny cytat z dokumentu), `sourcePage`, `sourceType` (tekst, obraz albo oba), `verified` (wynik kontroli wartości w kodzie) i `contextIssue` (zastrzeżenie do opisu pozycji albo `null`).
- `discrepancies[]`: `id`, rodzaj (`conflict`, `amendment`, `approximation`, `reading_error`, `deadline`), waga (`severity`), pewność (`certainty`: `confirmed`, `possible` albo `null` dla zwykłego powiązania), status (`needs_review` albo `information`), `subject`, opis, co najmniej dwa źródła (strona i cytat), `related` (identyfikatory powiązanych kwot i dat) oraz `calculation` (wynik wyliczenia programu z podstawą i założeniami; tylko przy terminach).
- `relations[]`: zwykłe powiązania, czyli ten sam zapis w dwóch miejscach dokumentu: `id`, `subject`, co najmniej dwa źródła (strona i cytat) i `related` (identyfikatory kwot i dat, których dotyczy). Nie są rozbieżnościami i nie wchodzą do licznika.
- `meta`: wersja schematu (`1.4`), czas od wybrania pliku do gotowego wyniku, tryb analizy, model, listy stron odczytanych z obrazu, porównanych, pominiętych i takich, przy których OCR zawiódł, `pageChecks` (stan każdej strony z osobna: skąd jest jej treść i jak skończyło się porównanie z obrazem), `consistencyCheck` (jak daleko doszła kontrola spójności), `omitted` (ile pozycji pominięto i z jakiego powodu) i `timings` (czas etapów w milisekundach: odczyt pliku, rysowanie stron, OCR z podziałem na kolejkę i usługę, analiza z czasem każdego pytania do modelu, końcowa kontrola).
- `findings[]`: ostrzeżenia i informacje o przebiegu analizy.

Wynik zapisany przez starszą wersję (bez tych pól) nadal otwiera się z historii.

## Jak to działa

```
Przeglądarka (GitHub Pages)                    Serwer (VPS, Node)            Dostawca AI
───────────────────────────                    ──────────────────            ───────────
1. pdf.js czyta tekst stron
2. pdf.js rysuje strony  ── paczki 15 stron ►  /ocr  obrazy w jednym PDF, ──► OCR
                         ◄── bloki z układem ─        ponowienie braków
3. scalenie tekstu z układem,
   odsianie tekstu niewidocznego
4.                       ── tekst stron ────►  /analyze  prompt, walidacja ─► model językowy
                         ◄── sprawdzony JSON ─          (pytania równolegle)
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

**Potwierdzenie liczby to jeszcze nie potwierdzenie faktu.** Drugi audyt pokazał trzy przypadki, w których sama obecność wartości w cytacie dawała fałszywą pewność. Stąd trzy dodatkowe zasady, a po czwartym audycie kolejne dwie:

- Waluta musi stać przy tej liczbie, której dotyczy. W zapisie „serwer 250 USD, licencje 1 900 EUR” kwota 250 ma walutę USD; „250 EUR” zostaje niepotwierdzone.
- Opis pozycji („czego dotyczy”) pisze model. Gdy opis wymienia inną datę albo liczbę niż te, które stoją w dokumencie w tej samej części zdania co wartość, pozycja zachowuje potwierdzenie wartości, ale dostaje adnotację „Opis do sprawdzenia” (pole `contextIssue`). Aplikacja nie udaje wtedy, że potwierdziła cały fakt.
- Cytat skrócony przez model jest przyjmowany tylko wtedy, gdy pominięte słowo było inną formą tego samego wyrazu. Pominięcie słowa „netto”, przeczenia albo liczby unieważnia cytat.
- Kwota jest czytana z tekstu strony w miejscu cytatu, jako cała liczba razem z mnożnikiem, który za nią stoi. Wcześniej wystarczało, że liczba „jest w cytacie”, więc przy zapisie „38,4 mld zł” potwierdzona wychodziła kwota 38,4 zł, a z zapisu „271 300 PLN” dało się potwierdzić samo 300. Teraz jednoznaczny zapis z mnożnikiem i walutą jest rozwijany do pełnej kwoty (38 400 000 000), a kwota z mnożnikiem, której pełnej wartości nie da się potwierdzić, nie trafia do tabeli, tylko do ostrzeżeń razem z odpowiedzią modelu. Zapis z powtórzonym znakiem („1,250,000”) ma jedno odczytanie, więc sam początek takiej liczby (1250) nie zostanie potwierdzony. Zapis dwuznaczny („2,400”: dwa i cztery dziesiąte albo dwa tysiące czterysta) jest czytany tak, jak dokument zapisuje inne liczby: rozstrzygają zapisy jednoznaczne („3,600,000”, „1.350,00”) i ułamki stojące przy walucie albo procencie („12,50 zł”). Decyzja nie zależy od wartości podanej przez model. To kontrola znaczenia, osobna od walidacji schematem.
- Data musi mieć w cytacie swój dzień. Dla zapisów „od września 2021 r.” i „od połowy maja 2024 r.” model dopisywał pierwszy albo piętnasty dzień miesiąca; taka data nie trafia już do wyniku.

**Cztery pytania równolegle zamiast jednego.** Jedno pytanie o wszystko trwało 25–32 s, z czego większość to „namysł” modelu nad listą kwot i dat. Teraz równolegle idą cztery pytania: opis dokumentu (z lekkim namysłem), kwoty i daty (bez namysłu, ale z obowiązkowym cytatem), rozbieżności oraz terminy. Czeka się na najdłuższą odpowiedź, a nie na sumę. W pomiarze część liczbowa bez cytatu dała błędną wartość w 5 z 5 prób, z cytatem w 0 z 5. Namysł przy opisie dostaje tylko dokument do 90 tys. znaków. Na dłuższym tekście to jedno pytanie trwało w pomiarach 7–19 s zamiast 3–5 s i samo wypychało całą analizę ponad 30 s, więc długi dokument jest opisywany bez namysłu. W dokumencie analizowanym fragmentami namysł dostaje końcowe podsumowanie całości.

**Spójność sprawdzana na całym tekście, liczby zbierane z fragmentów.** Poprzednia wersja dzieliła długi dokument na fragmenty i każdy analizowała osobno, więc sprzeczność między początkiem a końcem dokumentu nie miała jak wyjść: żadne pytanie nie widziało obu miejsc naraz. Niezależny test Codex na syntetycznym dokumencie 60-stronicowym pokazał to wprost: 0 z 4 celowo wpisanych sprzeczności między odległymi stronami. Jego prototyp, który przeniosłem do aplikacji, rozdziela zadania według tego, czego potrzebują. Opis dokumentu, porównanie zapisów i reguły terminów dostają cały tekst z numerami stron, bo wymagają widoku całości. Kwoty i daty są zbierane z fragmentów po 60 tys. znaków (najwyżej trzy naraz), bo przy pytaniu o całość model gubił część dat. Próg 200 tys. znaków to budżet kontekstu modelu wyrażony w znakach. Zmierzone są dokumenty 112 i 183 tys. znaków; przy wcześniejszym progu 180 tys. ten drugi szedł fragmentami i wymagał 17 pytań do modelu zamiast 7. Między 183 a 200 tys. to nadal założenie. Dłuższy dokument wraca do analizy fragmentami, a wynik oznacza wtedy kontrolę jako częściową (`partial`) i mówi to obok licznika.

**Rozbieżności w treści.** Model wypisuje do 16 par fragmentów, które mówią o tej samej sprawie, i przy każdej najpierw zapisuje krótkie sprawdzenie, a dopiero potem ocenę. Większość par dostaje ocenę „zgodne” i odpada. Zostają cztery rodzaje: sprzeczność, zmiana warunków (np. aneks), przybliżenie i możliwy błąd odczytu skanu. Kod zostawia pozycję tylko wtedy, gdy oba cytaty odnalazł w dwóch różnych miejscach dokumentu (dopasowanie zwraca stronę i zakres znaków, więc dwa cytaty z jednego zdania nie udają dwóch źródeł), gdy cytaty nie brzmią tak samo i gdy rzekoma sprzeczność nie polega na zestawieniu kwoty netto z brutto albo miesięcznej z roczną. To pytanie jest dodatkiem: jeśli się nie uda albo potrwa ponad 15 s, wynik powstaje bez niego, z adnotacją. Wariant z „namysłem” modelu dawał podobną jakość, ale trwał 14–37 s, więc nie mieścił się w limicie 30 s.

**Terminy liczy program, nie model.** W testach porównawczych dwa różne modele zapisywały w notatce, że termin z reguły („14 dni od zawarcia umowy”) nie zgadza się z datą wydrukowaną w innym miejscu, po czym oceniały parę jako zgodną. Dlatego terminy mają osobne pytanie, w którym model niczego nie ocenia: wskazuje tylko zapis reguły, datę zdarzenia, od którego biegnie termin, i datę podaną wprost. Kod sprawdza wszystkie trzy cytaty, sam dolicza okres i zgłasza różnicę. Wyliczona data trafia do pola `calculation` razem z podstawą i założeniami, a nie na listę dat dokumentu, bo dokument jej nie zawiera. Aplikacja nie rozstrzyga, który zapis obowiązuje.

**Pusta strona to nie to samo co nieudany odczyt.** Usługa OCR potrafi odpowiedzieć kodem sukcesu, a mimo to nie oddać treści: bo zgłosiła błąd w treści odpowiedzi, bo odpowiedź została ucięta, bo strony zabrakło na liście albo bo naprawdę nic na niej nie ma. Adapter dostawcy rozróżnia te sytuacje i oddaje jeden z czterech wyników: odczytana, pusta, ucięta, awaria. Serwer ponawia wszystko poza „odczytana” i przekazuje status dalej. Przeglądarka uznaje stronę za pustą tylko wtedy, gdy zgadzają się trzy rzeczy: plik nie ma tam tekstu, OCR nic nie zobaczył i na narysowanej stronie nie ma pikseli innych niż tło. W każdym innym razie strona dostaje status „niepotwierdzona”, „ucięta” albo „awaria” i trafia do ostrzeżeń z numerem. Tylko „porównana” i „pusta” liczą się jako sprawdzone, a ekran nie ogłasza pełnej kontroli, gdy choć jedna strona ma inny status.

**Każda strona czytana na dwa sposoby, w paczkach.** Wcześniej porównanie z obrazem obejmowało najwyżej 20 stron dokumentu, bo każda strona była osobnym rozpoznaniem u dostawcy. Teraz przeglądarka rysuje wszystkie strony i wysyła paczkę, gdy tylko 15 stron jest gotowych, nie czekając na resztę. Serwer sprawdza, że każdy obraz to JPEG, i składa paczkę w jeden plik PDF zawierający same obrazy, bez ponownej kompresji i bez warstwy tekstowej (usługa ma czytać piksele, nie ukryty tekst). Na paczkę przypada jedno wywołanie dostawcy. Strony, które wróciły bez treści, są czytane ponownie jako pojedyncze obrazy; ponawiane są tylko one, nie cała paczka. Rozmiar 15 pochodzi z pomiarów Codex (niżej) i jest punktem startowym, a nie wartością ostateczną.

**Numer strony nigdy nie jest zgadywany z kolejności.** Pierwsza wersja czytania odpowiedzi wielostronicowej, gdy strony nie miały numerów, odsiewała puste wpisy i brała numer strony z pozycji na liście, więc jeden pusty wpis przesuwałby treść wszystkich kolejnych stron. Nie sprawdzała też liczby stron podanej przez usługę. Błąd znalazł Codex, zanim paczki weszły do użytku. Teraz przy wielu stronach każda musi mieć własny, jawny numer od zera, bez powtórzeń i w zakresie; zgadzać się musi też liczba stron podana przez usługę. Odpowiedź, która tego nie spełnia, jest odrzucana w całości, a strony z paczki są czytane pojedynczo. Brak numeru jest dopuszczalny tylko wtedy, gdy wysłano jedną stronę i wróciła jedna. Serwer odsyła wyniki pod numerami z żądania, a przeglądarka przyjmuje tylko numery z wysłanej paczki, które wystąpiły w odpowiedzi dokładnie raz. Liczby odczytane z obrazu nigdy nie zastępują automatycznie liczb z pliku PDF: różnica jest pokazywana, nie rozstrzygana.

**Źródło widać w dokumencie.** Po prawej stronie wyniku jest dokument. Najechanie kursorem albo fokus klawiatury na kwocie, dacie, ostrzeżeniu czy nazwie przewija go do właściwego miejsca i zaznacza cytat; kliknięcie zatrzymuje podgląd, Esc go zwalnia. Rozbieżność dzieli podgląd na osobno przewijane wycinki, po jednym na każdą stronę, na której leży jej źródło. Od zaznaczonego miejsca prowadzą linie do powiązanych miejsc na tej samej stronie i odnośniki do innych stron; drugą stronę można otworzyć obok, w miejscu wyników. Zaznaczenie korzysta z tego samego dopasowania cytatu, które potwierdza wartości, więc nie pokaże miejsca, którego kontrola nie znalazła, i nigdy nie łączy niczego po samej liczbie: dwie takie same daty w różnych zdaniach mają dwa różne zaznaczenia. Powiązania pochodzą wyłącznie z wyniku: z identyfikatorów (`related`) i ze źródeł rozbieżności (`sources`, strona i cytat), więc rozbieżność, która nie dotyczy żadnej kwoty ani daty z tabel, też pokazuje oba miejsca. Na stronie-skanie znany jest tylko blok, w którym OCR odczytał cytat; zaznaczony jest wtedy cały blok i podgląd o tym mówi. Gdy miejsca nie da się wskazać, widać samą stronę i cytat, bez zgadywanego prostokąta. Podsumowanie nie ma odnośników, bo model nie podaje przy zdaniach źródeł, które dałoby się sprawdzić.

**Dwa kolory, dwie pewności.** Waga i pewność to różne cechy. Czerwona jest tylko różnica, którą program sam wyliczył (termin z reguły inny niż data w dokumencie). Pomarańczowa jest możliwa niezgodność wskazana przez model: cytaty stoją w dokumencie, ale tego, czy mówią o tej samej sprawie, program nie umie sprawdzić. Zmiana warunków (aneks zmienia stawkę), przybliżenie i ten sam zapis powtórzony w innym miejscu to zwykłe powiązania zapisów: mają osobną listę i nie liczą się do rozbieżności. Możliwy błąd odczytu skanu stoi przy ostrzeżeniach o odczycie. Gdy rozbieżności nie ma, ekran podaje, ile par zapisów porównano; gdy kontrola się nie odbyła albo była częściowa, mówi to wprost. Nigdy nie zapewnia, że dokument jest spójny.

**Zwykłe powiązania między zapisami.** Do tej pory dwa wiersze tabeli łączyła tylko rozbieżność. Ta sama opłata wymieniona w treści umowy i jeszcze raz w załączniku kilkadziesiąt stron dalej nie miała żadnego odnośnika, choć to właśnie takie powtórzenia czytelnik chce porównać. Nie dodałem nowego pytania do modelu: w pytaniu o rozbieżności model i tak ocenia pary fragmentów, a większość ocenia jako „zgodne”. Te pary wcześniej przepadały; teraz serwer je przekazuje, a kod przeglądarki zostawia tylko te, w których oba cytaty odnalazł w dwóch różnych miejscach dokumentu, cytaty mają wspólną znaczącą liczbę albo pełną datę, nie wymieniają różnych dat i nie zestawiają kwoty netto z brutto ani miesięcznej z roczną. Sama zgodność kwoty nie tworzy powiązania: para musi pochodzić z oceny modelu, że chodzi o tę samą sprawę. Przejście działa w obie strony. Powiązania są w polu `relations`, poza licznikiem rozbieżności.

**Wynik mówi, czego nie sprawdził.** Przegląd podaje, ile stron porównano z obrazem, ile odczytano ze skanu, ile zostało przy samym tekście z pliku i ilu nie udało się odczytać. Plik JSON zawiera wszystkie potwierdzone rozbieżności, a ekran pokazuje je po rozwinięciu wiersza z ich liczbą. Kwoty i daty, których dotyczą, mają w tabelach adnotację z nazwą rozbieżności. Pole `meta.consistencyCheck` podaje stan kontroli (`completed`, `partial`, `skipped`, `timeout`), liczbę porównanych par, liczbę par, w których model pominął cytat, liczbę przeliczonych terminów i liczbę wskazań odrzuconych przez kod. Pole `meta.omitted` rozdziela pominięte kwoty i daty na: spoza dokumentu, niebędące kwotą, niepełne i powtórzone. Tryb analizy (`meta.mode`) i zakres kontroli spójności to dwie różne informacje i ekran nie łączy ich w jedną etykietę: dokument może być przeczytany w całości, a porównanie zapisów mimo to objąć tylko wnętrze fragmentów. Gdy kontrola była częściowa albo strony z treścią zostały nieodczytane, zakres stoi tuż pod licznikiem rozbieżności, a nie tylko w szczegółach. Czas etapów jest w szczegółach analizy i w polu `meta.timings`. Zmiana wprowadzona aneksem ma status „informacja”, a nie „błąd”. Nie ma ręcznego oznaczania pozycji jako załatwionej: aplikacja wskazuje miejsca do sprawdzenia i na tym kończy.

**Jedna ponowna próba.** Gdy odpowiedź modelu nie przechodzi walidacji, model dostaje opis błędu i jedną szansę na poprawę. Druga zła odpowiedź kończy się komunikatem błędu. Wyjątek: pojedyncza pozycja listy z pustym polem (model wpisuje `null`, gdy sam widzi, że w cytacie nie ma liczby) jest pomijana, a reszta odpowiedzi przechodzi zwykłą walidację. Bez tego około 2 analiz na 5 trwało dwa razy dłużej.

**Wymienni dostawcy.** OCR i model językowy mają osobne adaptery (`server/src/providers/`). Reszta kodu zna tylko wspólny format: bloki strony (rodzaj, prostokąt, tekst) i odpowiedź JSON sprawdzaną schematem. Podłączenie innego dostawcy to jeden nowy plik i wpis na liście.

**Własny backend bez frameworka.** GitHub Pages hostuje tylko pliki, a klucz API nie może trafić do przeglądarki. Backend to jeden proces Node na wbudowanym module `http`, za Nginx.

### Bezpieczeństwo

- Klucz API tylko w pliku środowiskowym na serwerze (uprawnienia 600, poza repozytorium i poza katalogiem WWW).
- CORS ograniczony do domeny demo. Serwer dodatkowo sam odrzuca żądania z innym nagłówkiem `Origin` (403).
- Limity analizy: 10 żądań na minutę i 80 na dobę na adres IP, 600 na dobę łącznie. Odczyt obrazu ma własne, bo jeden dokument to kilka paczek: 60 żądań na minutę na adres IP oraz budżet stron, 3000 na dobę na adres IP i 20 000 łącznie, liczony na serwerze z faktycznej zawartości żądania. Serwer odrzuca żądanie z więcej niż 20 stronami, z powtórzonym numerem strony albo większe niż 16 MB. Odpowiedź 429 z nagłówkiem `Retry-After`.
- Serwer nie zapisuje treści dokumentów. Dziennik zawiera tylko dane techniczne (ścieżka, kod, czas, liczba stron, liczba i czas pytań do modelu, czas kolejki i usługi OCR, liczba ponowionych stron).
- Gdy użytkownik anuluje analizę albo zamknie stronę, serwer przerywa trwające wywołania dostawcy AI.
- Brak `dangerouslySetInnerHTML`: treść z dokumentu i z modelu jest zawsze wstawiana jako tekst.
- Usługa działa na osobnym koncie systemowym bez prawa zapisu na dysku.

## Zmierzone wyniki

Limit z briefu to 30 s na analizę. Rozdział ma dwie części, bo ostatnia zmiana (odczyt każdej strony z obrazu i kontrola spójności na całym tekście) zmienia to, co i kiedy jest wysyłane do serwera. Pomiarów poprzedniej wersji nie przenoszę na obecną.

### Poprzednia wersja (analiza fragmentami, porównanie z obrazem do 20 stron)

Pomiary na publicznym demo, w przeglądarce Chromium sterowanej automatem (Playwright). Czas całkowity liczę od wybrania pliku do pokazania wyniku: odczyt PDF, OCR, model i kontrola. Czasy w tabeli zmierzyłem przed zmianą interfejsu; nowy widok nie zmienia tego, co i kiedy jest wysyłane do serwera, a podgląd dokumentu otwiera się po pokazaniu wyniku. Pole `durationMs` w pliku obejmuje teraz także końcową kontrolę i walidację.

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

### Obecna wersja (odczyt każdej strony, kontrola na całym tekście)

Poniżej są cztery różne rodzaje dowodów: pomiary Codex na prototypach, kontrole bez płatnych wywołań, pełne przebiegi Codex na prawdziwych usługach i moje pełne przebiegi lokalne po poprawkach. Żaden z nich nie jest pomiarem publicznego demo i razem nie składają się na obietnicę czasu.

**1. Pomiary Codex na prawdziwym API, na jego prototypach.** Zanim cokolwiek trafiło do aplikacji, Codex zmierzył oba rozwiązania na kopii kodu poza repozytorium. To jego testy, nie moje, i dotyczą prototypów, a nie kodu tej wersji.

Kontrola spójności: syntetyczny dokument, 60 stron, 112 tys. znaków, cztery celowe sprzeczności między odległymi stronami, 6 dat i 11 wystąpień kwot. Model `deepseek-flash`, po dwie próby, sam etap pytań do modelu.

| Metoda                                                 | Czas           | Sprzeczności (z 4) | Daty (z 6) | Kwoty (z 11) |
| ------------------------------------------------------ | -------------- | ------------------ | ---------- | ------------ |
| Poprzednia wersja: 2 fragmenty i podsumowanie, 9 pytań | 10,6 s · 9,6 s | 0 · 0              | 6 · 6      | 12 · 11      |
| Cały tekst, 4 pytania                                  | 9,3 s · 12,2 s | 4 · 4              | 2 · 6      | 9 · 9        |
| Hybryda, 5 pytań (ta trafiła do aplikacji)             | 7,7 s · 11,8 s | 4 · 4              | 6 · 6      | 11 · 11      |

Dwunasta kwota w pierwszym wierszu to wartość z przykładowego polecenia dla AI wpisanego w treść dokumentu; hybryda w obu próbach ostrzegła o poleceniu i kwotę pominęła.

Odczyt obrazu: publiczny raport, 73 strony (dwie próby), i umowa, 12 stron. Czas od wysłania gotowych paczek do ostatniej odpowiedzi; po znaku + osobna seria ponowień pojedynczym obrazem; w nawiasie liczba stron, które wróciły bez treści.

| Wariant                      | Raport, próba 1    | Raport, próba 2   | Umowa             |
| ---------------------------- | ------------------ | ----------------- | ----------------- |
| Osobne obrazy, 12 równolegle | 18,2 s + 2,8 s (5) | —                 | —                 |
| Paczki po 10 stron           | 7,4 s + 5,2 s (15) | 7,2 s + 2,9 s (4) | 5,2 s + 2,9 s (7) |
| Paczki po 15 stron           | 7,1 s + 2,6 s (1)  | 6,9 s + 2,7 s (1) | 5,2 s (0)         |
| Paczki po 20 stron           | 7,4 s (0)          | 7,4 s (0)         | 5,3 s + 2,8 s (9) |

Wszystkie 42 strony bez treści wróciły z treścią po jednym ponowieniu. Trzy próby na rozmiar paczki to za mało, żeby wskazać najlepszy; 15 jest punktem startowym. Rysowanie stron w przeglądarce zajęło 4,5 s dla 73 stron i 2,0 s dla 12. Suma osobno mierzonych etapów dla umowy to około 14,9–19,1 s, ale to nie jest pomiar od kliknięcia do wyniku. W raporcie liczby odczytane z obrazu różniły się od liczb z pliku na 39–40 z 73 stron (tabele i wykresy), dlatego odczyt z obrazu nie nadpisuje liczb z PDF.

**2. Co sprawdziłem po przeniesieniu do aplikacji, bez płatnych wywołań.**

- Odpowiedzi modelu zapisane w obu próbach hybrydy przepuściłem przez kod tej wersji (serwer i kontrolę w przeglądarce). W obu wynik ma 4 sprzeczności na tych samych parach stron co w teście Codex, zmianę z aneksu jako informację poza licznikiem, 6 dat, 11 wystąpień kwot, komplet 60 stron ze statusem i kontrolę spójności oznaczoną jako pełną. Zwykłe powiązania: dwa (dwie opłaty powtórzone w załączniku), a para netto i brutto została odrzucona.
- Składanie obrazów w PDF: dla 15 obrazów z próby Codex i dla obrazów wytworzonych przez Chromium plik ma tyle stron, ile obrazów, dane obrazów są bajt w bajt równe wejściu i nie ma w nim tekstu. Sprawdzone dwiema niezależnymi bibliotekami.
- Zbudowany serwer z podstawioną usługą OCR (atrapa, która potrafi zwrócić strony w odwrotnej kolejności, bez treści, bez numerów albo błąd): 9 scenariuszy. W każdym każda strona wróciła pod własnym numerem z własną treścią, ponawiane były tylko strony bez treści, a żądanie z 21 stronami albo z powtórzonym numerem strony zostało odrzucone bez wywołania dostawcy.
- Pełna droga w przeglądarce (Chromium, Playwright) na zapisanych odpowiedziach: dokument 60-stronicowy idzie w 4 paczkach i jednym żądaniu analizy, ekran pokazuje „60 z 60 stron porównanych z obrazem” i 4 rozbieżności, powtórzone zapisy mają przejścia w obie strony, a pobrany plik przechodzi walidację schematem 1.4. Nieudana paczka daje „45 z 60”, ostrzeżenie z numerami stron i przycisk ponowienia; wyczerpany budżet stron daje ekran błędu z ponowieniem. Sprawdzone przy szerokości 1440 i 360 px. Rysowanie 60 stron w przeglądarce bez okna trwało 4,4 s.

**3. Pełne przebiegi Codex na prawdziwych usługach.** Po przeniesieniu prototypów do aplikacji Codex wykonał 15 pełnych płatnych analiz: lokalna strona i lokalny serwer, prawdziwy OCR i prawdziwy model. To jego pomiary, nie moje, i obejmują kilka stanów kodu: wersję sprzed poprawek z tej rundy, jej kopię z poprawką kontroli kwot oraz kopię z progiem 200 tys. znaków. Nie są wynikiem jednej wersji ani publicznego demo.

| Dokument                       | Stan kodu                                    | Czas całkowity                             |
| ------------------------------ | -------------------------------------------- | ------------------------------------------ |
| Umowa, 12 stron                | przed poprawkami                             | 16,8 s · 15,9 s · 16,9 s · 15,8 s · 17,3 s |
| Umowa, 12 stron                | z poprawką kontroli kwot                     | 16,3 s · 17,3 s                            |
| Dokument syntetyczny, 60 stron | przed poprawkami                             | 22,6 s · 18,1 s                            |
| Dokument syntetyczny, 60 stron | z poprawką kontroli kwot                     | 17,0 s                                     |
| Raport, 73 strony              | próg 180 tys.: analiza fragmentami, 17 pytań | 25,5 s · 26,4 s · 30,1 s                   |
| Raport, 73 strony              | próg 200 tys.: cały tekst, 7 pytań           | 29,5 s · 24,2 s                            |

Czternaście z piętnastu przebiegów zmieściło się w 30 s, jeden trwał 30,06 s. Te przebiegi dały trzy rzeczy, których nie miałem. Po pierwsze potwierdziły, że usługa OCR przyjmuje pliki PDF składane przez serwer (paczka około 5,3 s, bez odrzuceń). Po drugie ujawniły błąd kontroli kwot opisany w decyzjach: w raporcie kwoty w miliardach złotych wyszły jako potwierdzone kwoty rzędu dwudziestu złotych. Po trzecie pokazały, że w siedmiu analizach umowy jedna kwota podatku brakowała dwa razy, a druga trzy razy, choć kwoty netto były na liście. Z nich pochodzi też próg 200 tys. znaków: ten sam raport wymagał 7 pytań do modelu zamiast 17.

**4. Moje pełne przebiegi lokalne po poprawkach.** Chromium bez okna sterowany automatem (Playwright), strona i serwer zbudowane z tej wersji i uruchomione lokalnie, prawdziwa usługa OCR i model `deepseek-flash`. Czas liczę od podania pliku do pojawienia się przycisku „Pobierz JSON”; pobrany plik przechodzi walidację schematem 1.4. Łącznie 17 przebiegów, wyłącznie na dokumentach testowych: umowie z zadania, dokumencie syntetycznym Codex i publicznym raporcie.

| Dokument                                                            | Opis dokumentu | Czas całkowity                                      |
| ------------------------------------------------------------------- | -------------- | --------------------------------------------------- |
| Umowa, 12 stron, 22 tys. znaków (1 paczka, 4 pytania)               | z namysłem     | 15,9 s · 18,1 s · 19,1 s · 16,9 s · 17,6 s · 17,4 s |
| Dokument syntetyczny, 60 stron, 112 tys. znaków (4 paczki, 5 pytań) | z namysłem     | 16,1 s · 26,0 s                                     |
| Dokument syntetyczny, 60 stron                                      | bez namysłu    | 14,0 s · 18,1 s · 15,6 s                            |
| Raport, 73 strony, 183 tys. znaków (5 paczek, 7 pytań)              | z namysłem     | 32,2 s · 30,5 s                                     |
| Raport, 73 strony                                                   | bez namysłu    | 23,3 s · 23,2 s · 21,1 s · 22,1 s                   |

Dwa pierwsze przebiegi raportu przekroczyły limit 30 s. Przyczyną było jedno pytanie: opis dokumentu z namysłem trwał w nich 19,1 i 15,3 s. W osobnej serii to samo pytanie trwało z namysłem 13–19 s (raport) i 7–17 s (dokument syntetyczny, raz z podsumowaniem z jednego zdania), a bez namysłu 4,5–4,7 s i 2,8–4,0 s przy porównywalnej treści. Dlatego dokument dłuższy niż 90 tys. znaków jest opisywany bez namysłu; wiersze „bez namysłu” to przebiegi po tej zmianie, a ostatni przebieg każdego dokumentu wykonałem na kodzie końcowym. W raporcie odczyt obrazu razem z oczekiwaniem na rysowanie stron zajmował 12,3–13,3 s, a pytania do modelu 6,2–8,2 s.

Co było w wynikach:

- Umowa (6 przebiegów): termin z reguły przeliczony w każdym. Obie kwoty podatku, których brakowało w części przebiegów Codex, są obecne i potwierdzone w 6 z 6. Jedna z kwot brutto brakowała w 3 z 6. Kwot bez potwierdzenia było od 0 do 3, a w jednym przebiegu 6: cytaty kilku rat nie zostały odnalezione, a odpowiedzi modelu z tego przebiegu nie zapisałem, więc przyczyny nie znam. W jednym przebiegu lista dat miała 11 pozycji zamiast około 30. W dwóch model pominął cytat w 4 i w 11 z 16 par; ekran podał to obok licznika.
- Dokument syntetyczny (5 przebiegów): 60 z 60 stron porównanych, w każdym przebiegu wszystkie cztery wpisane sprzeczności na właściwych parach stron, zmiana z aneksu poza licznikiem, 11 kwot i 6 dat, wszystkie potwierdzone. Dwie powtórzone opłaty miały powiązanie w 4 przebiegach, w jednym tylko jedna z nich. W jednym przebiegu model wypisał tę samą sprzeczność dwa razy, innymi cytatami z tych samych zdań, i licznik pokazał 5 zamiast 4. Poprawione: zapisana odpowiedź z tego przebiegu przepuszczona przez kod końcowy daje 4.
- Raport (6 przebiegów): 73 z 73 stron porównanych, od 11 do 14 kwot, wszystkie z pełną wartością (miliardy) i potwierdzone, od 20 do 23 dat. W każdym przebiegu jedna kwota z mnożnikiem trafiła do ostrzeżeń zamiast do tabeli, bo jej pełnej wartości nie dało się potwierdzić cytatem. Liczby z obrazu różniły się od liczb z pliku na 39–40 stronach. W 5 z 6 przebiegów model wskazał jedną możliwą sprzeczność: wstępny szacunek wskaźnika i jego późniejszy odczyt. To dwie wersje danych, nie błąd dokumentu; wynik pokazuje ją jako „do sprawdzenia”.

Po kolejnej kontroli Codex (dwa błędy w poprawkach z tej rundy: czytanie liczb z kilkoma znakami i zbyt szerokie usuwanie powtórzeń) wykonałem tym samym sposobem cztery dalsze przebiegi: umowa 15,4 s i 23,9 s, dokument syntetyczny 15,0 s, raport 25,3 s. We wszystkich komplet stron porównanych, w dokumencie syntetycznym cztery sprzeczności i licznik 4, w raporcie 14 kwot potwierdzonych w pełnej wartości. Pierwszy przebieg umowy pokazał jeszcze jeden przypadek podwójnego liczenia: model powtórzył termin jako zwykłą sprzeczność, a jego cytat objął przy okazji procent zaliczki; poprawka weszła przed trzema następnymi przebiegami. W drugim przebiegu umowy model pominął cytat w 7 z 16 par (ekran to pokazał) i po raz pierwszy zgłosił drugi termin, opisany w ograniczeniach jako okres trwania liczony jak termin. 17 zapisanych odpowiedzi modelu przepuszczonych przez kod sprzed tych poprawek i po nich dało te same kwoty i te same rozbieżności.

Pytanie o kwoty i daty zmierzyłem osobno, zanim zostawiłem zmianę promptu: po 20 prawdziwych odpowiedzi na tekście umowy przed zmianą i po niej. Przed zmianą jedna z kwot podatku brakowała w 9 z 20 odpowiedzi, druga w 2 z 20, a jedna z kwot brutto w 4 z 20. Po zmianie obie kwoty podatku były w 20 z 20, a kwota brutto brakowała w 2 z 20. Czas odpowiedzi 8,7–12,8 s wobec 8,0–12,2 s. Skutek uboczny: w 3 z 25 odpowiedzi po zmianie lista dat była wyraźnie krótsza, choć kluczowe daty zostały. Wariant promptu z dodatkowym zdaniem o datach dał gorszy wynik i został wycofany; zamiast tego wynik informuje, gdy lista dat jest wyraźnie krótsza niż liczba dat odczytanych w tekście.

**5. Czego nie zmierzono.**

- Publicznego demo w tej wersji, czyli drogi przez GitHub Pages, serwer pośredni i VPS. Wszystkie czasy z punktów 3 i 4 pochodzą z lokalnej strony i lokalnego serwera połączonych z prawdziwymi usługami.
- Dokumentów między 183 a 200 tys. znaków na ścieżce z kontrolą całego tekstu oraz dokumentów dłuższych niż 73 strony na pełnej drodze.
- Innych rozmiarów paczki niż 15 stron po przeniesieniu do aplikacji.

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
- **Lista rozbieżności pochodzi od modelu i nie jest pełna.** Może pominąć sprzeczność i może zgłosić coś, co sprzecznością nie jest. Kod sprawdza, czy oba cytaty stoją w dwóch różnych miejscach dokumentu i czy porównanie ma sens formalny, a nie czy ocena jest słuszna. Ten sam dokument daje w kolejnych przebiegach różne listy; zdarzył się lokalny przebieg, w którym model nie wskazał żadnej pozycji. W około jednej czwartej par model pomija jeden z cytatów; takiej pary nie da się sprawdzić, więc odpada, a wynik podaje ich liczbę. Brak pozycji nie jest zapewnieniem, że dokument jest spójny. W dokumentach dłuższych niż 200 tys. znaków porównanie odbywa się w obrębie jednego fragmentu (status `partial`), więc różnica między odległymi częściami może zostać niezauważona.
- **Terminy są przeliczane tylko w prostych przypadkach.** Reguła musi podawać okres liczbą (nie słownie), w dniach, tygodniach, miesiącach albo latach, a dokument musi drukować datę zdarzenia, od którego biegnie termin. Dni robocze nie są przeliczane, bo wymagają kalendarza świąt. Przyjęte założenie (dni kalendarzowe, liczone od dnia następnego po zdarzeniu) jest zapisane przy wyniku; to pomoc w znalezieniu miejsca do wyjaśnienia, a nie opinia prawna.
- **Adnotacja „Opis do sprawdzenia” jest ostrożna.** Porównuje opis z częścią zdania, w której stoi wartość. Poprawny opis, który łączy informacje z dwóch miejsc dokumentu, też może ją dostać. Brak adnotacji nie dowodzi, że opis jest trafny: kod wyłapuje tylko obce daty i liczby w opisie, a nie błędne słowa.
- **Pełny odczyt nie ma pomiaru na publicznym demo i ma mały zapas czasu.** Lokalnie, na prawdziwych usługach, raport 73-stronicowy trwał 21–23 s, a dwa przebiegi przed poprawką czasu przekroczyły 30 s (szczegóły w „Zmierzone wyniki”). Nie obiecuję 30 s dla dowolnego PDF: czas rośnie z liczbą stron, dokument 300-stronicowy to 20 paczek, a jedna wolniejsza odpowiedź usługi wystarczy, żeby długi dokument przekroczył limit. Limity są rozdzielone (stron w dokumencie, stron w paczce, danych w jednym żądaniu, równoległości na serwerze, dobowy budżet stron), a serwer sam liczy strony w żądaniu.
- **Próg analizy całego tekstu jest częściowo założeniem.** Najdłuższy zmierzony dokument ma 183 tys. znaków; między 183 a 200 tys. nie mierzyłem.
- **Kontrola kwot jest celowo surowa.** W wierszu tabeli liczba zlana z sąsiednią komórką („2” sztuki i cena „450,00” wyglądają jak 2 450,00) zostaje jako niepotwierdzona, bo nie da się tego rozstrzygnąć. Mnożnik jest rozwijany tylko dla zapisów „liczba, mnożnik, waluta” w złotych, euro i dolarach; skala podana w nagłówku tabeli („w mln zł”) nie jest rozpoznawana i taka kwota trafia do ostrzeżeń. Kwota zapisana dwuznacznie („2,400”) w dokumencie, w którym żadna inna liczba nie pokazuje roli przecinka i kropki (albo pokazują ją sprzecznie), zostaje niepotwierdzona, choć stoi w tekście. Kontrola nie wie też, czy potwierdzona kwota jest zobowiązaniem, czy przykładem.
- **Listy kwot i dat nie są w każdym przebiegu takie same.** W pomiarach model czasem oddawał wyraźnie krótszą listę dat albo podawał cytat bez liczby. Aplikacja niczego wtedy nie dopisuje: pozycja jest oznaczona jako niepotwierdzona, a przy krótkiej liście dat wynik ma o tym informację.
- **Zwykłe powiązania nie są pełne.** Powstają tylko z par, które model sam wypisał w pytaniu o rozbieżności (najwyżej 16 na dokument albo fragment), więc powtórzony zapis może nie mieć odnośnika. Brak powiązania niczego nie dowodzi. W raporcie z danymi szacunkowymi i późniejszymi odczytami model może zestawić dwie wersje tej samej liczby jako sprzeczność; dlatego takie wskazanie jest zawsze „do sprawdzenia”, nigdy pewnym błędem.
- **Usługa OCR bywa zawodna.** W pomiarach kilka procent stron wracało bez treści mimo kodu sukcesu. Serwer czyta je ponownie pojedynczo, najwyżej dwa razy i w ramach 30 s na całe żądanie; strona, której nie udało się odczytać, jest wymieniona w ostrzeżeniu z przyczyną i przyciskiem ponowienia, a wynik nie ogłasza wtedy pełnej kontroli.
- **Podgląd zaznacza tyle, ile wie.** Na skanie zaznaczony jest cały blok odczytany przez OCR, nie pojedyncze słowa. Szerokość zaznaczenia w obrębie jednego kawałka tekstu jest przybliżona (równa szerokość znaków). Nazwy osób, organizacji i słowa kluczowe prowadzą do pierwszego wystąpienia w tekście, co jest wyszukiwaniem, a nie dowodem. Cytatu, którego kontrola nie odnalazła, podgląd nie zaznacza. Podsumowanie nie ma odnośników do źródeł.
- **Wynik z historii nie ma podglądu dokumentu.** Historia nie przechowuje pliku PDF, więc taki wynik pokazuje same dane z cytatami.
- **Kontrola pikseli ma granice.** Tekst w kolorze bardzo zbliżonym do tła, ale nie identycznym, jest traktowany jak widoczny, podobnie jak tekst bardzo mały. Tekst przykryty obrazem nie zostanie wykryty przez piksele; wykrywa go porównanie z OCR.
- **Kontrola kwot czyta cyfry, nie słowa.** Kwota zapisana wyłącznie słownie nie zostanie potwierdzona i nie trafi do wyniku.
- **Waluta jest rozpoznawana po kodzie albo typowym symbolu** (PLN, zł, EUR, €, USD, $, £ i inne kody ISO). Przy nietypowym zapisie waluty kwota zostanie oznaczona jako niepotwierdzona.
- **Nazwy miesięcy są rozumiane po polsku i po angielsku.** Data zapisana słownie w innym języku zostaje jako niepotwierdzona.
- **Cytat rozdzielony między dwie strony** nie zostanie odnaleziony, więc wartość będzie oznaczona jako niepotwierdzona.
- **Lista kwot ma limit 35 pozycji, lista dat 30.** W dokumencie z większą liczbą wartości model wybiera ważniejsze.
- **Powtórzenia.** Ta sama kwota z akapitu i z tabeli może pojawić się na liście dwa razy. Rozbieżność wypisana przez model dwa razy jest pokazywana raz, gdy cytaty obu wersji leżą w tych samych miejscach, wskazują tę samą różniącą się liczbę albo datę i żadna wersja nie ma własnej pary różnych wartości. Dwie różne rozbieżności z tych samych zdań (np. cena i termin) zostają obie. W razie wątpliwości program pokazuje obie pozycje, więc powtórzenie opisane innymi częściami zdań albo spór o same słowa może pokazać się dwukrotnie. Dwie różnice podane dokładnie tymi samymi cytatami są traktowane jako jedna.
- **Okres trwania liczony jak termin.** Zapis typu „trwa 4 tygodnie od…” program liczy tak samo jak termin od zdarzenia. Gdy dokument podaje obok ostatni dzień roboczy takiego okresu, wyjdzie różnica kilku dni, pokazana jako „do sprawdzenia” razem z przyjętym sposobem liczenia. Zdarzyło się to w jednym z 8 lokalnych przebiegów umowy.
- **Limity żądań są trzymane w pamięci jednego procesu.** Zerują się po restarcie serwera.
- **Brak strumieniowania odpowiedzi.** Użytkownik widzi etapy pracy, a wynik pojawia się w całości.
- **Historia w `localStorage`** nie jest szyfrowana i jest dostępna dla każdego, kto korzysta z tej samej przeglądarki.
- **PDF z hasłem** nie jest obsługiwany. Limity: 10 MB, 300 stron, 600 tys. znaków, co najmniej 10 słów treści.
- **Rzadko odpowiedź modelu jest ucięta.** W jednym lokalnym przebiegu na kilkadziesiąt lista dat wróciła pusta. Wynik pokazuje wtedy ostrzeżenie z przyciskiem ponowienia; automatycznego ponowienia nie ma, żeby nie przekroczyć limitu czasu.
- **Testy jednostkowe** (355) obejmują schematy, scalanie, kontrolę pikseli, statusy odczytu stron po stronie serwera i przeglądarki, czytanie odpowiedzi wielostronicowej (odwrotna kolejność, braki, powtórzenia, błędy, niespójna liczba stron), składanie obrazów w PDF, paczki i ponawianie braków, trzy ścieżki analizy, kontrolę wartości, rozbieżności i zwykłych powiązań, położenie cytatów na stronie, podział rozbieżności według pewności, zakres kontroli, przeliczanie terminów, walidację pliku i limity. Komponenty React i pełne przebiegi były sprawdzane automatem poza repozytorium.
- Interfejs jest tylko po polsku.
