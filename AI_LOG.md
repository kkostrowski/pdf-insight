# AI_LOG

Jak powstawał PDF Insight: jakich narzędzi AI użyłem, jakie polecenia były kluczowe, gdzie AI się myliło i jak to zostało wykryte.

## Narzędzia

| Narzędzie                                                | Do czego                                                                                                                                                                                                            |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude w przeglądarce                                    | Pierwsze czytanie briefu i lista ryzyk.                                                                                                                                                                             |
| Claude Code w VS Code (modele Opus 5.5, potem Fable 5.2) | Plan, kod, testy, konfiguracja CI, wdrożenie backendu na serwerze, testy na działającym demo.                                                                                                                       |
| GPT Astra 6.3                                            | Niezależny audyt planu, zanim powstał kod.                                                                                                                                                                          |
| Codex (OpenAI)                                           | Dwa niezależne audyty gotowej aplikacji: kod, publiczne demo, własne dokumenty testowe, porównanie z własną implementacją scalania, a w drugiej rundzie testy porównawcze dwóch modeli i prototypy widoku powiązań. |
| DeepSeek API (`deepseek-flash` i usługa OCR)             | AI wewnątrz aplikacji: odczyt obrazu stron i analiza tekstu.                                                                                                                                                        |
| Playwright                                               | Automatyczne przebiegi w prawdziwej przeglądarce, lokalnie i na publicznym demo.                                                                                                                                    |

Podział pracy: kod pisał Claude Code. Ja wybierałem kierunek, podejmowałem decyzje (własny serwer zamiast usługi chmurowej, DeepSeek jako dostawca i pozostanie przy nim po testach porównawczych, wymienni dostawcy, wykrywanie rozbieżności w treści, brak ręcznego „odhaczania” rozbieżności), zlecałem sprawdzenia i trzy niezależne audyty oraz czytałem kod z komentarzami, o które poprosiłem przy każdej funkcji. Mój wkład merytoryczny to między innymi podwójny odczyt strony: zdecydowałem, żeby każdą stronę czytać na dwa sposoby i łączyć wyniki, zamiast używać OCR tylko do skanów (polecenie 3).

## Kluczowe polecenia

Cytaty z rozmowy z Claude Code. Poprawiłem tylko literówki; „[…]” oznacza pominięty fragment.

**1. Start: najpierw ryzyka i plan, nie kod.**

> Mam do zrobienia zadanie na rekrutację. Przesyłam ci jeszcze treść maila i to, jakie pułapki znalazł Claude w przeglądarce. Przeanalizuj to wszystko, zobacz, jakie ty znajdziesz pułapki, i powiedz, jak byś zrobił to zadanie. Jakiś plan przedstaw.

Efekt: lista wymagań z briefu zestawiona z radami pierwszego modelu. Wyszły z tego dwie sprzeczności z briefem (opis niżej).

**2. Plan na piśmie i druga opinia.**

> Stwórz na razie dokument .md, w którym opisałbyś cały schemat tworzenia tego programu i wszystkie elementy i punkty po kolei, co zrobić. Cały ten szczegółowy plan sprawdzi jeszcze GPT Astra.

Efekt: plan trafił do audytu innego modelu. Audyt wykrył błąd merytoryczny w planie i dodał zasady, które przyjąłem: żadnych reguł pisanych pod jeden dokument, osobne dokumenty testowe, kontrola wartości na stronie wskazanej przez model, ostrzeżenie bez cytowania ukrytej treści.

**3. Decyzja o podwójnym odczycie strony.**

> Jeśli chodzi o OCR, to zróbmy najpierw tę bogatszą wersję, bo ona ma dużo bardziej istotne zalety, nie tylko znajdowanie prompt injections, np. to, że podział na kolumny tekstu będzie miał sens, albo rozczłonkowane słowa.

Efekt: zamiast prostego „OCR tylko dla skanów” aplikacja łączy tekst z PDF z układem strony z OCR. To dało odsiewanie treści niewidocznej jako skutek uboczny ogólnej zasady, a nie osobnej reguły.

**4. Ocena dostawcy i zrozumiały kod.**

