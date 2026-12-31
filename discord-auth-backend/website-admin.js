
'use strict';

const crypto = require('node:crypto');
const {
  normalizeCode,
  normalizeCommand,
  normalizeMaxUses,
  normalizeExpiresAt,
  CODE_PATTERN
} = require('./redeem-codes');
const multer = require('multer');
const {
  REST,
  Routes,
  Events,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType
} = require('discord.js');

const TICKET_LOG_CHANNEL_ID = '1521830389641908326';
const TICKET_CHAT_CHANNEL_ID = String(process.env.TICKET_CHAT_CHANNEL_ID || '').trim();
// Kanał musi być osobnym, bezpiecznym kanałem do prywatnych wątków.
// Nie używamy kanału powiadomień, aby nie ujawniać ticketów innym graczom.
const TICKET_STAFF_PANEL_URL = 'https://sbkzaw2000-maker.github.io/tornadomc/ticket-staff.html';
const TICKET_USER_PAGE_URL = 'https://sbkzaw2000-maker.github.io/tornadomc/tickets.html';

const MAX_TICKET_FILES = 5;
const MAX_TICKET_FILE_SIZE = 5 * 1024 * 1024;
const ALLOWED_TICKET_TYPES = new Set([
  'image/png', 'image/jpeg', 'image/webp',
  'application/pdf', 'text/plain', 'application/zip', 'application/x-zip-compressed'
]);
const ticketUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_TICKET_FILE_SIZE, files: MAX_TICKET_FILES, fields: 5, parts: 12 },
  fileFilter(req, file, callback) {
    if (!ALLOWED_TICKET_TYPES.has(file.mimetype)) {
      return callback(new Error('Dozwolone pliki: PNG, JPG, WEBP, PDF, TXT i ZIP.'));
    }
    callback(null, true);
  }
});

function validTicketFile(file) {
  const b = file.buffer;
  const type = file.mimetype;
  const extension = String(file.originalname || '').toLowerCase().split('.').pop();
  const allowedExtensions = {
    'image/png': ['png'],
    'image/jpeg': ['jpg', 'jpeg'],
    'image/webp': ['webp'],
    'application/pdf': ['pdf'],
    'text/plain': ['txt'],
    'application/zip': ['zip'],
    'application/x-zip-compressed': ['zip']
  };
  if (!allowedExtensions[type] || !allowedExtensions[type].includes(extension)) return false;
  if (!b || !b.length) return false;
  if (type === 'image/png') return b.length > 8 && b.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  if (type === 'image/jpeg') return b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  if (type === 'image/webp') return b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP';
  if (type === 'application/pdf') return b.subarray(0, 5).toString('ascii') === '%PDF-';
  if (type === 'application/zip' || type === 'application/x-zip-compressed') return b.length > 4 && b[0] === 0x50 && b[1] === 0x4b && [0x03,0x05,0x07].includes(b[2]);
  if (type === 'text/plain') {
    if (b.includes(0)) return false;
    try { new TextDecoder('utf-8', { fatal: true }).decode(b); return true; } catch { return false; }
  }
  return false;
}

function receiveTicketFiles(req, res, next) {
  ticketUpload.array('attachments', MAX_TICKET_FILES)(req, res, error => {
    if (error) {
      const message = error.code === 'LIMIT_FILE_SIZE'
        ? 'Każdy plik może mieć maksymalnie 5 MB.'
        : error.code === 'LIMIT_FILE_COUNT'
          ? 'Możesz dodać maksymalnie 5 plików do jednej wiadomości.'
          : error.message || 'Nie udało się odczytać załączników.';
      return res.status(400).json({ error: message });
    }
    const files = req.files || [];
    if (files.some(file => !validTicketFile(file))) {
      return res.status(400).json({ error: 'Zawartość jednego z plików nie pasuje do jego typu. Wybierz poprawny plik PNG, JPG, WEBP, PDF, TXT lub ZIP.' });
    }
    next();
  });
}

