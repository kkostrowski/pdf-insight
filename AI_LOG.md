# Jak pracowałem z AI

## Podział pracy

Pracę zacząłem w VS Code. Z **Codexem** ustalałem architekturę i porównywałem możliwe rozwiązania. **Claude Code** odpowiadał za ich wdrożenie w aplikacji, testy i konfigurację GitHub Actions. Sam wybierałem, które pomysły rozwijamy, sprawdzałem aplikację w przeglądarce i przekazywałem uwagi obu narzędziom.

Przekazywałem Codexowi propozycje Claude’a do niezależnej oceny, a Claude’owi uwagi z audytów Codexa. Kiedy mieliśmy różne pomysły, prosiłem o prototyp albo test na tym samym dokumencie. Tak samo pracowaliśmy nad błędami. Przykładowo Codex znalazł przypadek, w którym aplikacja potwierdzała błędną kwotę, i przygotował poprawkę z testami. Claude sprawdził ją w kodzie aplikacji, włączył do projektu i przetestował na zapisanych odpowiedziach modelu.

## Co zaproponowałem i dlaczego

**Hybrydowy odczyt każdej strony.** W rozmowie z Codexem zgodziliśmy się, że OCR będzie kluczowy. Zaproponowałem, żeby każdą stronę czytać dwoma niezależnymi narzędziami, także wtedy, gdy PDF zawiera tekst. PDF.js odczytuje słowa i ich położenie z pliku, a DeepSeek OCR odtwarza układ i treść z obrazu. Dzięki temu możemy np. zachować kolejność kolumn widoczną na stronie i sprawdzić zapis liczb w warstwie tekstowej. Na skanie bez tekstu pozostaje odczyt z obrazu.

Gdy odkryłem limit 20 stron OCR, poprosiłem o objęcie odczytem całego dokumentu i równoległe wysyłanie paczek. Dziś pierwsze paczki po maksymalnie 15 stron trafiają do OCR, gdy przeglądarka jeszcze rysuje kolejne strony. To skraca oczekiwanie. W jednej z lokalnych prób na 12-stronicowej umowie OCR zajął 5,2 s, a cały proces 28,6 s.

Kod w przeglądarce porównuje oba odczyty i układa z nich jeden tekst. Dopiero wtedy model analizuje znaczenie zapisów. Zależało mi, żeby potrafił zestawić np. zapis ze strony 1 z aneksem na stronie 50. Do 200 tys. znaków kontrola spójności obejmuje cały dostępny tekst, a niezależne pytania do modelu wysyłamy równolegle. Powyżej tego progu aplikacja analizuje fragmenty i sygnalizuje częściową kontrolę.

**Tryb analizy dokumentu.** Chciałem móc najechać na kwotę lub datę i od razu zobaczyć ją w oryginale. Zaproponowałem wynik po lewej, PDF po prawej oraz pokazanie obok wyniku wszystkich fragmentów, które sobie przeczą. Jeśli umowa podaje dwa różne terminy, chcę zobaczyć oba wraz z kontekstem. Z kolei zmiana stawki od konkretnego dnia może być zwykłym warunkiem umowy. Dlatego poprosiłem o oddzielenie powiązanych zapisów od rozbieżności.

Do sprawdzenia pomysłów wykorzystałem prototypy widoku i testy metod odczytu przygotowane przez Codexa. Claude Code i Codex korzystali z Playwright do testów interfejsu i pomogli mi przygotować dokumentację.

**Wybór modeli.** Pierwszy plan rekomendował Claude Haiku lub Gemini Flash i zakładał, że przy DeepSeek potrzebowalibyśmy dodatkowego narzędzia do skanów. Zaproponowałem sprawdzenie DeepSeek. Okazało się, że możemy osobno wywołać usługę OCR i szybki model Flash z opcjonalnym trybem rozumowania. Zleciłem porównanie tego rozwiązania z Gemini na tej samej umowie. Po próbach zdecydowałem się pozostać przy DeepSeek, zachowując możliwość niezależnej wymiany obu usług.

## Pięć poleceń, które wpłynęły na projekt

To fragmenty moich rozmów z Codexem i Claude Code. Poprawiłem literówki i interpunkcję. Znak […] oznacza skrót.

### 1. Czy da się połączyć dwa odczyty? (Codex)

