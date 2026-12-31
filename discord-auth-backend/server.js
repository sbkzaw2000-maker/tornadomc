'use strict';

require('dotenv').config();

const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { Pool } = require('pg');
const {
  Client,
  Events,
  GatewayIntentBits
} = require('discord.js');

const {
  attachWebsiteAdminRoutes,
  initializeWebsiteAdmin
} = require('./website-admin');
const {
  initializeRedeemCodes,
  attachRedeemPluginRoutes,
  attachRedeemUserRoutes
} = require('./redeem-codes');
const { initializeSiteContent, attachSiteContentRoutes } = require('./site-content');
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const helmet = require('helmet');

const requiredEnvironment = [
  'DATABASE_URL',
  'FRONTEND_ORIGIN',
  'FRONTEND_URL',
  'API_BASE_URL',
  'DISCORD_CLIENT_ID',
  'DISCORD_CLIENT_SECRET',
  'DISCORD_BOT_TOKEN',
  'DISCORD_GUILD_ID',
  'ADMIN_ROLE_ID',
  'TICKET_STAFF_ROLE_ID'
];

for (const name of requiredEnvironment) {
  if (!process.env[name]) {
    throw new Error(
      `Missing required environment variable: ${name}`
    );
  }
}

const frontendOrigin = new URL(
  process.env.FRONTEND_ORIGIN
).origin;

const frontendUrl = new URL(
  process.env.FRONTEND_URL
).toString();

const apiBaseUrl = new URL(
  process.env.API_BASE_URL
).toString().replace(/\/$/, '');

const redirectUri = `${apiBaseUrl}/api/discord/callback`;

const discordChannelId = process.env.DISCORD_CHANNEL_ID;

// Nowa nazwa odcina stare ciasteczka po rotacji sesji.
const cookieName = 'tornadomc_session_v2';

const sessionLifetimeMs = 24 * 60 * 60 * 1000;
const rememberedSessionLifetimeMs = 30 * 24 * 60 * 60 * 1000;

const sameSite = (
  process.env.SESSION_SAME_SITE || 'none'
).toLowerCase();

if (!/^\d{17,20}$/.test(discordChannelId)) {
  throw new Error(
    'DISCORD_CHANNEL_ID musi być pełnym numerycznym ID kanału Discord.'
  );
}

if (!['lax', 'strict', 'none'].includes(sameSite)) {
  throw new Error(
    'SESSION_SAME_SITE musi mieć wartość lax, strict lub none.'
  );
}

if (
  sameSite === 'none' &&
  process.env.NODE_ENV === 'production' &&
  !apiBaseUrl.startsWith('https://')
) {
  throw new Error(
    'SESSION_SAME_SITE=none wymaga HTTPS w produkcji.'
  );
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000
});

pool.on('error', (error) => {
  console.error(
    'Unexpected PostgreSQL pool error:',
    error
  );
});

