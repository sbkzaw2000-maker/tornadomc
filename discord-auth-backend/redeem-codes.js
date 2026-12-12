'use strict';

/*
 * Kody nagród: strona -> backend -> plugin Minecraft.
 *
 *  - Administrator ustala w admin.html: kod, komendę serwerową, limit użyć.
 *  - Gracz (konto strony z połączonym kontem Minecraft) wpisuje kod na
 *    redeemed-code.html. Backend zapisuje "realizację" ze statusem pending.
 *  - Plugin co kilka sekund pyta backend (klucz MINECRAFT_LINK_SECRET) o
 *    oczekujące komendy dla graczy online, wykonuje je w konsoli i potwierdza.
 */

const CODE_PATTERN = /^[A-Z0-9_-]{3,40}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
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
  const command = value.trim().replace(/^\/+/, '').trim();
  if (command.length < 1 || command.length > 200) {
    return { error: 'Komenda musi mieć od 1 do 200 znaków.' };
  }
  if (/[\u0000-\u001f\u007f]/.test(command)) {
    return { error: 'Komenda nie może zawierać znaków sterujących ani nowych linii.' };
  }
  return { command };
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
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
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
    let client;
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

      client = await pool.connect();
      await client.query('BEGIN');

      const found = await client.query(
        'SELECT id, code, command, max_uses, uses, enabled FROM redeem_codes WHERE code = $1 FOR UPDATE',
        [code]
      );
      const row = found.rows[0];

      if (!row || !row.enabled) {
        await client.query('ROLLBACK');
        registerFailure(userId);
        return res.status(404).json({ error: 'Nieprawidłowy lub nieaktywny kod.' });
      }

      if (row.max_uses !== null && row.uses >= row.max_uses) {
        await client.query('ROLLBACK');
        return res.status(410).json({ error: 'Ten kod został już wykorzystany maksymalną liczbę razy.' });
      }

      const already = await client.query(
        'SELECT 1 FROM redeem_redemptions WHERE code_id = $1 AND user_id = $2',
        [row.id, req.user.id]
      );
      if (already.rowCount > 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Ten kod został już przez Ciebie wykorzystany.' });
      }

      await client.query(
        `INSERT INTO redeem_redemptions
           (code_id, code_text, user_id, minecraft_uuid, minecraft_username, command, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [row.id, row.code, req.user.id, req.user.minecraft_uuid,
         req.user.minecraft_username, row.command, Date.now()]
      );
      await client.query('UPDATE redeem_codes SET uses = uses + 1 WHERE id = $1', [row.id]);
      await client.query('COMMIT');

      res.status(201).json({
        ok: true,
        message: 'Kod zrealizowany! Nagroda zostanie przyznana na serwerze w ciągu kilkunastu sekund (musisz być online).'
      });
    } catch (error) {
      if (client) await client.query('ROLLBACK').catch(() => {});
      next(error);
    } finally {
      if (client) client.release();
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
  CODE_PATTERN
};
