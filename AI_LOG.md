# AI_LOG

Jak powstawał PDF Insight: jakich narzędzi AI użyłem, jakie polecenia były kluczowe, gdzie AI się myliło i jak to zostało wykryte.

## Narzędzia

| Narzędzie                                                | Do czego                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude w przeglądarce                                    | Pierwsze czytanie briefu i lista ryzyk.                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Claude Code w VS Code (modele Opus 5.5, potem Fable 5.2) | Plan, kod, testy, konfiguracja CI, wdrożenie backendu na serwerze, testy na działającym demo.                                                                                                                                                                                                                                                                                                                                                                                |
| GPT Astra 6.3                                            | Niezależny audyt planu, zanim powstał kod.                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Codex (OpenAI)                                           | Sześć niezależnych kontroli gotowej aplikacji (kod, publiczne demo, własne dokumenty testowe), testy porównawcze dwóch modeli, prototypy interfejsu, test odtwarzający błąd w obsłudze pustej odpowiedzi OCR, działający prototyp kontroli spójności na całym tekście i pomiary odczytu obrazu w paczkach na prawdziwym API, a w piątej kontroli 15 pełnych płatnych analiz i gotowa poprawka kontroli kwot. Szósta kontrola znalazła dwa błędy w poprawkach z piątej rundy. |
| DeepSeek API (`deepseek-flash` i usługa OCR)             | AI wewnątrz aplikacji: odczyt obrazu stron i analiza tekstu.                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Playwright                                               | Automatyczne przebiegi w prawdziwej przeglądarce: lokalnie, na publicznym demo, przy pracy nad interfejsem i nad pełnym odczytem na odpowiedziach zapisanych z wcześniejszych przebiegów (bez nowych płatnych wywołań), a po piątej kontroli na lokalnej wersji połączonej z prawdziwymi usługami.                                                                                                                                                                           |

Podział pracy: kod pisał Claude Code. Ja wybierałem kierunek i podejmowałem decyzje: własny serwer zamiast usługi chmurowej, DeepSeek jako dostawca i pozostanie przy nim po testach porównawczych, wymienni dostawcy, wykrywanie rozbieżności w treści, brak ręcznego „odhaczania” rozbieżności, wygląd aplikacji (wybrałem jeden z czterech prototypów), wymaganie, żeby każda strona była czytana na dwa sposoby, oraz podział ostatniej rundy: Codex eksperymentuje na prawdziwym API poza repozytorium, Claude Code przenosi do aplikacji tylko to, co zostało zmierzone, a wdrożenie czeka na kolejną kontrolę. Zlecałem sprawdzenia i niezależne audyty innym modelom, a kod czytałem z polskimi komentarzami, o które poprosiłem przy każdej funkcji. Mój wkład merytoryczny to między innymi podwójny odczyt strony (polecenie 2).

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

Efekt: najpierw błędy kontroli wartości i przeliczanie terminów w kodzie, potem jawność pominięć i powiązania między pozycjami. Podgląd dokumentu z zaznaczeniami świadomie wtedy nie powstał. Powstał w kolejnej rundzie, na osobnej gałęzi obok działającej wersji, i dopiero po naprawie błędu w obsłudze odpowiedzi OCR, który w tym samym czasie znalazł Codex.

## Ostatnia runda: eksperyment osobno, integracja osobno

Po trzecim audycie napisałem do Claude Code:

> Docelowo wymagamy odczytu KAŻDEJ strony zarówno przez PDF.js, jak i OCR. Limit 20 stron całego dokumentu nie odpowiada mojemu założeniu. […] Codex zajmie się niezależnym eksperymentalnym modułem pełnego OCR, porównaniem wielostronicowych paczek i globalnej analizy dokumentów. Nie wykonuj na razie własnych płatnych benchmarków ani gruntownej przebudowy mechanizmu wysyłania OCR.