> Jak będziesz robił, to przeanalizuj, czy ten DeepSeek dobrze to robi wszystko, czy nie będzie potrzebny lepszy model OCR albo myślący. Przy pisaniu kodu przy każdej funkcji tłumacz mi po polsku, co każda funkcja oznacza, nawet skrótowo, żebym wiedział potem, co linijki oznaczają.

Efekt: pomiary zamiast założeń (tabela niżej) i polski komentarz przy każdej funkcji.

**5. Wymienni dostawcy bez rozbudowy.**

> Zadbaj o niezależność dostawcy OCR i modelu analitycznego. Oba powinny mieć własne, wymienne adaptery i wspólny wewnętrzny format danych niezależny od dostawcy. Na razie nie implementuj dodatkowych dostawców, tylko zachowaj możliwość łatwej wymiany. Nie komplikuj architektury.

Efekt: folder `server/src/providers/` z dwoma interfejsami. Przy okazji wyszło, że surowy format odpowiedzi OCR docierał aż do przeglądarki; teraz zna go jeden plik.

**6. Audyt gotowej aplikacji i poprawki.**

> Codex zakończył niezależny audyt gotowej aplikacji. […] Najpierw oceń jego uwagi samodzielnie i zweryfikuj je w aktualnym kodzie. Następnie popraw potwierdzone problemy. Zależy mi również na dodaniu wykrywania rozbieżności merytorycznych dokumentu, zgodnie z opisem w audycie. Zachowaj obecną architekturę i DeepSeek. Wykorzystaj najlepsze elementy obu implementacji, ale nie kopiuj bezmyślnie kodu Codex. Pilnuj limitu 30 sekund, prostoty kodu i zgodności z briefem.

Efekt: każda uwaga audytu została najpierw odtworzona na aktualnym kodzie (skryptem albo testem), a dopiero potem poprawiona. Poprawki opisują punkty 11–17 niżej. Z implementacji Codex wziąłem pomysł, nie kod: sprawdzanie na pikselach narysowanej strony, czy tekst w ogóle widać.

**7. Drugi audyt: poprawność przed nowymi funkcjami.**

> Codex zakończył niezależny audyt najnowszej wersji oraz nowe testy porównawcze DeepSeek i Gemini. […] Zrealizuj opisane tam poprawki według priorytetów. Obejrzyj również prototypy […]. Na razie zostawiamy DeepSeeka. Priorytetem jest poprawność danych, ich wzajemnych powiązań i wykrywania rozbieżności.

Efekt: najpierw trzy błędy kontroli wartości i przeliczanie terminów w kodzie, potem jawność pominięć i powiązania między pozycjami (punkty 18–25 niżej). Widok strony z zaznaczeniami, pokazany w prototypach, świadomie nie powstał: audyt stawiał go na końcu i zastrzegał, żeby nie rozszerzać zakresu kosztem poprawności.

## Gdzie AI się myliło i jak to naprawiono

**1. Rady sprzeczne z briefem.** Pierwszy model zaproponował, żeby użytkownik wpisywał własny klucz API w przeglądarce, oraz publikację przez „Deploy from a branch”. Brief wymaga klucza poza frontendem i wdrożenia przez GitHub Actions. Wykryte przez zestawienie rad z briefem punkt po punkcie. Wniosek: brief czytam sam, a rady AI sprawdzam ze źródłem.

**2. „DeepSeek nie czyta obrazów.”** Tak stało w planie przygotowanym przez Claude Code. Audyt Astry to zakwestionował. Sprawdzenie w dokumentacji i próbne wywołania potwierdziły, że plan się mylił: jest osobna usługa OCR i model z obsługą obrazu. Plan został zmieniony.

**3. Scalanie rozbijało polskie słowa.** Pierwsza wersja układała kawałki tekstu z PDF według położenia i łączyła je spacjami. pdf.js oddaje polskie litery jako osobne kawałki, więc wychodziło „Za łą cznik”. Zgodność z oryginałem: 52–74%. Poprawka: w obrębie bloku zostaje kolejność i odstępy z PDF, a OCR decyduje tylko o kolejności bloków. Po poprawce tekst scalony był identyczny z tekstem PDF na dokumencie testowym i na moich dokumentach.

