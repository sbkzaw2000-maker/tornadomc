package pl.tornadomc.playerstats;

import org.bukkit.Bukkit;
import me.clip.placeholderapi.PlaceholderAPI;
import org.bukkit.OfflinePlayer;
import org.bukkit.World;
import org.bukkit.configuration.file.FileConfiguration;
import org.bukkit.entity.LivingEntity;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.Listener;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.event.block.BlockPlaceEvent;
import org.bukkit.event.entity.EntityDeathEvent;
import org.bukkit.event.entity.PlayerDeathEvent;
import org.bukkit.event.player.PlayerChangedWorldEvent;
import org.bukkit.event.player.PlayerJoinEvent;
import org.bukkit.event.player.PlayerQuitEvent;
import org.bukkit.plugin.java.JavaPlugin;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.lang.reflect.Method;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Properties;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.concurrent.ConcurrentHashMap;

/** Synchronizuje statystyki i ekwipunek trybu AnarchiaFFA z TornadoMC. */
public final class TornadoMCPlayerStats extends JavaPlugin implements Listener {
    private static final String MODE_ID = "anarchiaffa";
    private static final long DEFAULT_SYNC_SECONDS = 10L;
    private static final String[][] UHC_MODE_PLACEHOLDERS = {
            {"netheriteKills", "%UHC_netherite_kills%"},
            {"netheriteDeaths", "%UHC_netherite_deaths%"},
            {"diamondKills", "%UHC_diamond_kills%"},
            {"diamondDeaths", "%UHC_diamond_deaths%"},
            {"ironKills", "%UHC_iron_kills%"},
            {"ironDeaths", "%UHC_iron_deaths%"},
            {"axePvpKills", "%UHC_axe_pvp_kills%"},
            {"axePvpDeaths", "%UHC_axe_pvp_deaths%"},
            {"sumoKills", "%UHC_sumo_kills%"},
            {"sumoDeaths", "%UHC_sumo_deaths%"}
    };

    // Each mode is saved independently for the same Minecraft UUID.
    private final Map<UUID, PlayerData> profiles = new ConcurrentHashMap<>();
    private final Map<UUID, PlayerData> uhcProfiles = new ConcurrentHashMap<>();
    private final Map<UUID, Long> playtimeCheckpoints = new ConcurrentHashMap<>();
    private final Map<UUID, Long> uhcPlaytimeCheckpoints = new ConcurrentHashMap<>();
    // Ostatni atakujący w UHC, ponieważ NPC/boty często nie ustawiają Entity#getKiller().
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();

    private File dataFile;
    private Set<String> modeWorlds;
    private Set<String> playtimeWorlds;
    private Set<String> uhcWorlds;
    private String apiUrl;
    private String apiSecret;
    private long syncSeconds;
    private boolean placeholderApiEnabled;
    private boolean papiExpansionWarningShown;
    private boolean uhcPlaceholderWarningShown;

    @Override
    public void onEnable() {
        saveDefaultConfig();
        loadSettings();
        setupPlaceholderApi();
        dataFile = new File(getDataFolder(), "player-data.properties");
        loadProfiles();
        Bukkit.getPluginManager().registerEvents(this, this);
        long ticks = Math.max(20L, syncSeconds * 20L);
        Bukkit.getScheduler().runTaskTimer(this, this::syncOnlinePlayers, ticks, ticks);
        Bukkit.getScheduler().runTaskLater(this, this::syncOnlinePlayers, 40L);
        getLogger().info("TornadoMC-PlayerStats uruchomiony. Tryb: AnarchiaFFA; światy: " + modeWorlds);
        if (apiSecret.isBlank() || apiSecret.equalsIgnoreCase("CHANGE_ME")) {
            getLogger().warning("Ustaw api.secret na tę samą wartość co MINECRAFT_STATS_SECRET w Render.");
        }
    }

    @Override
    public void onDisable() {
        for (Player player : Bukkit.getOnlinePlayers()) {
            updatePlaytime(player);
            updateUhcPlaytime(player);
            if (isModeWorld(player.getWorld())) getData(player).lastSeen = System.currentTimeMillis();
            if (isUhcWorld(player.getWorld())) getUhcData(player).lastSeen = System.currentTimeMillis();
            playtimeCheckpoints.remove(player.getUniqueId());
            uhcPlaytimeCheckpoints.remove(player.getUniqueId());
        }
        saveProfiles();
    }

    private void setupPlaceholderApi() {
        placeholderApiEnabled = Bukkit.getPluginManager().isPluginEnabled("PlaceholderAPI");
        if (placeholderApiEnabled) {
            getLogger().info("UHC: statystyki będą odczytywane z placeholderów %UHC_timeplayed%, %UHC_botkilled% i %UHC_death%.");
        } else {
            getLogger().warning("Nie wykryto PlaceholderAPI. Odczyt statystyk UHC z placeholderów jest wyłączony.");
        }
    }