Rozdzieliłem więc pracę między dwa narzędzia. Codex zbudował poza repozytorium dwa prototypy i zmierzył je na prawdziwym API: kontrolę spójności na całym tekście (z osobnym zbieraniem kwot i dat z fragmentów) oraz wysyłanie stron do OCR w paczkach po 10, 15 i 20. Claude Code w tym czasie poprawiał interfejs i obsługę błędów, a potem przeniósł oba rozwiązania do aplikacji na osobnej gałęzi, zostawiając poprzednią wersję jako punkt powrotu.

Co zostało przeniesione, a co zrobione inaczej niż w prototypie:

- Przy integracji pytania do modelu zostały te same, które Codex zmierzył, żeby jego pomiary dalej opisywały to, co robi aplikacja. Jedno z nich (kwoty i daty) zmieniłem dopiero po jego piątej kontroli i po własnej serii pomiarów (punkt 20 niżej).
- Prototyp nie miał granicy długości. Aplikacja ma próg, powyżej którego wraca do analizy fragmentami i oznacza kontrolę jako częściową. Próg z eksperymentalnego skryptu „cały tekst jednym pytaniem” nie został przeniesiony.
- Prototyp składał obrazy w PDF zewnętrznym skryptem. W aplikacji robi to krótki własny kod na serwerze, bez dodatkowej biblioteki. Przy integracji sprawdziłem tylko zgodność budowy obu plików; to, że usługa taki plik przyjmuje, potwierdziły dopiero pełne przebiegi na prawdziwej usłudze.
- Zalecenia „zacznij zbierać kwoty, zanim wszystkie strony będą odczytane” nie wdrożyłem: wymagałoby rozbicia jednego żądania analizy na kilka i skomplikowałoby serwer, a Codex zaznaczył, że nakładanie etapów nie było mierzone.
- Zwykłe powiązania między zapisami nie mają własnego pytania do modelu. Powstają z par, które model i tak oceniał w pytaniu o rozbieżności jako zgodne, po kontroli w kodzie.

Integrację sprawdzałem najpierw bez płatnych wywołań: na odpowiedziach modelu zapisanych przez Codex, na podstawionej usłudze OCR i w przeglądarce sterowanej automatem.

Potem Codex wykonał piątą kontrolę, tym razem na prawdziwych usługach: 15 pełnych płatnych analiz trzech dokumentów. Znalazł błąd, którego żadna kontrola na zapisanych odpowiedziach nie mogła pokazać (punkt 18 niżej), i przygotował gotową poprawkę z testami. Napisałem do Claude Code:

> Codex zakończył audyt […] i przeprowadził 15 rzeczywistych płatnych analiz. […] Znalazł krytyczny błąd weryfikacji kwot i przygotował gotową poprawkę […]. Przejrzyj ją i zintegruj. […] Zwiększ próg globalnej analizy do 200 000 znaków zgodnie z pomiarami Codexa. Popraw kompletność ekstrakcji kwot netto, VAT i brutto oraz sygnalizowanie niepełnych porównań. […] Po integracji wykonaj rzeczywiste testy lokalne. Masz moją zgodę na płatne próby na dokumentach testowych. Jeszcze nie publikuj.

Poprawka nie została wklejona w ciemno. Claude Code najpierw dopisał do niej własne testy na przypadkach, których testy Codex nie obejmowały, i dwa z nich wypadły źle (punkt 18). Potem wykonał 17 pełnych przebiegów na lokalnej wersji połączonej z prawdziwym OCR i modelem oraz dwie serie po 20 odpowiedzi dla zmienianego pytania. Te przebiegi pokazały trzy kolejne błędy, których nie było widać w testach jednostkowych (punkty 19–21).

Szósta kontrola Codex, rano w dniu oddania, dotyczyła już samych poprawek z tej rundy i znalazła w nich dwa błędy (punkty 23 i 24 niżej). Napisałem do Claude Code:

