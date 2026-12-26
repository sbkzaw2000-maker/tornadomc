'use strict';

/*
 * Kody nagród: strona -> backend -> plugin Minecraft.
 *
 *  - Administrator ustala w admin.html: kod, komendę serwerową, limit użyć.
 *  - Gracz (konto strony z połączonym kontem Minecraft) wpisuje kod na
 *    redeem-code.html. Backend zapisuje "realizację" ze statusem pending.
 *  - Plugin co kilka sekund pyta backend (klucz MINECRAFT_LINK_SECRET) o
 *    oczekujące komendy dla graczy online, wykonuje je w konsoli i potwierdza.
 */

const CODE_PATTERN = /^[A-Z0-9_-]{3,40}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PLAYER_NAME_PATTERN = /^[A-Za-z0-9_.]{1,32}$/;
const LEASE_MS = 60 * 1000;

function normalizeCode(value) {
  return typeof value === 'string' ? value.trim().toUpperCase() : '';
}

/**
 * Walidacja komendy zapisywanej przez administratora.
 * Zwraca { command } albo { error }.
 */
function normalizeCommand(value) {
  if (typeof value !== 'string') return { error: 'Podaj komendę serwerową.' };
  if (value.length > 4000) return { error: 'Lista komend może mieć maksymalnie 4000 znaków.' };

  const commands = value.split(',').map(item => item.trim().replace(/^[/]+/, '').trim());
  if (!commands.length || commands.length > 20 || commands.some(item => !item)) {
    return { error: 'Podaj od 1 do 20 komend, oddzielonych przecinkami.' };
  }
  if (commands.some(item => item.length > 200)) {
    return { error: 'Każda komenda może mieć maksymalnie 200 znaków.' };
  }
  if (commands.some(item => /[\u0000-\u001f\u007f]/.test(item))) {
    return { error: 'Komendy nie mogą zawierać znaków sterujących ani nowych linii.' };
  }
  return { command: commands.join(', '), commands };
}

function normalizeExpiresAt(value) {
  if (value === null || value === undefined || value === '') return { expiresAt: null };
  const expiresAt = Number(value);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) {
    return { error: 'Data wygaśnięcia musi być datą z przyszłości.' };
  }
  return { expiresAt };
}

function redemptionError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