> A czy ma sens taki program, który robi jednocześnie OCR i skan tekstu i w jakiś sposób je kompiluje – składa jakby w jeden dokument? […] Np. OCR spisuje układ i go rozumie, ale treść słów w tym układzie jest sprawdzana przez analizę tekstu.

PDF.js dostarcza tekst i współrzędne, a OCR odczytuje bloki widoczne na obrazie. Różnice między odczytami są sygnalizowane osobno od sprzeczności w treści dokumentu.

### 2. Jak zostawić możliwość zmiany modelu (Claude Code)

> […] Zadbaj jednak o niezależność dostawcy OCR i modelu analitycznego. Oba powinny mieć własne, wymienne adaptery i wspólny wewnętrzny format danych niezależny od dostawcy. […] Na razie nie implementuj dodatkowych dostawców, tylko zachowaj możliwość łatwej wymiany. Nie komplikuj architektury.

W [katalogu dostawców](server/src/providers/) są oddzielne interfejsy odczytu obrazu i analizy tekstu. Obecna implementacja obu korzysta z DeepSeek.

### 3. Jak weryfikować uwagi z audytu (Claude Code)

> Codex zakończył niezależny audyt gotowej aplikacji. […] Najpierw oceń jego uwagi samodzielnie i zweryfikuj je w aktualnym kodzie. Następnie popraw potwierdzone problemy. Zależy mi również na dodaniu wykrywania rozbieżności merytorycznych dokumentu, zgodnie z opisem w audycie. Zachowaj obecną architekturę i DeepSeek. Wykorzystaj najlepsze elementy obu implementacji, ale nie kopiuj bezmyślnie kodu Codex. Pilnuj limitu 30 sekund, prostoty kodu i zgodności z briefem. […]

Do tego testu Codex przygotował próbną umowę z powiązanymi danymi na odległych stronach. Sprawdzenie każdego fragmentu oddzielnie pomijało wszystkie cztery przygotowane sprzeczności. W pomiarach prototypu po podaniu całego tekstu do kontroli spójności model znalazł cztery. Ekstrakcja liczb pozostała w mniejszych częściach. Kolejne próby pokazały, że model potrafi pominąć parę również przy pełnym kontekście.

### 4. Jak połączyć wynik z dokumentem (Codex)

> Po lewej miał być tekst, a po prawej PDF. […] Chcę po prostu interaktywnie pokazywać wszystko, co jest w tekście, na dokumencie. Więc jak najadę w tekstowym oknie na jakąś wartość, np. kwoty, to powinno się przewijać do niej w widoku PDF i ją podświetlać, to powinno być sprzęgnięte.

Po obejrzeniu prototypu doprecyzowałem, że przejście do źródła ma działać również dla zwykłych danych. Gdy nie da się wiarygodnie wskazać cytatu, aplikacja może pokazać samą stronę.

### 5. Co zmienić po pomiarach (Claude Code)

> Codex zakończył audyt […] i przeprowadził 15 rzeczywistych płatnych analiz. […] Znalazł krytyczny błąd weryfikacji kwot i przygotował gotową poprawkę […]. Przejrzyj ją i zintegruj. […] Zwiększ próg globalnej analizy do 200 000 znaków zgodnie z pomiarami Codexa. Popraw kompletność ekstrakcji kwot netto, VAT i brutto oraz sygnalizowanie niepełnych porównań. […] Po integracji wykonaj rzeczywiste testy lokalne. Masz moją zgodę na płatne próby na dokumentach testowych. Jeszcze nie publikuj.

Po zmianie polecenia o kwotach powtórzyliśmy na tym samym tekście po 20 prób dla starej i nowej wersji. W pierwszej serii model pominął jedną z kwot VAT dziewięć razy, drugą dwa razy. W drugiej serii zwrócił obie w każdej próbie. To wynik dla jednego dokumentu i jednego pytania do modelu.

## Gdzie AI się myliło i jak to sprawdziłem