**4. Naiwna kontrola wartości.** Pierwszy pomysł brzmiał: „kwota jest poprawna, jeśli występuje gdziekolwiek w dokumencie”. Taka kontrola potwierdziłaby również wartość wziętą z treści niewidocznej na stronie. Poprawka: treść niewidoczna jest usuwana przed analizą, a wartość musi być na stronie, którą wskazał model.

**5. Model liczył i przepisywał z błędem.** Mimo zakazu w prompcie model bez namysłu podawał wartości, których w dokumencie nie ma: wyliczony podatek, termin „14 dni od zawarcia” zamieniony na datę, zły rok. W pomiarze: błędna wartość w 5 z 5 prób. Poprawka w dwóch miejscach: model musi najpierw przepisać dosłowny cytat, a dopiero z niego wyprowadzić wartość (0 błędów w 5 próbach), a kod pomija wartości, których nie ma w treści dokumentu.

**6. Jedno pytanie do modelu było za wolne.** 25–32 s, z czego około 70% tokenów to namysł nad listą liczb. Poprawka: dwa pytania równolegle. Czas modelu spadł do 6–10 s.

**7. Usługa OCR zwracała puste strony z kodem sukcesu.** Kod początkowo ufał odpowiedzi „200 OK”. Sonda (108 wywołań) pokazała około 6% pustych odpowiedzi, także przy małym obciążeniu. Poprawka: pusta odpowiedź jest traktowana jak błąd, do trzech prób; strona nieodczytana trafia do ostrzeżenia.

**8. Fałszywy alarm przy przypisach.** Kontrola cyfr zgłaszała różnicę między tekstem a obrazem, bo OCR zapisał odnośnik przypisu jako „¹”. Poprawka: normalizacja znaków przed porównaniem i test jednostkowy na ten przypadek.

**9. Limit dat ucinał ważną datę.** Model miał podać najwyżej 20 dat. W dokumencie z harmonogramem limit wypełniły daty etapów, a wypadła data zmiany warunków. Poprawka: wyższy limit i jawna kolejność ważności w prompcie.

**10. Błędny test, nie błędny kod.** Dokument testowy z „białym tekstem” wygenerowany przez AI okazał się mieć tekst jasnoszary (przeglądarka przy druku do PDF zmienia kolory). Test zgłosił, że aplikacja przepuściła ukrytą treść. Po obejrzeniu obrazu strony okazało się, że tekst był widoczny, a aplikacja zachowała się poprawnie. Wniosek: wynik testu napisanego przez AI też trzeba sprawdzić.

**11. Kontrola wartości była zbyt łagodna.** Audyt Codex pokazał, że kwota z błędną walutą dostawała etykietę „potwierdzona”, że liczba 6320 „znajdowała się” w zapisie „163 200”, że data 02.03 była czytana na dwa sposoby i że cytat nie musiał stać na wskazanej stronie. Odtworzyłem to skryptem audytu na starym kodzie. Poprawka: kod szuka cytatu w tekście strony, czyta wartość z cytatu, porównuje całe liczby i sprawdza walutę. Cytat, którego nie ma w dokumencie, nie jest pokazywany.

**12. Ukryty tekst przechodził, gdy OCR zawiódł.** Odsiewanie treści niewidocznej zależało wyłącznie od OCR. Przy awarii usługi albo gdy OCR oddał całą stronę jako jeden blok, ukryty tekst trafiał do modelu. Poprawka: kontrola pikseli narysowanej strony (działa bez OCR) i sprawdzanie wierszy także wewnątrz bloku. Awaria OCR, strona pominięta i strona pusta to teraz trzy różne stany, a wynik proponuje ponowienie.

**13. Krótki, poprawny dokument był odrzucany.** Próg „co najmniej 200 znaków” odrzucał fakturę z 26 słowami. Poprawka: próg 10 słów.

**14. Opisy kwot po polsku w angielskiej fakturze.** Pytanie o liczby nie ustalało języka dokumentu, a część pól aplikacji ma polskie wartości. Poprawka: model najpierw podaje język, a gdy różni się on od języka z pytania o opis, dostaje jedną prośbę o poprawienie opisów. Sprawdzone trzy razy na fakturze angielskiej i na dokumentach polskich.