async function initializeDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id BIGSERIAL PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT,
      discord_id TEXT UNIQUE,
      discord_username TEXT,
      discord_global_name TEXT,
      created_at BIGINT NOT NULL
    );

    ALTER TABLE users ADD COLUMN IF NOT EXISTS discord_username TEXT;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS discord_global_name TEXT;
    -- Konta tworzone przez Discord OAuth nie mają lokalnego hasła.
    ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;

    -- TornadoMC Minecraft account linking schema.
    ALTER TABLE users ADD COLUMN IF NOT EXISTS minecraft_uuid TEXT;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS minecraft_username TEXT;
    CREATE UNIQUE INDEX IF NOT EXISTS users_minecraft_uuid_unique
      ON users(minecraft_uuid) WHERE minecraft_uuid IS NOT NULL;

    CREATE TABLE IF NOT EXISTS minecraft_link_codes (
      code_hash TEXT PRIMARY KEY,
      minecraft_uuid TEXT NOT NULL,
      minecraft_username TEXT NOT NULL,
      expires_at BIGINT NOT NULL,
      created_at BIGINT NOT NULL,
      used_at BIGINT,
      used_by BIGINT REFERENCES users(id) ON DELETE SET NULL
    );
    CREATE INDEX IF NOT EXISTS minecraft_link_codes_expiry
      ON minecraft_link_codes(expires_at);
    CREATE INDEX IF NOT EXISTS minecraft_link_codes_player_pending
      ON minecraft_link_codes(minecraft_uuid) WHERE used_at IS NULL;

    CREATE TABLE IF NOT EXISTS minecraft_server_stats (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      online_players INTEGER NOT NULL DEFAULT 0,
      max_players INTEGER NOT NULL DEFAULT 0,
      peak_players INTEGER NOT NULL DEFAULT 0,
      updated_at BIGINT NOT NULL DEFAULT 0
    );
    INSERT INTO minecraft_server_stats (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

    
    -- Publiczny profil gracza dla trybu AnarchiaFFA.
    CREATE TABLE IF NOT EXISTS minecraft_player_profiles (
      minecraft_uuid TEXT PRIMARY KEY,
      username TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'anarchiaffa',
      kills BIGINT NOT NULL DEFAULT 0,
      deaths BIGINT NOT NULL DEFAULT 0,
      killstreak BIGINT NOT NULL DEFAULT 0,
      best_killstreak BIGINT NOT NULL DEFAULT 0,
      blocks_broken BIGINT NOT NULL DEFAULT 0,
      blocks_placed BIGINT NOT NULL DEFAULT 0,
      mob_kills BIGINT NOT NULL DEFAULT 0,
      playtime_seconds BIGINT NOT NULL DEFAULT 0,
      money NUMERIC(20, 2),
      first_joined BIGINT NOT NULL DEFAULT 0,
      last_seen BIGINT NOT NULL DEFAULT 0,
      daily_activity JSONB NOT NULL DEFAULT '[]'::jsonb,
      recent_victims JSONB NOT NULL DEFAULT '[]'::jsonb,
      recent_killers JSONB NOT NULL DEFAULT '[]'::jsonb,
      inventory JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_at BIGINT NOT NULL DEFAULT 0
    );
    ALTER TABLE minecraft_player_profiles
      ADD COLUMN IF NOT EXISTS recent_victims JSONB NOT NULL DEFAULT '[]'::jsonb;
    ALTER TABLE minecraft_player_profiles
      ADD COLUMN IF NOT EXISTS recent_killers JSONB NOT NULL DEFAULT '[]'::jsonb;
    CREATE INDEX IF NOT EXISTS minecraft_player_profiles_username_lower
      ON minecraft_player_profiles (LOWER(username));
    CREATE INDEX IF NOT EXISTS minecraft_player_profiles_mode_kills
      ON minecraft_player_profiles (mode, kills DESC);

    ALTER TABLE minecraft_player_profiles
      ADD COLUMN IF NOT EXISTS game_mode_stats JSONB NOT NULL DEFAULT '{}'::jsonb;

    CREATE TABLE IF NOT EXISTS minecraft_uhc_player_profiles (
      LIKE minecraft_player_profiles INCLUDING ALL
    );
    ALTER TABLE minecraft_uhc_player_profiles
      ADD COLUMN IF NOT EXISTS game_mode_stats JSONB NOT NULL DEFAULT '{}'::jsonb;

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id BIGINT REFERENCES users(id) ON DELETE CASCADE,
      csrf_token TEXT NOT NULL,
      expires_at BIGINT NOT NULL,
      remember_me BOOLEAN NOT NULL DEFAULT FALSE
    );
    ALTER TABLE sessions ADD COLUMN IF NOT EXISTS remember_me BOOLEAN NOT NULL DEFAULT FALSE;

    CREATE TABLE IF NOT EXISTS discord_oauth_states (
      state_hash TEXT PRIMARY KEY,
      session_hash TEXT,
      user_id BIGINT REFERENCES users(id) ON DELETE CASCADE,
      flow_type TEXT NOT NULL DEFAULT 'link',
      expires_at BIGINT NOT NULL,
      remember_me BOOLEAN NOT NULL DEFAULT FALSE
    );
    ALTER TABLE discord_oauth_states ADD COLUMN IF NOT EXISTS remember_me BOOLEAN NOT NULL DEFAULT FALSE;

    -- Migracja istniejącej tabeli OAuth, która wcześniej obsługiwała tylko łączenie kont.
    ALTER TABLE discord_oauth_states ALTER COLUMN session_hash DROP NOT NULL;
    ALTER TABLE discord_oauth_states ALTER COLUMN user_id DROP NOT NULL;
    ALTER TABLE discord_oauth_states ADD COLUMN IF NOT EXISTS flow_type TEXT NOT NULL DEFAULT 'link';

    -- One-time handoff tickets bridge the Discord top-level callback back to GitHub Pages.
    CREATE TABLE IF NOT EXISTS discord_oauth_tickets (
      ticket_hash TEXT PRIMARY KEY,
      session_hash TEXT,
      user_id BIGINT REFERENCES users(id) ON DELETE CASCADE,
      flow_type TEXT NOT NULL,
      discord_id TEXT,
      discord_username TEXT,
      discord_global_name TEXT,
      expires_at BIGINT NOT NULL,
      remember_me BOOLEAN NOT NULL DEFAULT FALSE
    );
    ALTER TABLE discord_oauth_tickets ADD COLUMN IF NOT EXISTS remember_me BOOLEAN NOT NULL DEFAULT FALSE;

    CREATE INDEX IF NOT EXISTS sessions_expiry
      ON sessions(expires_at);

    CREATE INDEX IF NOT EXISTS oauth_states_expiry
      ON discord_oauth_states(expires_at);
    CREATE INDEX IF NOT EXISTS oauth_tickets_expiry
      ON discord_oauth_tickets(expires_at);
  `);
}

function hash(value) {
  return crypto
    .createHash('sha256')
    .update(value)
    .digest('hex');
}

function timingSafeEqualText(left, right) {
  const leftBuffer = Buffer.from(String(left || ''));
  const rightBuffer = Buffer.from(String(right || ''));

  return (
    leftBuffer.length === rightBuffer.length &&
    crypto.timingSafeEqual(leftBuffer, rightBuffer)
  );
}

function setSessionCookie(res, token, rememberMe = false) {
  // Render API działa po HTTPS, nawet gdy NODE_ENV nie jest ustawione.
  // SameSite=None wymaga Secure, a Partitioned pozwala Chrome zachować
  // sesję podczas żądań cross-site z GitHub Pages.
  const secure = apiBaseUrl.startsWith('https://');
  const lifetime = rememberMe ? rememberedSessionLifetimeMs : sessionLifetimeMs;
  const parts = [
    `${cookieName}=${encodeURIComponent(token)}`,
    'Path=/',
    `Max-Age=${Math.floor(lifetime / 1000)}`,
    'HttpOnly',
    `SameSite=${sameSite[0].toUpperCase()}${sameSite.slice(1)}`
  ];

  if (secure) {
    parts.push('Secure');
  }

  if (secure && sameSite === 'none') {
    parts.push('Partitioned');
  }

  res.setHeader(
    'Set-Cookie',
    parts.join('; ')
  );
}

function readCookie(req, name) {
  const cookieHeader = req.headers.cookie || '';

  for (const part of cookieHeader.split(';')) {
    const separator = part.indexOf('=');

    if (
      separator < 0 ||
      part.slice(0, separator).trim() !== name
    ) {
      continue;
    }

    try {
      return decodeURIComponent(
        part.slice(separator + 1).trim()
      );
    } catch {
      return null;
    }
  }

  return null;
}

async function createSession(userId = null, rememberMe = false) {
  const token = crypto.randomBytes(32).toString('base64url');
  const csrfToken = crypto.randomBytes(32).toString('base64url');
  const expiresAt = Date.now() + (rememberMe ? rememberedSessionLifetimeMs : sessionLifetimeMs);
  const tokenHash = hash(token);
  await pool.query(
    `INSERT INTO sessions (token_hash, user_id, csrf_token, expires_at, remember_me)
     VALUES ($1, $2, $3, $4, $5)`,
    [tokenHash, userId, csrfToken, expiresAt, rememberMe]
  );

  return {
    token,
    tokenHash,
    csrfToken,
    userId,
    expiresAt
  };
}

const app = express();

app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use(helmet());

/*
 * CORS
 * DELETE jest potrzebne do trwałego usuwania ticketów.
 */
app.use((req, res, next) => {
  const origin = req.get('origin');

  if (origin && origin !== frontendOrigin) {
    return res.status(403).json({
      error: 'Origin not allowed.'
    });
  }

  if (origin) {
    res.setHeader(
      'Access-Control-Allow-Origin',
      frontendOrigin
    );

    res.setHeader(
      'Access-Control-Allow-Credentials',
      'true'
    );

    res.setHeader('Vary', 'Origin');

    res.setHeader(
      'Access-Control-Allow-Methods',
      'GET, POST, PUT, DELETE, OPTIONS'
    );

    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, X-CSRF-Token, X-Minecraft-Link-Key, X-Minecraft-Stats-Key'
    );
  }

  if (req.method === 'OPTIONS') {
    return res.sendStatus(origin ? 204 : 403);
  }

  next();
});

app.use(express.json({
  limit: '128kb'
}));

// TornadoMC Minecraft link: plugin API.
const minecraftCodeAlphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const minecraftCodeRateLimit = rateLimit({ windowMs: 60 * 1000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false });

app.post('/api/minecraft/link-codes', minecraftCodeRateLimit, async (req, res, next) => {
  try {
    const expectedSecret = String(process.env.MINECRAFT_LINK_SECRET || '');
    if (!expectedSecret) return res.status(503).json({ error: 'Integracja Minecraft nie jest skonfigurowana.' });
    const providedSecret = String(req.get('x-minecraft-link-key') || '');
    if (!timingSafeEqualText(providedSecret, expectedSecret)) {
      return res.status(403).json({ error: 'Nieprawidłowy klucz integracji Minecraft.' });
    }

    const minecraftUuid = typeof req.body.uuid === 'string' ? req.body.uuid.trim().toLowerCase() : '';
    const minecraftUsername = typeof req.body.username === 'string' ? req.body.username.trim() : '';
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(minecraftUuid)) {
      return res.status(400).json({ error: 'Nieprawidłowy UUID Minecraft.' });
    }
    if (!/^[A-Za-z0-9_]{3,16}$/.test(minecraftUsername)) {
      return res.status(400).json({ error: 'Nieprawidłowy nick Minecraft.' });
    }

    const now = Date.now();
    await pool.query(
      'DELETE FROM minecraft_link_codes WHERE minecraft_uuid = $1 AND used_at IS NULL',
      [minecraftUuid]
    );
    await pool.query(
      'DELETE FROM minecraft_link_codes WHERE expires_at < $1 OR (used_at IS NOT NULL AND used_at < $2)',
      [now, now - 7 * 24 * 60 * 60 * 1000]
    );

    let rawCode = '';
    let saved = false;
    for (let attempt = 0; attempt < 5; attempt++) {
      rawCode = Array.from(
        { length: 10 },
        () => minecraftCodeAlphabet[crypto.randomInt(minecraftCodeAlphabet.length)]
      ).join('');

      try {
        await pool.query(
          'INSERT INTO minecraft_link_codes (code_hash, minecraft_uuid, minecraft_username, expires_at, created_at) VALUES ($1, $2, $3, $4, $5)',
          [hash(rawCode), minecraftUuid, minecraftUsername, now + 5 * 60 * 1000, now]
        );
        saved = true;
        break;
      } catch (error) {
        if (error.code !== '23505') throw error;
      }
    }

    if (!saved) throw new Error('Nie udało się wygenerować unikalnego kodu Minecraft.');
    return res.status(201).json({
      code: 'TM-' + rawCode.slice(0, 5) + '-' + rawCode.slice(5),
      expiresIn: 300
    });
  } catch (error) {
    next(error);
  }
});

// Kody nagród: API dla pluginu (klucz MINECRAFT_LINK_SECRET, bez sesji).
attachRedeemPluginRoutes(app, { pool, rateLimit, timingSafeEqualText });

// Publiczne statystyki serwera Minecraft dla strony głównej.
app.get('/api/minecraft/stats', async (req, res, next) => {
  try {
    const result = await pool.query(
      'SELECT online_players, max_players, peak_players, updated_at FROM minecraft_server_stats WHERE id = 1'
    );
    const row = result.rows[0] || {};
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      online: Number(row.online_players || 0),
      max: Number(row.max_players || 0),
      peak: Number(row.peak_players || 0),
      updatedAt: Number(row.updated_at || 0),
      onlineStatus: Number(row.updated_at || 0) > Date.now() - 90000
    });
  } catch (error) { next(error); }
});

// Aktualizacja statystyk wyłącznie z zaufanego pluginu Minecraft.
const minecraftStatsRateLimit = rateLimit({ windowMs: 60 * 1000, limit: 60, standardHeaders: 'draft-8', legacyHeaders: false });
app.post('/api/minecraft/stats', minecraftStatsRateLimit, async (req, res, next) => {
  try {
    const expected = String(process.env.MINECRAFT_STATS_SECRET || '');
    const provided = String(req.get('x-minecraft-stats-key') || '');
    if (!expected) return res.status(503).json({ error: 'Statystyki Minecraft nie są skonfigurowane.' });
    if (!timingSafeEqualText(provided, expected)) return res.status(403).json({ error: 'Nieprawidłowy klucz statystyk.' });
    const online = Number(req.body.online);
    const max = Number(req.body.max);
    if (!Number.isInteger(online) || !Number.isInteger(max) || online < 0 || max < 1 || online > max || max > 100000) {
      return res.status(400).json({ error: 'Nieprawidłowe wartości online/max.' });
    }
    const now = Date.now();
    const result = await pool.query(
      `INSERT INTO minecraft_server_stats
         (id, online_players, max_players, peak_players, updated_at)
       VALUES (1, $1, $2, $1, $3)
       ON CONFLICT (id) DO UPDATE SET
         online_players = EXCLUDED.online_players,
         max_players = EXCLUDED.max_players,
         peak_players = GREATEST(minecraft_server_stats.peak_players, EXCLUDED.online_players),
         updated_at = EXCLUDED.updated_at
       RETURNING online_players, max_players, peak_players, updated_at`,
      [online, max, now]
    );
    const row = result.rows[0];
    if (!row) return res.status(500).json({ error: 'Nie udało się zapisać statystyk Minecraft.' });
    res.json({ ok: true, online: Number(row.online_players), max: Number(row.max_players), peak: Number(row.peak_players), updatedAt: Number(row.updated_at) });
  } catch (error) { next(error); }
});


/*
 * PlayerStats plugin API. Dane są akceptowane wyłącznie dla AnarchiaFFA.
 * Ten endpoint jest przed middleware sesji strony, bo uwierzytelnia się
 * własnym sekretem serwerowym MINECRAFT_STATS_SECRET.
 */
const minecraftPlayerStatsRateLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 600,
  standardHeaders: 'draft-8',
  legacyHeaders: false
});

app.post('/api/minecraft/player-stats', minecraftPlayerStatsRateLimit, async (req, res, next) => {
  try {
    const expected = String(process.env.MINECRAFT_STATS_SECRET || '');
    const provided = String(req.get('x-minecraft-stats-key') || '');
    if (!expected) return res.status(503).json({ error: 'Statystyki Minecraft nie są skonfigurowane.' });
    if (!timingSafeEqualText(provided, expected)) return res.status(403).json({ error: 'Nieprawidłowy klucz statystyk.' });

    const body = req.body || {};
    const mode = typeof body.mode === 'string' ? body.mode.trim().toLowerCase() : '';
    if (!['anarchiaffa','uhc'].includes(mode)) return res.status(400).json({ error: 'Nieobsługiwany tryb statystyk Minecraft.' });
    const table = mode === 'uhc' ? 'minecraft_uhc_player_profiles' : 'minecraft_player_profiles';

    const uuid = typeof body.uuid === 'string' ? body.uuid.trim().toLowerCase() : '';
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(uuid)) return res.status(400).json({ error: 'Nieprawidłowy UUID Minecraft.' });
    if (!/^[A-Za-z0-9_]{3,16}$/.test(username)) return res.status(400).json({ error: 'Nieprawidłowy nick Minecraft.' });

    const integerFields = ['kills','deaths','killstreak','bestKillstreak','blocksBroken','blocksPlaced','mobKills','playtimeSeconds','firstJoined','lastSeen'];
    const values = {};
    for (const field of integerFields) {
      const value = Number(body[field] ?? 0);
      if (!Number.isSafeInteger(value) || value < 0) return res.status(400).json({ error: 'Nieprawidłowa wartość pola: ' + field });
      values[field] = value;
    }

    const gameModeKeys = [
      'netheriteKills','netheriteDeaths','diamondKills','diamondDeaths',
      'ironKills','ironDeaths','axePvpKills','axePvpDeaths','sumoKills','sumoDeaths'
    ];
    const incomingGameModeStats = body.gameModeStats && typeof body.gameModeStats === 'object' && !Array.isArray(body.gameModeStats)
      ? body.gameModeStats : {};
    const gameModeStats = {};
    for (const key of gameModeKeys) {
      const value = Number(incomingGameModeStats[key] ?? 0);
      if (!Number.isSafeInteger(value) || value < 0) {
        return res.status(400).json({ error: 'Nieprawidłowa wartość statystyki Sword Bot: ' + key });
      }
      gameModeStats[key] = value;
    }

    let money = null;
    if (body.money !== null && body.money !== undefined) {
      money = Number(body.money);
      if (!Number.isFinite(money) || money < 0 || money > 1e15) return res.status(400).json({ error: 'Nieprawidłowe saldo gracza.' });
    }

    const dailyActivity = Array.isArray(body.dailyActivity) ? body.dailyActivity.slice(-30) : [];
    for (const day of dailyActivity) {
      if (!day || typeof day.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day.date) ||
          !Number.isSafeInteger(Number(day.seconds)) || Number(day.seconds) < 0 || Number(day.seconds) > 86400) {
        return res.status(400).json({ error: 'Nieprawidłowe dane aktywności dziennej.' });
      }
    }

    const activityJson = JSON.stringify(dailyActivity);
    const normalizeRecentPlayers = value => {
      if (!Array.isArray(value)) return [];
      return value.slice(0, 5).map(entry => {
        const name = entry && typeof entry.username === 'string' ? entry.username.trim() : '';
        const timestamp = Number(entry && entry.timestamp);
        if (!/^[A-Za-z0-9_]{3,16}$/.test(name) || !Number.isSafeInteger(timestamp) || timestamp <= 0 || timestamp > Date.now() + 60000) return null;
        return { username:name, timestamp };
      }).filter(Boolean);
    };
    const recentVictimsJson = JSON.stringify(normalizeRecentPlayers(body.recentVictims));
    const recentKillersJson = JSON.stringify(normalizeRecentPlayers(body.recentKillers));
    const now = Date.now();

    const gameModeStatsJson = JSON.stringify(gameModeStats);
    const result = await pool.query(
      `INSERT INTO ${table}
        (minecraft_uuid,username,mode,kills,deaths,killstreak,best_killstreak,
         blocks_broken,blocks_placed,mob_kills,playtime_seconds,money,
         first_joined,last_seen,daily_activity,recent_victims,recent_killers,game_mode_stats,inventory,updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16::jsonb,$17::jsonb,$18::jsonb,'{}'::jsonb,$19)
       ON CONFLICT (minecraft_uuid) DO UPDATE SET
         username=EXCLUDED.username,mode=EXCLUDED.mode,kills=EXCLUDED.kills,deaths=EXCLUDED.deaths,
         killstreak=EXCLUDED.killstreak,best_killstreak=EXCLUDED.best_killstreak,
         blocks_broken=EXCLUDED.blocks_broken,blocks_placed=EXCLUDED.blocks_placed,mob_kills=EXCLUDED.mob_kills,
         playtime_seconds=EXCLUDED.playtime_seconds,money=EXCLUDED.money,
         first_joined=EXCLUDED.first_joined,last_seen=EXCLUDED.last_seen,
         daily_activity=EXCLUDED.daily_activity,recent_victims=EXCLUDED.recent_victims,
         recent_killers=EXCLUDED.recent_killers,game_mode_stats=EXCLUDED.game_mode_stats,
         inventory='{}'::jsonb,updated_at=EXCLUDED.updated_at
       RETURNING updated_at`,
      [uuid,username,mode,values.kills,values.deaths,values.killstreak,values.bestKillstreak,
       values.blocksBroken,values.blocksPlaced,values.mobKills,values.playtimeSeconds,money,
       values.firstJoined,values.lastSeen,activityJson,recentVictimsJson,recentKillersJson,gameModeStatsJson,now]
    );
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ok:true,username,mode,updatedAt:Number(result.rows[0].updated_at)});
  } catch (error) { next(error); }
});

// Sesje są przechowywane w Neon PostgreSQL.
app.use('/api', async (req, res, next) => {
  try {
    const token = readCookie(
      req,
      cookieName
    );

    let session = null;

    if (token) {
      const result = await pool.query(
        `SELECT token_hash, user_id, csrf_token, expires_at, remember_me
         FROM sessions
         WHERE token_hash = $1`,
        [hash(token)]
      );

      session = result.rows[0] || null;
    }

    if (
      session &&
      Number(session.expires_at) <= Date.now()
    ) {
      await pool.query(
        'DELETE FROM sessions WHERE token_hash = $1',
        [session.token_hash]
      );

      session = null;
    }

    if (!session) {
      const freshSession = await createSession(null, false);
      setSessionCookie(res, freshSession.token, false);

      session = {
        token_hash: freshSession.tokenHash,
        user_id: null,
        csrf_token: freshSession.csrfToken,
        expires_at: freshSession.expiresAt,
        remember_me: false
      };
    } else {
      const rememberMe = Boolean(session.remember_me);
      session.expires_at = Date.now() + (rememberMe ? rememberedSessionLifetimeMs : sessionLifetimeMs);
      await pool.query(`UPDATE sessions SET expires_at = $1 WHERE token_hash = $2`, [session.expires_at, session.token_hash]);
      setSessionCookie(res, token, rememberMe);
    }

    req.authSession = session;

    next();
  } catch (error) {
    next(error);
  }
});

function requireCsrf(req, res, next) {
  const origin = req.get('origin');

  if (origin !== frontendOrigin) {
    return res.status(403).json({
      code: 'CSRF_ORIGIN_INVALID',
      error: 'Invalid frontend origin.'
    });
  }

  if (!timingSafeEqualText(
    req.get('x-csrf-token'),
    req.authSession.csrf_token
  )) {
    // Nie zapisujemy tokenów ani ciasteczek w logach.
    console.warn('[CSRF] Token mismatch on ' + req.method + ' ' + req.path + '; session cookie present: ' + Boolean(readCookie(req, cookieName)));
    return res.status(403).json({
      code: 'CSRF_INVALID',
      error: 'Sesja wymaga odświeżenia. Ponów próbę.'
    });
  }

  next();
}

async function requireUser(req, res, next) {
  try {
    if (!req.authSession.user_id) {
      return res.status(401).json({
        error: 'Sign in is required.'
      });
    }

    const result = await pool.query(
      `SELECT id, email, discord_id, discord_username, discord_global_name, minecraft_uuid, minecraft_username
       FROM users
       WHERE id = $1`,
      [req.authSession.user_id]
    );

    req.user = result.rows[0] || null;

    if (!req.user) {
      return res.status(401).json({
        error: 'Account no longer exists.'
      });
    }

    next();
  } catch (error) {
    next(error);
  }
}

const ownMinecraftProfileRateLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-8',
  legacyHeaders: false
});

// Profil Minecraft jest prywatny: dostęp ma wyłącznie zalogowany właściciel
// konta WWW, do którego przypisano dokładnie ten UUID Minecraft.
app.get('/api/minecraft/my-profile', ownMinecraftProfileRateLimit, requireUser, async (req, res, next) => {
  try {
    const minecraftUuid = String(req.user.minecraft_uuid || '').trim().toLowerCase();
    if (!minecraftUuid) return res.status(403).json({ error: 'Najpierw połącz konto Minecraft w swoim profilu TornadoMC.' });

    const mode = typeof req.query.mode === 'string' ? req.query.mode.trim().toLowerCase() : 'anarchiaffa';
    if (!['anarchiaffa','uhc'].includes(mode)) return res.status(400).json({ error: 'Nieobsługiwany tryb profilu.' });
    const table = mode === 'uhc' ? 'minecraft_uhc_player_profiles' : 'minecraft_player_profiles';

    const result = await pool.query(
      `SELECT minecraft_uuid,username,mode,kills,deaths,killstreak,best_killstreak,
              blocks_broken,blocks_placed,mob_kills,playtime_seconds,money,
              first_joined,last_seen,daily_activity,recent_victims,recent_killers,game_mode_stats,updated_at
       FROM ${table} WHERE minecraft_uuid=$1 LIMIT 1`,
      [minecraftUuid]
    );
    const row = result.rows[0];
    if (!row) {
      return res.status(404).json({
        error: mode === 'uhc'
          ? 'Statystyki Sword Bot pojawią się po pierwszej grze w tym trybie.'
          : 'Statystyki AnarchiaFFA są jeszcze synchronizowane. Wejdź na serwer do trybu AnarchiaFFA i spróbuj ponownie za chwilę.'
      });
    }
    res.setHeader('Cache-Control','no-store, private');
    res.setHeader('Vary','Cookie');
    return res.json({profile:{
      uuid:row.minecraft_uuid,username:row.username,mode:row.mode,
      kills:Number(row.kills||0),deaths:Number(row.deaths||0),
      killstreak:Number(row.killstreak||0),bestKillstreak:Number(row.best_killstreak||0),
      blocksBroken:Number(row.blocks_broken||0),blocksPlaced:Number(row.blocks_placed||0),
      mobKills:Number(row.mob_kills||0),playtimeSeconds:Number(row.playtime_seconds||0),
      money:row.money===null?null:Number(row.money),
      firstJoined:Number(row.first_joined||0),lastSeen:Number(row.last_seen||0),
      dailyActivity:row.daily_activity||[],recentVictims:row.recent_victims||[],
      recentKillers:row.recent_killers||[],gameModeStats:row.game_mode_stats||{},updatedAt:Number(row.updated_at||0)
    }});
  } catch (error) { next(error); }
});

function publicUser(user) {
  if (!user) {
    return null;
  }

  return {
    email: typeof user.email === 'string' && user.email.endsWith('@accounts.tornadomc.invalid') ? null : user.email,
    hasPassword: user.has_password === true || Boolean(user.password_hash),
    discordLinked: Boolean(user.discord_id),
    discordId: user.discord_id || null,
    discordUsername: user.discord_username || null,
    discordGlobalName: user.discord_global_name || null,
    minecraftUuid: user.minecraft_uuid || null,
    minecraftUsername: user.minecraft_username || null,
    createdAt:
      user.created_at === undefined ||
      user.created_at === null
        ? null
        : Number(user.created_at)
  };
}

async function rotateSession(req, res, userId, rememberMe = false) {
  const session = await createSession(userId, rememberMe);

  await pool.query(
    'DELETE FROM sessions WHERE token_hash = $1',
    [req.authSession.token_hash]
  );

  setSessionCookie(res, session.token, rememberMe);

  req.authSession = {
    token_hash: session.tokenHash,
    user_id: userId,
    csrf_token: session.csrfToken,
    expires_at: session.expiresAt,
    remember_me: rememberMe
  };

  return session;
}

function authPayload(session, user) {
  return {
    csrfToken: session.csrf_token,
    user: publicUser(user)
  };
}

const authRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: {
    error: 'Too many authentication attempts. Try again later.'
  }
});

app.get('/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');

    res.json({
      ok: true,
      database: 'connected'
    });
  } catch (error) {
    console.error(
      'Health check database error:',
      error
    );

    res.status(503).json({
      ok: false,
      database: 'disconnected'
    });
  }
});

app.get('/api/auth/session', async (req, res, next) => {
  try {
    let user = null;

    if (req.authSession.user_id) {
      const result = await pool.query(
        `SELECT email, discord_id, discord_username, discord_global_name,
                minecraft_uuid, minecraft_username, created_at,
                (password_hash IS NOT NULL AND password_hash <> '') AS has_password
         FROM users
         WHERE id = $1`,
        [req.authSession.user_id]
      );

      user = result.rows[0] || null;
    }

    res.json(
      authPayload(req.authSession, user)
    );
  } catch (error) {
    next(error);
  }
});

// TornadoMC Minecraft link: redeem a one-time code from the logged-in profile.
function normalizeMinecraftLinkCode(value) {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toUpperCase().replace(/^TM-/, '').replace(/-/g, '');
  return /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{10}$/.test(normalized) ? normalized : null;
}

app.post('/api/minecraft/link', authRateLimit, requireCsrf, requireUser, async (req, res, next) => {
  const normalizedCode = normalizeMinecraftLinkCode(req.body.code);
  if (!normalizedCode) {
    return res.status(400).json({ error: 'Wpisz poprawny kod w formacie TM-XXXXX-XXXXX.' });
  }

  const client = await pool.connect();
  let transactionOpen = false;
  try {
    await client.query('BEGIN');
    transactionOpen = true;

    const codeResult = await client.query(
      'SELECT code_hash, minecraft_uuid, minecraft_username, expires_at, used_at FROM minecraft_link_codes WHERE code_hash = $1 FOR UPDATE',
      [hash(normalizedCode)]
    );
    const codeRow = codeResult.rows[0] || null;

    if (!codeRow) {
      await client.query('ROLLBACK');
      transactionOpen = false;
      return res.status(404).json({ error: 'Kod jest nieprawidłowy lub został już wykorzystany.' });
    }
    if (codeRow.used_at !== null) {
      await client.query('ROLLBACK');
      transactionOpen = false;
      return res.status(409).json({ error: 'Ten kod został już wykorzystany.' });
    }
    if (Number(codeRow.expires_at) <= Date.now()) {
      await client.query('DELETE FROM minecraft_link_codes WHERE code_hash = $1', [codeRow.code_hash]);
      await client.query('COMMIT');
      transactionOpen = false;
      return res.status(410).json({ error: 'Kod wygasł. Wygeneruj nowy kod w grze przez /strona.' });
    }

    const current = await client.query(
      'SELECT minecraft_uuid FROM users WHERE id = $1 FOR UPDATE',
      [req.user.id]
    );
    const currentUuid = current.rows[0] ? current.rows[0].minecraft_uuid : null;
    if (currentUuid && currentUuid !== codeRow.minecraft_uuid) {
      await client.query('ROLLBACK');
      transactionOpen = false;
      return res.status(409).json({ error: 'To konto strony ma już przypisane inne konto Minecraft.' });
    }

    const owner = await client.query(
      'SELECT id FROM users WHERE minecraft_uuid = $1 AND id <> $2 LIMIT 1 FOR UPDATE',
      [codeRow.minecraft_uuid, req.user.id]
    );
    if (owner.rows.length) {
      await client.query('ROLLBACK');
      transactionOpen = false;
      return res.status(409).json({ error: 'To konto Minecraft jest już przypisane do innego konta strony.' });
    }

    const now = Date.now();
    await client.query(
      'UPDATE users SET minecraft_uuid = $1, minecraft_username = $2 WHERE id = $3',
      [codeRow.minecraft_uuid, codeRow.minecraft_username, req.user.id]
    );
    await client.query(
      'DELETE FROM minecraft_link_codes WHERE code_hash = $1',
      [codeRow.code_hash]
    );

    await client.query('COMMIT');
    transactionOpen = false;
    return res.json({
      ok: true,
      minecraft: { uuid: codeRow.minecraft_uuid, username: codeRow.minecraft_username }
    });
  } catch (error) {
    if (transactionOpen) {
      try { await client.query('ROLLBACK'); } catch {}
    }
    if (error && error.code === '23505') {
      return res.status(409).json({ error: 'To konto Minecraft jest już przypisane do innego konta strony.' });
    }
    next(error);
  } finally {
    client.release();
  }
});

app.post('/api/auth/minecraft-code', authRateLimit, requireCsrf, async (req, res, next) => {
  const value = typeof req.body.code === 'string' ? req.body.code.trim().toUpperCase().replace(/^TM-/, '').replace(/-/g, '') : '';
  if (!/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{10}$/.test(value)) {
    return res.status(400).json({ error: 'Wpisz poprawny kod z komendy /strona.' });
  }
  const client = await pool.connect();
  let open = false;
  try {
    await client.query('BEGIN'); open = true;
    const found = await client.query('SELECT code_hash, minecraft_uuid, minecraft_username, expires_at FROM minecraft_link_codes WHERE code_hash = $1 FOR UPDATE', [hash(value)]);
    const code = found.rows[0];
    if (!code) {
      await client.query('ROLLBACK'); open = false;
      return res.status(404).json({ error: 'Kod jest nieprawidłowy lub został już wykorzystany.' });
    }
    if (Number(code.expires_at) <= Date.now()) {
      await client.query('DELETE FROM minecraft_link_codes WHERE code_hash = $1', [code.code_hash]);
      await client.query('COMMIT'); open = false;
      return res.status(410).json({ error: 'Kod wygasł. Wygeneruj nowy przez /strona.' });
    }
    let account = null;
    let createdNewAccount = false;
    const linked = await client.query(`SELECT id, email, discord_id, discord_username, discord_global_name, minecraft_uuid, minecraft_username, created_at, (password_hash IS NOT NULL AND password_hash <> '') AS has_password FROM users WHERE minecraft_uuid = $1 FOR UPDATE`, [code.minecraft_uuid]);
    if (linked.rows.length) {
      const refreshed = await client.query(`UPDATE users SET minecraft_username = $1 WHERE id = $2 RETURNING id, email, discord_id, discord_username, discord_global_name, minecraft_uuid, minecraft_username, created_at, (password_hash IS NOT NULL AND password_hash <> '') AS has_password`, [code.minecraft_username, linked.rows[0].id]);
      account = refreshed.rows[0];
    } else if (req.authSession.user_id) {
      const current = await client.query('SELECT id, email, minecraft_uuid FROM users WHERE id = $1 FOR UPDATE', [req.authSession.user_id]);
      const currentUser = current.rows[0];
      if (!currentUser) {
        await client.query('ROLLBACK'); open = false;
        return res.status(401).json({ error: 'Sesja wygasła. Zaloguj się ponownie.' });
      }
      if (currentUser.minecraft_uuid && currentUser.minecraft_uuid !== code.minecraft_uuid) {
        await client.query('ROLLBACK'); open = false;
        return res.status(409).json({ error: 'To konto strony ma już przypisane inne konto Minecraft.' });
      }
      const updated = await client.query(`UPDATE users SET minecraft_uuid = $1, minecraft_username = $2 WHERE id = $3 RETURNING id, email, discord_id, discord_username, discord_global_name, minecraft_uuid, minecraft_username, created_at, (password_hash IS NOT NULL AND password_hash <> '') AS has_password`, [code.minecraft_uuid, code.minecraft_username, currentUser.id]);
      account = updated.rows[0];
    } else {
      const syntheticEmail = 'mc-' + code.minecraft_uuid + '@accounts.tornadomc.invalid';
      const created = await client.query(`INSERT INTO users (email, password_hash, minecraft_uuid, minecraft_username, created_at) VALUES ($1, NULL, $2, $3, $4) RETURNING id, email, discord_id, discord_username, discord_global_name, minecraft_uuid, minecraft_username, created_at, (password_hash IS NOT NULL AND password_hash <> '') AS has_password`, [syntheticEmail, code.minecraft_uuid, code.minecraft_username, Date.now()]);
      account = created.rows[0];
      createdNewAccount = true;
    }
    await client.query('DELETE FROM minecraft_link_codes WHERE code_hash = $1', [code.code_hash]);
    await client.query('COMMIT'); open = false;
    const session = await rotateSession(req, res, account.id, req.body.rememberMe === true);
    return res.json({ csrfToken: session.csrfToken, user: publicUser(account), minecraft: { uuid: code.minecraft_uuid, username: code.minecraft_username }, created: createdNewAccount });
  } catch (error) {
    if (open) { try { await client.query('ROLLBACK'); } catch {} }
    if (error && error.code === '23505') return res.status(409).json({ error: 'To konto Minecraft jest już przypisane do innego konta.' });
    next(error);
  } finally { client.release(); }
});

app.post(
  '/api/auth/register',
  authRateLimit,
  requireCsrf,
  async (req, res, next) => {
    try {
      const email =
        typeof req.body.email === 'string'
          ? req.body.email.trim().toLowerCase()
          : '';

      const password =
        typeof req.body.password === 'string'
          ? req.body.password
          : '';

      if (
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        email.length > 254
      ) {
        return res.status(400).json({
          error: 'Enter a valid email address.'
        });
      }

      if (
        password.length < 12 ||
        Buffer.byteLength(password, 'utf8') > 72
      ) {
        return res.status(400).json({
          error: 'Password must be at least 12 characters and no more than 72 bytes.'
        });
      }

      const passwordHash = await bcrypt.hash(
        password,
        12
      );

      let userResult;

      try {
        userResult = await pool.query(
          `INSERT INTO users
             (email, password_hash, created_at)
           VALUES ($1, $2, $3)
           RETURNING id, created_at`,
          [
            email,
            passwordHash,
            Date.now()
          ]
        );
      } catch (error) {
        if (error.code === '23505') {
          return res.status(409).json({
            error: 'An account with this email already exists.'
          });
        }

        throw error;
      }

      const session = await rotateSession(req, res, userResult.rows[0].id, req.body.rememberMe === true);

      res.status(201).json({
        csrfToken: session.csrfToken,

        user: {
          email,
          hasPassword: true,
          discordLinked: false,
          discordId: null,
          createdAt: Number(
            userResult.rows[0].created_at
          )
        }
      });
    } catch (error) {
      next(error);
    }
  }
);

app.post(
  '/api/auth/login',
  authRateLimit,
  requireCsrf,
  async (req, res, next) => {
    try {
      const email =
        typeof req.body.email === 'string'
          ? req.body.email.trim().toLowerCase()
          : '';

      const password =
        typeof req.body.password === 'string'
          ? req.body.password
          : '';

      const result = await pool.query(
        `SELECT id, email, password_hash, discord_id,
                discord_username, discord_global_name,
                minecraft_uuid, minecraft_username, created_at
         FROM users
         WHERE email = $1`,
        [email]
      );

      const user = result.rows[0] || null;

      const passwordMatches = Boolean(
        user && typeof user.password_hash === 'string' && user.password_hash
          ? await bcrypt.compare(password, user.password_hash)
          : false
      );

      if (!passwordMatches) {
        return res.status(401).json({
          error: 'Invalid email or password.'
        });
      }

      const session = await rotateSession(req, res, user.id, req.body.rememberMe === true);

      res.json({
        csrfToken: session.csrfToken,
        user: publicUser(user)
      });
    } catch (error) {
      next(error);
    }
  }
);

app.post(
  '/api/auth/password',
  authRateLimit,
  requireCsrf,
  requireUser,
  async (req, res, next) => {
    try {
      const currentPassword =
        typeof req.body.currentPassword === 'string'
          ? req.body.currentPassword
          : '';
      const newPassword =
        typeof req.body.newPassword === 'string'
          ? req.body.newPassword
          : '';

      if (
        newPassword.length < 12 ||
        Buffer.byteLength(newPassword, 'utf8') > 72
      ) {
        return res.status(400).json({
          error: 'Nowe hasło musi mieć co najmniej 12 znaków i maksymalnie 72 bajty.'
        });
      }

      const passwordResult = await pool.query(
        'SELECT password_hash FROM users WHERE id = $1',
        [req.user.id]
      );
      const storedPasswordHash = passwordResult.rows[0]
        ? passwordResult.rows[0].password_hash
        : null;

      if (typeof storedPasswordHash === 'string' && storedPasswordHash) {
        const currentPasswordMatches = currentPassword
          ? await bcrypt.compare(currentPassword, storedPasswordHash)
          : false;

        if (!currentPasswordMatches) {
          return res.status(403).json({
            error: 'Podaj poprawne obecne hasło, aby je zmienić.'
          });
        }
      }

      const passwordHash = await bcrypt.hash(newPassword, 12);
      await pool.query(
        'UPDATE users SET password_hash = $1 WHERE id = $2',
        [passwordHash, req.user.id]
      );

      const updatedResult = await pool.query(
        `SELECT email, discord_id, discord_username, discord_global_name,
                minecraft_uuid, minecraft_username, created_at,
                (password_hash IS NOT NULL AND password_hash <> '') AS has_password
         FROM users
         WHERE id = $1`,
        [req.user.id]
      );
      const session = await rotateSession(
        req,
        res,
        req.user.id,
        req.authSession.remember_me === true
      );

      return res.json({
        csrfToken: session.csrfToken,
        user: publicUser(updatedResult.rows[0])
      });
    } catch (error) {
      next(error);
    }
  }
);

app.post(
  '/api/auth/logout',
  requireCsrf,
  async (req, res, next) => {
    try {
      await pool.query(
        'DELETE FROM sessions WHERE token_hash = $1',
        [req.authSession.token_hash]
      );

      const session = await createSession();

      setSessionCookie(
        res,
        session.token
      );

      res.json({
        csrfToken: session.csrfToken,
        user: null
      });
    } catch (error) {
      next(error);
    }
  }
);

app.post(
  '/api/auth/discord',
  authRateLimit,
  requireCsrf,
  async (req, res, next) => {
    try {
      if (req.authSession.user_id) {
        return res.status(409).json({
          error: 'Najpierw wyloguj się, aby zalogować się przez inne konto Discord.'
        });
      }

      const state = crypto.randomBytes(32).toString('base64url');

      await pool.query(
        `INSERT INTO discord_oauth_states
           (state_hash, session_hash, user_id, flow_type, expires_at, remember_me)
         VALUES ($1, $2, NULL, 'login', $3, $4)`,
        [
          hash(state),
          req.authSession.token_hash,
          Date.now() + 10 * 60 * 1000,
          req.body.rememberMe === true
        ]
      );

      const authorizationUrl = new URL('https://discord.com/oauth2/authorize');
      authorizationUrl.search = new URLSearchParams({
        client_id: process.env.DISCORD_CLIENT_ID,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: 'identify email guilds.join',
        state
      }).toString();

      res.json({ authorizationUrl: authorizationUrl.toString() });
    } catch (error) {
      next(error);
    }
  }
);

app.post(
  '/api/discord/link',
  requireCsrf,
  requireUser,
  async (req, res, next) => {
    try {
      if (req.user.discord_id) {
        return res.status(409).json({
          error: 'A Discord account is already linked.'
        });
      }

      const state = crypto
        .randomBytes(32)
        .toString('base64url');

      await pool.query(
        `INSERT INTO discord_oauth_states
           (state_hash, session_hash, user_id, flow_type, expires_at)
         VALUES ($1, $2, $3, 'link', $4)`,
        [
          hash(state),
          req.authSession.token_hash,
          req.user.id,
          Date.now() + 10 * 60 * 1000
        ]
      );

      const authorizationUrl = new URL(
        'https://discord.com/oauth2/authorize'
      );

      authorizationUrl.search = new URLSearchParams({
        client_id: process.env.DISCORD_CLIENT_ID,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: 'identify guilds.join',
        state
      }).toString();

      res.json({
        authorizationUrl: authorizationUrl.toString()
      });
    } catch (error) {
      next(error);
    }
  }
);

// Stare konta Discord muszą ponownie zaakceptować zakres guilds.join.
// Nie rozłączamy konta — weryfikujemy, że autoryzowany Discord jest nadal przypisany.
app.post(
  '/api/discord/rejoin',
  requireCsrf,
  requireUser,
  async (req, res, next) => {
    try {
      if (!req.user.discord_id) {
        return res.status(409).json({
          error: 'Najpierw połącz konto Discord z kontem TornadoMC.'
        });
      }

      const state = crypto.randomBytes(32).toString('base64url');

      await pool.query(
        `INSERT INTO discord_oauth_states
           (state_hash, session_hash, user_id, flow_type, expires_at)
         VALUES ($1, $2, $3, 'rejoin', $4)`,
        [
          hash(state),
          req.authSession.token_hash,
          req.user.id,
          Date.now() + 10 * 60 * 1000
        ]
      );

      const authorizationUrl = new URL('https://discord.com/oauth2/authorize');
      authorizationUrl.search = new URLSearchParams({
        client_id: process.env.DISCORD_CLIENT_ID,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: 'identify guilds.join',
        prompt: 'consent',
        state
      }).toString();

      res.json({ authorizationUrl: authorizationUrl.toString() });
    } catch (error) {
      next(error);
    }
  }
);

function redirectToFrontend(res, result, extraParams = {}) {
  const target = new URL(frontendUrl);
  target.searchParams.set('discord', result);

  for (const [key, value] of Object.entries(extraParams)) {
    if (typeof value !== 'string' || !value) continue;
    if (key === 'ticket') {
      // Keep the one-time credential in the URL fragment: fragments are
      // not sent in HTTP requests or Referer headers.
      target.hash = new URLSearchParams({ 'discord-ticket': value }).toString();
    } else {
      target.searchParams.set(key, value);
    }
  }

  res.redirect(303, target.toString());
}

async function createDiscordOAuthTicket({ sessionHash = null, userId, flowType, discordId = null, discordUsername = null, discordGlobalName = null, rememberMe = false }) {
  const ticket = crypto.randomBytes(32).toString('base64url');
  await pool.query(
    `INSERT INTO discord_oauth_tickets
       (ticket_hash, session_hash, user_id, flow_type, discord_id,
        discord_username, discord_global_name, expires_at, remember_me)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [hash(ticket), sessionHash, userId, flowType, discordId, discordUsername,
      discordGlobalName, Date.now() + 2 * 60 * 1000, rememberMe]
  );
  return ticket;
}