| Problem                                                                                                                                                                                    | Poprawka i sposób kontroli                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OCR zwracał HTTP 200 bez treści, a aplikacja oznaczała stronę jako porównaną.                                                                                                              | Testy objęły pustą, uciętą i błędną odpowiedź. Kod sprawdza też, czy na stronie faktycznie są widoczne elementy.                                                                                                                                                                                                                                                                                                                                                                          |
| Model pominął „mld” i podał kwotę miliard razy mniejszą. Pierwszy walidator uznał ją za poprawną.                                                                                          | Program sprawdza pełną liczbę, mnożnik i walutę w miejscu cytatu. W kolejnej kontroli doszły testy wielokrotnych separatorów oraz zapisu, którego nie da się jednoznacznie odczytać.                                                                                                                                                                                                                                                                                                      |
| Model dopisywał dzień do miesiąca lub podawał sprzeczne terminy jako zgodne.                                                                                                               | Sprawdzamy daty względem cytatu. Jeżeli dokument podaje regułę, początek i konkretną datę, różnicę wylicza kod i pokazuje założenia.                                                                                                                                                                                                                                                                                                                                                      |
| Usuwanie powtórzeń ukrywało drugi problem z tych samych zdań.                                                                                                                              | Test z ceną i terminem sprawdza obie kolejności. Uruchomiliśmy też ponownie walidację na zapisanych odpowiedziach, żeby wykryć powrót podwójnego liczenia.                                                                                                                                                                                                                                                                                                                                |
| Dwa lokalne przebiegi długiego raportu trwały ponad 30 sekund.                                                                                                                             | Pomiary poszczególnych pytań wskazały etap opisu. Po wyłączeniu dodatkowego namysłu przy opisie długich dokumentów cztery kolejne próby tego raportu trwały około 21–23 s.                                                                                                                                                                                                                                                                                                                |
| Model opisał wyliczony już termin po raz drugi, ale zacytował inną datę (wystawienia zamiast płatności) albo inne zdanie o płatnościach. Licznik pokazał dwie rozbieżności zamiast jednej. | Pozycja, której opis mówi o dacie nieobecnej w jej cytatach, nie jest liczona. W zakresie kontroli widać ją jako parę bez właściwego cytatu. Drugi wariant wyszedł w rzeczywistej próbie tuż po pierwszej poprawce. Testy regresji i odtworzenie 26 zapisanych odpowiedzi modelu: zmieniły się tylko te dwa przypadki.                                                                                                                                                                    |
| Lokalny indeks czytał kwotę złamaną między wierszami jako samą końcówkę, czyli trzy ostatnie cyfry.                                                                                        | Test z kwotą rozbitą po grupie tysięcy i tuż przed walutą pilnuje, żeby program składał ją w całość.                                                                                                                                                                                                                                                                                                                                                                                      |
| Po publikacji dwie z trzech prób umowy na publicznym demo trwały ponad 30 sekund (35,4 i 30,7 s). Najdłużej trwało wspólne pytanie o kwoty i daty.                                         | Codex przygotował wariant z dwoma równoległymi pytaniami i porównał go lokalnie. Claude Code włączył go próbnie na serwerze z możliwością powrotu i przeplatał próby obu wariantów: pięć prób nowego trwało 18–26 s, a kontrolna próba starego 32,9 s. Kwoty i daty z listy kontrolnej wypadły nie gorzej, ale w dwóch próbach było mniej dat harmonogramu, a kontrola rozbieżności częściej nie mieściła się w swoim limicie 15 s. Wybrałem krótszy czas i opisałem oba koszty w README. |

## Lokalny indeks wystąpień i jego granice

Ostatnią zmianą był indeks wystąpień: nazwy osób i firm z wyniku modelu, numery NIP, KRS i REGON, część polskich adresów oraz dodatkowe zapisy kwot. Powstaje w przeglądarce ze scalonego tekstu, bez nowego pytania do modelu. Codex przygotował go jako poprawkę z testami. Claude Code przejrzał ją, zamienił dane w testach na wymyślone i włączył do aplikacji.

Indeks ma wyraźne granice. Nie sprawdza numerów w rejestrach i nie potwierdza tożsamości osoby. Inicjał i odmieniona forma nazwiska są oznaczone jako niepewne. Obejmuje wybrane zapisy i waluty, a nie każdą liczbę w PDF. Dodatkowe kwoty mogą być powtórzeniami tej samej płatności, więc nie wolno ich sumować. Przy bardzo wielu nazwach lub wystąpieniach indeks jest częściowy i wynik to sygnalizuje.

Weryfikacja schematu chroni kształt danych. Potwierdzenie wartości wymaga dodatkowo dopasowania źródła. Nawet poprawny cytat nie rozstrzyga, czy dwie kwoty dotyczą tego samego zobowiązania. Dlatego do wyniku dołączam źródła, oznaczenia niepewności i zakres wykonanej kontroli.

[Opis działania i ograniczenia](README.md)
