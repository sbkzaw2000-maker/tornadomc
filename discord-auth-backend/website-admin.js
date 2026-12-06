
'use strict';

const crypto = require('node:crypto');
const {
  REST,
  Routes,
  Events
} = require('discord.js');

function safeEqual(left, right) {
  const a = Buffer.from(String(left || ''));
  const b = Buffer.from(String(right || ''));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function initializeWebsiteAdmin(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS admin_audit_log (
      id BIGSERIAL PRIMARY KEY,
      actor_user_id BIGINT,
      actor_discord_id TEXT NOT NULL,
      target_discord_id TEXT,
      action TEXT NOT NULL,
      details TEXT,
      created_at BIGINT NOT NULL
    );

    ALTER TABLE admin_audit_log
      ADD COLUMN IF NOT EXISTS actor_user_id BIGINT;

    CREATE INDEX IF NOT EXISTS admin_audit_created_at
      ON admin_audit_log(created_at DESC);

    CREATE TABLE IF NOT EXISTS site_maintenance (
      feature_key TEXT PRIMARY KEY
        CHECK (feature_key IN ('features', 'bugs')),
      enabled BOOLEAN NOT NULL DEFAULT FALSE,
      updated_by TEXT,
      updated_at BIGINT
    );

    INSERT INTO site_maintenance (feature_key, enabled)
    VALUES ('features', FALSE), ('bugs', FALSE)
    ON CONFLICT (feature_key) DO NOTHING;

    CREATE TABLE IF NOT EXISTS tickets (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subject TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open'
        CHECK (status IN ('open', 'closed')),
      needs_admin_reply BOOLEAN NOT NULL DEFAULT TRUE,
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ticket_messages (
      id BIGSERIAL PRIMARY KEY,
      ticket_id BIGINT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
      sender_type TEXT NOT NULL CHECK (sender_type IN ('user', 'admin')),
      sender_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
      sender_email TEXT,
      message TEXT NOT NULL,
      created_at BIGINT NOT NULL
    );


    CREATE INDEX IF NOT EXISTS tickets_user_updated
      ON tickets(user_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS tickets_needs_admin_reply
      ON tickets(needs_admin_reply, status, updated_at DESC);
    CREATE INDEX IF NOT EXISTS ticket_messages_ticket_id
      ON ticket_messages(ticket_id, id ASC);
  `);
}

function attachWebsiteAdminRoutes(app, options) {
  const {
    pool,
    bot,
    adminRoleId,
    ticketStaffRoleId,
    guildId,
    frontendOrigin,
    clientId,
    botToken
  } = options;

  if (!/^\d{17,20}$/.test(String(adminRoleId || ''))) {
    throw new Error('Niepoprawne ADMIN_ROLE_ID.');
  }

  if (!/^\d{17,20}$/.test(String(ticketStaffRoleId || ''))) {
    throw new Error('Niepoprawne TICKET_STAFF_ROLE_ID.');
  }

  if (!/^\d{17,20}$/.test(String(guildId || ''))) {
    throw new Error('Niepoprawne DISCORD_GUILD_ID.');
  }

  async function requireWebsiteAdmin(req, res, next) {
    try {
      if (!req.authSession || !req.authSession.user_id) {
        return res.status(401).json({
          error: 'Zaloguj się na konto Tornadocode.'
        });
      }

      const result = await pool.query(
        `SELECT id, email, discord_id, discord_username, discord_global_name,
                can_create_projects, created_at
         FROM users WHERE id = $1`,
        [req.authSession.user_id]
      );

      const account = result.rows[0];

      if (!account) {
        return res.status(401).json({
          error: 'Konto nie istnieje.'
        });
      }

      if (!account.discord_id) {
        return res.status(403).json({
          error: 'Najpierw połącz konto Discord w profilu Tornadocode.'
        });
      }

      const guild = await bot.guilds.fetch(guildId);

      const member = await guild.members.fetch({
        user: account.discord_id,
        force: true
      });

      if (!member.roles.cache.has(adminRoleId)) {
        return res.status(403).json({
          error: 'Nie masz roli administratora Tornadocode.'
        });
      }

      req.adminAccount = account;
      req.adminMember = member;
      req.adminGuild = guild;

      next();
    } catch (error) {
      if (
        error &&
        (error.code === 10007 || error.code === 10004)
      ) {
        return res.status(403).json({
          error: 'Nie znaleziono Twojego konta na serwerze Discord.'
        });
      }

      console.error('Admin authorization error:', error);
      next(error);
    }
  }

  async function isWebsiteAdmin(req) {
    try {
      if (!req.authSession || !req.authSession.user_id) return false;

      const result = await pool.query(
        'SELECT discord_id FROM users WHERE id = $1',
        [req.authSession.user_id]
      );
      const discordId = result.rows[0] && result.rows[0].discord_id;
      if (!discordId) return false;

      const guild = await bot.guilds.fetch(guildId);
      const member = await guild.members.fetch({
        user: discordId,
        force: true
      });

      return member.roles.cache.has(adminRoleId);
    } catch (error) {
      // Przy błędzie Discorda nie przyznajemy obejścia blokady.
      console.warn('Nie udało się potwierdzić roli administratora:', error.message);
      return false;
    }
  }

  async function readMaintenanceState() {
    const result = await pool.query(
      `SELECT feature_key, enabled
       FROM site_maintenance`
    );

    const state = { features: false, bugs: false };
    for (const row of result.rows) {
      if (row.feature_key === 'features' || row.feature_key === 'bugs') {
        state[row.feature_key] = Boolean(row.enabled);
      }
    }
    return state;
  }

  function requireAdminCsrf(req, res, next) {
    const origin = req.get('origin');

    if (
      origin !== frontendOrigin ||
      !req.authSession ||
      !safeEqual(
        req.get('x-csrf-token'),
        req.authSession.csrf_token
      )
    ) {
      return res.status(403).json({
        error: 'Nieprawidłowy token CSRF.'
      });
    }

    next();
  }

  async function requireTicketUser(req, res, next) {
    try {
      if (!req.authSession || !req.authSession.user_id) {
        return res.status(401).json({
          error: 'Zaloguj się, aby korzystać z ticketów.'
        });
      }

      const result = await pool.query(
        'SELECT id, email FROM users WHERE id = $1',
        [req.authSession.user_id]
      );
      req.ticketUser = result.rows[0] || null;

      if (!req.ticketUser) {
        return res.status(401).json({ error: 'Konto nie istnieje.' });
      }

      next();
    } catch (error) {
      next(error);
    }
  }

  function requireTicketCsrf(req, res, next) {
    const origin = req.get('origin');
    if (
      origin !== frontendOrigin ||
      !req.authSession ||
      !safeEqual(req.get('x-csrf-token'), req.authSession.csrf_token)
    ) {
      return res.status(403).json({ error: 'Nieprawidłowy token CSRF.' });
    }
    next();
  }

  function parseTicketId(req, res) {
    const raw = String(req.params.ticketId || '');
    if (!/^\d{1,18}$/.test(raw)) {
      res.status(400).json({ error: 'Nieprawidłowy numer ticketa.' });
      return null;
    }
    return raw;
  }

  function cleanDiscordName(value, discordId) {
    if (typeof value !== 'string') return null;
    const name = value.trim();
    if (!name) return null;
    // Nie pozwól, aby snowflake Discorda został pokazany jako nazwa.
    if (/^\d{17,20}$/.test(name) || (discordId && name === String(discordId))) {
      return null;
    }
    return name;
  }

  async function resolveDiscordName(row) {
    const discordId = row && row.discord_id ? String(row.discord_id) : '';
    const storedName = cleanDiscordName(row && row.discord_global_name, discordId)
      || cleanDiscordName(row && row.discord_username, discordId);

    if (storedName) return storedName;
    if (!/^\d{17,20}$/.test(discordId) || !bot || !bot.isReady()) return null;

    try {
      const discordUser = await bot.users.fetch(discordId, { force: true });
      const discordUsername = typeof discordUser.username === 'string'
        ? discordUser.username.trim() : null;
      const discordGlobalName = typeof discordUser.globalName === 'string'
        ? discordUser.globalName.trim() : null;
      const displayName = cleanDiscordName(discordGlobalName, discordId)
        || cleanDiscordName(discordUsername, discordId);

      if (row.id && (discordUsername || discordGlobalName)) {
        await pool.query(
          `UPDATE users
           SET discord_username = $1, discord_global_name = $2
           WHERE id = $3`,
          [discordUsername || null, discordGlobalName || null, row.id]
        );
      }

      return displayName;
    } catch (error) {
      console.warn(
        `Nie udało się pobrać nazwy Discord dla ${discordId}:`,
        error.message
      );
      return null;
    }
  }

  async function ticketMessagePayload(row) {
    const senderName = row.sender_type === 'admin'
      ? (row.sender_email || 'Obsługa Tornadocode')
      : (await resolveDiscordName({
          id: row.sender_account_id,
          discord_id: row.discord_id,
          discord_username: row.discord_username,
          discord_global_name: row.discord_global_name
        })) || 'Nazwa użytkownika';

    return {
      id: String(row.id),
      senderType: row.sender_type,
      senderName,
      message: row.message,
      createdAt: Number(row.created_at)
    };
  }

  async function writeAudit(req, targetId, action, details) {
    await pool.query(
      `INSERT INTO admin_audit_log
       (actor_user_id, actor_discord_id,
        target_discord_id, action, details, created_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        req.adminAccount.id,
        req.adminAccount.discord_id,
        targetId || null,
        action,
        details || null,
        Date.now()
      ]
    );
  }

  async function requireTicketStaff(req, res, next) {
    try {
      if (!req.authSession || !req.authSession.user_id) {
        return res.status(401).json({ error: 'Zaloguj się na konto Tornadocode.' });
      }
      const result = await pool.query(
        'SELECT id, email, discord_id, can_create_projects, created_at FROM users WHERE id = $1',
        [req.authSession.user_id]
      );
      const account = result.rows[0];
      if (!account || !account.discord_id) {
        return res.status(403).json({ error: 'Połącz konto Discord, aby uzyskać dostęp do obsługi ticketów.' });
      }
      const guild = await bot.guilds.fetch(guildId);

      // Uprawnienia sprawdzamy po dokładnych ID ról z Rendera, a nie po nazwie.
      // Zmiana nazwy roli Discord nie odbiera więc dostępu operatorom.
      const member = await guild.members.fetch({
        user: account.discord_id,
        force: true
      });

      const memberRoleIds = new Set(member.roles.cache.keys());
      const isAdmin = memberRoleIds.has(String(adminRoleId));
      const canViewTickets = memberRoleIds.has(String(ticketStaffRoleId));

      if (!isAdmin && !canViewTickets) {
        return res.status(403).json({
          error: 'Twoje konto Discord nie ma skonfigurowanej roli ADMIN_ROLE_ID ani TICKET_STAFF_ROLE_ID.'
        });
      }
      req.adminAccount = account;
      req.adminMember = member;
      req.adminGuild = guild;
      req.isTicketStaffOnly = !isAdmin;
      next();
    } catch (error) {
      console.error('Ticket staff authorization error:', error);
      res.status(503).json({
        error: 'Nie udało się sprawdzić ról Discord. Spróbuj ponownie za chwilę.'
      });
    }
  }

  // Usuwamy wcześniej zarejestrowaną komendę /strona.
  // Administracja będzie dostępna wyłącznie na stronie.
  if (clientId && botToken) {
    bot.once(Events.ClientReady, async () => {
      try {
        const rest = new REST({ version: '10' }).setToken(botToken);

        const route = Routes.applicationGuildCommands(
          clientId,
          guildId
        );

        const commands = await rest.get(route);

        for (const command of commands) {
          if (command.name === 'strona') {
            await rest.delete(
              Routes.applicationGuildCommand(
                clientId,
                guildId,
                command.id
              )
            );
          }
        }

        console.log('Panel WWW aktywny. Stara komenda /strona została usunięta, jeśli istniała.');
      } catch (error) {
        console.error('Nie udało się usunąć starej komendy:', error);
      }
    });
  }

  // Ticket API dla zalogowanych użytkowników. Użytkownik widzi wyłącznie swoje zgłoszenia.
  app.get('/api/tickets', requireTicketUser, async (req, res, next) => {
    try {
      const result = await pool.query(
        `SELECT t.id, t.subject, t.status, t.needs_admin_reply,
                t.created_at, t.updated_at,
                (SELECT message FROM ticket_messages m
                 WHERE m.ticket_id = t.id ORDER BY m.id DESC LIMIT 1) AS last_message,
                (SELECT sender_type FROM ticket_messages m
                 WHERE m.ticket_id = t.id ORDER BY m.id DESC LIMIT 1) AS last_sender_type
         FROM tickets t
         WHERE t.user_id = $1
         ORDER BY t.updated_at DESC
         LIMIT 100`,
        [req.ticketUser.id]
      );

      res.setHeader('Cache-Control', 'no-store, max-age=0');
      res.json({
        tickets: result.rows.map(row => ({
          id: String(row.id),
          subject: row.subject,
          status: row.status,
          needsAdminReply: Boolean(row.needs_admin_reply),
          lastMessage: row.last_message || '',
          lastSenderType: row.last_sender_type || null,
          createdAt: Number(row.created_at),
          updatedAt: Number(row.updated_at)
        }))
      });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/tickets', requireTicketUser, requireTicketCsrf, async (req, res, next) => {
    const subject = typeof req.body.subject === 'string' ? req.body.subject.trim() : '';
    const message = typeof req.body.message === 'string' ? req.body.message.trim() : '';

    if (subject.length < 4 || subject.length > 120) {
      return res.status(400).json({ error: 'Temat musi mieć od 4 do 120 znaków.' });
    }
    if (message.length < 5 || message.length > 5000) {
      return res.status(400).json({ error: 'Wiadomość musi mieć od 5 do 5000 znaków.' });
    }

    let client;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock($1::bigint)', [req.ticketUser.id]);
      const plan = await client.query(
        'SELECT can_create_projects FROM users WHERE id = $1',
        [req.ticketUser.id]
      );
      const ticketLimit = plan.rows[0] && plan.rows[0].can_create_projects ? 2 : 1;
      const activeCount = await client.query(
        `SELECT COUNT(*)::int AS total FROM tickets WHERE user_id = $1 AND status = 'open'`,
        [req.ticketUser.id]
      );
      if (activeCount.rows[0].total >= ticketLimit) {
        await client.query('ROLLBACK');
        return res.status(429).json({
          error: `Twój plan pozwala na maksymalnie ${ticketLimit} aktywn${ticketLimit === 1 ? 'y ticket' : 'e tickety'}. Zamknij wcześniejsze zgłoszenie, aby utworzyć kolejne.`,
          ticketLimit,
          activeTickets: activeCount.rows[0].total
        });
      }
      const now = Date.now();
      const created = await client.query(
        `INSERT INTO tickets (user_id, subject, status, needs_admin_reply, created_at, updated_at)
         VALUES ($1, $2, 'open', TRUE, $3, $3) RETURNING id`,
        [req.ticketUser.id, subject, now]
      );
      const ticketId = created.rows[0].id;
      await client.query(
        `INSERT INTO ticket_messages
         (ticket_id, sender_type, sender_user_id, sender_email, message, created_at)
         VALUES ($1, 'user', $2, $3, $4, $5)`,
        [ticketId, req.ticketUser.id, req.ticketUser.email, message, now]
      );
      await client.query('COMMIT');
      res.status(201).json({ ok: true, ticketId: String(ticketId) });
    } catch (error) {
      if (client) await client.query('ROLLBACK').catch(() => {});
      next(error);
    } finally {
      if (client) client.release();
    }
  });

  app.get('/api/tickets/:ticketId', requireTicketUser, async (req, res, next) => {
    const ticketId = parseTicketId(req, res);
    if (!ticketId) return;

    try {
      const ticketResult = await pool.query(
        `SELECT id, subject, status, needs_admin_reply, created_at, updated_at
         FROM tickets WHERE id = $1 AND user_id = $2`,
        [ticketId, req.ticketUser.id]
      );
      const ticket = ticketResult.rows[0];
      if (!ticket) return res.status(404).json({ error: 'Nie znaleziono ticketa.' });

      const messages = await pool.query(
        `SELECT m.id, m.sender_type, m.sender_email, m.message, m.created_at,
                u.id AS sender_account_id, u.discord_id,
                u.discord_global_name, u.discord_username
         FROM ticket_messages m
         LEFT JOIN users u ON u.id = m.sender_user_id
         WHERE m.ticket_id = $1 ORDER BY m.id ASC`,
        [ticketId]
      );
      res.setHeader('Cache-Control', 'no-store, max-age=0');
      res.json({
        ticket: {
          id: String(ticket.id),
          subject: ticket.subject,
          status: ticket.status,
          needsAdminReply: Boolean(ticket.needs_admin_reply),
          createdAt: Number(ticket.created_at),
          updatedAt: Number(ticket.updated_at)
        },
        messages: await Promise.all(messages.rows.map(ticketMessagePayload))
      });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/tickets/:ticketId/messages', requireTicketUser, requireTicketCsrf, async (req, res, next) => {
    const ticketId = parseTicketId(req, res);
    if (!ticketId) return;
    const message = typeof req.body.message === 'string' ? req.body.message.trim() : '';
    if (message.length < 2 || message.length > 5000) {
      return res.status(400).json({ error: 'Wiadomość musi mieć od 2 do 5000 znaków.' });
    }

    let client;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      const found = await client.query(
        'SELECT id FROM tickets WHERE id = $1 AND user_id = $2 FOR UPDATE',
        [ticketId, req.ticketUser.id]
      );
      if (!found.rowCount) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Nie znaleziono ticketa.' });
      }
      const now = Date.now();
      await client.query(
        `INSERT INTO ticket_messages
         (ticket_id, sender_type, sender_user_id, sender_email, message, created_at)
         VALUES ($1, 'user', $2, $3, $4, $5)`,
        [ticketId, req.ticketUser.id, req.ticketUser.email, message, now]
      );
      // Odpowiedź użytkownika ponownie otwiera zgłoszenie i wymaga reakcji obsługi.
      await client.query(
        `UPDATE tickets SET status = 'open', needs_admin_reply = TRUE, updated_at = $1
         WHERE id = $2`,
        [now, ticketId]
      );
      await client.query('COMMIT');
      res.json({ ok: true });
    } catch (error) {
      if (client) await client.query('ROLLBACK').catch(() => {});
      next(error);
    } finally {
      if (client) client.release();
    }
  });

  app.post('/api/tickets/:ticketId/close', requireTicketUser, requireTicketCsrf, async (req, res, next) => {
    const ticketId = parseTicketId(req, res);
    if (!ticketId) return;
    try {
      const result = await pool.query(
        `UPDATE tickets SET status = 'closed', needs_admin_reply = FALSE, updated_at = $1
         WHERE id = $2 AND user_id = $3 RETURNING id`,
        [Date.now(), ticketId, req.ticketUser.id]
      );
      if (!result.rowCount) return res.status(404).json({ error: 'Nie znaleziono ticketa.' });
      res.json({ ok: true, status: 'closed' });
    } catch (error) {
      next(error);
    }
  });

  // Uprawnienia konta do wyświetlenia w menu profilu.
  // Wynik jest liczony na serwerze z aktualnych ról Discord, nigdy z danych klienta.
  app.get('/api/account/permissions', async (req, res, next) => {
    try {
      if (!req.authSession || !req.authSession.user_id) {
        return res.status(401).json({ error: 'Zaloguj się na konto Tornadocode.' });
      }

      const result = await pool.query(
        'SELECT discord_id FROM users WHERE id = $1',
        [req.authSession.user_id]
      );
      const account = result.rows[0];

      if (!account) {
        return res.status(401).json({ error: 'Konto nie istnieje.' });
      }

      if (!account.discord_id) {
        res.setHeader('Cache-Control', 'no-store, max-age=0');
        return res.json({
          discordLinked: false,
          isAdmin: false,
          hasTicketRole: false,
          canManageTickets: false
        });
      }

      const guild = await bot.guilds.fetch(guildId);
      const member = await guild.members.fetch({
        user: account.discord_id,
        force: true
      });
      const memberRoleIds = new Set(member.roles.cache.keys());
      const isAdmin = memberRoleIds.has(String(adminRoleId));
      const hasTicketRole = memberRoleIds.has(String(ticketStaffRoleId));

      res.setHeader('Cache-Control', 'no-store, max-age=0');
      return res.json({
        discordLinked: true,
        isAdmin,
        hasTicketRole,
        canManageTickets: isAdmin || hasTicketRole
      });
    } catch (error) {
      if (error && (error.code === 10007 || error.code === 10004)) {
        res.setHeader('Cache-Control', 'no-store, max-age=0');
        return res.json({
          discordLinked: true,
          isAdmin: false,
          hasTicketRole: false,
          canManageTickets: false
        });
      }
      next(error);
    }
  });

  // Stan publicznej blokady serwisu. Administratorzy Discord mogą ją ominąć.
  app.get('/api/site/status', async (req, res, next) => {
    try {
      const maintenance = await readMaintenanceState();
      const hasActiveMaintenance = maintenance.features || maintenance.bugs;
      const isAdmin = hasActiveMaintenance
        ? await isWebsiteAdmin(req)
        : false;

      res.setHeader('Cache-Control', 'no-store, max-age=0');
      res.json({
        maintenance,
        isAdmin
      });
    } catch (error) {
      next(error);
    }
  });

  // Odczyt i zmiana blokad są dostępne wyłącznie dla ADMIN_ROLE_ID.
  app.get('/api/admin/maintenance', requireWebsiteAdmin, async (req, res, next) => {
    try {
      res.setHeader('Cache-Control', 'no-store, max-age=0');
      res.json({ maintenance: await readMaintenanceState() });
    } catch (error) {
      next(error);
    }
  });

  app.post(
    '/api/admin/maintenance',
    requireWebsiteAdmin,
    requireAdminCsrf,
    async (req, res, next) => {
      try {
        const kind = req.body.kind;
        const enabled = req.body.enabled;

        if (
          !['features', 'bugs'].includes(kind) ||
          typeof enabled !== 'boolean'
        ) {
          return res.status(400).json({
            error: 'Nieprawidłowy typ blokady lub stan.'
          });
        }

        await pool.query(
          `UPDATE site_maintenance
           SET enabled = $1, updated_by = $2, updated_at = $3
           WHERE feature_key = $4`,
          [enabled, req.adminAccount.discord_id, Date.now(), kind]
        );

        const actionNames = {
          features: enabled
            ? 'Włączono blokadę — nowe funkcje'
            : 'Wyłączono blokadę — nowe funkcje',
          bugs: enabled
            ? 'Włączono blokadę — naprawianie błędów'
            : 'Wyłączono blokadę — naprawianie błędów'
        };

        await writeAudit(
          req,
          null,
          actionNames[kind],
          enabled ? 'Blokada aktywna dla użytkowników bez roli administratora.' : 'Blokada wyłączona.'
        );

        res.setHeader('Cache-Control', 'no-store, max-age=0');
        res.json({
          ok: true,
          maintenance: await readMaintenanceState()
        });
      } catch (error) {
        next(error);
      }
    }
  );

  // Pełny panel administracyjny: dostęp wyłącznie dla ADMIN_ROLE_ID.
  // Rola VIEV_TICKETS nie może użyć tego endpointu.
  app.get('/api/admin/me', requireWebsiteAdmin, (req, res) => {
    res.json({
      ok: true,
      canManageAdmin: true,
      canManageTickets: true,
      admin: {
        email: req.adminAccount.email,
        discordId: req.adminAccount.discord_id,
        premium: Boolean(req.adminAccount.can_create_projects)
      }
    });
  });

  // Osobny punkt weryfikacji dla panelu obsługi ticketów.
  // Pozwala ADMIN_ROLE_ID oraz VIEV_TICKETS, ale nie daje praw administratora.
  app.get('/api/ticket-staff/me', requireTicketStaff, (req, res) => {
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    res.json({
      ok: true,
      canManageTickets: true,
      canManageAdmin: false,
      staff: {
        email: req.adminAccount.email,
        discordId: req.adminAccount.discord_id,
        role: req.isTicketStaffOnly ? 'VIEV_TICKETS' : 'ADMIN_ROLE_ID'
      }
    });
  });

  // Statystyki
  app.get('/api/admin/stats', requireWebsiteAdmin, async (req, res, next) => {
    try {
      const [users, unansweredTickets] = await Promise.all([
        pool.query(`
          SELECT COUNT(*)::int AS total,
            COUNT(*) FILTER (
              WHERE can_create_projects = TRUE
            )::int AS premium,
            COUNT(*) FILTER (
              WHERE discord_id IS NOT NULL
            )::int AS linked
          FROM users
        `),

        pool.query(`
          SELECT COUNT(*)::int AS total
          FROM tickets
          WHERE status = 'open' AND needs_admin_reply = TRUE
        `)
      ]);

      res.json({
        users: users.rows[0].total,
        premium: users.rows[0].premium,
        linkedDiscord: users.rows[0].linked,
        unansweredTickets: unansweredTickets.rows[0].total
      });
    } catch (error) {
      next(error);
    }
  });

  // Lista ticketów dla administratora. Filtr może ograniczyć wynik do jednego konta.
  app.get('/api/admin/tickets', requireTicketStaff, async (req, res, next) => {
    try {
      const status = ['all', 'open', 'closed', 'needs-reply'].includes(req.query.status)
        ? req.query.status : 'all';
      const userId = typeof req.query.userId === 'string' && /^\d{1,18}$/.test(req.query.userId)
        ? req.query.userId : null;
      const search = typeof req.query.search === 'string'
        ? req.query.search.trim().slice(0, 100) : '';

      const result = await pool.query(
        `SELECT t.id, t.user_id, u.email, u.discord_id,
                u.discord_username, u.discord_global_name,
                t.subject, t.status, t.needs_admin_reply,
                t.created_at, t.updated_at,
                (SELECT message FROM ticket_messages m
                 WHERE m.ticket_id = t.id ORDER BY m.id DESC LIMIT 1) AS last_message,
                (SELECT sender_type FROM ticket_messages m
                 WHERE m.ticket_id = t.id ORDER BY m.id DESC LIMIT 1) AS last_sender_type
         FROM tickets t
         JOIN users u ON u.id = t.user_id
         WHERE ($1 = 'all'
                OR ($1 = 'needs-reply' AND t.status = 'open' AND t.needs_admin_reply = TRUE)
                OR t.status = $1)
           AND ($2::bigint IS NULL OR t.user_id = $2::bigint)
           AND ($3 = '' OR u.email ILIKE $4 OR t.subject ILIKE $4)
         ORDER BY t.needs_admin_reply DESC, t.updated_at DESC
         LIMIT 200`,
        [status, userId, search, `%${search}%`]
      );

      res.setHeader('Cache-Control', 'no-store, max-age=0');
      const tickets = await Promise.all(result.rows.map(async row => ({
        id: String(row.id),
        userId: String(row.user_id),
        email: row.email,
        username: await resolveDiscordName({
          id: row.user_id,
          discord_id: row.discord_id,
          discord_username: row.discord_username,
          discord_global_name: row.discord_global_name
        }),
        discordId: row.discord_id,
        subject: row.subject,
        status: row.status,
        needsAdminReply: Boolean(row.needs_admin_reply),
        lastMessage: row.last_message || '',
        lastSenderType: row.last_sender_type || null,
        createdAt: Number(row.created_at),
        updatedAt: Number(row.updated_at)
      })));
      res.json({ tickets });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/admin/tickets/:ticketId', requireTicketStaff, async (req, res, next) => {
    const ticketId = parseTicketId(req, res);
    if (!ticketId) return;
    try {
      const ticketResult = await pool.query(
        `SELECT t.id, t.user_id, u.email, u.discord_id,
                u.discord_username, u.discord_global_name,
                t.subject, t.status, t.needs_admin_reply,
                t.created_at, t.updated_at
         FROM tickets t JOIN users u ON u.id = t.user_id
         WHERE t.id = $1`,
        [ticketId]
      );
      const ticket = ticketResult.rows[0];
      if (!ticket) return res.status(404).json({ error: 'Nie znaleziono ticketa.' });
      const messages = await pool.query(
        `SELECT m.id, m.sender_type, m.sender_email, m.message, m.created_at,
                u.id AS sender_account_id, u.discord_id,
                u.discord_global_name, u.discord_username
         FROM ticket_messages m
         LEFT JOIN users u ON u.id = m.sender_user_id
         WHERE m.ticket_id = $1 ORDER BY m.id ASC`,
        [ticketId]
      );
      res.setHeader('Cache-Control', 'no-store, max-age=0');
      res.json({
        ticket: {
          id: String(ticket.id),
          userId: String(ticket.user_id),
          email: ticket.email,
          username: await resolveDiscordName({
            id: ticket.user_id,
            discord_id: ticket.discord_id,
            discord_username: ticket.discord_username,
            discord_global_name: ticket.discord_global_name
          }),
          discordId: ticket.discord_id,
          subject: ticket.subject,
          status: ticket.status,
          needsAdminReply: Boolean(ticket.needs_admin_reply),
          createdAt: Number(ticket.created_at),
          updatedAt: Number(ticket.updated_at)
        },
        messages: await Promise.all(messages.rows.map(ticketMessagePayload))
      });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/admin/tickets/:ticketId/messages', requireTicketStaff, requireAdminCsrf, async (req, res, next) => {
    const ticketId = parseTicketId(req, res);
    if (!ticketId) return;
    const message = typeof req.body.message === 'string' ? req.body.message.trim() : '';
    if (message.length < 2 || message.length > 5000) {
      return res.status(400).json({ error: 'Odpowiedź musi mieć od 2 do 5000 znaków.' });
    }

    let client;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      const found = await client.query('SELECT id FROM tickets WHERE id = $1 FOR UPDATE', [ticketId]);
      if (!found.rowCount) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Nie znaleziono ticketa.' });
      }
      const now = Date.now();
      await client.query(
        `INSERT INTO ticket_messages
         (ticket_id, sender_type, sender_user_id, sender_email, message, created_at)
         VALUES ($1, 'admin', $2, $3, $4, $5)`,
        [ticketId, req.adminAccount.id, req.adminAccount.email, message, now]
      );
      await client.query(
        `UPDATE tickets SET status = 'open', needs_admin_reply = FALSE, updated_at = $1
         WHERE id = $2`,
        [now, ticketId]
      );
      await client.query('COMMIT');
      if (!req.isTicketStaffOnly) await writeAudit(req, null, `Odpowiedziano na ticket #${ticketId}`, message.slice(0, 180));
      res.json({ ok: true });
    } catch (error) {
      if (client) await client.query('ROLLBACK').catch(() => {});
      next(error);
    } finally {
      if (client) client.release();
    }
  });

  app.post('/api/admin/tickets/:ticketId/status', requireTicketStaff, requireAdminCsrf, async (req, res, next) => {
    const ticketId = parseTicketId(req, res);
    if (!ticketId) return;
    const status = req.body.status;
    if (!['open', 'closed'].includes(status)) {
      return res.status(400).json({ error: 'Nieprawidłowy status ticketa.' });
    }
    try {
      const result = await pool.query(
        `UPDATE tickets t
         SET status = $1,
             needs_admin_reply = CASE
               WHEN $1 = 'closed' THEN FALSE
               ELSE COALESCE((SELECT m.sender_type = 'user'
                              FROM ticket_messages m
                              WHERE m.ticket_id = t.id
                              ORDER BY m.id DESC LIMIT 1), FALSE)
             END,
             updated_at = $2
         WHERE t.id = $3
         RETURNING id`,
        [status, Date.now(), ticketId]
      );
      if (!result.rowCount) return res.status(404).json({ error: 'Nie znaleziono ticketa.' });
      if (!req.isTicketStaffOnly) await writeAudit(req, null, status === 'closed'
        ? `Zamknięto ticket #${ticketId}`
        : `Ponownie otwarto ticket #${ticketId}`, null);
      res.json({ ok: true, status });
    } catch (error) {
      next(error);
    }
  });

  // Trwałe usuwanie ticketów jest dostępne wyłącznie dla ADMIN_ROLE_ID.
  // Nie używamy requireTicketStaff, więc sama rola obsługi ticketów nie wystarcza.
  app.delete('/api/admin/tickets/:ticketId', requireWebsiteAdmin, requireAdminCsrf, async (req, res, next) => {
    const ticketId = parseTicketId(req, res);
    if (!ticketId) return;

    let client;
    try {
      client = await pool.connect();
      await client.query('BEGIN');

      const found = await client.query(
        'SELECT id, user_id, subject FROM tickets WHERE id = $1 FOR UPDATE',
        [ticketId]
      );

      if (!found.rowCount) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Nie znaleziono ticketa.' });
      }

      const ticket = found.rows[0];
      await client.query('DELETE FROM tickets WHERE id = $1', [ticketId]);

      // Historia wiadomości zostaje usunięta automatycznie przez ON DELETE CASCADE.
      // Wpis audytowy jest częścią tej samej transakcji co usunięcie ticketa.
      await client.query(
        `INSERT INTO admin_audit_log
         (actor_user_id, actor_discord_id, target_discord_id, action, details, created_at)
         VALUES ($1, $2, NULL, $3, $4, $5)`,
        [
          req.adminAccount.id,
          req.adminAccount.discord_id,
          `Trwale usunięto ticket #${ticketId}`,
          `Temat: ${String(ticket.subject || '').slice(0, 500)}; właściciel user_id: ${ticket.user_id}`,
          Date.now()
        ]
      );

      await client.query('COMMIT');
      res.setHeader('Cache-Control', 'no-store, max-age=0');
      res.json({ ok: true, deletedTicketId: String(ticketId) });
    } catch (error) {
      if (client) await client.query('ROLLBACK').catch(() => {});
      next(error);
    } finally {
      if (client) client.release();
    }
  });

  // Lista użytkowników
  app.get('/api/admin/users', requireWebsiteAdmin, async (req, res, next) => {
    try {
      const search = typeof req.query.search === 'string'
        ? req.query.search.trim().slice(0, 100)
        : '';

      const result = await pool.query(
        `SELECT id, email, discord_id, discord_username, discord_global_name,
                can_create_projects, created_at
         FROM users
         WHERE ($1 = '' OR email ILIKE $2
                OR COALESCE(discord_id, '') LIKE $2
                OR COALESCE(discord_username, '') ILIKE $2
                OR COALESCE(discord_global_name, '') ILIKE $2)
         ORDER BY id DESC
         LIMIT 100`,
        [search, `%${search}%`]
      );

      const users = await Promise.all(result.rows.map(async row => ({
        id: String(row.id),
        email: row.email,
        username: await resolveDiscordName(row),
        discordId: row.discord_id,
        premium: Boolean(row.can_create_projects),
        createdAt: Number(row.created_at)
      })));

      res.setHeader('Cache-Control', 'no-store, max-age=0');
      res.json({ users });
    } catch (error) {
      next(error);
    }
  });

  // Historia administratorów
  app.get('/api/admin/audit', requireWebsiteAdmin, async (req, res, next) => {
    try {
      const result = await pool.query(`
        SELECT actor_discord_id, target_discord_id,
               action, details, created_at
        FROM admin_audit_log
        ORDER BY id DESC
        LIMIT 30
      `);

      res.json({
        entries: result.rows.map(row => ({
          actorDiscordId: row.actor_discord_id,
          targetDiscordId: row.target_discord_id,
          action: row.action,
          details: row.details,
          createdAt: Number(row.created_at)
        }))
      });
    } catch (error) {
      next(error);
    }
  });

  // Nadawanie i odbieranie Premium
  app.post(
    '/api/admin/premium',
    requireWebsiteAdmin,
    requireAdminCsrf,
    async (req, res, next) => {
      try {
        const discordId = typeof req.body.discordId === 'string'
          ? req.body.discordId.trim()
          : '';

        const action = req.body.action;

        if (
          !/^\d{17,20}$/.test(discordId) ||
          !['grant', 'revoke'].includes(action)
        ) {
          return res.status(400).json({
            error: 'Niepoprawne ID Discord lub akcja.'
          });
        }

        const active = action === 'grant';

        const result = await pool.query(
          `UPDATE users
           SET can_create_projects = $1
           WHERE discord_id = $2
           RETURNING email`,
          [active, discordId]
        );

        if (result.rowCount === 0) {
          return res.status(404).json({
            error: 'Nie znaleziono konta połączonego z tym Discordem.'
          });
        }

        await writeAudit(
          req,
          discordId,
          active ? 'Nadano Premium' : 'Odebrano Premium',
          result.rows[0].email
        );

        res.json({
          ok: true,
          premium: active,
          email: result.rows[0].email
        });
      } catch (error) {
        next(error);
      }
    }
  );

}

module.exports = {
  attachWebsiteAdminRoutes,
  initializeWebsiteAdmin
};