function cleanTicketFilename(value) {
  const name = String(value || 'zalacznik').split(/[\\/]/).pop()
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/[^\p{L}\p{N}._ -]/gu, '_')
    .trim().slice(0, 120);
  return name || 'zalacznik';
}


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

    CREATE TABLE IF NOT EXISTS site_traffic_visits (
      visitor_hash TEXT NOT NULL,
      visit_day BIGINT NOT NULL,
      source TEXT NOT NULL,
      first_seen BIGINT NOT NULL,
      PRIMARY KEY (visitor_hash, visit_day)
    );
    CREATE INDEX IF NOT EXISTS site_traffic_visits_first_seen
      ON site_traffic_visits(first_seen DESC);
    CREATE INDEX IF NOT EXISTS site_traffic_visits_source
      ON site_traffic_visits(source, first_seen DESC);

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
      sender_discord_id TEXT,
      message TEXT NOT NULL,
      created_at BIGINT NOT NULL
    );

    ALTER TABLE ticket_messages
      ADD COLUMN IF NOT EXISTS sender_discord_id TEXT;

    CREATE INDEX IF NOT EXISTS tickets_user_updated
      ON tickets(user_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS tickets_needs_admin_reply
      ON tickets(needs_admin_reply, status, updated_at DESC);
    CREATE INDEX IF NOT EXISTS ticket_messages_ticket_id
      ON ticket_messages(ticket_id, id ASC);

    CREATE TABLE IF NOT EXISTS ticket_attachments (
      id BIGSERIAL PRIMARY KEY,
      ticket_id BIGINT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
      message_id BIGINT NOT NULL REFERENCES ticket_messages(id) ON DELETE CASCADE,
      filename TEXT NOT NULL,
      content_type TEXT NOT NULL,
      size INTEGER NOT NULL,
      is_image BOOLEAN NOT NULL DEFAULT FALSE,
      data BYTEA,
      delete_after BIGINT,
      deleted_at BIGINT,
      created_at BIGINT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ticket_attachments_message_id
      ON ticket_attachments(message_id, id ASC);
    CREATE INDEX IF NOT EXISTS ticket_attachments_expiry
      ON ticket_attachments(delete_after)
      WHERE is_image = TRUE AND data IS NOT NULL;
    CREATE TABLE IF NOT EXISTS ticket_discord_threads (
      ticket_id BIGINT PRIMARY KEY REFERENCES tickets(id) ON DELETE CASCADE,
      thread_id TEXT NOT NULL UNIQUE,
      created_at BIGINT NOT NULL
    );
    ALTER TABLE ticket_discord_threads ADD COLUMN IF NOT EXISTS dm_sent_at BIGINT;
    ALTER TABLE ticket_discord_threads ADD COLUMN IF NOT EXISTS header_message_id TEXT;
  `);

  const purgeExpiredImages = async () => {
    const now = Date.now();
    await pool.query(
      `UPDATE ticket_attachments
       SET data = NULL, deleted_at = $1
       WHERE is_image = TRUE AND data IS NOT NULL
         AND delete_after IS NOT NULL AND delete_after <= $1`,
      [now]
    );
  };
  await purgeExpiredImages();
  const attachmentCleanupTimer = setInterval(() => {
    purgeExpiredImages().catch(error => console.error('Ticket image cleanup failed:', error));
  }, 60 * 1000);
  if (typeof attachmentCleanupTimer.unref === 'function') attachmentCleanupTimer.unref();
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

  function classifyTrafficSource(body = {}) {
    const utmSource = String(body.utmSource || '').trim().toLowerCase().slice(0, 120);
    let referrerHost = '';
    try {
      if (body.referrer) {
        referrerHost = new URL(String(body.referrer).slice(0, 2000)).hostname.toLowerCase();
      }
    } catch {}
    const candidate = (utmSource || referrerHost)
      .replace(/^https?:\/\//, '')
      .replace(/^www\./, '')
      .split(/[/?#]/)[0]
      .trim();
    if (!candidate) return 'Bezpośrednio';

    const ownHosts = new Set([
      new URL(frontendOrigin).hostname.toLowerCase(),
      'tornadomc.pl',
      'www.tornadomc.pl',
      'tornadomc.6mc.pl',
      'www.tornadomc.6mc.pl'
    ]);
    if (ownHosts.has(candidate) || candidate.endsWith('.tornadomc.pl')) {
      return 'Bezpośrednio';
    }

    const knownSources = [
      [/chatgpt|openai/i, 'ChatGPT'],
      [/google/i, 'Google'],
      [/bing/i, 'Bing'],
      [/duckduckgo/i, 'DuckDuckGo'],
      [/yahoo/i, 'Yahoo'],
      [/discord/i, 'Discord'],
      [/youtube|youtu\.be/i, 'YouTube'],
      [/tiktok/i, 'TikTok'],
      [/instagram/i, 'Instagram'],
      [/facebook|fb\.com/i, 'Facebook'],
      [/reddit/i, 'Reddit'],
      [/twitter|x\.com|t\.co/i, 'X'],
      [/whatsapp|wa\.me/i, 'WhatsApp'],
      [/twitch/i, 'Twitch'],
      [/telegram|t\.me/i, 'Telegram'],
      [/minecraft.*(server|list)|minecraft-mp/i, 'Listy serwerów Minecraft']
    ];
    for (const [pattern, label] of knownSources) {
      if (pattern.test(candidate)) return label;
    }

    // Dla własnych kampanii UTM zachowujemy czytelną nazwę, a dla zwykłego
    // odsyłacza pokazujemy wyłącznie domenę, bez ścieżki ani parametrów URL.
    if (utmSource) {
      return candidate.replace(/[._-]+/g, ' ').replace(/\b\w/g, char => char.toUpperCase()).slice(0, 80);
    }
    return candidate.slice(0, 100);
  }

  // Dwukierunkowy most ticketów: jeden prywatny wątek Discord dla każdego zgłoszenia.
  const pendingTicketThreads = new Map();

  // Wysyła graczowi DM z bezpośrednim linkiem do prywatnego wątku.
  // Kolumna dm_sent_at zapobiega ponownemu wysyłaniu tej samej wiadomości.
  async function sendTicketThreadLinkDm(ticketId, discordId, ticket, thread) {
    const attemptAt = Date.now();
    const claim = await pool.query(
      `UPDATE ticket_discord_threads
       SET dm_sent_at = $2
       WHERE ticket_id = $1 AND dm_sent_at IS NULL
       RETURNING ticket_id`,
      [String(ticketId), attemptAt]
    );
    if (!claim.rowCount) return false;

    const threadUrl = 'https://discord.com/channels/' + guildId + '/' + thread.id;
    try {
      const recipient = await bot.users.fetch(discordId);
      const embed = new EmbedBuilder()
        .setColor(0x54d5ff)
        .setTitle('🎫 Twój ticket #' + ticket.id + ' jest dostępny na Discordzie')
        .setURL(threadUrl)
        .setDescription('Rozmowa z obsługą TornadoMC ma już swój prywatny wątek. Kliknij tytuł wiadomości lub link poniżej, aby go otworzyć.')
        .addFields({ name: 'Temat zgłoszenia', value: String(ticket.subject || 'Ticket #' + ticket.id).slice(0, 200) })
        .setFooter({ text: 'TornadoMC • System Ticketów' })
        .setTimestamp(new Date());

      await recipient.send({
        content: 'Otwórz swój ticket na Discordzie: ' + threadUrl,
        embeds: [embed],
        allowedMentions: { parse: [] }
      });
      console.log('[TornadoMC] Wysłano DM z linkiem do wątku ticketu #' + ticketId + ' do Discord ID ' + discordId + '.');
      return true;
    } catch (error) {
      // Gdy gracz ma zablokowane DM, pozwól ponowić próbę przy kolejnym otwarciu ticketu.
      await pool.query(
        'UPDATE ticket_discord_threads SET dm_sent_at = NULL WHERE ticket_id = $1 AND dm_sent_at = $2',
        [String(ticketId), attemptAt]
      ).catch(() => {});
      console.warn('[TornadoMC] Nie udało się wysłać DM z linkiem do ticketu #' + ticketId + ':', error.message);
      return false;
    }
  }

  function ticketHeaderEmbed(ticket, closed = false) {
    const embed = new EmbedBuilder()
      .setColor(closed ? 0x7f8c8d : 0x54d5ff)
      .setTitle('🎫 Ticket #' + ticket.id + ': ' + String(ticket.subject || 'Zgłoszenie').slice(0, 180))
      .setDescription('Wątek jest prywatny. Prosimy nie pingować administracji.')
      .setFooter({ text: closed ? 'TornadoMC • Ticket zamknięty' : 'TornadoMC • System Ticketów' })
      .setTimestamp(new Date(Number(ticket.created_at) || Date.now()));
    if (closed) embed.addFields({ name: 'Status', value: '🔒 Zamknięty', inline: true });
    return embed;
  }

  function ticketHeaderButtons(ticketId, closed = false) {
    if (closed) {
      return new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('tmc-ticket-delete:' + ticketId)
          .setLabel('Usuń')
          .setStyle(ButtonStyle.Danger)
      );
    }

    return new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('tmc-ticket-close:' + ticketId)
        .setLabel('Zamknij Ticket')
        .setStyle(ButtonStyle.Danger),
      new ButtonBuilder()
        .setCustomId('tmc-ticket-call:' + ticketId)
        .setLabel('WEZWIJ GRACZA')
        .setStyle(ButtonStyle.Primary)
    );
  }

  async function ensureTicketHeader(ticketId, thread, ticket) {
    const saved = await pool.query(
      'SELECT header_message_id FROM ticket_discord_threads WHERE ticket_id = $1',
      [String(ticketId)]
    );
    const savedMessageId = saved.rows[0]?.header_message_id;
    if (savedMessageId) {
      const existing = await thread.messages.fetch(savedMessageId).catch(() => null);
      if (existing) {
        const closed = ticket.status === 'closed';
        await existing.edit({
          embeds: [ticketHeaderEmbed(ticket, closed)],
          components: [ticketHeaderButtons(ticketId, closed)],
          allowedMentions: { parse: [] }
        }).catch(error => console.warn('[TornadoMC] Nie udało się odświeżyć nagłówka ticketu #' + ticketId + ':', error.message));
        return existing;
      }
    }

    // Przy konwersji starszego wątku usuń dawny tekstowy nagłówek, aby nie dublować go z embedem.
    const recentMessages = await thread.messages.fetch({ limit: 50 }).catch(() => null);
    const legacyHeader = recentMessages?.find(message =>
      message.author?.id === bot.user.id &&
      String(message.content || '').startsWith('🎫 **Ticket #' + ticketId + ':')
    );
    if (legacyHeader) await legacyHeader.delete().catch(() => {});

    const header = await thread.send({
      embeds: [ticketHeaderEmbed(ticket, ticket.status === 'closed')],
      components: [ticketHeaderButtons(ticketId, ticket.status === 'closed')],
      allowedMentions: { parse: [] }
    });
    await pool.query(
      'UPDATE ticket_discord_threads SET header_message_id = $2 WHERE ticket_id = $1',
      [String(ticketId), header.id]
    );
    return header;
  }

  async function refreshTicketHeader(ticketId) {
    try {
      if (!bot || !bot.isReady()) return;
      const result = await pool.query(
        `SELECT t.id, t.subject, t.status, t.created_at, b.thread_id
         FROM tickets t
         JOIN ticket_discord_threads b ON b.ticket_id = t.id
         WHERE t.id = $1`,
        [String(ticketId)]
      );
      if (!result.rowCount) return;
      const ticket = result.rows[0];
      const thread = await bot.channels.fetch(ticket.thread_id).catch(() => null);
      if (!thread || !thread.isThread?.()) return;
      await ensureTicketHeader(ticketId, thread, ticket);
    } catch (error) {
      console.warn('[TornadoMC] Nie udało się odświeżyć nagłówka ticketu #' + ticketId + ':', error.message);
    }
  }

  async function ensureDiscordTicketThread(ticketId, userId) {
    const key = String(ticketId);
    if (pendingTicketThreads.has(key)) return pendingTicketThreads.get(key);

    const pending = (async () => {
      if (!bot || !bot.isReady()) throw new Error('Bot Discord nie jest obecnie połączony.');
      if (!/^\d{17,20}$/.test(TICKET_CHAT_CHANNEL_ID)) {
        throw new Error('Administrator musi ustawić TICKET_CHAT_CHANNEL_ID na osobny kanał tekstowy do prywatnych wątków.');
      }

      const owner = await pool.query(
        'SELECT discord_id FROM users WHERE id = $1',
        [userId]
      );
      const discordId = String(owner.rows[0]?.discord_id || '');
      if (!/^\d{17,20}$/.test(discordId)) throw new Error('Połącz Discord z kontem TornadoMC.');

      const guild = await bot.guilds.fetch(guildId);
      try { await guild.members.fetch({ user: discordId, force: true }); }
      catch { throw new Error('Dołącz najpierw do serwera Discord TornadoMC.'); }

      const ticketResult = await pool.query(
        'SELECT id, subject, status, created_at FROM tickets WHERE id = $1 AND user_id = $2',
        [key, userId]
      );
      if (!ticketResult.rowCount) throw new Error('Nie znaleziono ticketa.');

      const existing = await pool.query(
        'SELECT thread_id FROM ticket_discord_threads WHERE ticket_id = $1',
        [key]
      );
      if (existing.rowCount) {
        const currentThread = await bot.channels.fetch(existing.rows[0].thread_id).catch(() => null);
        if (currentThread && currentThread.isThread?.()) {
          if (currentThread.archived) await currentThread.setArchived(false);
          if (currentThread.locked) await currentThread.setLocked(false);
          await currentThread.members.add(discordId);
          await ensureTicketHeader(key, currentThread, ticketResult.rows[0]);
          await sendTicketThreadLinkDm(key, discordId, ticketResult.rows[0], currentThread);
          return currentThread;
        }
      }

      const parent = await bot.channels.fetch(TICKET_CHAT_CHANNEL_ID);
      if (!parent || !parent.threads || parent.type !== ChannelType.GuildText) {
        throw new Error('TICKET_CHAT_CHANNEL_ID musi wskazywać kanał tekstowy obsługujący wątki.');
      }
      const botPermissions = parent.permissionsFor(bot.user);
      if (!botPermissions || !botPermissions.has(['ViewChannel', 'CreatePrivateThreads', 'SendMessagesInThreads', 'ManageThreads', 'AttachFiles'])) {
        throw new Error('Bot potrzebuje uprawnień: Wyświetlanie kanału, Tworzenie wątków prywatnych, Wysyłanie wiadomości w wątkach, Zarządzanie wątkami i Załączanie plików.');
      }

      const ticket = ticketResult.rows[0];
      const threadName = ('ticket-' + ticket.id + '-' + String(ticket.subject).replace(/[\r\n]+/g, ' ')).slice(0, 100);
      const thread = await parent.threads.create({
        name: threadName,
        type: ChannelType.PrivateThread,
        invitable: false,
        autoArchiveDuration: 1440,
        reason: 'Prywatna rozmowa ticketu TornadoMC #' + ticket.id
      });

      try {
        await thread.members.add(discordId);
        await pool.query(
          'INSERT INTO ticket_discord_threads (ticket_id, thread_id, created_at) VALUES ($1, $2, $3) ON CONFLICT (ticket_id) DO UPDATE SET thread_id = EXCLUDED.thread_id, created_at = EXCLUDED.created_at',
          [key, thread.id, Date.now()]
        );
      } catch (error) {
        await thread.delete('Nie udało się dodać właściciela ticketa do wątku').catch(() => {});
        throw error;
      }

      await ensureTicketHeader(key, thread, ticket);
      const history = await pool.query(
        'SELECT id, sender_type, message, created_at FROM ticket_messages WHERE ticket_id = $1 ORDER BY id ASC',
        [key]
      );
      for (const row of history.rows) {
        const sender = row.sender_type === 'admin' ? 'OBSŁUGA TORNADOMC' : 'TY';
        const attachments = await getTicketMessageAttachments(row.id);
        await sendThreadText(thread, sender, row.message || 'Dodano załączniki.', row.created_at, attachments);
      }
      await sendTicketThreadLinkDm(key, discordId, ticket, thread);
      return thread;
    })();

    pendingTicketThreads.set(key, pending);
    try {
      return await pending;
    } finally {
      if (pendingTicketThreads.get(key) === pending) pendingTicketThreads.delete(key);
    }
  }

  async function getTicketMessageAttachments(messageId) {
    if (!messageId) return [];
    const result = await pool.query(
      'SELECT id, filename, content_type, data FROM ticket_attachments WHERE message_id = $1 ORDER BY id ASC',
      [messageId]
    );
    return result.rows;
  }

  async function sendThreadText(thread, heading, value, createdAt, attachments = []) {
    const text = String(value || 'Dodano załączniki.');
    const messageDate = new Date(Number(createdAt) || Date.now());
    const dateLabel = messageDate.toLocaleString('pl-PL', {
      timeZone: 'Europe/Warsaw',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
    const chunks = [];
    for (let offset = 0; offset < text.length; offset += 3800) {
      chunks.push(text.slice(offset, offset + 3800));
    }
    if (!chunks.length) chunks.push('');
    for (let index = 0; index < chunks.length; index += 1) {
      const embed = new EmbedBuilder()
        .setColor(String(heading).toUpperCase().includes('OBSŁUGA') ? 0xf1c40f : 0x3498db)
        .setAuthor({ name: index === 0 ? String(heading) : String(heading) + ' · dalsza część' })
        .setDescription(chunks[index] || 'Dodano załączniki.')
        .setFooter({ text: 'TornadoMC • ' + dateLabel })
        .setTimestamp(messageDate);
      await thread.send({
        embeds: [embed],
        allowedMentions: { parse: [] }
      });
    }

    // Załączniki z formularza WWW wysyłamy jako prawdziwe pliki Discorda.
    for (const file of attachments || []) {
      const filename = cleanTicketFilename(file.filename);
      const attachmentEmbed = new EmbedBuilder()
        .setColor(0x95a5a6)
        .setTitle('📎 ' + filename.slice(0, 240))
        .setAuthor({ name: String(heading) })
        .setFooter({ text: 'TornadoMC • ' + dateLabel })
        .setTimestamp(messageDate);
      if (!file.data) {
        attachmentEmbed.setDescription('Plik nie jest już dostępny w bazie. Obraz mógł zostać automatycznie usunięty po 3 dniach.');
        await thread.send({ embeds: [attachmentEmbed], allowedMentions: { parse: [] } });
        continue;
      }

      try {
        await thread.send({
          embeds: [attachmentEmbed],
          files: [{ attachment: Buffer.from(file.data), name: filename }],
          allowedMentions: { parse: [] }
        });
      } catch (error) {
        console.error('[TornadoMC] Nie udało się wysłać załącznika ' + filename + ' do wątku ' + thread.id + ':', error.message);
        const failureEmbed = new EmbedBuilder()
          .setColor(0xe74c3c)
          .setDescription('Nie udało się przesłać załącznika **' + filename + '**. Sprawdź uprawnienie bota „Załączanie plików”.')
          .setFooter({ text: 'TornadoMC' });
        await thread.send({
          embeds: [failureEmbed],
          allowedMentions: { parse: [] }
        }).catch(() => {});
      }
    }
  }

  async function sendTicketMessageToDiscord(ticketId, sender, message, messageId, createdAt) {
    try {
      if (!bot || !bot.isReady()) return;
      const found = await pool.query(
        'SELECT thread_id FROM ticket_discord_threads WHERE ticket_id = $1',
        [ticketId]
      );
      let thread = null;
      if (found.rowCount) thread = await bot.channels.fetch(found.rows[0].thread_id).catch(() => null);
      if (thread && thread.isThread?.()) {
        if (thread.archived) await thread.setArchived(false);
        if (thread.locked) await thread.setLocked(false);
        const attachments = await getTicketMessageAttachments(messageId);
        await sendThreadText(thread, sender, message, createdAt, attachments);
        return;
      }
      // Gdy wątku jeszcze nie ma lub został usunięty, odtwórz go z całej historii bazy.
      const ticket = await pool.query('SELECT user_id FROM tickets WHERE id = $1', [ticketId]);
      if (ticket.rowCount) await ensureDiscordTicketThread(ticketId, ticket.rows[0].user_id);
    } catch (error) {
      console.error('[TornadoMC] Synchronizacja wiadomości z Discordem nie powiodła się:', error.message);
    }
  }

  // Wiadomości napisane bezpośrednio w prywatnym wątku trafiają do bazy
  // i po chwili pojawiają się w rozmowie na stronie (polling interfejsu).
  if (bot && !bot.__tornadomcTicketBridge) {
    bot.__tornadomcTicketBridge = true;
    bot.on(Events.MessageCreate, async message => {
      if (!message.guildId || message.guildId !== String(guildId) || message.author?.bot || message.webhookId || !message.channel?.isThread?.()) return;
      try {
        const mapped = await pool.query(
          'SELECT b.ticket_id, t.user_id, u.discord_id FROM ticket_discord_threads b JOIN tickets t ON t.id = b.ticket_id JOIN users u ON u.id = t.user_id WHERE b.thread_id = $1',
          [message.channel.id]
        );
        if (!mapped.rowCount) return;

        const guild = await bot.guilds.fetch(guildId);
        const member = await guild.members.fetch(message.author.id).catch(() => null);
        if (!member) return;
        const isOwner = String(mapped.rows[0].discord_id || '') === String(message.author.id);
        const isStaff = member.roles.cache.has(String(adminRoleId)) || member.roles.cache.has(String(ticketStaffRoleId));
        if (!isOwner && !isStaff) return;

        // Właściciel zgłoszenia ma zawsze etykietę „TY”, nawet jeśli ma też rolę ADMIN.
        const senderType = isOwner ? 'user' : 'admin';
        const displayName = String(message.member?.displayName || message.author.globalName || message.author.username || 'Discord').slice(0, 80);
        const text = String(message.content || '').trim().slice(0, 5000);
        const attachmentUrls = Array.from(message.attachments.values()).map(item => item.url).filter(Boolean);
        if (!text && !attachmentUrls.length) return;
        const body = text || 'Załączniki z Discorda: ' + attachmentUrls.join(' ');
        const now = Date.now();
        const senderAccount = await pool.query(
          'SELECT id FROM users WHERE discord_id = $1 LIMIT 1',
          [message.author.id]
        );
        const senderAccountId = isOwner
          ? mapped.rows[0].user_id
          : (senderAccount.rows[0]?.id || null);
        await pool.query(
          'INSERT INTO ticket_messages (ticket_id, sender_type, sender_user_id, sender_email, sender_discord_id, message, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7)',
          [mapped.rows[0].ticket_id, senderType, senderAccountId, 'Discord: ' + displayName, message.author.id, body, now]
        );
        await pool.query(
          'UPDATE tickets SET status = \'open\', needs_admin_reply = $1, updated_at = $2 WHERE id = $3',
          [senderType === 'user', now, mapped.rows[0].ticket_id]
        );
      } catch (error) {
        console.error('[TornadoMC] Nie udało się zsynchronizować wiadomości z Discorda:', error.message);
      }
    });
  }

  // Przyciski w nagłówku prywatnego wątku: zamknięcie i wezwanie autora.
  if (bot && !bot.__tornadomcTicketButtonBridge) {
    bot.__tornadomcTicketButtonBridge = true;
    bot.on(Events.InteractionCreate, async interaction => {
      if (!interaction.isButton?.() || !interaction.inGuild?.() || interaction.guildId !== String(guildId)) return;
      const match = /^tmc-ticket-(close|call|delete):(\d{1,18})$/.exec(String(interaction.customId || ''));
      if (!match || !interaction.channel?.isThread?.()) return;

      const action = match[1];
      const ticketId = match[2];
      try {
        const mapped = await pool.query(
          `SELECT b.ticket_id, t.user_id, t.subject, t.status, t.created_at, u.discord_id
           FROM ticket_discord_threads b
           JOIN tickets t ON t.id = b.ticket_id
           JOIN users u ON u.id = t.user_id
           WHERE b.ticket_id = $1 AND b.thread_id = $2`,
          [ticketId, interaction.channel.id]
        );
        if (!mapped.rowCount) {
          return interaction.reply({ content: 'Ten przycisk nie jest przypisany do aktywnego ticketa.', ephemeral: true });
        }

        const ticket = mapped.rows[0];
        const member = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
        if (!member) {
          return interaction.reply({ content: 'Nie udało się potwierdzić Twojego członkostwa na serwerze.', ephemeral: true });
        }
        const isOwner = String(ticket.discord_id || '') === String(interaction.user.id);
        const isAdmin = member.roles.cache.has(String(adminRoleId));
        const isTicketStaff = member.roles.cache.has(String(ticketStaffRoleId));
        const isStaff = isAdmin || isTicketStaff;

        if (action === 'delete') {
          // Usuwanie jest możliwe tylko po zamknięciu zgłoszenia i tylko dla autora lub ADMIN_ROLE_ID.
          if (ticket.status !== 'closed') {
            return interaction.reply({ content: 'Najpierw zamknij ticket, aby móc go usunąć.', ephemeral: true });
          }
          if (!isOwner && !isAdmin) {
            return interaction.reply({ content: 'Ticket może usunąć wyłącznie jego autor lub administrator z rolą ADMIN_ROLE_ID.', ephemeral: true });
          }

          const deleted = await pool.query(
            "DELETE FROM tickets WHERE id = $1 AND status = 'closed' RETURNING id",
            [ticketId]
          );
          if (!deleted.rowCount) {
            return interaction.reply({ content: 'Ticket nie istnieje lub nie jest zamknięty.', ephemeral: true });
          }

          await interaction.reply({
            content: '🗑️ Ticket #' + ticketId + ' został trwale usunięty ze strony TornadoMC i Discorda.',
            ephemeral: true
          });
          await interaction.channel.delete('Ticket #' + ticketId + ' usunięty przez ' + interaction.user.tag)
            .catch(error => console.warn('[TornadoMC] Nie udało się usunąć wątku ticketu #' + ticketId + ':', error.message));
          return;
        }

        if (action === 'call') {
          // Wezwanie gracza jest dostępne wyłącznie dla administratora i trafia tylko na DM.
          if (!isAdmin) {
            return interaction.reply({ content: 'Przycisk „WEZWIJ GRACZA” jest dostępny wyłącznie dla administracji.', ephemeral: true });
          }
          if (!/^\d{17,20}$/.test(String(ticket.discord_id || ''))) {
            return interaction.reply({ content: 'Autor ticketa nie ma połączonego konta Discord.', ephemeral: true });
          }

          const threadUrl = 'https://discord.com/channels/' + guildId + '/' + interaction.channel.id;
          try {
            const recipient = await bot.users.fetch(String(ticket.discord_id));
            const dmEmbed = new EmbedBuilder()
              .setColor(0x54d5ff)
              .setTitle('🔔 Administracja prosi o powrót do ticketa #' + ticketId)
              .setURL(threadUrl)
              .setDescription('Obsługa TornadoMC czeka na Twoją odpowiedź. Kliknij tytuł lub link, aby wrócić do prywatnego wątku.')
              .addFields({ name: 'Temat zgłoszenia', value: String(ticket.subject || 'Ticket #' + ticketId).slice(0, 200) })
              .setFooter({ text: 'TornadoMC • System Ticketów' })
              .setTimestamp(new Date());

            await recipient.send({
              content: 'Administracja TornadoMC prosi o powrót do Twojego ticketa: ' + threadUrl,
              embeds: [dmEmbed],
              allowedMentions: { parse: [] }
            });
            return interaction.reply({ content: 'Wysłano prywatne DM do autora ticketa.', ephemeral: true });
          } catch (dmError) {
            console.warn('[TornadoMC] Nie udało się wysłać wezwania DM dla ticketa #' + ticketId + ':', dmError.message);
            return interaction.reply({
              content: 'Nie udało się wysłać DM. Gracz mógł zablokować wiadomości prywatne od serwera.',
              ephemeral: true
            });
          }
        }

        if (!isOwner && !isStaff) {
          return interaction.reply({ content: 'Nie masz uprawnień do zamknięcia tego ticketa.', ephemeral: true });
        }

        const now = Date.now();
        const updated = await pool.query(
          `UPDATE tickets
           SET status = 'closed', needs_admin_reply = FALSE, updated_at = $1
           WHERE id = $2
           RETURNING id, subject, created_at`,
          [now, ticketId]
        );
        if (!updated.rowCount) {
          return interaction.reply({ content: 'Ten ticket nie istnieje lub został już usunięty.', ephemeral: true });
        }

        await interaction.update({
          embeds: [ticketHeaderEmbed(updated.rows[0], true)],
          components: [ticketHeaderButtons(ticketId, true)]
        });
        await interaction.channel.send({
          embeds: [new EmbedBuilder()
            .setColor(0x7f8c8d)
            .setDescription('🔒 Ticket został zamknięty przez ' + (isOwner ? 'autora zgłoszenia.' : 'obsługę TornadoMC.'))
            .setTimestamp(new Date(now))
            .setFooter({ text: 'TornadoMC • System Ticketów' })],
          allowedMentions: { parse: [] }
        });
      } catch (error) {
        console.error('[TornadoMC] Obsługa przycisku ticketu nie powiodła się:', error.message);
        const response = { content: 'Nie udało się wykonać tej czynności. Spróbuj ponownie.', ephemeral: true };
        if (interaction.replied || interaction.deferred) {
          await interaction.followUp(response).catch(() => {});
        } else {
          await interaction.reply(response).catch(() => {});
        }
      }
    });
  }

  // Wysyłka bezpośrednio przez bota Discord uruchomionego razem z API na Renderze.
  // Błąd Discorda nie cofa utworzenia ticketa — zapis zgłoszenia pozostaje poprawny.
  async function sendNewTicketNotification(ticket) {
    try {
      if (!bot || !bot.rest) {
        throw new Error('Klient Discord REST nie jest dostępny.');
      }

      const clip = (value, limit) => {
        const text = String(value || '').trim();
        if (!text) return '—';
        return text.length > limit ? text.slice(0, limit - 1) + '…' : text;
      };

      // Dodaj link do prywatnego wątku, jeżeli jego utworzenie się powiodło.
      const threadResult = await pool.query(
        'SELECT thread_id FROM ticket_discord_threads WHERE ticket_id = $1',
        [String(ticket.id)]
      );
      const threadId = threadResult.rows[0]?.thread_id || null;
      const threadUrl = threadId
        ? 'https://discord.com/channels/' + guildId + '/' + threadId
        : null;

      const embed = new EmbedBuilder()
        .setColor(0x2ecc71)
        .setTitle('🎫 Nowy ticket #' + ticket.id)
        .setURL(TICKET_STAFF_PANEL_URL)
        .setDescription('Na stronie TornadoMC utworzono nowe zgłoszenie.')
        .addFields(
          { name: 'Użytkownik', value: clip(ticket.username, 100), inline: true },
          { name: 'Temat', value: clip(ticket.subject, 180), inline: true },
          { name: 'Pierwsza wiadomość', value: clip(ticket.message, 1000), inline: false },
          { name: 'Prywatny wątek Discord', value: threadUrl ? '[Otwórz rozmowę](' + threadUrl + ')' : 'Wątek nie został jeszcze utworzony.', inline: false }
        )
        .setFooter({ text: 'TornadoMC • System Ticketów' })
        .setTimestamp(new Date(ticket.createdAt));

      // Powiadom rolę administratorów i obsługi, aby wiedzieli o nowym wątku.
      const notifyRoles = [...new Set([String(adminRoleId || ''), String(ticketStaffRoleId || '')]
        .filter(roleId => /^\d{17,20}$/.test(roleId)))];
      const roleMentions = notifyRoles.map(roleId => '<@&' + roleId + '>').join(' ');

      await bot.rest.post(Routes.channelMessages(TICKET_LOG_CHANNEL_ID), {
        body: {
          content: roleMentions || undefined,
          embeds: [embed.toJSON()],
          allowed_mentions: { parse: [], roles: notifyRoles }
        }
      });

      console.log('[TornadoMC] Wysłano powiadomienie o nowym tickecie #' + ticket.id + ' na kanał ' + TICKET_LOG_CHANNEL_ID + '.');
    } catch (error) {
      console.error('[TornadoMC] Nie udało się wysłać powiadomienia o nowym tickecie #' + ticket.id + ':', error.message);
    }
  }

  // Prywatne powiadomienie dla autora ticketa po odpowiedzi obsługi.
  // Brak połączonego Discorda lub zablokowane DM nie wpływa na zapis odpowiedzi.
  async function sendTicketReplyNotification(ticket) {
    const discordId = String(ticket.discordId || '');
    if (!/^\d{17,20}$/.test(discordId)) {
      console.log('[TornadoMC] Pominięto DM dla ticketa #' + ticket.id + ' — użytkownik nie ma połączonego Discorda.');
      return false;
    }

    try {
      if (!bot || !bot.users) {
        throw new Error('Klient Discord nie jest dostępny.');
      }

      const clip = (value, limit) => {
        const text = String(value || '').trim();
        if (!text) return '—';
        return text.length > limit ? text.slice(0, limit - 1) + '…' : text;
      };

      const recipient = await bot.users.fetch(discordId);
      const embed = new EmbedBuilder()
        .setColor(0x54d5ff)
        .setTitle('💬 Nowa odpowiedź w tickecie #' + ticket.id)
        .setURL(TICKET_USER_PAGE_URL)
        .setDescription('Obsługa TornadoMC odpowiedziała na Twoje zgłoszenie. Pełną rozmowę znajdziesz na stronie ticketów.')
        .addFields(
          { name: 'Temat', value: clip(ticket.subject, 200), inline: false },
          { name: 'Odpowiedź obsługi', value: clip(ticket.message, 1000), inline: false }
        )
        .setFooter({ text: 'TornadoMC • System Ticketów' })
        .setTimestamp(new Date(Number(ticket.createdAt) || Date.now()));

      await recipient.send({
        embeds: [embed],
        allowedMentions: { parse: [] }
      });

      console.log('[TornadoMC] Wysłano DM o odpowiedzi w tickecie #' + ticket.id + ' do Discord ID ' + discordId + '.');
      return true;
    } catch (error) {
      console.warn('[TornadoMC] Nie udało się wysłać DM o odpowiedzi w tickecie #' + ticket.id + ':', error.message);
      return false;
    }
  }

  if (!/^\d{17,20}$/.test(String(adminRoleId || ''))) {
    throw new Error('Niepoprawne ADMIN_ROLE_ID.');
  }

  if (!/^\d{17,20}$/.test(String(ticketStaffRoleId || ''))) {
    throw new Error('Niepoprawne TICKET_STAFF_ROLE_ID.');
  }

  if (!/^\d{17,20}$/.test(String(guildId || ''))) {
    throw new Error('Niepoprawne DISCORD_GUILD_ID.');
  }

  async function saveTicketAttachments(client, ticketId, messageId, files) {
    for (const file of files || []) {
      const contentType = file.mimetype === 'application/x-zip-compressed' ? 'application/zip' : file.mimetype;
      const isImage = contentType.startsWith('image/');
      await client.query(
        `INSERT INTO ticket_attachments
         (ticket_id, message_id, filename, content_type, size, is_image, data, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [ticketId, messageId, cleanTicketFilename(file.originalname), contentType, file.size, isImage, file.buffer, Date.now()]
      );
    }
  }

  function attachmentMetadata(row) {
    return {
      id: String(row.id),
      filename: row.filename,
      contentType: row.content_type,
      size: Number(row.size),
      isImage: Boolean(row.is_image),
      deleted: Boolean(row.deleted),
      deleteAfter: row.delete_after === null ? null : Number(row.delete_after)
    };
  }

  function sendTicketAttachment(res, row) {
    if (!row) return res.status(404).json({ error: 'Nie znaleziono załącznika.' });
    if (row.data === null) return res.status(410).json({ error: 'Ten obraz został automatycznie usunięty po 3 dniach od odpowiedzi obsługi.' });
    const filename = cleanTicketFilename(row.filename);
    const asciiName = filename.replace(/[^a-zA-Z0-9._ -]/g, '_').replace(/["\\]/g, '_');
    res.setHeader('Content-Type', row.content_type);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('Content-Disposition', (row.is_image ? 'inline' : 'attachment')
      + '; filename="' + asciiName + '"; filename*=UTF-8' + "''" + encodeURIComponent(filename));
    return res.send(row.data);
  }

  async function requireWebsiteAdmin(req, res, next) {
    try {
      if (!req.authSession || !req.authSession.user_id) {
        return res.status(401).json({
          error: 'Zaloguj się na konto TornadoMC.'
        });
      }

      const result = await pool.query(
        `SELECT id, email, discord_id, discord_username, discord_global_name,
                created_at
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
          error: 'Najpierw połącz konto Discord w profilu TornadoMC.'
        });
      }

      const guild = await bot.guilds.fetch(guildId);

      const member = await guild.members.fetch({
        user: account.discord_id,
        force: true
      });

      if (!member.roles.cache.has(adminRoleId)) {
        return res.status(403).json({
          error: 'Nie masz roli administratora TornadoMC.'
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
        'SELECT id, email, discord_id, discord_username, discord_global_name FROM users WHERE id = $1',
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

  function ticketUserDisplayName(user) {
    return cleanDiscordName(user && user.discord_global_name, user && user.discord_id)
      || cleanDiscordName(user && user.discord_username, user && user.discord_id)
      || 'Użytkownik TornadoMC';
  }

  async function resolveDiscordName(row) {
    const discordId = row && row.discord_id ? String(row.discord_id) : '';
    const storedName = cleanDiscordName(row && row.discord_global_name, discordId)
      || cleanDiscordName(row && row.discord_username, discordId);

    if (storedName) return storedName;
    if (!/^\d{17,20}$/.test(discordId) || !bot) return null;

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
      ? (row.sender_email || 'Obsługa TornadoMC')
      : (await resolveDiscordName({
          id: row.sender_account_id,
          discord_id: row.discord_id,
          discord_username: row.discord_username,
          discord_global_name: row.discord_global_name
        })) || 'Nazwa użytkownika';

    const attachmentRows = await pool.query(
      `SELECT id, filename, content_type, size, is_image,
              (data IS NULL) AS deleted, delete_after
       FROM ticket_attachments WHERE message_id = $1 ORDER BY id ASC`,
      [row.id]
    );
    return {
      id: String(row.id),
      senderType: row.sender_type,
      senderName,
      senderDiscordId: row.sender_discord_id || null,
      message: row.message,
      createdAt: Number(row.created_at),
      attachments: attachmentRows.rows.map(attachmentMetadata)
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
        return res.status(401).json({ error: 'Zaloguj się na konto TornadoMC.' });
      }
      const result = await pool.query(
        'SELECT id, email, discord_id, created_at FROM users WHERE id = $1',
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
        // Nieudane sprzątanie komendy NIE oznacza awarii bota - panel działa dalej.
        console.error('Nie udało się usunąć starej komendy (bot działa normalnie):', error && error.message ? error.message : error);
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

  app.post('/api/tickets', requireTicketUser, requireTicketCsrf, receiveTicketFiles, async (req, res, next) => {
    const subject = typeof req.body.subject === 'string' ? req.body.subject.trim() : '';
    const message = typeof req.body.message === 'string' ? req.body.message.trim() : '';
    const files = req.files || [];

    if (subject.length < 4 || subject.length > 120) {
      return res.status(400).json({ error: 'Temat musi mieć od 4 do 120 znaków.' });
    }
    if ((message.length < 5 && !files.length) || message.length > 5000) {
      return res.status(400).json({ error: 'Wpisz wiadomość (minimum 5 znaków) lub dodaj załącznik.' });
    }

    let client;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock($1::bigint)', [req.ticketUser.id]);
      const ticketLimit = 1;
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
      const messageResult = await client.query(
        `INSERT INTO ticket_messages
         (ticket_id, sender_type, sender_user_id, sender_email, sender_discord_id, message, created_at)
         VALUES ($1, 'user', $2, $3, $4, $5, $6) RETURNING id`,
        [ticketId, req.ticketUser.id, req.ticketUser.email, req.ticketUser.discord_id || null, message || 'Dodano załączniki.', now]
      );
      await saveTicketAttachments(client, ticketId, messageResult.rows[0].id, files);
      await client.query('COMMIT');

      // Zwolnij połączenie z Neon przed wysyłką wiadomości do Discorda.
      client.release();
      client = null;

      try { await ensureDiscordTicketThread(String(ticketId), req.ticketUser.id); }
      catch (error) { console.log('[TornadoMC] Wątek Discord nie został utworzony przy ticketcie #' + ticketId + ': ' + error.message); }

      await sendNewTicketNotification({
        id: String(ticketId),
        subject,
        username: ticketUserDisplayName(req.ticketUser),
        message: message || 'Dodano załączniki.',
        createdAt: now
      });

      res.status(201).json({ ok: true, ticketId: String(ticketId) });
    } catch (error) {
      if (client) await client.query('ROLLBACK').catch(() => {});
      next(error);
    } finally {
      if (client) client.release();
    }
  });

  app.get('/api/tickets/:ticketId/discord', requireTicketUser, async (req, res) => {
    const ticketId = parseTicketId(req, res);
    if (!ticketId) return;
    try {
      const owned = await pool.query('SELECT id FROM tickets WHERE id = $1 AND user_id = $2', [ticketId, req.ticketUser.id]);
      if (!owned.rowCount) return res.status(404).json({ error: 'Nie znaleziono ticketa.' });
      if (!/^\d{17,20}$/.test(TICKET_CHAT_CHANNEL_ID)) return res.json({ available: false });
      if (!bot || !bot.isReady()) return res.json({ available: false, reason: 'Bot Discord jest chwilowo niedostępny.' });
      const account = await pool.query('SELECT discord_id FROM users WHERE id = $1', [req.ticketUser.id]);
      const discordId = String(account.rows[0]?.discord_id || '');
      if (!/^\d{17,20}$/.test(discordId)) return res.json({ available: false });
      const guild = await bot.guilds.fetch(guildId);
      await guild.members.fetch({ user: discordId, force: true });
      const parent = await bot.channels.fetch(TICKET_CHAT_CHANNEL_ID).catch(() => null);
      if (!parent || !parent.threads || parent.type !== ChannelType.GuildText) {
        return res.json({ available: false, reason: 'Kanał prywatnych wątków nie jest poprawnie skonfigurowany.' });
      }
      const permissions = parent.permissionsFor(bot.user);
      if (!permissions || !permissions.has(['ViewChannel', 'CreatePrivateThreads', 'SendMessagesInThreads', 'ManageThreads', 'AttachFiles'])) {
        return res.json({ available: false, reason: 'Bot nie ma wymaganych uprawnień do tworzenia prywatnych wątków i wysyłania załączników.' });
      }
      res.setHeader('Cache-Control', 'no-store, max-age=0');
      return res.json({ available: true });
    } catch (error) {
      if (error && (error.code === 10007 || error.code === 10004 || error.code === 10013)) return res.json({ available: false });
      return res.json({ available: false, reason: 'Nie udało się sprawdzić członkostwa na Discordzie.' });
    }
  });

  // Użytkownik może otworzyć dedykowany prywatny wątek Discord dla swojego ticketu.
  app.post('/api/tickets/:ticketId/discord', requireTicketUser, requireTicketCsrf, async (req, res, next) => {
    const ticketId = parseTicketId(req, res);
    if (!ticketId) return;
    try {
      const thread = await ensureDiscordTicketThread(ticketId, req.ticketUser.id);
      res.setHeader('Cache-Control', 'no-store, max-age=0');
      res.json({ ok: true, url: 'https://discord.com/channels/' + guildId + '/' + thread.id });
    } catch (error) {
      res.status(400).json({ error: error.message || 'Nie udało się otworzyć rozmowy Discord.' });
    }
  });

  app.get('/api/tickets/:ticketId/attachments/:attachmentId', requireTicketUser, async (req, res, next) => {
    const ticketId = parseTicketId(req, res);
    if (!ticketId) return;
    const attachmentId = String(req.params.attachmentId || '');
    if (!/^\d{1,18}$/.test(attachmentId)) return res.status(400).json({ error: 'Nieprawidłowy załącznik.' });
    try {
      const result = await pool.query(
        `SELECT a.id, a.filename, a.content_type, a.is_image, a.data
         FROM ticket_attachments a
         JOIN tickets t ON t.id = a.ticket_id
         WHERE a.id = $1 AND a.ticket_id = $2 AND t.user_id = $3`,
        [attachmentId, ticketId, req.ticketUser.id]
      );
      return sendTicketAttachment(res, result.rows[0]);
    } catch (error) { next(error); }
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
        `SELECT m.id, m.sender_type, m.sender_email, m.sender_discord_id, m.message, m.created_at,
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

  app.post('/api/tickets/:ticketId/messages', requireTicketUser, requireTicketCsrf, receiveTicketFiles, async (req, res, next) => {
    const ticketId = parseTicketId(req, res);
    if (!ticketId) return;
    const message = typeof req.body.message === 'string' ? req.body.message.trim() : '';
    const files = req.files || [];
    if ((message.length < 2 && !files.length) || message.length > 5000) {
      return res.status(400).json({ error: 'Wpisz odpowiedź (minimum 2 znaki) lub dodaj załącznik.' });
    }

    let client;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      const found = await client.query(
        'SELECT id, subject FROM tickets WHERE id = $1 AND user_id = $2 FOR UPDATE',
        [ticketId, req.ticketUser.id]
      );
      if (!found.rowCount) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Nie znaleziono ticketa.' });
      }
      const now = Date.now();
      const messageResult = await client.query(
        `INSERT INTO ticket_messages
         (ticket_id, sender_type, sender_user_id, sender_email, sender_discord_id, message, created_at)
         VALUES ($1, 'user', $2, $3, $4, $5, $6) RETURNING id`,
        [ticketId, req.ticketUser.id, req.ticketUser.email, req.ticketUser.discord_id || null, message || 'Dodano załączniki.', now]
      );
      await saveTicketAttachments(client, ticketId, messageResult.rows[0].id, files);
      // Odpowiedź użytkownika ponownie otwiera zgłoszenie i wymaga reakcji obsługi.
      await client.query(
        `UPDATE tickets SET status = 'open', needs_admin_reply = TRUE, updated_at = $1
         WHERE id = $2`,
        [now, ticketId]
      );
      await client.query('COMMIT');
      await sendTicketMessageToDiscord(ticketId, 'TY', message || 'Dodano załączniki.', messageResult.rows[0].id, now);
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
         WHERE id = $2 AND user_id = $3 RETURNING id, subject`,
        [Date.now(), ticketId, req.ticketUser.id]
      );
      if (!result.rowCount) return res.status(404).json({ error: 'Nie znaleziono ticketa.' });
      await refreshTicketHeader(ticketId);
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
        return res.status(401).json({ error: 'Zaloguj się na konto TornadoMC.' });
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
        discordId: req.adminAccount.discord_id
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

  // Anonimowa atrybucja pierwszego wejścia: maksymalnie jeden wpis na przeglądarkę dziennie.
  app.post('/api/analytics/visit', async (req, res, next) => {
    try {
      if (req.get('origin') !== frontendOrigin) {
        return res.status(403).json({ error: 'Origin not allowed.' });
      }
      const sessionHash = String(req.authSession && req.authSession.token_hash || '');
      if (!sessionHash) return res.status(401).json({ error: 'Brak sesji analitycznej.' });

      const now = Date.now();
      const visitDay = Math.floor(now / 86400000);
      const visitorHash = crypto.createHash('sha256')
        .update(sessionHash + ':' + visitDay)
        .digest('hex');
      const source = classifyTrafficSource(req.body && typeof req.body === 'object' ? req.body : {});

      const saved = await pool.query(
        `INSERT INTO site_traffic_visits (visitor_hash, visit_day, source, first_seen)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (visitor_hash, visit_day) DO NOTHING`,
        [visitorHash, visitDay, source, now]
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, recorded: saved.rowCount > 0 });
    } catch (error) {
      next(error);
    }
  });

  // Dane do wykresu źródeł odwiedzin są dostępne wyłącznie administratorom.
  app.get('/api/admin/traffic-sources', requireWebsiteAdmin, async (req, res, next) => {
    try {
      const requestedDays = String(req.query.days || '30');
      const allowedDays = new Set(['7', '30', '90', '365', 'all']);
      const days = allowedDays.has(requestedDays) ? requestedDays : '30';
      const params = [];
      let where = '';
      if (days !== 'all') {
        params.push(Date.now() - Number(days) * 86400000);
        where = 'WHERE first_seen >= $1';
      }
      const result = await pool.query(
        `SELECT source, COUNT(*)::int AS visits
         FROM site_traffic_visits
         ${where}
         GROUP BY source
         ORDER BY visits DESC, source ASC
         LIMIT 20`,
        params
      );
      const sources = result.rows.map(row => ({
        name: String(row.source),
        visits: Number(row.visits)
      }));
      const total = sources.reduce((sum, row) => sum + row.visits, 0);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        days,
        total,
        sources: sources.map(row => ({
          ...row,
          percentage: total ? Math.round(row.visits / total * 1000) / 10 : 0
        }))
      });
    } catch (error) {
      next(error);
    }
  });

  // Statystyki
  app.get('/api/admin/stats', requireWebsiteAdmin, async (req, res, next) => {
    try {
      const [users, unansweredTickets] = await Promise.all([
        pool.query(`
          SELECT COUNT(*)::int AS total,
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

  app.get('/api/admin/tickets/:ticketId/attachments/:attachmentId', requireTicketStaff, async (req, res, next) => {
    const ticketId = parseTicketId(req, res);
    if (!ticketId) return;
    const attachmentId = String(req.params.attachmentId || '');
    if (!/^\d{1,18}$/.test(attachmentId)) return res.status(400).json({ error: 'Nieprawidłowy załącznik.' });
    try {
      const result = await pool.query(
        `SELECT a.id, a.filename, a.content_type, a.is_image, a.data
         FROM ticket_attachments a
         WHERE a.id = $1 AND a.ticket_id = $2`,
        [attachmentId, ticketId]
      );
      return sendTicketAttachment(res, result.rows[0]);
    } catch (error) { next(error); }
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
        `SELECT m.id, m.sender_type, m.sender_email, m.sender_discord_id, m.message, m.created_at,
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

  app.post('/api/admin/tickets/:ticketId/messages', requireTicketStaff, requireAdminCsrf, receiveTicketFiles, async (req, res, next) => {
    const ticketId = parseTicketId(req, res);
    if (!ticketId) return;
    const message = typeof req.body.message === 'string' ? req.body.message.trim() : '';
    const files = req.files || [];
    if ((message.length < 2 && !files.length) || message.length > 5000) {
      return res.status(400).json({ error: 'Wpisz odpowiedź (minimum 2 znaki) lub dodaj załącznik.' });
    }

    let client;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      const found = await client.query(
        `SELECT t.id, t.subject, u.discord_id, u.discord_username, u.discord_global_name
         FROM tickets t JOIN users u ON u.id = t.user_id
         WHERE t.id = $1 FOR UPDATE OF t`,
        [ticketId]
      );
      if (!found.rowCount) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Nie znaleziono ticketa.' });
      }
      const now = Date.now();
      const messageResult = await client.query(
        `INSERT INTO ticket_messages
         (ticket_id, sender_type, sender_user_id, sender_email, sender_discord_id, message, created_at)
         VALUES ($1, 'admin', $2, $3, $4, $5, $6) RETURNING id`,
        [ticketId, req.adminAccount.id, req.adminAccount.email, req.adminAccount.discord_id || null, message || 'Dodano załączniki.', now]
      );
      await saveTicketAttachments(client, ticketId, messageResult.rows[0].id, files);
      await client.query(
        `UPDATE ticket_attachments
         SET delete_after = $2
         WHERE ticket_id = $1 AND is_image = TRUE
           AND data IS NOT NULL AND delete_after IS NULL`,
        [ticketId, now + 72 * 60 * 60 * 1000]
      );
      await client.query(
        `UPDATE tickets SET status = 'open', needs_admin_reply = FALSE, updated_at = $1
         WHERE id = $2`,
        [now, ticketId]
      );
      await client.query('COMMIT');
      client.release();
      client = null;

      if (!req.isTicketStaffOnly) await writeAudit(req, null, `Odpowiedziano na ticket #${ticketId}`, message.slice(0, 180));

      await sendTicketMessageToDiscord(ticketId, 'OBSŁUGA TORNADOMC', message || 'Obsługa dodała załączniki.', messageResult.rows[0].id, now);

      const discordNotificationSent = await sendTicketReplyNotification({
        id: String(ticketId),
        discordId: found.rows[0].discord_id,
        subject: found.rows[0].subject,
        message: message || 'Obsługa dodała załączniki do zgłoszenia.',
        createdAt: now
      });

      res.json({ ok: true, discordNotificationSent });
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
      const ticketInfo = await pool.query(
        `SELECT t.id, t.subject, u.discord_id, u.discord_username, u.discord_global_name
         FROM tickets t JOIN users u ON u.id = t.user_id
         WHERE t.id = $1`,
        [ticketId]
      );
      if (!ticketInfo.rowCount) return res.status(404).json({ error: 'Nie znaleziono ticketa.' });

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
      await refreshTicketHeader(ticketId);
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
        `SELECT t.id, t.user_id, t.subject, u.discord_id, u.discord_username, u.discord_global_name
         FROM tickets t JOIN users u ON u.id = t.user_id
         WHERE t.id = $1 FOR UPDATE OF t`,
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
                created_at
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


  /* ---------------- Kody nagród (Minecraft) ---------------- */

  function publicRedeemCode(row) {
    return {
      id: String(row.id),
      code: row.code,
      command: row.command,
      maxUses: row.max_uses === null ? null : Number(row.max_uses),
      uses: Number(row.uses),
      enabled: Boolean(row.enabled),
      expiresAt: row.expires_at === null || row.expires_at === undefined ? null : Number(row.expires_at),
      createdAt: Number(row.created_at)
    };
  }

  app.get('/api/admin/redeem-codes', requireWebsiteAdmin, async (req, res, next) => {
    try {
      const [codes, redemptions] = await Promise.all([
        pool.query(
          `SELECT id, code, command, max_uses, uses, enabled, expires_at, created_at
             FROM redeem_codes ORDER BY id DESC LIMIT 500`
        ),
        pool.query(
          `SELECT id, code_text, minecraft_username, status, created_at, completed_at
             FROM redeem_redemptions ORDER BY id DESC LIMIT 50`
        )
      ]);

      res.setHeader('Cache-Control', 'no-store, max-age=0');
      res.json({
        codes: codes.rows.map(publicRedeemCode),
        redemptions: redemptions.rows.map((row) => ({
          id: String(row.id),
          code: row.code_text,
          player: row.minecraft_username,
          status: row.status,
          createdAt: Number(row.created_at),
          completedAt: row.completed_at === null ? null : Number(row.completed_at)
        }))
      });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/admin/redeem-codes', requireWebsiteAdmin, requireAdminCsrf, async (req, res, next) => {
    try {
      const code = normalizeCode(req.body.code);
      if (!CODE_PATTERN.test(code)) {
        return res.status(400).json({
          error: 'Kod: 3-40 znaków, tylko litery A-Z, cyfry, "-" i "_".'
        });
      }
      const command = normalizeCommand(req.body.command);
      if (command.error) return res.status(400).json({ error: command.error });
      const maxUses = normalizeMaxUses(req.body.maxUses);
      if (maxUses.error) return res.status(400).json({ error: maxUses.error });
      const expiresAt = normalizeExpiresAt(req.body.expiresAt);
      if (expiresAt.error) return res.status(400).json({ error: expiresAt.error });

      let result;
      try {
        result = await pool.query(
          `INSERT INTO redeem_codes (code, command, max_uses, expires_at, enabled, created_by, created_at)
           VALUES ($1, $2, $3, $4, TRUE, $5, $6)
           RETURNING id, code, command, max_uses, uses, enabled, expires_at, created_at`,
          [code, command.command, maxUses.maxUses, expiresAt.expiresAt, req.adminAccount.id, Date.now()]
        );
      } catch (error) {
        if (error && error.code === '23505') {
          return res.status(409).json({ error: 'Taki kod już istnieje.' });
        }
        throw error;
      }

      await writeAudit(
        req, null, 'Dodano kod nagrody',
        `${code} -> ${command.command} | wygasa: ${expiresAt.expiresAt ? new Date(expiresAt.expiresAt).toISOString() : 'nigdy'}`
      );
      res.status(201).json({ ok: true, code: publicRedeemCode(result.rows[0]) });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/admin/redeem-codes/update', requireWebsiteAdmin, requireAdminCsrf, async (req, res, next) => {
    try {
      const id = typeof req.body.id === 'string' ? req.body.id : String(req.body.id || '');
      if (!/^\d{1,18}$/.test(id) || typeof req.body.enabled !== 'boolean') {
        return res.status(400).json({ error: 'Niepoprawne dane.' });
      }

      const result = await pool.query(
        `UPDATE redeem_codes SET enabled = $2 WHERE id = $1
         RETURNING id, code, command, max_uses, uses, enabled, expires_at, created_at`,
        [id, req.body.enabled]
      );
      if (result.rowCount === 0) {
        return res.status(404).json({ error: 'Nie znaleziono kodu.' });
      }

      await writeAudit(
        req, null,
        req.body.enabled ? 'Włączono kod nagrody' : 'Wyłączono kod nagrody',
        result.rows[0].code
      );
      res.json({ ok: true, code: publicRedeemCode(result.rows[0]) });
    } catch (error) {
      next(error);
    }
  });

  app.delete('/api/admin/redeem-codes/:id', requireWebsiteAdmin, requireAdminCsrf, async (req, res, next) => {
    try {
      const id = String(req.params.id || '');
      if (!/^\d{1,18}$/.test(id)) {
        return res.status(400).json({ error: 'Niepoprawny identyfikator.' });
      }

      const result = await pool.query(
        'DELETE FROM redeem_codes WHERE id = $1 RETURNING code, command',
        [id]
      );
      if (result.rowCount === 0) {
        return res.status(404).json({ error: 'Nie znaleziono kodu.' });
      }

      await writeAudit(req, null, 'Usunięto kod nagrody', `${result.rows[0].code} -> ${result.rows[0].command}`);
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  // Ponowne wysłanie komendy, która zakończyła się błędem.
  app.post('/api/admin/redeem-redemptions/retry', requireWebsiteAdmin, requireAdminCsrf, async (req, res, next) => {
    try {
      const id = typeof req.body.id === 'string' ? req.body.id : String(req.body.id || '');
      if (!/^\d{1,18}$/.test(id)) {
        return res.status(400).json({ error: 'Niepoprawny identyfikator.' });
      }

      const result = await pool.query(
        `UPDATE redeem_redemptions
            SET status = 'pending', claimed_at = NULL, completed_at = NULL
          WHERE id = $1 AND status = 'failed'
          RETURNING code_text, minecraft_username`,
        [id]
      );
      if (result.rowCount === 0) {
        return res.status(404).json({ error: 'Nie znaleziono nieudanej realizacji.' });
      }

      await writeAudit(
        req, null, 'Ponowiono nagrodę z kodu',
        `${result.rows[0].code_text} dla ${result.rows[0].minecraft_username}`
      );
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

}

module.exports = {
  attachWebsiteAdminRoutes,
  initializeWebsiteAdmin
};