    /**
     * Czas odczytujemy bezpośrednio z PlaceholderAPI (bez refleksji):
     * najpierw dni + godziny, zgodnie z konfiguracją gracza.
     * Jeżeli któryś placeholder nie zwraca liczby, używamy łącznej liczby sekund.
     */
    private long readPlaytimeFromPlaceholderApi(Player player) {
        if (!placeholderApiEnabled) return -1L;
        try {
            String daysText = PlaceholderAPI.setPlaceholders(player, "%statistic_time_played:days%").trim();
            String hoursText = PlaceholderAPI.setPlaceholders(player, "%statistic_time_played:hours%").trim();
            long days = parsePlaceholderNumber(daysText);
            long hours = parsePlaceholderNumber(hoursText);

            if (days >= 0L && hours >= 0L && hours < 24L) {
                long combined = Math.addExact(Math.multiplyExact(days, 86400L), Math.multiplyExact(hours, 3600L));
                // Czas 0/0 może oznaczać, że Expansion zwróciło domyślną wartość.
                // Wtedy sprawdzamy pełny placeholder sekundowy.
                if (combined > 0L) return combined;
            }

            String secondsText = PlaceholderAPI.setPlaceholders(player, "%statistic_seconds_played%").trim();
            long seconds = parsePlaceholderNumber(secondsText);
            if (seconds >= 0L && seconds > 0L) return seconds;

            // Dodatkowy fallback: ten placeholder podaje łączną liczbę godzin,
            // a nie tylko godziny pozostałe po odjęciu dni.
            String totalHoursText = PlaceholderAPI.setPlaceholders(player, "%statistic_hours_played%").trim();
            long totalHours = parsePlaceholderNumber(totalHoursText);
            if (totalHours >= 0L && totalHours > 0L) return Math.multiplyExact(totalHours, 3600L);

            if (days == 0L && hours == 0L && seconds == 0L && totalHours == 0L) return 0L;

            if (!papiExpansionWarningShown) {
                papiExpansionWarningShown = true;
                getLogger().warning("Statistic Expansion nie zwróciło liczb. Otrzymano days='" + daysText
                        + "', hours='" + hoursText + "', seconds='" + secondsText
                        + "', totalHours='" + totalHoursText
                        + "'. Sprawdź /papi parse <nick> %statistic_time_played:days% i %statistic_time_played:hours%.");
            }
            return -1L;
        } catch (Exception error) {
            if (!papiExpansionWarningShown) {
                papiExpansionWarningShown = true;
                getLogger().warning("Nie udało się odczytać czasu gry przez PlaceholderAPI: " + error.getMessage());
            }
            return -1L;
        }
    }

    private long parsePlaceholderNumber(String value) {
        if (value == null || !value.matches("\\d+")) return -1L;
        try { return Long.parseLong(value); }
        catch (NumberFormatException ignored) { return -1L; }
    }

    private void syncUhcStatsFromPlaceholders(Player player) {
        if (!placeholderApiEnabled || player == null) return;

        String timeText = PlaceholderAPI.setPlaceholders(player, "%UHC_timeplayed%");
        String killsText = PlaceholderAPI.setPlaceholders(player, "%UHC_botkilled%");
        String deathsText = PlaceholderAPI.setPlaceholders(player, "%UHC_death%");

        long playtime = parseUhcDuration(timeText);
        long kills = parseUhcCounter(killsText);
        long deaths = parseUhcCounter(deathsText);

        if (playtime < 0L || kills < 0L || deaths < 0L) {
            if (!uhcPlaceholderWarningShown) {
                uhcPlaceholderWarningShown = true;
                getLogger().warning("Nie udało się odczytać wszystkich placeholderów UHC. Otrzymano: timeplayed='"
                        + safePlaceholderText(timeText) + "', botkilled='" + safePlaceholderText(killsText)
                        + "', death='" + safePlaceholderText(deathsText)
                        + "'. Sprawdź /papi parse <nick> %UHC_timeplayed%, %UHC_botkilled%, %UHC_death%.");
            }
        } else {
            uhcPlaceholderWarningShown = false;
        }

        PlayerData data = getUhcData(player);
        if (playtime >= 0L) data.playtimeSeconds = playtime;
        if (kills >= 0L) data.kills = kills;
        if (deaths >= 0L) data.deaths = deaths;

        // Dodatkowe statystyki per tryb Sword Bot pochodzą bezpośrednio z PAPI.
        for (String[] mapping : UHC_MODE_PLACEHOLDERS) {
            long count = parseUhcCounter(PlaceholderAPI.setPlaceholders(player, mapping[1]));
            if (count >= 0L) data.gameModeStats.put(mapping[0], count);
        }
    }

    private long parseUhcCounter(String value) {
        if (value == null) return -1L;
        String cleaned = value.replaceAll("(?i)§[0-9A-FK-ORX]", "")
                .replace(",", "").replace(" ", "").trim();
        return parsePlaceholderNumber(cleaned);
    }

