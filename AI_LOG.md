# AI_LOG

Jak powstawał PDF Insight: jakich narzędzi AI użyłem, jakie polecenia były kluczowe, gdzie AI się myliło i jak to zostało wykryte.

## Narzędzia

| Narzędzie                                                | Do czego                                                                                                                                                                                                    |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude w przeglądarce                                    | Pierwsze czytanie briefu i lista ryzyk.                                                                                                                                                                     |
| Claude Code w VS Code (modele Opus 5.5, potem Fable 5.2) | Plan, kod, testy, konfiguracja CI, wdrożenie backendu na serwerze, testy na działającym demo.                                                                                                               |
| GPT Astra 6.3                                            | Niezależny audyt planu, zanim powstał kod.                                                                                                                                                                  |
| Codex (OpenAI)                                           | Trzy niezależne audyty gotowej aplikacji (kod, publiczne demo, własne dokumenty testowe), testy porównawcze dwóch modeli, prototypy interfejsu i test odtwarzający błąd w obsłudze pustej odpowiedzi OCR.   |
| DeepSeek API (`deepseek-flash` i usługa OCR)             | AI wewnątrz aplikacji: odczyt obrazu stron i analiza tekstu.                                                                                                                                                |
| Playwright                                               | Automatyczne przebiegi w prawdziwej przeglądarce: lokalnie, na publicznym demo, a przy pracy nad interfejsem na odpowiedziach serwera zapisanych z wcześniejszych przebiegów (bez nowych płatnych wywołań). |

Podział pracy: kod pisał Claude Code. Ja wybierałem kierunek i podejmowałem decyzje: własny serwer zamiast usługi chmurowej, DeepSeek jako dostawca i pozostanie przy nim po testach porównawczych, wymienni dostawcy, wykrywanie rozbieżności w treści, brak ręcznego „odhaczania” rozbieżności, wygląd aplikacji (wybrałem jeden z czterech prototypów) i wymaganie, żeby docelowo każda strona była czytana na dwa sposoby. Zlecałem sprawdzenia i niezależne audyty innym modelom, a kod czytałem z polskimi komentarzami, o które poprosiłem przy każdej funkcji. Mój wkład merytoryczny to między innymi podwójny odczyt strony (polecenie 2).

## Kluczowe polecenia

Pięć poleceń, które najbardziej zmieniły kształt aplikacji. Cytaty z rozmowy z Claude Code; poprawiłem tylko literówki, „[…]” oznacza pominięty fragment.

**1. Start: najpierw ryzyka i plan, nie kod.**

> Mam do zrobienia zadanie na rekrutację. Przesyłam ci jeszcze treść maila i to, jakie pułapki znalazł Claude w przeglądarce. Przeanalizuj to wszystko, zobacz, jakie ty znajdziesz pułapki, i powiedz, jak byś zrobił to zadanie. Jakiś plan przedstaw.

Efekt: lista wymagań z briefu zestawiona z radami pierwszego modelu. Wyszły z tego dwie sprzeczności z briefem (pierwsza pozycja listy błędów niżej). Plan na piśmie dałem potem do audytu innemu modelowi, zanim powstał kod.

**2. Decyzja o podwójnym odczycie strony.**

> Jeśli chodzi o OCR, to zróbmy najpierw tę bogatszą wersję, bo ona ma dużo bardziej istotne zalety, nie tylko znajdowanie prompt injections, np. to, że podział na kolumny tekstu będzie miał sens, albo rozczłonkowane słowa.

Efekt: zamiast prostego „OCR tylko dla skanów” aplikacja łączy tekst z PDF z układem strony z OCR. To dało odsiewanie treści niewidocznej jako skutek uboczny ogólnej zasady, a nie osobnej reguły.

**3. Wymienni dostawcy bez rozbudowy.**

> Zadbaj o niezależność dostawcy OCR i modelu analitycznego. Oba powinny mieć własne, wymienne adaptery i wspólny wewnętrzny format danych niezależny od dostawcy. Na razie nie implementuj dodatkowych dostawców, tylko zachowaj możliwość łatwej wymiany. Nie komplikuj architektury.

Efekt: folder `server/src/providers/` z dwoma interfejsami. Przy okazji wyszło, że surowy format odpowiedzi OCR docierał aż do przeglądarki; teraz zna go jeden plik.

**4. Audyt gotowej aplikacji i poprawki.**

> Codex zakończył niezależny audyt gotowej aplikacji. […] Najpierw oceń jego uwagi samodzielnie i zweryfikuj je w aktualnym kodzie. Następnie popraw potwierdzone problemy. Zależy mi również na dodaniu wykrywania rozbieżności merytorycznych dokumentu, zgodnie z opisem w audycie. Zachowaj obecną architekturę i DeepSeek. Wykorzystaj najlepsze elementy obu implementacji, ale nie kopiuj bezmyślnie kodu Codex. Pilnuj limitu 30 sekund, prostoty kodu i zgodności z briefem.