> Codex właśnie zakończył poranny audyt i dopisał odpowiedź na końcu pliku […]. Przeczytaj ją. Popraw oba potwierdzone błędy oraz uwagę dotyczącą AI_LOG. Przeprowadź testy i daj znać, kiedy skończysz. Jeszcze nie wdrażaj.

Obie poprawki zostały sprawdzone trzema sposobami: testami, skryptem Codex odtwarzającym oba błędy i ponownym przepuszczeniem zapisanych prawdziwych odpowiedzi modelu przez kod przed poprawką i po niej. Ten trzeci sposób pokazał, że pierwsza wersja jednej z poprawek była zła, choć testy przechodziły.

Dlatego README rozdziela dziś pięć rzeczy: pomiary poprzedniej wersji na demo, pomiary Codex na prototypach, kontrole bez płatnych wywołań, pełne przebiegi Codex i moje pełne przebiegi lokalne. Osobno mówi, czego nadal nie zmierzono: publicznego demo w tej wersji.

## Gdzie AI się myliło i jak to naprawiono

**1. Rady sprzeczne z briefem.** Pierwszy model zaproponował, żeby użytkownik wpisywał własny klucz API w przeglądarce, oraz publikację przez „Deploy from a branch”. Brief wymaga klucza poza frontendem i wdrożenia przez GitHub Actions. Wykryte przez zestawienie rad z briefem punkt po punkcie. Wniosek: brief czytam sam, a rady AI sprawdzam ze źródłem.

**2. „DeepSeek nie czyta obrazów.”** Tak stało w planie przygotowanym przez Claude Code. Audyt Astry to zakwestionował, a dokumentacja i próbne wywołania potwierdziły, że plan się mylił: jest osobna usługa OCR. Plan został zmieniony.

**3. Scalanie rozbijało polskie słowa.** Pierwsza wersja układała kawałki tekstu z PDF według położenia i łączyła je spacjami. pdf.js oddaje polskie litery jako osobne kawałki, więc wychodziło „Za łą cznik” (zgodność z oryginałem 52–74%). Poprawka: w obrębie bloku zostaje kolejność i odstępy z PDF, a OCR decyduje tylko o kolejności bloków.

**4. Kontrola wartości była poprawiana trzy razy.** Pierwszy pomysł: „kwota jest poprawna, jeśli występuje gdziekolwiek w dokumencie”. Taka kontrola potwierdziłaby też wartość z treści niewidocznej. Druga wersja sprawdzała stronę, ale pierwszy audyt Codex pokazał, że przepuszcza błędną walutę, znajduje „6320” w zapisie „163 200” i nie wymaga cytatu na wskazanej stronie. Trzecia wersja czytała wartość z cytatu; drugi audyt pokazał, że potwierdzenie liczby udawało potwierdzenie faktu: data potwierdzona przy opisie innej kwoty z tego samego zdania, kwota z walutą sąsiedniej liczby, dwa cytaty z jednego zdania jako dwa źródła sprzeczności. Każdy przypadek odtworzyłem skryptem audytora przed poprawką. Dziś dopasowanie cytatu zwraca stronę i zakres znaków, waluta musi stać przy liczbie, a wynik rozróżnia „wartość potwierdzona” i „opis do sprawdzenia”.

**5. Model liczył i przepisywał z błędem.** Mimo zakazu w prompcie model podawał wartości, których w dokumencie nie ma: wyliczony podatek, termin „14 dni od zawarcia” zamieniony na datę, zły rok (błędna wartość w 5 z 5 prób). Poprawka w dwóch miejscach: model najpierw przepisuje dosłowny cytat i dopiero z niego wyprowadza wartość (0 błędów w 5 próbach), a kod pomija wartości, których nie ma w treści.

**6. Czas analizy.** Jedno pytanie do modelu trwało 25–32 s. Poprawka: osobne pytania równolegle (6–12 s). Później dokument 60-stronicowy mieścił się w limicie lokalnie, a na demo jeden przebieg trwał 32,1 s. Rozbicie czasu pokazało, że winny był opis każdego fragmentu „z namysłem”; po zmianie siedem przebiegów trwało 21,5–27,6 s. Wniosek: czas mierzę na demo, nie lokalnie.