    /**
     * Obsługuje format placeholdera, np. "1d 2h 10m", "35m" lub "2h 10m".
     * Dopuszcza również samą liczbę sekund, jeśli expansion zwraca czas liczbowo.
     */
    private long parseUhcDuration(String value) {
        if (value == null) return -1L;
        String normalized = value.replaceAll("(?i)§[0-9A-FK-ORX]", "")
                .toLowerCase(Locale.ROOT).replaceAll("\\s+", "").trim();
        if (normalized.isEmpty() || normalized.contains("%")) return -1L;
        if (normalized.matches("\\d+")) return parsePlaceholderNumber(normalized);

        Matcher matcher = Pattern.compile("(\\d+)([dhms])").matcher(normalized);
        StringBuilder matched = new StringBuilder();
        long seconds = 0L;
        boolean found = false;
        try {
            while (matcher.find()) {
                if (matcher.start() != matched.length()) return -1L;
                long amount = Long.parseLong(matcher.group(1));
                long multiplier = switch (matcher.group(2)) {
                    case "d" -> 86400L;
                    case "h" -> 3600L;
                    case "m" -> 60L;
                    case "s" -> 1L;
                    default -> 0L;
                };
                seconds = Math.addExact(seconds, Math.multiplyExact(amount, multiplier));
                matched.append(matcher.group());
                found = true;
            }
        } catch (ArithmeticException | NumberFormatException ignored) {
            return -1L;
        }
        return found && matched.toString().equals(normalized) ? seconds : -1L;
    }

    private String safePlaceholderText(String value) {
        if (value == null) return "null";
        String cleaned = value.replaceAll("[\\r\\n]", " ").trim();
        return cleaned.length() <= 80 ? cleaned : cleaned.substring(0, 80);
    }

    private void loadSettings() {
        FileConfiguration config = getConfig();
        apiUrl = trimTrailingSlash(config.getString("api.url", "https://tornadomc.onrender.com"));
        apiSecret = config.getString("api.secret", "").trim();
        if (apiSecret.isBlank() || apiSecret.equalsIgnoreCase("CHANGE_ME")) {
            String environmentSecret = System.getenv("MINECRAFT_STATS_SECRET");
            if (environmentSecret != null && !environmentSecret.isBlank()) {
                apiSecret = environmentSecret.trim();
                getLogger().info("Sekret API został pobrany ze zmiennej środowiskowej MINECRAFT_STATS_SECRET.");
            }
        }
        long configuredSyncSeconds = config.getLong("sync-interval-seconds", DEFAULT_SYNC_SECONDS);
        // Starsze wersje ustawialy 60 sekund jako domyslne; po aktualizacji
        // zamieniamy tylko te domyslna wartosc, pozostawiajac wlasne ustawienia.
        if (configuredSyncSeconds == 60L) {
            configuredSyncSeconds = DEFAULT_SYNC_SECONDS;
            config.set("sync-interval-seconds", DEFAULT_SYNC_SECONDS);
            saveConfig();
            getLogger().info("Zmieniono domyslny interwal synchronizacji z 60 s na 10 s.");
        }
        syncSeconds = Math.max(5L, configuredSyncSeconds);
        List<String> worlds = config.getStringList("mode.worlds");
        if (worlds.isEmpty()) worlds = Arrays.asList("anarchiaffa", "world_nether", "world_the_end");
        Set<String> normalized = ConcurrentHashMap.newKeySet();
        for (String world : worlds) {
            if (world != null && !world.isBlank()) normalized.add(world.toLowerCase(Locale.ROOT));
        }
        modeWorlds = Collections.unmodifiableSet(normalized);
        playtimeWorlds = normalizeWorlds(config.getStringList("playtime.anarchiaffa-worlds"), Collections.singletonList("anarchiaffa"));
        uhcWorlds = normalizeWorlds(config.getStringList("uhc.worlds"), Collections.singletonList("pvp_bot"));
    }

    private Set<String> normalizeWorlds(List<String> configured, List<String> fallback) {
        List<String> source = configured == null || configured.isEmpty() ? fallback : configured;
        Set<String> result = ConcurrentHashMap.newKeySet();
        for (String world : source) if (world != null && !world.isBlank()) result.add(world.trim().toLowerCase(Locale.ROOT));
        return Collections.unmodifiableSet(result);
    }

    private boolean isPlaytimeWorld(World world) {
        return world != null && playtimeWorlds.contains(world.getName().toLowerCase(Locale.ROOT));
    }

    private boolean isUhcWorld(World world) {
        return world != null && uhcWorlds.contains(world.getName().toLowerCase(Locale.ROOT));
    }