**15. Rozbieżności: pierwsze dwa podejścia nie nadawały się do użytku.** Pytanie z „namysłem” modelu dawało dobre wyniki, ale trwało 14–37 s. To samo pytanie bez namysłu trwało 2–5 s i zgłaszało fałszywe sprzeczności. Trzecie podejście: model wypisuje pary fragmentów o tej samej sprawie i przy każdej najpierw zapisuje krótkie sprawdzenie (np. policzenie terminu), a dopiero potem ocenę. Czas ok. 7 s, większość par dostaje ocenę „zgodne”. Nadal zdarzają się pozycje nietrafne (README podaje, ile), dlatego widok mówi wprost, że ocena pochodzi od modelu.

**16. Jedna zła pozycja powtarzała całe pytanie.** Na demo około 2 analiz na 5 trwało 16 s zamiast 8 s. Dziennik serwera nie mówił dlaczego, więc dodałem do niego licznik pytań do modelu i prześledziłem wywołania. Przyczyny były trzy: model wpisywał `null` jako kwotę, gdy w cytacie nie było liczby; przy zagnieżdżonych obiektach dopisywał zbędną klamrę (ok. 1 odpowiedź na 10); czasem pomijał jedno pole w parze. Każda z tych rzeczy unieważniała całą odpowiedź. Poprawka: płaskie pola i pomijanie pojedynczej niepełnej pozycji. W 8 kolejnych pełnych próbach nie było żadnego powtórzenia.

**17. Poprawka promptu pogorszyła wynik.** Lista kwot czasem gubiła ważne pozycje, więc do polecenia trafił opis kolejności ważności i limit 30 zamiast 25. Model przestał przestrzegać limitu: oddawał 43–56 kwot, a odpowiedź trwała dłużej. Wyszło to w serii 10 wywołań. Zmiana została wycofana i zastąpiona jednym zdaniem oraz limitem 35; po tym 24 z 24 prób zawierały wszystkie kluczowe kwoty. Wniosek: każdą zmianę promptu trzeba zmierzyć na serii wywołań, nie na jednym.

**18. Potwierdzenie liczby udawało potwierdzenie faktu.** Kontrola napisana przez Claude Code po pierwszym audycie sprawdzała, czy wartość stoi w cytacie. Drugi audyt pokazał trzy przypadki, w których to nie wystarcza: data potwierdzona przy opisie dotyczącym innej kwoty z tego samego zdania, kwota potwierdzona z walutą sąsiedniej liczby i dwa cytaty wycięte z jednego zdania uznane za dwa źródła sprzeczności. Wszystkie trzy odtworzyłem skryptem audytora. Poprawka: dopasowanie cytatu zwraca stronę i zakres znaków, waluta musi stać przy liczbie, opis jest porównywany z częścią zdania, w której stoi wartość, a rozbieżność wymaga dwóch różnych miejsc. Wynik rozróżnia teraz „wartość potwierdzona” i „opis do sprawdzenia”.

**19. Test napisany przez AI utrwalał błąd.** Jeden z testów oczekiwał, że cytat ze słowem „brutto” zostanie przyjęty, choć dokument mówi „netto”, bo kod skracał cytat o ostatnie słowo. Test przechodził, więc błąd wyglądał na zamierzone zachowanie. Poprawka: skrócenie jest dozwolone tylko o inną formę tego samego wyrazu, a test sprawdza teraz, że pominięcie podstawy kwoty, przeczenia albo liczby unieważnia cytat.

**20. Model widział różnicę terminów i oceniał parę jako zgodną.** W testach porównawczych Codex oba modele zapisywały w notatce, że termin wynikający z reguły różni się od daty wydrukowanej, po czym nadawały parze ocenę „zgodne” albo „inna sprawa”. Poprawka nie polega na ufaniu notatce: osobne pytanie każe modelowi tylko wskazać regułę, datę początkową i datę podaną wprost, a okres dolicza kod. W 33 próbach tego pytania para była poprawna za każdym razem; na fakturach, ofercie, raporcie i skanach pytanie nie zwróciło niczego, co przeszłoby kontrolę. Po drodze wyszły dwa mniejsze błędy: ten sam termin zgłoszony dwa razy (usuwam powtórzenia) i wymyślona reguła „18 dni”, której cytat nie zawierał liczby (kontrola ją odrzuca).

