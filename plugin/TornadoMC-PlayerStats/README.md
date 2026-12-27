# TornadoMC-PlayerStats 1.5.0

Plugin Paper 1.21.4 / Java 21. Zbiera statystyki wyłącznie w światach AnarchiaFFA (anarchiaffa, world_nether, world_the_end). Nie zbiera danych z lobby ani z innych trybów.

## Zbierane dane
- globalne statystyki serwera: gracze online, maksymalna liczba slotow i rekord jednoczesnej liczby graczy; aktualizacja co 10 sekund;
- zabójstwa graczy, śmierci, K/D (wyliczane na stronie), aktualna i najlepsza seria;
- zniszczone/ustawione bloki oraz pokonane moby;
- czas gry pobierany bezpośrednio przez API PlaceholderAPI: `%statistic_time_played:days%` + `%statistic_time_played:hours%`, z awaryjnym `%statistic_seconds_played%` i `%statistic_hours_played%`; aktywność z ostatnich 30 dni;
- saldo przez Vault, jeśli Vault i plugin ekonomii są zainstalowane;
- ostatnie 5 ofiar oraz ostatnich 5 graczy, którzy pokonali właściciela profilu (nick i data zdarzenia);
- pierwsze wejście i ostatnia aktywność.

Dane lokalne są zapisywane w plugins/TornadoMC-PlayerStats/player-data.properties. Synchronizacja do witryny odbywa się przez HTTPS domyślnie co 10 sekund (minimum 5 sekund). Strona profilu automatycznie pobiera zmiany co 5 sekund bez przeładowania strony. Przy aktualizacji stara domyślna wartość `60` sekund w configu jest automatycznie zmieniana na `10`; własne ustawienia pozostają bez zmian.

## Instalacja
1. Wgraj `TornadoMC-PlayerStats-1.5.0.jar` do folderu `plugins/`.
2. Zainstaluj PlaceholderAPI oraz pobierz Statistic Expansion: `/papi ecloud download Statistic`, następnie `/papi reload`. Plugin 1.4.0 korzysta z oficjalnego API PlaceholderAPI bez refleksji.
3. W Render ustaw `MINECRAFT_STATS_SECRET` na długi losowy sekret.
4. W `plugins/TornadoMC-PlayerStats/config.yml` wpisz ten sam sekret w `api.secret` albo ustaw zmienną środowiskową `MINECRAFT_STATS_SECRET` na hostingu serwera (wtedy `CHANGE_ME` w configu zostanie zastąpione zmienną).
5. Zrestartuj serwer.

Jeżeli nie korzystasz z Vault, saldo na profilu wyświetli się jako „—”.

## Budowanie lokalne
JDK 21 + Maven 3.9+: mvn clean package