    @EventHandler
    public void onJoin(PlayerJoinEvent event) {
        Player player = event.getPlayer();
        long now = System.currentTimeMillis();
        if (isModeWorld(player.getWorld())) {
            PlayerData data = getData(player);
            if (data.firstJoined <= 0L) data.firstJoined = now;
            data.username = player.getName();
            data.lastSeen = now;
            updatePlaytime(player);
            saveProfiles();
            sendProfile(buildPayload(player, data));
        } else updatePlaytime(player);

        if (isUhcWorld(player.getWorld())) {
            PlayerData data = getUhcData(player);
            if (data.firstJoined <= 0L) data.firstJoined = now;
            data.username = player.getName();
            data.lastSeen = now;
            updateUhcPlaytime(player);
            syncUhcStatsFromPlaceholders(player);
            saveProfiles();
            sendProfile(buildUhcPayload(player, data));
        } else updateUhcPlaytime(player);
    }

    @EventHandler
    public void onWorldChange(PlayerChangedWorldEvent event) {
        Player player = event.getPlayer();
        updatePlaytime(player);
        updateUhcPlaytime(player);
        long now = System.currentTimeMillis();
        if (isModeWorld(player.getWorld())) {
            PlayerData data = getData(player);
            if (data.firstJoined <= 0L) data.firstJoined = now;
            data.username = player.getName();
            data.lastSeen = now;
            sendProfile(buildPayload(player, data));
        }
        if (isUhcWorld(player.getWorld())) {
            PlayerData data = getUhcData(player);
            if (data.firstJoined <= 0L) data.firstJoined = now;
            data.username = player.getName();
            data.lastSeen = now;
            syncUhcStatsFromPlaceholders(player);
            sendProfile(buildUhcPayload(player, data));
        }
        saveProfiles();
    }

    @EventHandler
    public void onQuit(PlayerQuitEvent event) {
        Player player = event.getPlayer();
        updatePlaytime(player);
        updateUhcPlaytime(player);
        long now = System.currentTimeMillis();
        if (isModeWorld(player.getWorld())) {
            PlayerData data = getData(player);
            data.lastSeen = now;
            saveProfiles();
            sendProfile(buildPayload(player, data));
        }
        if (isUhcWorld(player.getWorld())) {
            PlayerData data = getUhcData(player);
            data.lastSeen = now;
            syncUhcStatsFromPlaceholders(player);
            saveProfiles();
            sendProfile(buildUhcPayload(player, data));
        }
        playtimeCheckpoints.remove(player.getUniqueId());
        uhcPlaytimeCheckpoints.remove(player.getUniqueId());
    }

    @EventHandler
    public void onPlayerDeath(PlayerDeathEvent event) {
        Player victim = event.getEntity();

        if (!isModeWorld(victim.getWorld())) return;
        PlayerData victimData = getData(victim);
        victimData.deaths++;
        victimData.currentStreak = 0;
        victimData.lastSeen = System.currentTimeMillis();
        Player killer = victim.getKiller();
        if (killer != null && !killer.getUniqueId().equals(victim.getUniqueId()) && isModeWorld(killer.getWorld())) {
            PlayerData killerData = getData(killer);
            killerData.kills++;
            addRecentEvent(killerData.recentVictims, victim.getName());
            addRecentEvent(victimData.recentKillers, killer.getName());
            killerData.currentStreak++;
            killerData.bestStreak = Math.max(killerData.bestStreak, killerData.currentStreak);
            killerData.username = killer.getName();
            killerData.lastSeen = System.currentTimeMillis();
        }
        saveProfiles();
    }

    @EventHandler
    public void onBlockBreak(BlockBreakEvent event) {
        if (isModeWorld(event.getPlayer().getWorld())) getData(event.getPlayer()).blocksBroken++;
    }

    @EventHandler
    public void onBlockPlace(BlockPlaceEvent event) {
        if (isModeWorld(event.getPlayer().getWorld())) getData(event.getPlayer()).blocksPlaced++;
    }

    @EventHandler
    public void onMobDeath(EntityDeathEvent event) {
        LivingEntity entity = event.getEntity();
        if (entity instanceof Player) return;
        Player killer = entity.getKiller();
        if (killer != null && isModeWorld(killer.getWorld())) getData(killer).mobKills++;
    }

    private void syncOnlinePlayers() {
        sendServerStats();
        List<Map<String, Object>> batch = new ArrayList<>();
        for (Player player : Bukkit.getOnlinePlayers()) {
            if (isModeWorld(player.getWorld())) {
                updatePlaytime(player);
                PlayerData data = getData(player);
                data.username = player.getName();
                data.lastSeen = System.currentTimeMillis();
                batch.add(buildPayload(player, data));
            } else updatePlaytime(player);

            if (isUhcWorld(player.getWorld())) {
                updateUhcPlaytime(player);
                syncUhcStatsFromPlaceholders(player);
                PlayerData data = getUhcData(player);
                data.username = player.getName();
                data.lastSeen = System.currentTimeMillis();
                batch.add(buildUhcPayload(player, data));
            } else updateUhcPlaytime(player);
        }
        saveProfiles();
        for (Map<String, Object> payload : batch) sendProfile(payload);
    }

