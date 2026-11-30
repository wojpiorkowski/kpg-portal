# Portal KPG – instrukcje dla Claude

Prywatny portal do nauki (studia KPG: Konsulting Prawny i Gospodarczy). Statyczna strona na GitHub Pages
(`wojpiorkowski/kpg-portal`, gałąź `main`, https://wojpiorkowski.github.io/kpg-portal/), treść z notesów NotebookLM.
Użytkownik: Wojtek (po polsku, bez zgadywania zaimków). Commit po każdej lekcji; kolejne lekcje robić bez czekania na akceptację.

## Architektura
- `index.html` + `assets/{app.js,notes.js,crypto.js,style.css,firebase-config.js}`; bez bundlera. Zasoby mają `?v=<hash>`
  wstawiany przez `tools/build.py` (`stamp_assets`) – po zmianie assets ZAWSZE uruchom build, inaczej przeglądarka trzyma stary CSS/JS.
- Logowanie: Firebase Auth (Google). Lista kont w Firestore `users/{email}` (role `admin`/`user`), panel `#/admin`.
  Pierwszy admin: wojpiorkowski@gmail.com. Projekt Firebase: `kpg-portal`.
- Szyfrowanie: repo jest publiczne, więc materiały w `data/enc/*.bin` są zaszyfrowane (ECDH P-256 + HKDF + AES-GCM, format „KPG1”,
  nazwy plików nieczytelne, `catalog.bin` z mapą plików). Klucz prywatny (PKCS8) siedzi w Firestore `secrets/content`
  i czytają go tylko konta z listy. Claude dodaje lekcje używając klucza publicznego, bez znajomości hasła.
- Firestore `firestore.rules` (publikowane ręcznie w konsoli Firebase → Firestore → Reguły; Claude może to zrobić w Chrome Wojtka
  po jego zgodzie): `users`, `secrets`, `notes/{email}/lessons/{docId}` (notatki, `{sid}_{n}_progress` z postępem mini-quizów, `_prefs` z grupą kalendarza), `feedback/{id}` (dymek „Zgłoś uwagę”: tworzy każdy członek, czyta/zmienia status/usuwa admin; lista w `#/admin`).
- Treść źródłowa NIE jest w repo: `/home/claude/kpg-content/` (catalog.json + `<przedmiot>/lekcja-NN/…`) i surowe pliki
  `/home/claude/kpg-raw/Lxx_*` (kopia w `/mnt/project-files/kpg-portal-content/raw/`). Odtwarzać z kopii, gdy kontener jest nowy.

- Warunki zaliczenia: pole `credit` (lista {form, who, how, when, extra}) przy każdym przedmiocie w `catalog.json`, pokazywane na stronie przedmiotu; źródło: arkusz Wojtka (`/mnt/project-files/kpg-portal-content/warunki-zaliczen.xlsx`). Niczego nie zmyślać – braki oznaczać „Do potwierdzenia”.
- Kalendarz `#/kalendarz` (`assets/calendar.js`): dane `schedule` w `catalog.json` budowane przez `python3 tools/make_schedule.py /home/claude/kpg-content` z `plan-zajec.xlsx` (blok KPG I) i `schedule_deadlines.json` (kopie w `/mnt/project-files/kpg-portal-content/`). Grupa zapisuje się w Firestore `notes/{email}/lessons/_prefs`. Po zmianie planu uruchom make_schedule, potem build.

## Budowanie lekcji
1. Surowe pliki: `Lxx_raport.md`, `Lxx_fiszki.json`, `Lxx_test.json`, `Lxx_infografika.png`, opcjonalnie `Lxx_audio.part1/2`
   (cięte po 8 MiB), `Lxx_prezentacja.pdf`, `Lxx_figures.json` (grafiki SVG), `Lxx_mini.json` (mini-quizy).
2. `python3 tools/make_lesson.py /home/claude/kpg-content <id_przedmiotu> <n> /home/claude/kpg-raw` składa `lesson.json`
   (naprawia listy markdown, usuwa odwołania „[Slajd 18]”, wstawia grafiki, ustawia tytuł PDF).
3. W `catalog.json` ustaw `"ready": true` dla lekcji, potem `python3 tools/build.py /home/claude/kpg-content`, commit, push.
- Grafiki: `tools/figs.py` (typy `tree|cards|flow|compare`), motyw jasny/ciemny przez zmienne CSS. Zastępuj diagramy ASCII
  z raportów prawdziwymi grafikami; 1–3 na raport.
- Mini-quizy: po 2 pytania do każdej numerowanej sekcji raportu (klucz = numer sekcji), pisane przez Claude na podstawie treści
  sekcji (`tools/mini_helper.py`: `q(pytanie, poprawna, [3 błędne], uzasadnienie)`). Opcje są losowo mieszane w UI.

## Preferencje Wojtka (stosuj do wszystkich lekcji)
- Kolejność w lekcji: infografika → audio → raport → prezentacja → fiszki → test.
- Fiszki i test MUSZĄ pochodzić z NotebookLM (z podpowiedziami i wyjaśnieniami), nie od Claude. Test: opcja „Więcej” pytań (26–27 szt.),
  pytania wielokrotnego wyboru: zaznaczanie kilku odpowiedzi i przycisk „Sprawdź”, informacja o tym na początku testu.
- Raport = główna treść; listy punktowane każdy punkt od nowej linii; zero odwołań do slajdów/źródeł w treści.
- Układ na pełną szerokość strony (max 1760 px). Pokazywać postęp: raport (zaliczone mini-quizy) + fiszki + test, po 1/3.
- Notatki: zaznaczenie fragmentu raportu → „Dodaj notatkę”, podświetlenie, zapis per użytkownik w Firestore; lista w widoku głównym.
- Prezentacja: czytelny tytuł PDF; generować „Krótkie” (długie PDF-y >10 MB nie przejdą przez Dysk Google).
- Mapa myśli: jedna na przedmiot (`<przedmiot>/mindmap.png`). Bez wideo.
- Pytania do użytkownika: tylko gdy coś blokuje; zmiany zabezpieczeń (np. reguły Firebase) – po jego wyraźnej zgodzie.

## NotebookLM – technika (Claude in Chrome, notes w notebook.google.com)
- Limit dzienny AI: gdy „almost at your AI usage limit … resets at 1:21 AM”, odkładaj audio i prezentacje, rób raporty/fiszki/quizy/infografiki.
  Kilka artefaktów można generować równolegle. Prompt do każdego: „Wyłącznie temat: <tytuł + zakres>. Nie obejmuj innych tematów.”
- Raport: typ Dokument → „Utwórz własny”; po otwarciu konwertuj DOM `report-viewer element-list-renderer` do Markdown.
- Fiszki/test: hook `window.fetch` po przeładowaniu strony, PRZED otwarciem artefaktu; odpowiedź batchexecute zawiera `data-app-data`
  (JSON). Dekodowanie: znaki `\\+uXXXX`, `\\+n`; cudzysłowy wewnątrz tekstu mają o 2 backslashe więcej niż strukturalne
  (zamień je na znacznik przed `&quot;`→`"`), ucinaj po ostatnim `}`. Brak `innerHTML` (Trusted Types) – rozkoduj ręcznie.
- Transfer plików: wstrzyknięty przycisk (blob + `<a download>`) klikany PRAWDZIWYM kliknięciem → Chrome zapisuje na Dysk Google
  w folderze `kpg-portal-pliki` (id 1Kbk3zUvp1wenJU2df5WjneO9dw-08nXC) → Drive MCP `download_file_content` (limit 10 MB/plik,
  synchronizacja do ~30 s, szukać po tytule). Infografika/audio: host `lh3.google.com` → `lh3.googleusercontent.com`, fetch → blob.
  PDF prezentacji: ⋮ → „Pobierz dokument PDF” bez nadpisanego `window.open`.
- Po każdym przeładowaniu strony znikają wstrzyknięte helpery (`__btn`, hook) – wstrzyknij ponownie, inaczej klik trafia w „Dodaj źródło”.
- Współrzędne UI (okno 1536×711/756) i szczegóły są w pamięci projektu (`kpg-portal-notebooklm.md`) – czytaj przed pracą.