Efekt: każda uwaga audytu została najpierw odtworzona na aktualnym kodzie (skryptem albo testem), a dopiero potem poprawiona. Z implementacji Codex wziąłem pomysł, nie kod: sprawdzanie na pikselach narysowanej strony, czy tekst w ogóle widać.

**5. Drugi audyt: poprawność przed nowymi funkcjami.**

> Codex zakończył niezależny audyt najnowszej wersji oraz nowe testy porównawcze DeepSeek i Gemini. […] Zrealizuj opisane tam poprawki według priorytetów. Obejrzyj również prototypy […]. Na razie zostawiamy DeepSeeka. Priorytetem jest poprawność danych, ich wzajemnych powiązań i wykrywania rozbieżności.

Efekt: najpierw błędy kontroli wartości i przeliczanie terminów w kodzie, potem jawność pominięć i powiązania między pozycjami. Podgląd dokumentu z zaznaczeniami świadomie wtedy nie powstał. Powstał w ostatniej rundzie, na osobnej gałęzi obok działającej wersji, i dopiero po naprawie błędu w obsłudze odpowiedzi OCR, który w tym samym czasie znalazł Codex.

## Gdzie AI się myliło i jak to naprawiono

**1. Rady sprzeczne z briefem.** Pierwszy model zaproponował, żeby użytkownik wpisywał własny klucz API w przeglądarce, oraz publikację przez „Deploy from a branch”. Brief wymaga klucza poza frontendem i wdrożenia przez GitHub Actions. Wykryte przez zestawienie rad z briefem punkt po punkcie. Wniosek: brief czytam sam, a rady AI sprawdzam ze źródłem.

**2. „DeepSeek nie czyta obrazów.”** Tak stało w planie przygotowanym przez Claude Code. Audyt Astry to zakwestionował, a dokumentacja i próbne wywołania potwierdziły, że plan się mylił: jest osobna usługa OCR. Plan został zmieniony.

**3. Scalanie rozbijało polskie słowa.** Pierwsza wersja układała kawałki tekstu z PDF według położenia i łączyła je spacjami. pdf.js oddaje polskie litery jako osobne kawałki, więc wychodziło „Za łą cznik” (zgodność z oryginałem 52–74%). Poprawka: w obrębie bloku zostaje kolejność i odstępy z PDF, a OCR decyduje tylko o kolejności bloków.

**4. Kontrola wartości była poprawiana trzy razy.** Pierwszy pomysł: „kwota jest poprawna, jeśli występuje gdziekolwiek w dokumencie”. Taka kontrola potwierdziłaby też wartość z treści niewidocznej. Druga wersja sprawdzała stronę, ale pierwszy audyt Codex pokazał, że przepuszcza błędną walutę, znajduje „6320” w zapisie „163 200” i nie wymaga cytatu na wskazanej stronie. Trzecia wersja czytała wartość z cytatu; drugi audyt pokazał, że potwierdzenie liczby udawało potwierdzenie faktu: data potwierdzona przy opisie innej kwoty z tego samego zdania, kwota z walutą sąsiedniej liczby, dwa cytaty z jednego zdania jako dwa źródła sprzeczności. Każdy przypadek odtworzyłem skryptem audytora przed poprawką. Dziś dopasowanie cytatu zwraca stronę i zakres znaków, waluta musi stać przy liczbie, a wynik rozróżnia „wartość potwierdzona” i „opis do sprawdzenia”.

**5. Model liczył i przepisywał z błędem.** Mimo zakazu w prompcie model podawał wartości, których w dokumencie nie ma: wyliczony podatek, termin „14 dni od zawarcia” zamieniony na datę, zły rok (błędna wartość w 5 z 5 prób). Poprawka w dwóch miejscach: model najpierw przepisuje dosłowny cytat i dopiero z niego wyprowadza wartość (0 błędów w 5 próbach), a kod pomija wartości, których nie ma w treści.

**6. Czas analizy.** Jedno pytanie do modelu trwało 25–32 s. Poprawka: osobne pytania równolegle (6–12 s). Później dokument 60-stronicowy mieścił się w limicie lokalnie, a na demo jeden przebieg trwał 32,1 s. Rozbicie czasu pokazało, że winny był opis każdego fragmentu „z namysłem”; po zmianie siedem przebiegów trwało 21,5–27,6 s. Wniosek: czas mierzę na demo, nie lokalnie.