    private void updatePlaytime(Player player) {
        UUID uuid = player.getUniqueId();
        long now = System.currentTimeMillis();
        Long previous = playtimeCheckpoints.remove(uuid);
        if (previous != null) {
            long elapsed = Math.max(0L, Math.min(600L, (now - previous) / 1000L));
            if (elapsed > 0L) {
                PlayerData data = getData(player);
                data.playtimeSeconds += elapsed;
                data.activitySeconds.merge(LocalDate.now().toString(), elapsed, Long::sum);
                pruneActivity(data);
            }
        }
        if (isPlaytimeWorld(player.getWorld())) playtimeCheckpoints.put(uuid, now);
    }

    private void updateUhcPlaytime(Player player) {
        UUID uuid = player.getUniqueId();
        long now = System.currentTimeMillis();
        Long previous = uhcPlaytimeCheckpoints.remove(uuid);
        if (previous != null) {
            long elapsed = Math.max(0L, Math.min(600L, (now - previous) / 1000L));
            if (elapsed > 0L) {
                PlayerData data = getUhcData(player);
                data.activitySeconds.merge(LocalDate.now().toString(), elapsed, Long::sum);
                pruneActivity(data);
            }
        }
        if (isUhcWorld(player.getWorld())) uhcPlaytimeCheckpoints.put(uuid, now);
    }

    private void pruneActivity(PlayerData data) {
        LocalDate cutoff = LocalDate.now().minusDays(29);
        data.activitySeconds.keySet().removeIf(date -> {
            try { return LocalDate.parse(date).isBefore(cutoff); }
            catch (Exception ignored) { return true; }
        });
    }

    private PlayerData getData(Player player) {
        PlayerData data = profiles.computeIfAbsent(player.getUniqueId(), ignored -> new PlayerData());
        data.username = player.getName();
        if (data.firstJoined <= 0L) {
            long first = player.getFirstPlayed();
            data.firstJoined = first > 0L ? first : System.currentTimeMillis();
        }
        return data;
    }

    private PlayerData getUhcData(Player player) {
        PlayerData data = uhcProfiles.computeIfAbsent(player.getUniqueId(), ignored -> new PlayerData());
        data.username = player.getName();
        if (data.firstJoined <= 0L) data.firstJoined = System.currentTimeMillis();
        return data;
    }