async function redeemCodeForMinecraft(pool, { code, userId, minecraftUuid, minecraftUsername }) {
  const client = await pool.connect();
  let open = false;
  try {
    await client.query('BEGIN');
    open = true;

    const found = await client.query(
      'SELECT id, code, command, max_uses, uses, enabled, expires_at FROM redeem_codes WHERE code = $1 FOR UPDATE',
      [normalizeCode(code)]
    );
    const row = found.rows[0];
    if (!row || !row.enabled) throw redemptionError(404, 'Nieprawidłowy lub nieaktywny kod.');

    const now = Date.now();
    if (row.expires_at !== null && Number(row.expires_at) <= now) {
      throw redemptionError(410, 'Ten kod już wygasł.');
    }
    if (row.max_uses !== null && Number(row.uses) >= Number(row.max_uses)) {
      throw redemptionError(410, 'Ten kod został już wykorzystany maksymalną liczbę razy.');
    }

    // Jeden kod raz na konto Minecraft (UUID), także bez konta na stronie.
    const uuidClaim = await client.query(
      `INSERT INTO redeem_code_uuid_claims (code_id, minecraft_uuid, created_at)
       VALUES ($1, $2, $3)
       ON CONFLICT (code_id, minecraft_uuid) DO NOTHING
       RETURNING code_id`,
      [row.id, minecraftUuid, now]
    );
    if (uuidClaim.rowCount === 0) {
      throw redemptionError(409, 'Ten kod został już przez Ciebie wykorzystany.');
    }

    // Gracz z połączonym kontem: dodatkowo raz na konto strony.
    if (userId !== null) {
      const claim = await client.query(
        `INSERT INTO redeem_code_claims (code_id, user_id, created_at)
         VALUES ($1, $2, $3)
         ON CONFLICT (code_id, user_id) DO NOTHING
         RETURNING code_id`,
        [row.id, userId, now]
      );
      if (claim.rowCount === 0) {
        throw redemptionError(409, 'Ten kod został już przez Ciebie wykorzystany.');
      }
    }

    const commands = String(row.command || '').split(',').map(item => item.trim()).filter(Boolean);
    if (!commands.length || commands.length > 20) {
      throw redemptionError(500, 'Lista komend tego kodu jest nieprawidłowa. Skontaktuj się z administracją.');
    }

    for (const command of commands) {
      await client.query(
        `INSERT INTO redeem_redemptions
           (code_id, code_text, user_id, minecraft_uuid, minecraft_username, command, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [row.id, row.code, userId, minecraftUuid, minecraftUsername, command, now]
      );
    }

    await client.query('UPDATE redeem_codes SET uses = uses + 1 WHERE id = $1', [row.id]);
    await client.query('COMMIT');
    open = false;
    return { code: row.code, commandCount: commands.length };
  } catch (error) {
    if (open) await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

function normalizeMaxUses(value) {
  if (value === null || value === undefined || value === '') return { maxUses: null };
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > 1000000) {
    return { error: 'Limit użyć musi być liczbą całkowitą od 1 do 1 000 000 (puste = bez limitu).' };
  }
  return { maxUses: number };
}

async function initializeRedeemCodes(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS redeem_codes (
      id BIGSERIAL PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      command TEXT NOT NULL,
      max_uses INTEGER,
      uses INTEGER NOT NULL DEFAULT 0,
      enabled BOOLEAN NOT NULL DEFAULT TRUE,
      created_by BIGINT,
      created_at BIGINT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS redeem_redemptions (
      id BIGSERIAL PRIMARY KEY,
      code_id BIGINT REFERENCES redeem_codes(id) ON DELETE SET NULL,
      code_text TEXT NOT NULL,
      user_id BIGINT REFERENCES users(id) ON DELETE CASCADE,
      minecraft_uuid TEXT NOT NULL,
      minecraft_username TEXT NOT NULL,
      command TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'sent', 'done', 'failed')),
      claimed_at BIGINT,
      completed_at BIGINT,
      created_at BIGINT NOT NULL,
      UNIQUE (code_id, user_id)
    );

    ALTER TABLE redeem_codes ADD COLUMN IF NOT EXISTS expires_at BIGINT;

    CREATE TABLE IF NOT EXISTS redeem_code_claims (
      code_id BIGINT NOT NULL REFERENCES redeem_codes(id) ON DELETE CASCADE,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (code_id, user_id)
    );

    ALTER TABLE redeem_redemptions ALTER COLUMN user_id DROP NOT NULL;

    CREATE TABLE IF NOT EXISTS redeem_code_uuid_claims (
      code_id BIGINT NOT NULL REFERENCES redeem_codes(id) ON DELETE CASCADE,
      minecraft_uuid TEXT NOT NULL,
      created_at BIGINT NOT NULL,
      PRIMARY KEY (code_id, minecraft_uuid)
    );

    INSERT INTO redeem_code_uuid_claims (code_id, minecraft_uuid, created_at)
    SELECT code_id, LOWER(minecraft_uuid), MIN(created_at)
      FROM redeem_redemptions
     WHERE code_id IS NOT NULL
     GROUP BY code_id, LOWER(minecraft_uuid)
    ON CONFLICT (code_id, minecraft_uuid) DO NOTHING;

    ALTER TABLE redeem_redemptions
      DROP CONSTRAINT IF EXISTS redeem_redemptions_code_id_user_id_key;

    INSERT INTO redeem_code_claims (code_id, user_id, created_at)
    SELECT code_id, user_id, MIN(created_at)
      FROM redeem_redemptions
     WHERE code_id IS NOT NULL AND user_id IS NOT NULL
     GROUP BY code_id, user_id
    ON CONFLICT (code_id, user_id) DO NOTHING;

    CREATE INDEX IF NOT EXISTS redeem_redemptions_delivery
      ON redeem_redemptions(minecraft_uuid, status);
    CREATE INDEX IF NOT EXISTS redeem_redemptions_user
      ON redeem_redemptions(user_id, id DESC);
  `);
}

/* ------------------------------------------------------------------ */
/* API dla pluginu (klucz MINECRAFT_LINK_SECRET, bez sesji)            */
/* ------------------------------------------------------------------ */
function attachRedeemPluginRoutes(app, { pool, rateLimit, timingSafeEqualText }) {
  const limiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 240,
    standardHeaders: 'draft-8',
    legacyHeaders: false
  });

  function pluginAuthorized(req, res) {
    const expected = String(process.env.MINECRAFT_LINK_SECRET || '');
    if (!expected) {
      res.status(503).json({ error: 'Integracja Minecraft nie jest skonfigurowana.' });
      return false;
    }
    const provided = String(req.get('x-minecraft-link-key') || '');
    if (!timingSafeEqualText(provided, expected)) {
      res.status(403).json({ error: 'Nieprawidłowy klucz integracji Minecraft.' });
      return false;
    }
    return true;
  }

  // Plugin pyta o komendy dla graczy, którzy są teraz online.
  app.get('/api/minecraft/pending-commands', limiter, async (req, res, next) => {
    try {
      if (!pluginAuthorized(req, res)) return;

      const raw = typeof req.query.online === 'string' ? req.query.online : '';
      const uuids = Array.from(new Set(
        raw.split(',').map((v) => v.trim().toLowerCase()).filter((v) => UUID_PATTERN.test(v))
      )).slice(0, 300);

      res.setHeader('Cache-Control', 'no-store');
      if (uuids.length === 0) return res.json({ commands: [] });

      const now = Date.now();
      // Jedno zapytanie: "wypożycza" oczekujące komendy na 60 s. Jeśli plugin
      // nie potwierdzi w tym czasie, komenda wróci do kolejki.
      const result = await pool.query(
        `UPDATE redeem_redemptions
            SET status = 'sent', claimed_at = $3
          WHERE id IN (
            SELECT id FROM redeem_redemptions
             WHERE minecraft_uuid = ANY($1::text[])
               AND (status = 'pending' OR (status = 'sent' AND claimed_at < $2))
             ORDER BY id
             LIMIT 20
             FOR UPDATE SKIP LOCKED
          )
        RETURNING id, minecraft_uuid, minecraft_username, command`,
        [uuids, now - LEASE_MS, now]
      );

      const commands = result.rows
        .map((row) => ({
          id: String(row.id),
          uuid: row.minecraft_uuid,
          username: row.minecraft_username,
          command: row.command
        }))
        .sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));

      res.json({ commands });
    } catch (error) {
      next(error);
    }
  });

  // Komenda /kod w Minecraft: realizacja kodu bez sesji przeglądarki,
  // wyłącznie z autoryzowanego pluginu. Połączone konto NIE jest wymagane.
  const gameRedeemLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 60,
    standardHeaders: 'draft-8',
    legacyHeaders: false
  });

  // Ochrona przed zgadywaniem: max 5 błędnych kodów / 10 min na gracza.
  const gameFailures = new Map();
  const GAME_FAIL_LIMIT = 5;
  const GAME_FAIL_WINDOW_MS = 10 * 60 * 1000;

  app.post('/api/minecraft/redeem-code', gameRedeemLimiter, async (req, res, next) => {
    try {
      if (!pluginAuthorized(req, res)) return;

      const code = normalizeCode(req.body && req.body.code);
      const uuid = typeof (req.body && req.body.uuid) === 'string'
        ? req.body.uuid.trim().toLowerCase()
        : '';
      const username = typeof (req.body && req.body.username) === 'string'
        ? req.body.username.trim()
        : '';

      if (!CODE_PATTERN.test(code)) {
        return res.status(400).json({ error: 'Wpisz poprawny kod (3-40 znaków).' });
      }
      if (!UUID_PATTERN.test(uuid) || !PLAYER_NAME_PATTERN.test(username)) {
        return res.status(400).json({ error: 'Nie udało się rozpoznać konta Minecraft.' });
      }

      const now = Date.now();
      let failed = gameFailures.get(uuid);
      if (failed && failed.resetAt < now) {
        gameFailures.delete(uuid);
        failed = undefined;
      }
      if (failed && failed.count >= GAME_FAIL_LIMIT) {
        return res.status(429).json({ error: 'Zbyt wiele błędnych kodów. Spróbuj ponownie za kilka minut.' });
      }

      // Konto strony jest opcjonalne: jeśli jest połączone, kod trafi do historii.
      const account = await pool.query(
        'SELECT id FROM users WHERE minecraft_uuid = $1 LIMIT 1',
        [uuid]
      );

      let result;
      try {
        result = await redeemCodeForMinecraft(pool, {
          code,
          userId: account.rows[0] ? account.rows[0].id : null,
          minecraftUuid: uuid,
          minecraftUsername: username
        });
      } catch (error) {
        if (error && error.status === 404) {
          if (gameFailures.size > 5000) gameFailures.clear();
          gameFailures.set(uuid, {
            count: failed ? failed.count + 1 : 1,
            resetAt: failed ? failed.resetAt : now + GAME_FAIL_WINDOW_MS
          });
        }
        throw error;
      }
      res.status(201).json({
        ok: true,
        linked: Boolean(account.rows[0]),
        message: `Kod przyjęty! Wykonuję ${result.commandCount} komend(y).`
      });
    } catch (error) {
      if (error && error.status) return res.status(error.status).json({ error: error.message });
      next(error);
    }
  });

  // Plugin potwierdza wykonanie (success: true/false).
  app.post('/api/minecraft/command-ack', limiter, async (req, res, next) => {
    try {
      if (!pluginAuthorized(req, res)) return;

      const id = typeof req.body.id === 'string' || typeof req.body.id === 'number'
        ? String(req.body.id)
        : '';
      if (!/^\d{1,18}$/.test(id) || typeof req.body.success !== 'boolean') {
        return res.status(400).json({ error: 'Niepoprawne potwierdzenie.' });
      }

      await pool.query(
        `UPDATE redeem_redemptions
            SET status = $2, completed_at = $3
          WHERE id = $1 AND status = 'sent'`,
        [id, req.body.success ? 'done' : 'failed', Date.now()]
      );

      // Odpowiedź jest idempotentna: powtórzone potwierdzenie też jest OK.
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });
}