**7. Pusta odpowiedź OCR była poprawiana dwa razy, za drugim razem po cudzym teście.** Usługa OCR w około 6% wywołań zwracała pustą stronę z kodem sukcesu (sonda, 108 wywołań). Pierwsza poprawka Claude Code traktowała pustą odpowiedź jak błąd i ponawiała. W ostatniej rundzie Codex pokazał testem, że to nie wystarcza: gdy wszystkie trzy próby zwróciły błąd w treści odpowiedzi albo odpowiedź uciętą, serwer oddawał „sukces z pustą listą”, a strona bez warstwy tekstowej dostawała status „porównana z obrazem”. Cztery różne sytuacje (awaria, ucięta odpowiedź, pusty wynik, naprawdę pusta strona) zlewały się w jedną. Po poprawce każda ma własny status od adaptera aż po plik JSON, a stronę uznaję za pustą tylko wtedy, gdy plik nie ma tam tekstu, OCR nic nie widzi i na narysowanej stronie nie ma pikseli innych niż tło.

**8. Testy pisane przez AI też się myliły.** Dokument testowy z „białym tekstem” miał tekst jasnoszary, więc test fałszywie zgłosił przepuszczenie ukrytej treści. Jeden test oczekiwał, że cytat ze słowem „brutto” zostanie przyjęty, choć dokument mówi „netto”, i przez to utrwalał błąd. Dwa testy scalania oczekiwały zachowania opisanego w punkcie 7. Poprawka granicy wyrazu zepsuła cytaty kończące się przy odnośniku przypisu, co wyszło dopiero w powtórce zapisanych wyników. Wniosek: przechodzący test niczego nie dowodzi, dopóki nie sprawdzę, czego on oczekuje.

**9. Zmiany promptu trzeba mierzyć na serii.** Limit 20 dat ucinał ważną datę. Dopisanie do polecenia kolejności ważności sprawiło, że model przestał przestrzegać limitu (43–56 kwot zamiast 30); zmiana została wycofana i zastąpiona jednym zdaniem, po którym 24 z 24 prób zawierały kluczowe kwoty. Innej zmiany, która zmniejszała liczbę par bez cytatu, nie wdrożyłem, bo w 16 próbach nie poprawiła wyniku końcowego.

**10. Ukryty tekst przechodził, gdy OCR zawiódł.** Odsiewanie treści niewidocznej zależało wyłącznie od OCR. Poprawka: kontrola pikseli narysowanej strony, która działa bez OCR, i sprawdzanie wierszy także wewnątrz bloku.

**11. Rozbieżności: dwa pierwsze podejścia nie nadawały się do użytku.** Pytanie z namysłem modelu trwało 14–37 s, bez namysłu zgłaszało fałszywe sprzeczności. Trzecie podejście: model wypisuje pary fragmentów i przy każdej najpierw zapisuje krótkie sprawdzenie, a dopiero potem ocenę (ok. 7 s). Osobno wyszło, że jedna zła pozycja unieważniała całą odpowiedź i około 2 analiz na 5 trwało dwa razy dłużej; teraz pojedyncza niepełna pozycja jest pomijana.

**12. Model widział różnicę terminów i oceniał parę jako zgodną.** W testach porównawczych Codex robiły tak oba modele. Poprawka nie polega na ufaniu notatce modelu: osobne pytanie każe mu tylko wskazać regułę, datę początkową i datę podaną wprost, a okres dolicza kod (33 poprawne pary w 33 próbach).

**13. Kolor alarmu nie odróżniał pewności od wagi.** Każda sprzeczność wskazana przez model była pokazywana jak błąd, a zmiana stawki w aneksie liczyła się do rozbieżności. Trzeci audyt słusznie to wytknął. Teraz czerwona jest tylko różnica, którą program sam wyliczył (termin), pomarańczowa jest możliwa niezgodność wskazana przez model, a aneks i przybliżenie to „powiązane zapisy” poza licznikiem. Gdy rozbieżności nie ma albo kontrola się nie odbyła, ekran mówi, co zostało porównane, i nie zapewnia, że dokument jest spójny.

**14. Czas analizy był mierzony za krótko.** Licznik zatrzymywał się przed końcową kontrolą cytatów i walidacją schematem. Teraz biegnie od wybrania pliku do gotowego, sprawdzonego wyniku.

**15. Drobniejsze.** Próg „co najmniej 200 znaków” odrzucał poprawną fakturę z 26 słowami (teraz 10 słów). Opisy kwot w angielskiej fakturze wracały po polsku (model najpierw ustala język). Nowa adnotacja „opis do sprawdzenia” pojawiała się w większości przebiegów, bo model dopisywał prawdziwą datę z innego miejsca dokumentu (po poprawce 7 adnotacji w 75 zapisanych wynikach). Limit ośmiu rozbieżności na ekranie obcinał także plik JSON (plik ma teraz wszystkie).

## Pomiary, na których oparłem wybór modelu

