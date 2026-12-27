# TornadoMC-PlayerStats 1.0.0

Plugin Paper 1.21.4 / Java 21. Zbiera statystyki wyłącznie w światach AnarchiaFFA (anarchiaffa, world_nether, world_the_end). Nie zbiera danych z lobby ani z innych trybów.

## Zbierane dane
- zabójstwa graczy, śmierci, K/D (wyliczane na stronie), aktualna i najlepsza seria;
- zniszczone/ustawione bloki oraz pokonane moby;
- czas gry i aktywność z ostatnich 30 dni;
- saldo przez Vault, jeśli Vault i plugin ekonomii są zainstalowane;
- ekwipunek, zbroja, druga ręka i enderchest;
- pierwsze wejście i ostatnia aktywność.

Dane lokalne są zapisywane w plugins/TornadoMC-PlayerStats/player-data.properties. Synchronizacja do witryny odbywa się przez HTTPS.

## Instalacja
1. Wgraj TornadoMC-PlayerStats-1.0.0.jar do folderu plugins/.
2. W Render ustaw zmienną MINECRAFT_STATS_SECRET na długi losowy sekret.
3. Po pierwszym uruchomieniu otwórz plugins/TornadoMC-PlayerStats/config.yml i wpisz ten sam sekret w api.secret.
4. Zrestartuj serwer.

Jeżeli nie korzystasz z Vault, saldo na profilu wyświetli się jako „—”.

## Budowanie lokalne
JDK 21 + Maven 3.9+: mvn clean package