**21. Poprawka, która zepsuła coś innego.** Żeby cytat nie mógł zaczynać się w środku słowa, Claude Code dodał wymóg granicy wyrazu. Przestały wtedy pasować cytaty kończące się przy odnośniku przypisu („netto¹”). Wyszło to w powtórce zapisanych wyników przez nowy kod, przed wdrożeniem. Zmiana została wycofana, a przypadek ma test.

**22. Nowa kontrola opisu krzyczała za często.** Pierwsza wersja oznaczała „opis do sprawdzenia” w większości przebiegów, bo model w opisie kwoty z umowy dopisywał datę z aneksu, co jest prawdą, tylko zapisaną w innym miejscu dokumentu. Poprawka: adnotacji nie ma, gdy wartość i wspomniana data stoją razem gdziekolwiek w dokumencie. W powtórce 75 zapisanych wyników zostało 7 adnotacji. Przy okazji: daty z kropkami były czytane jako ułamki („31.03” jako 31,03), a małe kwoty z walutą były pomijane.

**23. Limit ekranu obcinał plik.** Poprzednia wersja pokazywała najwyżej osiem rozbieżności i tyle samo zapisywała w JSON. Limit jest teraz sprawą widoku (z przyciskiem „Pokaż pozostałe”), a plik zawiera wszystkie. Pierwsza wersja karty nad podsumowaniem pokazała z kolei 45 pozycji naraz na dokumencie 60-stronicowym; ma teraz pięć i odnośnik do pełnej listy.

**24. Przekroczony limit czasu wyszedł dopiero na demo.** Lokalnie dokument 60-stronicowy mieścił się w limicie. Na demo drugi przebieg trwał 32,1 s. Rozbicie czasu na pytania pokazało, że nie winne są nowe pytania, tylko opis każdego fragmentu „z namysłem” (7–12 s), po którym szło jeszcze podsumowanie całości. Poprawka: fragmenty bez namysłu, namysł tylko w podsumowaniu. Siedem kolejnych przebiegów na demo: 21,5–27,6 s.

**25. Zmiana promptu, której nie wdrożyłem.** Model w około jednej czwartej par pomijał jeden z dwóch cytatów (71 z 263). Zmiana kolejności pól w poleceniu zmniejszyła to do 12 z 257. Zanim ją wdrożyłem, sprawdziłem wynik końcowy: liczba i trafność rozbieżności potwierdzonych przez kod była taka sama (61 wobec 57 w 16 próbach), bo gubione pary to prawie zawsze pary zgodne. Zostało sprawdzone polecenie, a wynik podaje liczbę par pominiętych z tego powodu. Jedyna zmiana w tym pytaniu to zdanie o języku nazwy rozbieżności (w jednym z jedenastu przebiegów nazwy wróciły po angielsku), zmierzona na 16 wywołaniach.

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

- Wartości z dokumentu testowego nie ma w prompcie, w logice ani w testach. Testy jednostkowe i przykłady w komentarzach używają zmyślonych danych. Przed zapisaniem zmian w repozytorium przeszukuję je pod tym kątem; w tej rundzie znalazłem tak trzy przykłady w komentarzach i je zamieniłem.
- Reguła o terminach nie zna nazw, stron ani stałych żadnego dokumentu: działa na tym, co model wskaże, a kod sprawdzi.
- Zachowanie sprawdzałem także na własnych dokumentach: oferta w dwóch kolumnach z prawdziwą ceną 1 PLN i drobnym przypisem, raport po angielsku, dokument 60-stronicowy, sam skan, skan ze stopką tekstową, dokument z poleceniem dla AI ukrytym białym tekstem, a po audycie także na dwóch fakturach przygotowanych przez Codex.
- Materiały audytu, dokument testowy i surowe wyniki pomiarów są poza repozytorium.
- Klucz API nie pojawił się w rozmowie z AI, w repozytorium ani w kodzie strony. Na serwer trafił bezpośrednio do pliku z uprawnieniami tylko dla administratora.
- Zmiany na serwerze, na którym działają inne moje aplikacje, ograniczyłem do nowego folderu, nowej usługi i jednego bloku w konfiguracji Nginx, z kopią zapasową i testem konfiguracji przed przeładowaniem.
