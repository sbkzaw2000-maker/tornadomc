# TornadoMC — prywatne wątki Discord dla ticketów

Integracja jest obsługiwana przez klienta Discord uruchamianego razem z API w `discord-auth-backend/server.js`. Nie wymaga drugiego procesu bota ani zmian w bocie Pterodactyl.

## 1. Utwórz osobny kanał

Utwórz na serwerze Discord kanał tekstowy, np. `#ticket-rozmowy`. Nie używaj kanału powiadomień o nowych ticketach (`1521830389641908326`).

Kanał nadrzędny powinien być widoczny dla członków serwera, ale nie powinien zawierać wiadomości z danymi zgłoszeń. Treść rozmów jest wysyłana wyłącznie do prywatnych wątków.

Zalecane uprawnienia kanału:

- `@everyone`: Wyświetlanie kanału — TAK; Czytanie historii — TAK; Wysyłanie wiadomości — NIE; Tworzenie wątków prywatnych — NIE; Wysyłanie wiadomości w wątkach — TAK.
- Rola obsługi ticketów (`TICKET_STAFF_ROLE_ID`): Wyświetlanie kanału, Zarządzanie wątkami i Wysyłanie wiadomości w wątkach — TAK.
- Rola administratorów (`ADMIN_ROLE_ID`): Wyświetlanie kanału, Zarządzanie wątkami i Wysyłanie wiadomości w wątkach — TAK.
- Bot TornadoMC: Wyświetlanie kanału, Tworzenie wątków prywatnych, Zarządzanie wątkami, Wysyłanie wiadomości w wątkach i Załączanie plików — TAK.

Prywatny wątek widzi jego zaproszony właściciel oraz osoby z uprawnieniem Zarządzanie wątkami. Nie publikuj treści ticketów w samym kanale nadrzędnym.

## 2. Ustaw zmienną na Renderze

W usłudze backendu TornadoMC dodaj:

```env
TICKET_CHAT_CHANNEL_ID=ID_KANAŁU_TICKET_ROZMOWY
```

Wstaw identyfikator nowego kanału tekstowego (Włącz tryb deweloperski Discord → kliknij kanał prawym przyciskiem → Kopiuj identyfikator).

Pozostałe wymagane zmienne pozostają bez zmian, w szczególności `DISCORD_BOT_TOKEN`, `DISCORD_GUILD_ID`, `ADMIN_ROLE_ID` i `TICKET_STAFF_ROLE_ID`.

## 3. Działanie

- Gdy właściciel ticketu jest członkiem serwera Discord TornadoMC, na stronie przy jego zgłoszeniu pojawia się przycisk „Zobacz w Discord”.
- Dla ticketu powstaje jeden prywatny wątek `ticket-ID-temat`, a gracz zostaje do niego dodany.
- Wątek zaczyna się od embeda z tytułem ticketa, informacją o prywatności oraz przyciskami „Zamknij Ticket” i „WEZWIJ GRACZA”. Stary tekstowy nagłówek w istniejącym wątku jest zastępowany embedem przy kolejnym otwarciu ticketu.
- Przy utworzeniu zgłoszenia kanał powiadomień (`1521830389641908326`) otrzymuje embed z bezpośrednim linkiem do prywatnego wątku; bot oznacza role `ADMIN_ROLE_ID` i `TICKET_STAFF_ROLE_ID`, aby administracja i obsługa dostały powiadomienie.
- Każda wiadomość użytkownika i obsługi jest wysyłana jako osobny embed z datą i godziną; wiadomości autora są oznaczone jako „TY”.
- Backend zapisuje automatycznie identyfikator Discord nadawcy oraz powiązane konto TornadoMC. Jeśli autor ticketa ma także rolę administratora, jego wiadomości nadal są oznaczane jako „TY”; inni administratorzy są oznaczani jako „OBSŁUGA TORNADOMC”.
- Wiadomości gracza i członków obsługi z odpowiednimi rolami są zapisywane w bazie ticketów i pojawiają się w rozmowie na stronie.
- Odpowiedzi napisane na stronie są wysyłane do tego samego wątku razem z załącznikami jako plikami Discorda.
- „Zamknij Ticket” może kliknąć autor zgłoszenia lub obsługa/administracja; status jest od razu zapisywany w bazie i stronie.
- Po zamknięciu nagłówek zmienia przyciski na „Usuń”. Trwałe usunięcie jest dozwolone wyłącznie autorowi ticketa lub osobie z rolą `ADMIN_ROLE_ID`; sama rola obsługi ticketów nie wystarcza. Usunięcie kasuje zgłoszenie, wiadomości i załączniki z bazy oraz usuwa prywatny wątek Discord.
- „WEZWIJ GRACZA” może wykonać wyłącznie użytkownik z rolą `ADMIN_ROLE_ID`; bot wysyła autorowi ticketa prywatną wiadomość DM z linkiem do wątku. W samym wątku nie publikuje pingów ani komunikatu o wezwaniu.
- Przy każdej wiadomości z serwisu WWW Discord pokazuje pełną datę i godzinę w strefie Europe/Warsaw.
- Załączniki do 5 MB każdy (maksymalnie 5 na wiadomość) są przesyłane do wątku; gdy obraz został już automatycznie usunięty po 3 dniach, bot poinformuje o braku pliku.
- Wątek jest odarchiwizowywany przy kolejnym wejściu lub wysłaniu wiadomości.
- Przy pierwszym utworzeniu wątku bot wysyła właścicielowi DM z bezpośrednim linkiem do rozmowy. Jeśli użytkownik ma zablokowane wiadomości prywatne, błąd jest zapisany w logach, a próba może zostać ponowiona przy kolejnym otwarciu ticketu.

Interfejs strony odświeża rozmowę automatycznie. Tekst wiadomości jest dzielony na części zgodne z limitem Discorda, aby dłuższe odpowiedzi nie były obcinane.
