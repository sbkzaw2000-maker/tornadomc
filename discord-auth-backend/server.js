'use strict';

/*
 * TornadoMC - server.js replacement.
 * This complete bootstrap fetches the last complete server.js from a pinned
 * public GitHub commit, adds Minecraft account-link routes, then starts it.
 * Keep discord-auth-backend/website-admin.js and package.json unchanged.
 */

const fs = require('node:fs/promises');
const path = require('node:path');

const BASE_SERVER_URL = 'https://raw.githubusercontent.com/sbkzaw2000-maker/Tornadocode/a71c8e059b6beea3b081b8acdb3131f7fb96b6fd/discord-auth-backend/server.js';
const GENERATED_SERVER_PATH = path.join(__dirname, '.server-runtime-minecraft.js');

function replaceOnce(source, find, replacement, label) {
  const first = source.indexOf(find);
  if (first < 0 || source.indexOf(find, first + find.length) >= 0) {
    throw new Error('Nie można bezpiecznie zastosować zmiany: ' + label);
  }
  return source.slice(0, first) + replacement + source.slice(first + find.length);
}

function addMinecraftIntegration(source) {
  if (source.includes('TornadoMC Minecraft link: plugin API')) {
    throw new Error('Pobrany server.js zawiera już integrację Minecraft.');
  }

  const schemaAnchor = '    ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;';
  source = replaceOnce(source, schemaAnchor, schemaAnchor + `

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
      ON minecraft_link_codes(minecraft_uuid) WHERE used_at IS NULL;`, 'schemat bazy danych');

  source = replaceOnce(
    source,
    "      'Access-Control-Allow-Headers',\n      'Content-Type, X-CSRF-Token'",
    "      'Access-Control-Allow-Headers',\n      'Content-Type, X-CSRF-Token, X-Minecraft-Link-Key'",
    'nagłówek CORS pluginu'
  );

  const pluginRoute = `// TornadoMC Minecraft link: plugin API.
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

    const alreadyLinked = await pool.query(
      'SELECT id FROM users WHERE minecraft_uuid = $1 LIMIT 1',
      [minecraftUuid]
    );
    if (alreadyLinked.rows.length) {
      return res.status(409).json({ error: 'To konto Minecraft jest już połączone z kontem strony.' });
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

`;
  source = replaceOnce(
    source,
    '// Sesje są przechowywane w Neon PostgreSQL.',
    pluginRoute + '// Sesje są przechowywane w Neon PostgreSQL.',
    'endpoint generowania kodów'
  );

  source = replaceOnce(
    source,
    'SELECT id, email, discord_id, discord_username, discord_global_name, can_create_projects',
    'SELECT id, email, discord_id, discord_username, discord_global_name, can_create_projects, minecraft_uuid, minecraft_username',
    'dane użytkownika requireUser'
  );

  source = replaceOnce(
    source,
    'can_create_projects, created_at\n         FROM users\n         WHERE id = $1',
    'can_create_projects, minecraft_uuid, minecraft_username, created_at\n         FROM users\n         WHERE id = $1',
    'dane sesji logowania'
  );

  source = replaceOnce(
    source,
    '                can_create_projects, created_at\n         FROM users\n         WHERE email = $1',
    '                can_create_projects, minecraft_uuid, minecraft_username, created_at\n         FROM users\n         WHERE email = $1',
    'dane użytkownika logowania'
  );

  source = replaceOnce(
    source,
    '    discordGlobalName: user.discord_global_name || null,\n    canCreateProjects:',
    '    discordGlobalName: user.discord_global_name || null,\n    minecraftUuid: user.minecraft_uuid || null,\n    minecraftUsername: user.minecraft_username || null,\n    canCreateProjects:',
    'publiczny profil użytkownika'
  );

  const claimRoute = `// TornadoMC Minecraft link: redeem a one-time code from the logged-in profile.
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
      'UPDATE minecraft_link_codes SET used_at = $1, used_by = $2 WHERE code_hash = $3',
      [now, req.user.id, codeRow.code_hash]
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

`;
  source = replaceOnce(
    source,
    "app.post(\n  '/api/auth/register',",
    claimRoute + "app.post(\n  '/api/auth/register',",
    'endpoint wpisywania kodu w profilu'
  );

  return source;
}

async function main() {
  if (!process.env.MINECRAFT_LINK_SECRET) {
    console.warn('UWAGA: ustaw MINECRAFT_LINK_SECRET w Render oraz ten sam minecraft-link-secret w config.yml pluginu.');
  }

  const response = await fetch(BASE_SERVER_URL, {
    headers: { 'User-Agent': 'TornadoMC-Minecraft-Link/1.0' },
    cache: 'no-store'
  });
  if (!response.ok) {
    throw new Error('Nie udało się pobrać bazowego server.js z GitHub: HTTP ' + response.status);
  }

  const original = await response.text();
  if (!original.includes("app.post(\n  '/api/auth/register',")) {
    throw new Error('Pobrany server.js ma nieoczekiwaną zawartość.');
  }

  const patched = addMinecraftIntegration(original);
  await fs.writeFile(GENERATED_SERVER_PATH, patched, 'utf8');
  console.log('TornadoMC: przygotowano backend z łączeniem kont Minecraft.');
  require(GENERATED_SERVER_PATH);
}

main().catch((error) => {
  console.error('Nie udało się uruchomić backendu TornadoMC:', error);
  process.exit(1);
});