Ten sam 12-stronicowy dokument. „Czas modelu” to sam etap pytań do modelu, bez odczytu PDF i OCR; pełne czasy analizy na demo są w README. „Komplet” oznacza wszystkie pozycje z mojej listy kontrolnej dla tego dokumentu: 9 osób, 10 kwot i 7 dat.

| Wariant                                                       | Czas modelu | Wynik                                                              |
| ------------------------------------------------------------- | ----------- | ------------------------------------------------------------------ |
| `deepseek-flash`, jedno pytanie, bez namysłu                  | 8–12 s      | komplet osób, ale błędna lub wyliczona wartość w 3 z 4 prób        |
| `deepseek-flash`, jedno pytanie, namysł niski                 | 20–32 s     | bez błędnych wartości, ale za wolno                                |
| `deepseek-v4-pro`, jedno pytanie, bez namysłu                 | 18–20 s     | gorzej: zgubiona kwota albo data, produkt wpisany jako organizacja |
| `deepseek-flash`, dwa pytania równolegle z cytatami           | 6–10 s      | pierwsza wdrożona wersja; komplet w 5 z 5 prób na demo             |
| `deepseek-flash`, trzy pytania równolegle (z rozbieżnościami) | 8–12 s      | poprzednia wersja; komplet w 5 z 5 prób na demo                    |
| `deepseek-flash`, cztery pytania równolegle (z terminami)     | 9–12,5 s    | obecna wersja; komplet w 5 z 5 końcowych prób na demo              |

Rozbieżności, to samo pytanie w czterech wariantach:

| Wariant                                            | Czas    | Wynik                                 |
| -------------------------------------------------- | ------- | ------------------------------------- |
| `deepseek-flash` z namysłem                        | 14–37 s | trafne pozycje, ale poza limitem 30 s |
| `deepseek-flash` bez namysłu, prosta lista         | 2–5 s   | dużo fałszywych sprzeczności          |
| `deepseek-v4-pro` bez namysłu, prosta lista        | 7–8 s   | mniej więcej połowa pozycji fałszywa  |
| `deepseek-flash` bez namysłu, pary ze sprawdzeniem | 6–9 s   | wdrożone                              |

Pytanie o terminy (model wskazuje regułę i daty, liczy kod) trwa około 1 s.

Wniosek: mocniejszy model nie był potrzebny. Pomogły zmiana sposobu pytania i kontrola w kodzie. Po testach porównawczych Codex z drugim dostawcą zdecydowałem się zostać przy DeepSeek: błąd, który te testy pokazały (różnica terminów oceniona jako zgodność), popełniały oba modele, więc naprawiłem go w kodzie, a nie zmianą modelu.

## Czego pilnowałem

- Wartości z dokumentu testowego nie ma w prompcie, w logice ani w testach. Testy i przykłady w komentarzach używają zmyślonych danych. Przed zapisaniem zmian przeszukuję repozytorium pod tym kątem; w ostatniej rundzie zamieniłem tak dwa przykłady w komentarzach i kilka wartości w nowych testach.
- Reguła o terminach i podświetlanie źródeł nie znają nazw, stron ani stałych żadnego dokumentu. Podświetlenie korzysta z tego samego dopasowania cytatu, które potwierdza wartości, i nigdy nie łączy miejsc po samej liczbie.
- Porównanie z obrazem obejmuje dziś najwyżej 20 stron dokumentu. Docelowo ma objąć każdą stronę; sposób wysyłania wielu stron naraz jest osobno badany i nie wszedł do tej wersji bez pomiarów. Wynik podaje stan każdej strony i nie ogłasza pełnej kontroli, gdy choć jedna strona nie została porównana.
- Nowy interfejs powstał na osobnej gałęzi. Do sprawdzania go w przeglądarce użyłem zapisanych odpowiedzi serwera, żeby nie płacić za te same wywołania drugi raz.
- Zachowanie sprawdzałem także na własnych dokumentach: oferta w dwóch kolumnach z prawdziwą ceną 1 PLN i drobnym przypisem, raport po angielsku, dokument 60-stronicowy, sam skan, skan ze stopką tekstową, dokument z poleceniem dla AI ukrytym białym tekstem, a po audycie także na dwóch fakturach przygotowanych przez Codex.
- Materiały audytu, dokument testowy i surowe wyniki pomiarów są poza repozytorium.
- Klucz API nie pojawił się w rozmowie z AI, w repozytorium ani w kodzie strony. Na serwer trafił bezpośrednio do pliku z uprawnieniami tylko dla administratora.
- Zmiany na serwerze, na którym działają inne moje aplikacje, ograniczyłem do nowego folderu, nowej usługi i jednego bloku w konfiguracji Nginx, z kopią zapasową i testem konfiguracji przed przeładowaniem.