**7. Pusta odpowiedź OCR była poprawiana dwa razy, za drugim razem po cudzym teście.** Usługa OCR w około 6% wywołań zwracała pustą stronę z kodem sukcesu (sonda, 108 wywołań). Pierwsza poprawka Claude Code traktowała pustą odpowiedź jak błąd i ponawiała. W rundzie poświęconej interfejsowi Codex pokazał testem, że to nie wystarcza: gdy wszystkie trzy próby zwróciły błąd w treści odpowiedzi albo odpowiedź uciętą, serwer oddawał „sukces z pustą listą”, a strona bez warstwy tekstowej dostawała status „porównana z obrazem”. Cztery różne sytuacje (awaria, ucięta odpowiedź, pusty wynik, naprawdę pusta strona) zlewały się w jedną. Po poprawce każda ma własny status od adaptera aż po plik JSON, a stronę uznaję za pustą tylko wtedy, gdy plik nie ma tam tekstu, OCR nic nie widzi i na narysowanej stronie nie ma pikseli innych niż tło.

**8. Testy pisane przez AI też się myliły.** Dokument testowy z „białym tekstem” miał tekst jasnoszary, więc test fałszywie zgłosił przepuszczenie ukrytej treści. Jeden test oczekiwał, że cytat ze słowem „brutto” zostanie przyjęty, choć dokument mówi „netto”, i przez to utrwalał błąd. Dwa testy scalania oczekiwały zachowania opisanego w punkcie 7. Poprawka granicy wyrazu zepsuła cytaty kończące się przy odnośniku przypisu, co wyszło dopiero w powtórce zapisanych wyników. Wniosek: przechodzący test niczego nie dowodzi, dopóki nie sprawdzę, czego on oczekuje.

**9. Zmiany promptu trzeba mierzyć na serii.** Limit 20 dat ucinał ważną datę. Dopisanie do polecenia kolejności ważności sprawiło, że model przestał przestrzegać limitu (43–56 kwot zamiast 30); zmiana została wycofana i zastąpiona jednym zdaniem, po którym 24 z 24 prób zawierały kluczowe kwoty. Innej zmiany, która zmniejszała liczbę par bez cytatu, nie wdrożyłem, bo w 16 próbach nie poprawiła wyniku końcowego.

**10. Ukryty tekst przechodził, gdy OCR zawiódł.** Odsiewanie treści niewidocznej zależało wyłącznie od OCR. Poprawka: kontrola pikseli narysowanej strony, która działa bez OCR, i sprawdzanie wierszy także wewnątrz bloku.

**11. Rozbieżności: dwa pierwsze podejścia nie nadawały się do użytku.** Pytanie z namysłem modelu trwało 14–37 s, bez namysłu zgłaszało fałszywe sprzeczności. Trzecie podejście: model wypisuje pary fragmentów i przy każdej najpierw zapisuje krótkie sprawdzenie, a dopiero potem ocenę (ok. 7 s). Osobno wyszło, że jedna zła pozycja unieważniała całą odpowiedź i około 2 analiz na 5 trwało dwa razy dłużej; teraz pojedyncza niepełna pozycja jest pomijana.

**12. Model widział różnicę terminów i oceniał parę jako zgodną.** W testach porównawczych Codex robiły tak oba modele. Poprawka nie polega na ufaniu notatce modelu: osobne pytanie każe mu tylko wskazać regułę, datę początkową i datę podaną wprost, a okres dolicza kod (33 poprawne pary w 33 próbach).