app.get(
  '/api/discord/callback',
  async (req, res, next) => {
    try {
      const state = typeof req.query.state === 'string' ? req.query.state : '';
      const code = typeof req.query.code === 'string' ? req.query.code : '';

      if (!state || !code || req.query.error) {
        return redirectToFrontend(res, 'error');
      }

      const stateHash = hash(state);
      const stateResult = await pool.query(
        `SELECT state_hash, session_hash, user_id, flow_type, expires_at, remember_me
         FROM discord_oauth_states
         WHERE state_hash = $1`,
        [stateHash]
      );
      const stateRow = stateResult.rows[0] || null;

      await pool.query(
        'DELETE FROM discord_oauth_states WHERE state_hash = $1',
        [stateHash]
      );

      if (!stateRow || Number(stateRow.expires_at) <= Date.now()) {
        console.warn('[Discord OAuth] Callback rejected: state missing or expired.');
        return redirectToFrontend(res, 'error');
      }

      // The callback is a top-level navigation on onrender.com, while the
      // original session cookie is partitioned under the GitHub Pages site.
      // Validate the one-time OAuth state here; validate the original session
      // later during the ticket exchange on the frontend origin.
      const flowType = stateRow.flow_type || 'link';
      if (flowType === 'link' || flowType === 'rejoin') {
        if (!stateRow.session_hash || !stateRow.user_id) {
          console.warn('[Discord OAuth] Link/rejoin callback rejected: missing session/account binding.');
          return redirectToFrontend(res, 'error');
        }
      } else if (flowType === 'login') {
        if (stateRow.user_id !== null || !stateRow.session_hash) {
          console.warn('[Discord OAuth] Login callback rejected: invalid state payload.');
          return redirectToFrontend(res, 'error');
        }
      } else {
        return redirectToFrontend(res, 'error');
      }

      const tokenResponse = await fetch(
        'https://discord.com/api/oauth2/token',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: process.env.DISCORD_CLIENT_ID,
            client_secret: process.env.DISCORD_CLIENT_SECRET,
            grant_type: 'authorization_code',
            code,
            redirect_uri: redirectUri
          })
        }
      );

      if (!tokenResponse.ok) {
        console.error('Discord OAuth token exchange failed:', tokenResponse.status);
        return redirectToFrontend(res, 'error');
      }

      const tokenData = await tokenResponse.json();
      if (typeof tokenData.access_token !== 'string' || !tokenData.access_token) {
        return redirectToFrontend(res, 'error');
      }

      const discordResponse = await fetch(
        'https://discord.com/api/v10/users/@me',
        { headers: { Authorization: `Bearer ${tokenData.access_token}` } }
      );

      if (!discordResponse.ok) {
        console.error('Discord OAuth profile request failed:', discordResponse.status);
        return redirectToFrontend(res, 'error');
      }

      const discordUser = await discordResponse.json();
      if (
        typeof discordUser.id !== 'string' ||
        !/^\d{17,20}$/.test(discordUser.id) ||
        typeof discordUser.username !== 'string' ||
        !discordUser.username.trim()
      ) {
        return redirectToFrontend(res, 'error');
      }

      const discordUsername = discordUser.username.trim().slice(0, 100);
      const discordGlobalName = typeof discordUser.global_name === 'string' && discordUser.global_name.trim()
        ? discordUser.global_name.trim().slice(0, 100)
        : null;

      if (flowType === 'rejoin') {
        const linkedAccount = await pool.query(
          'SELECT discord_id FROM users WHERE id = $1',
          [stateRow.user_id]
        );
        if (!linkedAccount.rows[0] || linkedAccount.rows[0].discord_id !== discordUser.id) {
          console.warn('[Discord OAuth] Rejoin rejected: authorized Discord account differs from linked account.');
          return redirectToFrontend(res, 'error');
        }
      }

      if (flowType === 'login' || flowType === 'link' || flowType === 'rejoin') {
        if (!String(tokenData.scope || '').split(/\s+/).includes('guilds.join')) {
          console.warn('[Discord OAuth] Missing guilds.join scope in granted token.');
          return redirectToFrontend(res, 'guild-join-failed');
        }

        // Discord wymaga zakresu guilds.join oraz tokenu bota z tej samej aplikacji.
        // PUT jest idempotentny: 201 oznacza dodanie, 204 oznacza, że użytkownik już był na serwerze.
        const joinResponse = await fetch(
          `https://discord.com/api/v10/guilds/${process.env.DISCORD_GUILD_ID}/members/${discordUser.id}`,
          {
            method: 'PUT',
            headers: {
              Authorization: `Bot ${process.env.DISCORD_BOT_TOKEN}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              access_token: tokenData.access_token
            }),
            signal: AbortSignal.timeout(15000)
          }
        );

        if (joinResponse.status !== 201 && joinResponse.status !== 204) {
          const joinError = await joinResponse.text().catch(() => '');
          console.error(
            '[Discord OAuth] Nie udało się dodać użytkownika na serwer:',
            joinResponse.status,
            joinError.slice(0, 500)
          );
          return redirectToFrontend(res, 'error');
        }

        console.log(
          joinResponse.status === 201
            ? '[Discord OAuth] Użytkownik został dodany na serwer Discord.'
            : '[Discord OAuth] Użytkownik był już na serwerze Discord.'
        );
      }

      if (flowType === 'link' || flowType === 'rejoin') {
        const ticket = await createDiscordOAuthTicket({
          sessionHash: stateRow.session_hash,
          userId: stateRow.user_id,
          flowType,
          discordId: discordUser.id,
          discordUsername,
          discordGlobalName
        });
        console.log(
          flowType === 'rejoin'
            ? '[Discord OAuth] Existing Discord link permissions refreshed.'
            : '[Discord OAuth] Link authorized by Discord; waiting for frontend session handoff.'
        );
        return redirectToFrontend(res, 'complete', { ticket });
      }

      // Logowanie przez Discord wymaga potwierdzonego adresu e-mail.
      const discordEmail = typeof discordUser.email === 'string'
        ? discordUser.email.trim().toLowerCase()
        : '';
      if (
        discordUser.verified !== true ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(discordEmail) ||
        discordEmail.length > 254
      ) {
        return redirectToFrontend(res, 'email-not-verified');
      }

      const client = await pool.connect();
      let accountId = null;
      try {
        await client.query('BEGIN');

        const byDiscord = await client.query(
          `SELECT id, email
           FROM users
           WHERE discord_id = $1
           FOR UPDATE`,
          [discordUser.id]
        );

        if (byDiscord.rowCount) {
          accountId = byDiscord.rows[0].id;
          const emailOwner = await client.query(
            `SELECT id FROM users
             WHERE lower(email) = $1 AND id <> $2
             LIMIT 1`,
            [discordEmail, accountId]
          );
          if (emailOwner.rowCount) {
            const conflict = new Error('EMAIL_ALREADY_USED');
            conflict.code = 'DISCORD_EMAIL_ALREADY_USED';
            throw conflict;
          }

          await client.query(
            `UPDATE users
             SET email = $1,
                 discord_username = $2,
                 discord_global_name = $3
             WHERE id = $4`,
            [discordEmail, discordUsername, discordGlobalName, accountId]
          );
        } else {
          // Jeśli istnieje konto z tym zweryfikowanym e-mailem, bezpiecznie je łączymy.
          const byEmail = await client.query(
            `SELECT id, discord_id
             FROM users
             WHERE lower(email) = $1
             LIMIT 1
             FOR UPDATE`,
            [discordEmail]
          );

          if (byEmail.rowCount) {
            const existing = byEmail.rows[0];
            if (existing.discord_id && existing.discord_id !== discordUser.id) {
              const conflict = new Error('EMAIL_ALREADY_USED');
              conflict.code = 'DISCORD_EMAIL_ALREADY_USED';
              throw conflict;
            }

            accountId = existing.id;
            await client.query(
              `UPDATE users
               SET discord_id = $1,
                   discord_username = $2,
                   discord_global_name = $3
               WHERE id = $4`,
              [discordUser.id, discordUsername, discordGlobalName, accountId]
            );
          } else {
            const created = await client.query(
              `INSERT INTO users
                 (email, password_hash, discord_id, discord_username,
                  discord_global_name, created_at)
               VALUES ($1, NULL, $2, $3, $4, $5)
               RETURNING id`,
              [discordEmail, discordUser.id, discordUsername, discordGlobalName, Date.now()]
            );
            accountId = created.rows[0].id;
          }
        }

        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        if (error.code === 'DISCORD_EMAIL_ALREADY_USED') {
          return redirectToFrontend(res, 'email-in-use');
        }
        if (error.code === '23505') {
          return redirectToFrontend(res, 'email-in-use');
        }
        throw error;
      } finally {
        client.release();
      }

      const ticket = await createDiscordOAuthTicket({
        userId: accountId,
        flowType: 'login',
        rememberMe: stateRow.remember_me === true
      });
      console.log('[Discord OAuth] Login authorized by Discord; one-time frontend handoff ticket created.');
      return redirectToFrontend(res, 'complete', { ticket });
    } catch (error) {
      next(error);
    }
  }
);

// Finish OAuth on the original frontend site so the browser stores the
// Partitioned session cookie in the same top-level-site partition used by the app.
app.post('/api/auth/discord/complete', authRateLimit, async (req, res, next) => {
  const rawTicket = req.body && typeof req.body.ticket === 'string' ? req.body.ticket.trim() : '';
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(rawTicket)) {
    return res.status(400).json({ error: 'Kod logowania Discord jest nieprawidłowy lub wygasł.' });
  }

  const client = await pool.connect();
  let ticketRow = null;
  try {
    await client.query('BEGIN');
    const ticketResult = await client.query(
      `SELECT ticket_hash, session_hash, user_id, flow_type, discord_id,
              discord_username, discord_global_name, expires_at, remember_me
       FROM discord_oauth_tickets
       WHERE ticket_hash = $1 AND expires_at > $2
       FOR UPDATE`,
      [hash(rawTicket), Date.now()]
    );
    ticketRow = ticketResult.rows[0] || null;

    if (!ticketRow) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Kod logowania Discord wygasł lub został już wykorzystany. Rozpocznij logowanie ponownie.' });
    }

    if (ticketRow.flow_type === 'link' || ticketRow.flow_type === 'rejoin') {
      if (
        !req.authSession.user_id ||
        String(ticketRow.user_id) !== String(req.authSession.user_id) ||
        ticketRow.session_hash !== req.authSession.token_hash
      ) {
        await client.query('ROLLBACK');
        console.warn('[Discord OAuth] Link/rejoin handoff rejected: original account session is missing or changed.');
        return res.status(403).json({ error: 'Sesja konta wygasła podczas autoryzacji Discorda. Zaloguj się ponownie i spróbuj ponownie.' });
      }

      if (ticketRow.flow_type === 'link') {
        try {
          const update = await client.query(
            `UPDATE users
             SET discord_id = $1,
                 discord_username = $2,
                 discord_global_name = $3
             WHERE id = $4
               AND (discord_id IS NULL OR discord_id = $1)
             RETURNING id`,
            [ticketRow.discord_id, ticketRow.discord_username, ticketRow.discord_global_name, ticketRow.user_id]
          );
          if (update.rowCount !== 1) {
            await client.query('ROLLBACK');
            return res.status(409).json({ error: 'To konto Discord jest już połączone z innym kontem TornadoMC.' });
          }
        } catch (error) {
          if (error.code === '23505') {
            await client.query('ROLLBACK');
            return res.status(409).json({ error: 'To konto Discord jest już połączone z innym kontem TornadoMC.' });
          }
          throw error;
        }
      } else {
        const linked = await client.query(
          'SELECT discord_id FROM users WHERE id = $1 FOR UPDATE',
          [ticketRow.user_id]
        );
        if (!linked.rows[0] || linked.rows[0].discord_id !== ticketRow.discord_id) {
          await client.query('ROLLBACK');
          return res.status(409).json({ error: 'Autoryzowane konto Discord nie zgadza się z kontem połączonym z TornadoMC.' });
        }
      }

      await client.query('DELETE FROM discord_oauth_tickets WHERE ticket_hash = $1', [ticketRow.ticket_hash]);
      await client.query('COMMIT');
      return ticketRow.flow_type === 'link'
        ? res.json({ linked: true })
        : res.json({ joined: true });
    }

    if (ticketRow.flow_type !== 'login' || !ticketRow.user_id) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Nieprawidłowy typ kodu logowania Discord.' });
    }

    if (req.authSession.user_id && String(req.authSession.user_id) !== String(ticketRow.user_id)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'W tej przeglądarce jest już zalogowane inne konto. Wyloguj się i spróbuj ponownie.' });
    }

    await client.query('DELETE FROM discord_oauth_tickets WHERE ticket_hash = $1', [ticketRow.ticket_hash]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }

  try {
    const userResult = await pool.query(
      `SELECT email, discord_id, discord_username, discord_global_name,
              minecraft_uuid, minecraft_username, created_at,
              (password_hash IS NOT NULL AND password_hash <> '') AS has_password
       FROM users WHERE id = $1`,
      [ticketRow.user_id]
    );
    const account = userResult.rows[0];
    if (!account) return res.status(404).json({ error: 'Konto TornadoMC nie istnieje.' });

    await rotateSession(req, res, ticketRow.user_id, ticketRow.remember_me === true);
    return res.json({
      csrfToken: req.authSession.csrf_token,
      user: publicUser(account)
    });
  } catch (error) {
    next(error);
  }
});

// Kody nagród: realizacja kodu przez zalogowanego gracza.
attachRedeemUserRoutes(app, { pool, rateLimit, requireUser, requireCsrf });

const bot = new Client({
  // Slash commands wymagają tylko Guilds intent.
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent
  ]
});

// Podłączenie systemu administracyjnego web.
attachSiteContentRoutes(app, { pool, guildId: process.env.DISCORD_GUILD_ID, adminRoleId: process.env.ADMIN_ROLE_ID, botToken: process.env.DISCORD_BOT_TOKEN });

attachWebsiteAdminRoutes(app, {
  pool,
  bot,
  adminRoleId: process.env.ADMIN_ROLE_ID,
  ticketStaffRoleId: process.env.TICKET_STAFF_ROLE_ID,
  guildId: process.env.DISCORD_GUILD_ID,
  frontendOrigin,
  clientId: process.env.DISCORD_CLIENT_ID,
  botToken: process.env.DISCORD_BOT_TOKEN
});

app.use((error, req, res, next) => {
  console.error(error);

  if (res.headersSent) {
    return next(error);
  }

  res.status(500).json({
    error: 'An unexpected server error occurred.'
  });
});

bot.on('error', (error) => {
  console.error(
    'Discord bot error:',
    error
  );
});

async function start() {
  await initializeDatabase();
  const minecraftCodeCleanup = setInterval(() => {
    pool.query('DELETE FROM minecraft_link_codes WHERE expires_at <= $1 OR used_at IS NOT NULL', [Date.now()])
      .catch(error => console.error('Minecraft code cleanup failed:', error));
    pool.query('DELETE FROM discord_oauth_tickets WHERE expires_at <= $1', [Date.now()])
      .catch(error => console.error('Discord OAuth ticket cleanup failed:', error));
  }, 60 * 1000);
  minecraftCodeCleanup.unref?.();
  await initializeWebsiteAdmin(pool);
  await initializeSiteContent(pool);
  await initializeRedeemCodes(pool);

  console.log(
    'Neon PostgreSQL connected and schema ready.'
  );

  const port = Number(
    process.env.PORT || 3000
  );

  const server = app.listen(
    port,
    () => {
      console.log(
        `Tornadocode auth API listening on port ${port}`
      );
    }
  );

  /*
   * Bot Discord jest uruchamiany W TLE. Strona (logowanie, tickety, kody nagród)
   * działa niezależnie od niego. Token REST ustawiamy od razu, więc sprawdzanie
   * ról administratorów działa nawet wtedy, gdy połączenie z gatewayem Discorda
   * jeszcze się nie udało (np. blokada IP hosta po stronie Cloudflare).
   */
  const botToken = process.env.DISCORD_BOT_TOKEN;
  bot.rest.setToken(botToken);

  bot.once(Events.ClientReady, (client) => {
    console.log('Discord bot online jako ' + client.user.tag + ' (serwery: ' + client.guilds.cache.size + ').');
  });
  bot.on('warn', (message) => console.warn('Discord warn:', message));
  bot.on('shardError', (error) => console.error('Discord shard error:', error));
  bot.on('shardDisconnect', (event, shardId) => {
    console.warn('Discord shard ' + shardId + ' rozłączony (kod ' + (event && event.code) + ').');
  });
  bot.on('invalidated', () => console.error('Discord sesja bota unieważniona.'));
  bot.rest.on('rateLimited', (info) => {
    console.warn(
      'Discord REST rate limit: ' + info.method + ' ' + info.route +
      ' (global: ' + info.global + ', retry za ' + info.timeToReset + ' ms)'
    );
  });
  bot.rest.on('invalidRequestWarning', (info) => {
    console.warn('Discord invalid requests: ' + info.count + ' (okno ' + info.remainingTime + ' ms)');
  });

  // Jednorazowa diagnostyka: co odpowiada Discord temu hostowi?
  async function probeDiscord() {
    try {
      const response = await fetch('https://discord.com/api/v10/gateway/bot', {
        headers: { Authorization: 'Bot ' + botToken },
        signal: AbortSignal.timeout(15000)
      });
      const body = (await response.text()).replace(/\s+/g, ' ').slice(0, 220);
      const retryAfter = response.headers.get('retry-after');
      console.log(
        'Discord REST /gateway/bot: HTTP ' + response.status +
        (retryAfter ? ' (retry-after: ' + retryAfter + ' s)' : '') +
        (response.headers.get('cf-ray') ? ' [cf-ray ' + response.headers.get('cf-ray') + ']' : '')
      );
      if (response.status === 401) {
        console.error('Discord odrzucił token bota (401). Zrób Reset Token w Developer Portal i zaktualizuj DISCORD_BOT_TOKEN.');
      } else if (response.status === 429 || response.status === 403 || /cloudflare|1015|banned/i.test(body)) {
        console.error(
          'Discord blokuje/ogranicza ten host (HTTP ' + response.status + '). To znana blokada IP współdzielonych hostów (Cloudflare). ' +
          'Odpowiedź: ' + body
        );
      } else if (response.status !== 200) {
        console.error('Nieoczekiwana odpowiedź Discorda: ' + body);
      }
      return response.status;
    } catch (error) {
      console.error('Discord REST /gateway/bot: brak połączenia lub odpowiedzi w 15 s (' + (error && error.name) + ': ' + (error && error.message) + ').');
      return 0;
    }
  }

  let stopping = false;

  async function connectBot() {
    let delayMs = 20000;
    for (let attempt = 1; !stopping; attempt += 1) {
      console.log('Loguję bota Discord (próba ' + attempt + ')...');
      await probeDiscord();

      let timer;
      try {
        await Promise.race([
          bot.login(botToken),
          new Promise((_, reject) => {
            timer = setTimeout(
              () => reject(new Error('login() nie zakończył się w 90 s (status ws: ' + bot.ws.status + ')')),
              90000
            );
          })
        ]);
        clearTimeout(timer);
        console.log('Discord login() zakończony.');
        return;
      } catch (error) {
        clearTimeout(timer);
        console.error('Logowanie bota Discord nieudane (próba ' + attempt + '): ' + (error && error.message ? error.message : error));
        try { bot.destroy(); } catch (_) { /* ignorujemy */ }
        if (stopping) return;
        console.log('Ponowię za ' + Math.round(delayMs / 1000) + ' s. Strona działa normalnie bez bota.');
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        delayMs = Math.min(delayMs * 2, 5 * 60 * 1000);
      }
    }
  }

  connectBot().catch((error) => console.error('Nieoczekiwany błąd pętli bota:', error));

  let shuttingDown = false;

  async function shutdown() {
    if (shuttingDown) {
      return;
    }

    shuttingDown = true;
    stopping = true;

    bot.destroy();

    server.close();

    try {
      await pool.end();
    } catch (error) {
      console.error(
        'Error closing PostgreSQL pool:',
        error
      );
    }

    process.exit(0);
  }

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

start().catch(async (error) => {
  console.error(
    'Failed to start Tornadocode backend:',
    error
  );

  try {
    await pool.end();
  } catch {}

  process.exit(1);
});