    private Map<String, Object> buildPayload(Player player, PlayerData data) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("mode", MODE_ID);
        payload.put("uuid", player.getUniqueId().toString());
        payload.put("username", player.getName());
        payload.put("kills", data.kills);
        payload.put("deaths", data.deaths);
        payload.put("killstreak", data.currentStreak);
        payload.put("bestKillstreak", data.bestStreak);
        payload.put("blocksBroken", data.blocksBroken);
        payload.put("blocksPlaced", data.blocksPlaced);
        payload.put("mobKills", data.mobKills);
        payload.put("playtimeSeconds", data.playtimeSeconds);
        Double balance = readVaultBalance(player);
        payload.put("money", balance != null && Double.isFinite(balance) ? Math.max(0D, balance) : null);
        payload.put("firstJoined", data.firstJoined);
        payload.put("lastSeen", data.lastSeen);
        payload.put("dailyActivity", activityList(data));
        payload.put("recentVictims", recentEventsList(data.recentVictims));
        payload.put("recentKillers", recentEventsList(data.recentKillers));
        return payload;
    }

    private Map<String, Object> buildUhcPayload(Player player, PlayerData data) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("mode", "uhc");
        payload.put("uuid", player.getUniqueId().toString());
        payload.put("username", player.getName());
        payload.put("kills", data.kills);
        payload.put("deaths", data.deaths);
        payload.put("killstreak", 0L);
        payload.put("bestKillstreak", 0L);
        payload.put("blocksBroken", 0L);
        payload.put("blocksPlaced", 0L);
        payload.put("mobKills", 0L);
        payload.put("playtimeSeconds", data.playtimeSeconds);
        payload.put("money", null);
        payload.put("firstJoined", data.firstJoined);
        payload.put("lastSeen", data.lastSeen);
        payload.put("dailyActivity", activityList(data));
        payload.put("recentVictims", recentEventsList(data.recentVictims));
        payload.put("recentKillers", recentEventsList(data.recentKillers));
        Map<String, Object> gameModeStats = new LinkedHashMap<>();
        for (String[] mapping : UHC_MODE_PLACEHOLDERS) {
            gameModeStats.put(mapping[0], data.gameModeStats.getOrDefault(mapping[0], 0L));
        }
        payload.put("gameModeStats", gameModeStats);
        return payload;
    }

    private List<Map<String, Object>> activityList(PlayerData data) {
        List<Map<String, Object>> activity = new ArrayList<>();
        data.activitySeconds.entrySet().stream().sorted(Map.Entry.comparingByKey()).forEach(entry -> {
            Map<String, Object> day = new LinkedHashMap<>();
            day.put("date", entry.getKey());
            day.put("seconds", entry.getValue());
            activity.add(day);
        });
        return activity;
    }

    private void addRecentEvent(List<RecentPlayerEvent> events, String username) {
        if (username == null || !username.matches("[A-Za-z0-9_]{3,16}")) return;
        events.add(0, new RecentPlayerEvent(username, System.currentTimeMillis()));
        while (events.size() > 5) events.remove(events.size() - 1);
    }

    private List<Map<String, Object>> recentEventsList(List<RecentPlayerEvent> events) {
        List<Map<String, Object>> result = new ArrayList<>();
        for (RecentPlayerEvent event : events) {
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("username", event.username);
            item.put("timestamp", event.timestamp);
            result.add(item);
        }
        return result;
    }

    private String encodeRecentEvents(List<RecentPlayerEvent> events) {
        StringBuilder encoded = new StringBuilder();
        for (RecentPlayerEvent event : events) {
            if (encoded.length() > 0) encoded.append(',');
            encoded.append(event.username).append('|').append(event.timestamp);
        }
        return encoded.toString();
    }

    private void loadRecentEvents(List<RecentPlayerEvent> target, String encoded) {
        target.clear();
        if (encoded == null || encoded.isBlank()) return;
        for (String entry : encoded.split(",")) {
            String[] parts = entry.split("\\|", 2);
            if (parts.length != 2 || !parts[0].matches("[A-Za-z0-9_]{3,16}")) continue;
            try {
                long timestamp = Long.parseLong(parts[1]);
                if (timestamp > 0) target.add(new RecentPlayerEvent(parts[0], timestamp));
            } catch (NumberFormatException ignored) {
                // Pomijamy uszkodzony wpis lokalnego pliku.
            }
            if (target.size() >= 5) break;
        }
    }

    /** Vault is optional. Reflection keeps this plugin working when Vault is absent. */
    private Double readVaultBalance(OfflinePlayer player) {
        try {
            Class<?> economyClass = Class.forName("net.milkbowl.vault.economy.Economy");
            Object services = Bukkit.getServicesManager();
            Class<?> servicesType = Class.forName("org.bukkit.plugin.ServicesManager");
            Method registrationMethod = servicesType.getMethod("getRegistration", Class.class);
            Object registration = registrationMethod.invoke(services, economyClass);
            if (registration == null) return null;
            Class<?> registrationType = Class.forName("org.bukkit.plugin.RegisteredServiceProvider");
            Object provider = registrationType.getMethod("getProvider").invoke(registration);
            Method balanceMethod = economyClass.getMethod("getBalance", OfflinePlayer.class);
            Object result = balanceMethod.invoke(provider, player);
            return result instanceof Number ? ((Number) result).doubleValue() : null;
        } catch (ClassNotFoundException ignored) {
            return null;
        } catch (Exception error) {
            getLogger().fine("Nie można pobrać salda Vault: " + error.getMessage());
            return null;
        }
    }

    private boolean isModeWorld(World world) {
        return world != null && modeWorlds.contains(world.getName().toLowerCase(Locale.ROOT));
    }

    /**
     * Wysyla globalna liczbe graczy online i limit slotow do API strony glownej.
     * Endpoint: POST /api/minecraft/stats
     */
    private void sendServerStats() {
        if (apiSecret.isBlank() || apiSecret.equalsIgnoreCase("CHANGE_ME")) return;

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("online", Bukkit.getOnlinePlayers().size());
        payload.put("max", Bukkit.getMaxPlayers());

        String body = toJson(payload);
        HttpRequest request = HttpRequest.newBuilder()
                .uri(URI.create(apiUrl + "/api/minecraft/stats"))
                .timeout(Duration.ofSeconds(15))
                .header("Content-Type", "application/json; charset=utf-8")
                .header("X-Minecraft-Stats-Key", apiSecret)
                .POST(HttpRequest.BodyPublishers.ofString(body, StandardCharsets.UTF_8))
                .build();

        Bukkit.getScheduler().runTaskAsynchronously(this, () -> {
            try {
                HttpResponse<String> response = http.send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
                if (response.statusCode() < 200 || response.statusCode() >= 300) {
                    getLogger().warning("API statystyk serwera zwrocilo HTTP " + response.statusCode() + ": " + response.body());
                }
            } catch (Exception error) {
                getLogger().warning("Blad wysylania statystyk serwera: " + error.getMessage());
            }
        });
    }

    private void sendProfile(Map<String, Object> payload) {
        if (apiSecret.isBlank() || apiSecret.equalsIgnoreCase("CHANGE_ME")) return;
        String body = toJson(payload);
        if (body.getBytes(StandardCharsets.UTF_8).length > 115_000) {
            getLogger().warning("Pominięto synchronizację profilu " + payload.get("username") + ": dane profilu są zbyt duże.");
            return;
        }
        HttpRequest request = HttpRequest.newBuilder()
                .uri(URI.create(apiUrl + "/api/minecraft/player-stats"))
                .timeout(Duration.ofSeconds(15))
                .header("Content-Type", "application/json; charset=utf-8")
                .header("X-Minecraft-Stats-Key", apiSecret)
                .POST(HttpRequest.BodyPublishers.ofString(body, StandardCharsets.UTF_8))
                .build();
        Bukkit.getScheduler().runTaskAsynchronously(this, () -> {
            try {
                HttpResponse<String> response = http.send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
                if (response.statusCode() < 200 || response.statusCode() >= 300) {
                    getLogger().warning("API profilu gracza zwróciło HTTP " + response.statusCode() + ": " + response.body());
                }
            } catch (Exception error) {
                getLogger().warning("Błąd synchronizacji profilu " + payload.get("username") + ": " + error.getMessage());
            }
        });
    }

    private String toJson(Object value) {
        if (value == null) return "null";
        if (value instanceof String || value instanceof Character) return quote(String.valueOf(value));
        if (value instanceof Number || value instanceof Boolean) return String.valueOf(value);
        if (value instanceof Map<?, ?> map) {
            StringBuilder out = new StringBuilder("{");
            boolean first = true;
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                if (!first) out.append(',');
                first = false;
                out.append(quote(String.valueOf(entry.getKey()))).append(':').append(toJson(entry.getValue()));
            }
            return out.append('}').toString();
        }
        if (value instanceof Iterable<?> values) {
            StringBuilder out = new StringBuilder("[");
            boolean first = true;
            for (Object element : values) {
                if (!first) out.append(',');
                first = false;
                out.append(toJson(element));
            }
            return out.append(']').toString();
        }
        return quote(String.valueOf(value));
    }

    private String limitText(String value, int maxLength) {
        if (value == null) return "";
        return value.length() <= maxLength ? value : value.substring(0, maxLength);
    }

    private String quote(String text) {
        StringBuilder out = new StringBuilder("\"");
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            switch (c) {
                case '"' -> out.append("\\\"");
                case '\\' -> out.append("\\\\");
                case '\b' -> out.append("\\b");
                case '\f' -> out.append("\\f");
                case '\n' -> out.append("\\n");
                case '\r' -> out.append("\\r");
                case '\t' -> out.append("\\t");
                default -> {
                    if (c < 0x20) out.append(String.format("\\u%04x", (int) c));
                    else out.append(c);
                }
            }
        }
        return out.append('"').toString();
    }

    private void loadProfiles() {
        if (!dataFile.exists()) return;
        Properties properties = new Properties();
        try (FileInputStream input = new FileInputStream(dataFile)) {
            properties.load(input);
            for (String key : properties.stringPropertyNames()) {
                if (!key.endsWith(".username") || key.endsWith(".uhc.username")) continue;
                String uuidText = key.substring(0, key.length() - ".username".length());
                try { profiles.put(UUID.fromString(uuidText), readPlayerData(properties, uuidText + ".")); }
                catch (IllegalArgumentException ignored) { getLogger().warning("Pominięto nieprawidłowy UUID: " + uuidText); }
            }
            for (String key : properties.stringPropertyNames()) {
                if (!key.endsWith(".uhc.username")) continue;
                String uuidText = key.substring(0, key.length() - ".uhc.username".length());
                try { uhcProfiles.put(UUID.fromString(uuidText), readPlayerData(properties, uuidText + ".uhc.")); }
                catch (IllegalArgumentException ignored) { getLogger().warning("Pominięto nieprawidłowy UUID UHC: " + uuidText); }
            }
            getLogger().info("Wczytano profile: AnarchiaFFA=" + profiles.size() + ", UHC=" + uhcProfiles.size());
        } catch (Exception error) {
            getLogger().severe("Nie udało się wczytać player-data.properties: " + error.getMessage());
        }
    }

    private PlayerData readPlayerData(Properties properties, String prefix) {
        PlayerData data = new PlayerData();
        data.username = properties.getProperty(prefix + "username", "Unknown");
        data.kills = parseLong(properties, prefix + "kills");
        data.deaths = parseLong(properties, prefix + "deaths");
        data.currentStreak = parseLong(properties, prefix + "currentStreak");
        data.bestStreak = parseLong(properties, prefix + "bestStreak");
        data.blocksBroken = parseLong(properties, prefix + "blocksBroken");
        data.blocksPlaced = parseLong(properties, prefix + "blocksPlaced");
        data.mobKills = parseLong(properties, prefix + "mobKills");
        data.playtimeSeconds = parseLong(properties, prefix + "playtimeSeconds");
        for (String[] mapping : UHC_MODE_PLACEHOLDERS) {
            data.gameModeStats.put(mapping[0], parseLong(properties, prefix + "gameModeStats." + mapping[0]));
        }
        data.firstJoined = parseLong(properties, prefix + "firstJoined");
        data.lastSeen = parseLong(properties, prefix + "lastSeen");
        for (String property : properties.stringPropertyNames()) {
            if (property.startsWith(prefix + "activity.")) {
                String day = property.substring((prefix + "activity.").length());
                data.activitySeconds.put(day, parseLong(properties, property));
            }
        }
        loadRecentEvents(data.recentVictims, properties.getProperty(prefix + "recentVictims", ""));
        loadRecentEvents(data.recentKillers, properties.getProperty(prefix + "recentKillers", ""));
        return data;
    }

    private long parseLong(Properties properties, String key) {
        try { return Long.parseLong(properties.getProperty(key, "0")); }
        catch (NumberFormatException ignored) { return 0L; }
    }

    private synchronized void saveProfiles() {
        if (dataFile == null) return;
        if (!getDataFolder().exists() && !getDataFolder().mkdirs()) {
            getLogger().warning("Nie można utworzyć folderu danych pluginu.");
            return;
        }
        Properties properties = new Properties();
        for (Map.Entry<UUID, PlayerData> entry : profiles.entrySet()) writePlayerData(properties, entry.getKey() + ".", entry.getValue());
        for (Map.Entry<UUID, PlayerData> entry : uhcProfiles.entrySet()) writePlayerData(properties, entry.getKey() + ".uhc.", entry.getValue());
        try (FileOutputStream output = new FileOutputStream(dataFile)) {
            properties.store(output, "TornadoMC PlayerStats - AnarchiaFFA and UHC backup");
        } catch (Exception error) {
            getLogger().severe("Nie udało się zapisać player-data.properties: " + error.getMessage());
        }
    }

    private void writePlayerData(Properties properties, String prefix, PlayerData data) {
        properties.setProperty(prefix + "username", data.username == null ? "Unknown" : data.username);
        properties.setProperty(prefix + "kills", String.valueOf(data.kills));
        properties.setProperty(prefix + "deaths", String.valueOf(data.deaths));
        properties.setProperty(prefix + "currentStreak", String.valueOf(data.currentStreak));
        properties.setProperty(prefix + "bestStreak", String.valueOf(data.bestStreak));
        properties.setProperty(prefix + "blocksBroken", String.valueOf(data.blocksBroken));
        properties.setProperty(prefix + "blocksPlaced", String.valueOf(data.blocksPlaced));
        properties.setProperty(prefix + "mobKills", String.valueOf(data.mobKills));
        properties.setProperty(prefix + "playtimeSeconds", String.valueOf(data.playtimeSeconds));
        for (String[] mapping : UHC_MODE_PLACEHOLDERS) {
            properties.setProperty(prefix + "gameModeStats." + mapping[0],
                    String.valueOf(data.gameModeStats.getOrDefault(mapping[0], 0L)));
        }
        properties.setProperty(prefix + "firstJoined", String.valueOf(data.firstJoined));
        properties.setProperty(prefix + "lastSeen", String.valueOf(data.lastSeen));
        data.activitySeconds.forEach((day, seconds) -> properties.setProperty(prefix + "activity." + day, String.valueOf(seconds)));
        properties.setProperty(prefix + "recentVictims", encodeRecentEvents(data.recentVictims));
        properties.setProperty(prefix + "recentKillers", encodeRecentEvents(data.recentKillers));
    }


    private static String formatDuration(long seconds) {
        long minutesTotal = Math.max(0L, seconds) / 60L;
        long days = minutesTotal / 1440L;
        long hours = (minutesTotal % 1440L) / 60L;
        long minutes = minutesTotal % 60L;
        StringBuilder text = new StringBuilder();
        if (days > 0L) text.append(days).append("d ");
        text.append(hours).append("h ").append(minutes).append("m");
        return text.toString();
    }

    private String trimTrailingSlash(String value) {
        String result = value == null ? "" : value.trim();
        while (result.endsWith("/")) result = result.substring(0, result.length() - 1);
        return result;
    }

    private static final class RecentPlayerEvent {
        private final String username;
        private final long timestamp;

        private RecentPlayerEvent(String username, long timestamp) {
            this.username = username;
            this.timestamp = timestamp;
        }
    }

    private static final class PlayerData {
        private String username = "Unknown";
        private long kills, deaths, currentStreak, bestStreak;
        private long blocksBroken, blocksPlaced, mobKills, playtimeSeconds;
        private long firstJoined, lastSeen;
        private final Map<String, Long> gameModeStats = new LinkedHashMap<>();
        private final Map<String, Long> activitySeconds = new TreeMap<>();
        private final List<RecentPlayerEvent> recentVictims = new ArrayList<>();
        private final List<RecentPlayerEvent> recentKillers = new ArrayList<>();
    }
}