**13. Kolor alarmu nie odróżniał pewności od wagi.** Każda sprzeczność wskazana przez model była pokazywana jak błąd, a zmiana stawki w aneksie liczyła się do rozbieżności. Trzeci audyt słusznie to wytknął. Teraz czerwona jest tylko różnica, którą program sam wyliczył (termin), pomarańczowa jest możliwa niezgodność wskazana przez model, a aneks i przybliżenie to „powiązane zapisy” poza licznikiem. Gdy rozbieżności nie ma albo kontrola się nie odbyła, ekran mówi, co zostało porównane, i nie zapewnia, że dokument jest spójny.

**14. Czas analizy był mierzony za krótko.** Licznik zatrzymywał się przed końcową kontrolą cytatów i walidacją schematem. Teraz biegnie od wybrania pliku do gotowego, sprawdzonego wyniku.

**15. Kod napisany „na zapas” miał błąd, którego jego własne testy nie widziały.** Przy poprzedniej rundzie Claude Code przygotował czytanie odpowiedzi OCR dla wielu stron naraz, zanim cokolwiek je wysyłało. Gdy strony w odpowiedzi nie miały numerów, kod usuwał z listy puste wpisy, a potem brał numer strony z pozycji na liście, więc jeden pusty wpis przesuwałby treść wszystkich następnych stron o jedną. Testy przechodziły: sprawdzały numery, braki i powtórzenia, ale jeden z nich wprost oczekiwał czytania „po kolei”, czyli utrwalał zgadywanie. Błąd znalazł Codex przy kontroli gałęzi, zanim paczki weszły do użytku. Po poprawce numer strony nigdy nie jest zgadywany: każda strona musi mieć własny, jawny numer, a odpowiedź niejednoznaczna jest odrzucana w całości i strony są czytane pojedynczo. Doszły testy odwrotnej kolejności, pustych wpisów, braków, powtórzeń, błędu strony i niezgodnej liczby stron.

**16. Analiza fragmentami gubiła sprzeczności między odległymi stronami, a pierwszy pomysł naprawy też był zły.** README poprzedniej wersji uczciwie pisało, że w długich dokumentach porównanie obejmuje tylko wnętrze fragmentu. Skali problemu nikt jednak nie zmierzył, dopóki Codex nie przygotował dokumentu z czterema sprzecznościami między początkiem a końcem: poprzednia wersja znalazła 0 z 4. Najprostsza naprawa, czyli wszystkie pytania na całym tekście, znalazła 4 z 4, ale w jednej z dwóch prób oddała 2 daty z 6. Dopiero podział zadań (porównania na całości, kwoty i daty z fragmentów) dał komplet w obu próbach. Wniosek: „nie dzielić” nie jest lepsze od „dzielić”; zależy, czego dane pytanie potrzebuje.

**17. Błędy samej integracji, wyłapane przed publikacją.** Skrypt sprawdzający zapisał dwa pliki wynikowe do folderu repozytorium, a polecenie dodające do zapisu „wszystko” zabrało je ze sobą; zostało to zauważone od razu i usunięte, zanim gałąź gdziekolwiek trafiła. Jeden zapis poszedł bez uruchomienia kontroli stylu i następny musiał go poprawić. Pierwsza reguła zwykłych powiązań („wspólna liczba co najmniej 100”) połączyłaby dwa zdania tylko dlatego, że oba wymieniają ten sam rok; zastąpiła ją istniejąca reguła znaczącej liczby. Limit 15 stron w żądaniu po stronie serwera odrzuciłby paczkę z wcześniej otwartej, starszej wersji strony, która wysyła do 20; serwer przyjmuje teraz 20, a przeglądarka wysyła 15. Ekran czasu etapów pokazywał „0,0 s” dla OCR, gdy serwer nie przysłał pomiaru; teraz takiej pozycji nie pokazuje.