/* ------------------------------------------------------------------ */
/* API użytkownika (sesja + CSRF)                                      */
/* ------------------------------------------------------------------ */
function attachRedeemUserRoutes(app, { pool, rateLimit, requireUser, requireCsrf }) {
  const ipLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 20,
    standardHeaders: 'draft-8',
    legacyHeaders: false
  });

  // Ochrona przed zgadywaniem kodów: max 8 błędnych prób / 10 min na konto.
  const failures = new Map();
  const FAIL_LIMIT = 8;
  const FAIL_WINDOW_MS = 10 * 60 * 1000;

  function isBlocked(userId) {
    const entry = failures.get(userId);
    if (!entry) return false;
    if (entry.resetAt < Date.now()) {
      failures.delete(userId);
      return false;
    }
    return entry.count >= FAIL_LIMIT;
  }

  function registerFailure(userId) {
    const now = Date.now();
    const entry = failures.get(userId);
    if (!entry || entry.resetAt < now) {
      failures.set(userId, { count: 1, resetAt: now + FAIL_WINDOW_MS });
    } else {
      entry.count += 1;
    }
    if (failures.size > 5000) {
      for (const [key, value] of failures) {
        if (value.resetAt < now) failures.delete(key);
      }
    }
  }

  app.post('/api/redeem-code', ipLimiter, requireCsrf, requireUser, async (req, res, next) => {
    try {
      const userId = String(req.user.id);

      if (isBlocked(userId)) {
        return res.status(429).json({
          error: 'Zbyt wiele błędnych kodów. Spróbuj ponownie za kilka minut.'
        });
      }

      if (!req.user.minecraft_uuid || !req.user.minecraft_username) {
        return res.status(400).json({
          error: 'Najpierw połącz konto Minecraft (w grze wpisz /strona).'
        });
      }

      const code = normalizeCode(req.body && req.body.code);
      if (!CODE_PATTERN.test(code)) {
        registerFailure(userId);
        return res.status(400).json({ error: 'Niepoprawny format kodu.' });
      }

      const result = await redeemCodeForMinecraft(pool, {
        code,
        userId: req.user.id,
        minecraftUuid: req.user.minecraft_uuid,
        minecraftUsername: req.user.minecraft_username
      });

      res.status(201).json({
        ok: true,
        message: result.commandCount > 1
          ? `Kod zrealizowany! Serwer wykona ${result.commandCount} komendy po Twoim wejściu.`
          : 'Kod zrealizowany! Nagroda zostanie przyznana na serwerze, gdy będziesz online.'
      });
    } catch (error) {
      if (error && error.status) return res.status(error.status).json({ error: error.message });
      next(error);
    }
  });

  app.get('/api/redeem-code/history', requireUser, async (req, res, next) => {
    try {
      const result = await pool.query(
        `SELECT code_text, status, created_at
           FROM redeem_redemptions
          WHERE user_id = $1
          ORDER BY id DESC
          LIMIT 10`,
        [req.user.id]
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        redemptions: result.rows.map((r) => ({
          code: r.code_text,
          status: r.status,
          createdAt: Number(r.created_at)
        })),
        minecraftLinked: Boolean(req.user.minecraft_uuid),
        minecraftUsername: req.user.minecraft_username || null
      });
    } catch (error) {
      next(error);
    }
  });
}

module.exports = {
  initializeRedeemCodes,
  attachRedeemPluginRoutes,
  attachRedeemUserRoutes,
  normalizeCode,
  normalizeCommand,
  normalizeMaxUses,
  normalizeExpiresAt,
  redeemCodeForMinecraft,
  CODE_PATTERN
};