**18. Kontrola kwot potwierdzała liczbę bez jej skali. To czwarta poprawka tej samej kontroli.** Błąd znalazł Codex w prawdziwym przebiegu na publicznym raporcie: kwoty w miliardach złotych trafiły do wyniku jako potwierdzone kwoty rzędu dwudziestu złotych, bo liczba „była w cytacie”, a mnożnik stał za nią. Z zapisu z odstępem tysięcy dało się też potwierdzić samą końcówkę liczby. Walidacja schematem nic tu nie mogła zrobić: wynik był poprawny formalnie i błędny co do znaczenia. Codex przygotował poprawkę z testami. Przegląd Claude Code przed integracją pokazał w niej dwa nowe błędy: kwota z angielskim przecinkiem tysięcy przestała być potwierdzana, a położenie cytatu liczone na tekście po ujednoliceniu znaków było przykładane do tekstu surowego, więc ligatura albo wielokropek przed kwotą odbierały jej potwierdzenie. Oba poprawione, z testami. Trzeci przypadek (liczba zlana z sąsiednią komórką tabeli) zostawiłem jako świadomą surowość i opisałem w README. Przy pomiarach wyszedł jeszcze starszy błąd: cytat stojący tuż za wartością procentową nie był odnajdywany i kluczowa kwota wychodziła jako niepotwierdzona w 2 z 10 odpowiedzi. Wniosek: gotowa poprawka z przechodzącymi testami też wymaga przeglądu, bo testy mówią tylko o przypadkach, które ktoś przewidział.

**19. Długi dokument przekraczał 30 s, choć większość przebiegów Codex mieściła się w limicie (jeden trwał 30,06 s).** Dwa pierwsze pełne przebiegi raportu 73-stronicowego na moim kodzie trwały 32,2 i 30,5 s. Pomiar etapów, dodany rundę wcześniej, wskazał jedno pytanie: opis dokumentu „z namysłem” trwał 15–19 s. W osobnej serii to samo pytanie bez namysłu trwało 3–5 s i dawało porównywalną treść. Dokument dłuższy niż 90 tys. znaków jest więc opisywany bez namysłu; cztery kolejne przebiegi raportu trwały 21–23 s. To ten sam błąd co w punkcie 6, tylko na nowej ścieżce. Wniosek: limit mierzę na własnym kodzie końcowym, a nie przyjmuję z cudzych przebiegów, i po każdej nowej ścieżce od nowa.

**20. Zmiana promptu: jedna została, druga wróciła.** W przebiegach Codex model podawał kwotę netto i pomijał jej podatek. Przed zmianą polecenia zmierzyłem stan wyjściowy: w 20 odpowiedziach jedna z kwot podatku brakowała 9 razy, druga 2 razy. Po dopisaniu zdania o trójce netto, podatek, brutto obie były w 20 z 20. Skutek uboczny: w 3 z 25 odpowiedzi lista dat była wyraźnie krótsza. Próba naprawy kolejnym zdaniem pogorszyła wynik (jedna odpowiedź z 10 kwotami zamiast około 30), więc ją wycofałem. Zamiast dopisywać dat, których model nie podał, wynik informuje, gdy lista dat jest wyraźnie krótsza niż liczba dat odczytanych w tekście.

**21. Ta sama sprzeczność policzona dwa razy.** W jednym prawdziwym przebiegu model wypisał tę samą parę miejsc dwukrotnie, innymi cytatami z tych samych zdań, i licznik pokazał 5 rozbieżności zamiast 4. Kod usuwał dotąd tylko powtórzenia między pytaniem o terminy a pytaniem o rozbieżności. Teraz para, której oba miejsca nachodzą na wcześniej pokazaną, jest pomijana. Gdy model zacytuje inne części zdań, powtórzenie nadal się pokaże; README to mówi.

**22. Dane dokumentów testowych wróciły bocznymi drzwiami.** Testy z poprawki Codex używały prawdziwych wartości z dokumentów testowych, a Claude Code powtórzył kilka z nich w komentarzach i w opisach dwóch zapisów zmian. Wyszło to przy przeszukaniu repozytorium, które robię przed zapisaniem zmian. Testy zostały przepisane na zmyślone dane, komentarze poprawione, a opisy zapisów zmienione, zanim gałąź gdziekolwiek trafiła.

**23. Kontrola kwot: piąta poprawka, tym razem błąd wniosła poprzednia.** W punkcie 18 Claude Code przywrócił potwierdzanie angielskiego zapisu z przecinkiem tysięcy w najprostszy sposób: liczba ma dwa możliwe odczytania i wystarczy, że jedno zgadza się z wartością od modelu. Codex pokazał skutek: z zapisu „1,250,000” dało się potwierdzić samo 1250, a zapis „1,250” potwierdzał i 1,25, i 1250, zależnie od tego, co podał model. Kontrola pytała więc model o to, co miała sprawdzać. Teraz zapis z powtórzonym znakiem ma jedno odczytanie, a zapis dwuznaczny jest czytany według tego, jak dokument pisze inne liczby; gdy dokument tego nie rozstrzyga, kwota zostaje niepotwierdzona. Ceną jest to, że w dokumencie bez takich wskazówek poprawna kwota „2,400” zostanie oznaczona jako niepotwierdzona; README to mówi. Wniosek: regułę kontroli oceniam pytaniem „co by potwierdziła, gdyby model się pomylił”, a nie tylko „czy potwierdza poprawną wartość”.

**24. Usuwanie powtórzeń chowało drugą, inną rozbieżność, a pierwsza poprawka tego była za ostra.** Reguła z punktu 21 uznawała za powtórzenie każdą parę cytatów nachodzącą na wcześniejszą. Codex pokazał dwa zdania różniące się i ceną, i terminem: w wyniku zostawała tylko ta różnica, którą model podał pierwszą. Pierwsza wersja poprawki („te same miejsca i dokładnie te same różniące się liczby”) przeszła wszystkie testy. Odtworzona na 16 zapisanych prawdziwych odpowiedziach modelu przywróciła jednak podwójne liczenie w 3 przebiegach, bo dłuższy cytat obejmował przypadkową liczbę, na przykład rok. Druga wersja: osobną pozycją jest dopiero różnica, która ma własną parę różnych wartości, po jednej z każdej strony. Prawdziwy przebieg na umowie pokazał potem ten sam kłopot w regule dla terminów (cytat objął procent zaliczki i licznik pokazał 2 zamiast 1), więc dostała tę samą zasadę. Wniosek: zmianę reguły sprawdzam na zapisanych prawdziwych odpowiedziach, a nie tylko na teście, który ją wywołał.

**25. Drobniejsze.** Po podniesieniu progu test „bardzo długiego dokumentu” po cichu zaczął sprawdzać inną ścieżkę, bo jego tekst zmieścił się już w nowym progu; został poprawiony razem z testem samej granicy. Próg „co najmniej 200 znaków” odrzucał poprawną fakturę z 26 słowami (teraz 10 słów). Opisy kwot w angielskiej fakturze wracały po polsku (model najpierw ustala język). Nowa adnotacja „opis do sprawdzenia” pojawiała się w większości przebiegów, bo model dopisywał prawdziwą datę z innego miejsca dokumentu (po poprawce 7 adnotacji w 75 zapisanych wynikach). Limit ośmiu rozbieżności na ekranie obcinał także plik JSON (plik ma teraz wszystkie).

## Pomiary, na których oparłem wybór modelu

Pomiary w tej części pochodzą sprzed ostatniej rundy i dotyczą wyboru modelu oraz sposobu pytania. Pomiary Codex dla kontroli na całym tekście i dla paczek OCR są w README, oddzielone od pomiarów poprzedniej wersji.

Ten sam 12-stronicowy dokument. „Czas modelu” to sam etap pytań do modelu, bez odczytu PDF i OCR; pełne czasy analizy na demo są w README. „Komplet” oznacza wszystkie pozycje z mojej listy kontrolnej dla tego dokumentu: 9 osób, 10 kwot i 7 dat.

| Wariant                                                       | Czas modelu | Wynik                                                                              |
| ------------------------------------------------------------- | ----------- | ---------------------------------------------------------------------------------- |
| `deepseek-flash`, jedno pytanie, bez namysłu                  | 8–12 s      | komplet osób, ale błędna lub wyliczona wartość w 3 z 4 prób                        |
| `deepseek-flash`, jedno pytanie, namysł niski                 | 20–32 s     | bez błędnych wartości, ale za wolno                                                |
| `deepseek-v4-pro`, jedno pytanie, bez namysłu                 | 18–20 s     | gorzej: zgubiona kwota albo data, produkt wpisany jako organizacja                 |
| `deepseek-flash`, dwa pytania równolegle z cytatami           | 6–10 s      | pierwsza wdrożona wersja; komplet w 5 z 5 prób na demo                             |
| `deepseek-flash`, trzy pytania równolegle (z rozbieżnościami) | 8–12 s      | poprzednia wersja; komplet w 5 z 5 prób na demo                                    |
| `deepseek-flash`, cztery pytania równolegle (z terminami)     | 9–12,5 s    | tak nadal idzie dokument do 90 tys. znaków; komplet w 5 z 5 końcowych prób na demo |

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

- Wartości z dokumentu testowego nie ma w prompcie, w logice ani w testach. Testy i przykłady w komentarzach używają zmyślonych danych. Przed zapisaniem zmian przeszukuję repozytorium pod tym kątem; w rundzie poświęconej interfejsowi zamieniłem tak dwa przykłady w komentarzach i kilka wartości w nowych testach, a w ostatniej rundzie testy z cudzej poprawki (punkt 22).
- Reguła o terminach i podświetlanie źródeł nie znają nazw, stron ani stałych żadnego dokumentu. Podświetlenie korzysta z tego samego dopasowania cytatu, które potwierdza wartości, i nigdy nie łączy miejsc po samej liczbie.
- Odczyt każdej strony z obrazu wszedł dopiero po pomiarach na prawdziwym API. Wynik podaje stan każdej strony i nie ogłasza pełnej kontroli, gdy choć jedna strona nie została porównana. Liczby z obrazu nie nadpisują liczb z pliku PDF.
- Nie obiecuję czasu, którego nie zmierzyłem. Obecna wersja ma pomiary lokalne na prawdziwych usługach, ale nie ma jeszcze pomiaru na publicznym demo, i README mówi to wprost. Podaje też dwa przebiegi, które przekroczyły limit przed poprawką.
- Nowy interfejs i pełny odczyt powstały na osobnych gałęziach, z poprzednią wersją jako punktem powrotu. Do sprawdzania w przeglądarce użyłem zapisanych odpowiedzi, żeby nie płacić za te same wywołania drugi raz. Płatne próby w ostatniej rundzie Claude Code wykonał dopiero po mojej wyraźnej zgodzie i wyłącznie na dokumentach testowych: umowie z zadania, dokumencie syntetycznym i publicznym raporcie.
- Zachowanie sprawdzałem także na własnych dokumentach: oferta w dwóch kolumnach z prawdziwą ceną 1 PLN i drobnym przypisem, raport po angielsku, dokument 60-stronicowy, sam skan, skan ze stopką tekstową, dokument z poleceniem dla AI ukrytym białym tekstem, a po audycie także na dwóch fakturach przygotowanych przez Codex.
- Materiały audytu, dokument testowy, prototypy Codex i surowe wyniki pomiarów są poza repozytorium.
- Klucz API nie pojawił się w rozmowie z AI, w repozytorium ani w kodzie strony. Na serwer trafił bezpośrednio do pliku z uprawnieniami tylko dla administratora.
- Zmiany na serwerze, na którym działają inne moje aplikacje, ograniczyłem do nowego folderu, nowej usługi oraz jednego bloku i jednej reguły w konfiguracji Nginx, z kopią zapasową i testem konfiguracji przed przeładowaniem.
