'use strict';

// Uruchom w katalogu discord-auth-backend: node apply-minecraft-link.js
// Modyfikuje istniejący server.js oraz auth-widget.js. Tworzy kopie .before-minecraft-link.bak.
const fs = require('node:fs');
const path = require('node:path');

const serverPath = path.join(__dirname, 'server.js');
const widgetPath = path.join(__dirname, 'auth-widget.js');
if (!fs.existsSync(serverPath) || !fs.existsSync(widgetPath)) {
  console.error('Wymagane są server.js i auth-widget.js w katalogu discord-auth-backend.');
  process.exit(1);
}
let server = fs.readFileSync(serverPath, 'utf8');
let widget = fs.readFileSync(widgetPath, 'utf8');
if (server.includes('TornadoMC Minecraft link: plugin API') || widget.includes('tc-account-minecraft-form')) {
  console.error('Integracja Minecraft wygląda na już dodaną. Nie wprowadzono zmian.');
  process.exit(1);
}
function once(source, needle, replacement, label) {
  const at = source.indexOf(needle);
  if (at < 0 || source.indexOf(needle, at + needle.length) >= 0) {
    throw new Error('Nie można jednoznacznie znaleźć miejsca: ' + label + '. Sprawdź, czy używasz aktualnego server.js/auth-widget.js.');
  }
  return source.slice(0, at) + replacement + source.slice(at + needle.length);
}

// 1) Database schema — safe additive migration only.
const schemaAnchor = '    ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;';
const schemaAddition = schemaAnchor + `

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
      ON minecraft_link_codes(minecraft_uuid) WHERE used_at IS NULL;`;
server = once(server, schemaAnchor, schemaAddition, 'schemat tabeli users');

// 2) CORS header for requests signed by the Minecraft server plugin.
server = once(
  server,
  "      'Access-Control-Allow-Headers',\n      'Content-Type, X-CSRF-Token'",
  "      'Access-Control-Allow-Headers',\n      'Content-Type, X-CSRF-Token, X-Minecraft-Link-Key'",
  'nagłówki CORS'
);

// 3) Plugin API. The shared secret is kept only in Render and the server plugin config.
const pluginRoute = `// TornadoMC Minecraft link: plugin API.
const minecraftCodeAlphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const minecraftCodeRateLimit = rateLimit({ windowMs: 60 * 1000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false });

app.post('/api/minecraft/link-codes', minecraftCodeRateLimit, async (req, res, next) => {
  try {
    const expectedSecret = String(process.env.MINECRAFT_LINK_SECRET || '');
    if (!expectedSecret) return res.status(503).json({ error: 'Integracja Minecraft nie jest skonfigurowana.' });
    const providedSecret = String(req.get('x-minecraft-link-key') || '');
    if (!timingSafeEqualText(providedSecret, expectedSecret)) return res.status(403).json({ error: 'Nieprawidłowy klucz integracji Minecraft.' });

    const minecraftUuid = typeof req.body.uuid === 'string' ? req.body.uuid.trim().toLowerCase() : '';
    const minecraftUsername = typeof req.body.username === 'string' ? req.body.username.trim() : '';
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(minecraftUuid)) return res.status(400).json({ error: 'Nieprawidłowy UUID Minecraft.' });
    if (!/^[A-Za-z0-9_]{3,16}$/.test(minecraftUsername)) return res.status(400).json({ error: 'Nieprawidłowy nick Minecraft.' });

    const alreadyLinked = await pool.query('SELECT id FROM users WHERE minecraft_uuid = $1 LIMIT 1', [minecraftUuid]);
    if (alreadyLinked.rows.length) return res.status(409).json({ error: 'To konto Minecraft jest już połączone z kontem strony.' });

    const now = Date.now();
    await pool.query('DELETE FROM minecraft_link_codes WHERE minecraft_uuid = $1 AND used_at IS NULL', [minecraftUuid]);
    await pool.query('DELETE FROM minecraft_link_codes WHERE expires_at < $1 OR (used_at IS NOT NULL AND used_at < $2)', [now, now - 7 * 24 * 60 * 60 * 1000]);

    let rawCode = '';
    let saved = false;
    for (let attempt = 0; attempt < 5; attempt++) {
      rawCode = Array.from({ length: 10 }, () => minecraftCodeAlphabet[crypto.randomInt(minecraftCodeAlphabet.length)]).join('');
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
    return res.status(201).json({ code: 'TM-' + rawCode.slice(0, 5) + '-' + rawCode.slice(5), expiresIn: 300 });
  } catch (error) { next(error); }
});

`;
server = once(server, '// Sesje są przechowywane w Neon PostgreSQL.', pluginRoute + '// Sesje są przechowywane w Neon PostgreSQL.', 'miejsce przed middleware sesji');

// 4) Expose Minecraft fields to the existing logged-in profile.
server = once(
  server,
  'SELECT id, email, discord_id, discord_username, discord_global_name, can_create_projects',
  'SELECT id, email, discord_id, discord_username, discord_global_name, can_create_projects, minecraft_uuid, minecraft_username',
  'requireUser — pola Minecraft'
);
server = once(
  server,
  'can_create_projects, created_at\n         FROM users\n         WHERE id = $1',
  'can_create_projects, minecraft_uuid, minecraft_username, created_at\n         FROM users\n         WHERE id = $1',
  'sesja — pola Minecraft'
);
server = once(
  server,
  '    discordGlobalName: user.discord_global_name || null,\n    canCreateProjects:',
  '    discordGlobalName: user.discord_global_name || null,\n    minecraftUuid: user.minecraft_uuid || null,\n    minecraftUsername: user.minecraft_username || null,\n    canCreateProjects:',
  'publicUser — pola Minecraft'
);

// 5) Website claim endpoint — only the logged-in profile owner can redeem a code.
const claimRoute = `// TornadoMC Minecraft link: claim from the logged-in profile.
function normalizeMinecraftLinkCode(value) {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toUpperCase().replace(/^TM-/, '').replace(/-/g, '');
  return /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{10}$/.test(normalized) ? normalized : null;
}

app.post('/api/minecraft/link', authRateLimit, requireCsrf, requireUser, async (req, res, next) => {
  const normalizedCode = normalizeMinecraftLinkCode(req.body.code);
  if (!normalizedCode) return res.status(400).json({ error: 'Wpisz poprawny kod w formacie TM-XXXXX-XXXXX.' });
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
      await client.query('ROLLBACK'); transactionOpen = false;
      return res.status(404).json({ error: 'Kod jest nieprawidłowy lub został już wykorzystany.' });
    }
    if (codeRow.used_at !== null) {
      await client.query('ROLLBACK'); transactionOpen = false;
      return res.status(409).json({ error: 'Ten kod został już wykorzystany.' });
    }
    if (Number(codeRow.expires_at) <= Date.now()) {
      await client.query('DELETE FROM minecraft_link_codes WHERE code_hash = $1', [codeRow.code_hash]);
      await client.query('COMMIT'); transactionOpen = false;
      return res.status(410).json({ error: 'Kod wygasł. Wygeneruj nowy kod w grze przez /strona.' });
    }
    const current = await client.query('SELECT minecraft_uuid FROM users WHERE id = $1 FOR UPDATE', [req.user.id]);
    const currentUuid = current.rows[0] ? current.rows[0].minecraft_uuid : null;
    if (currentUuid && currentUuid !== codeRow.minecraft_uuid) {
      await client.query('ROLLBACK'); transactionOpen = false;
      return res.status(409).json({ error: 'To konto strony ma już przypisane inne konto Minecraft.' });
    }
    const owner = await client.query(
      'SELECT id FROM users WHERE minecraft_uuid = $1 AND id <> $2 LIMIT 1 FOR UPDATE',
      [codeRow.minecraft_uuid, req.user.id]
    );
    if (owner.rows.length) {
      await client.query('ROLLBACK'); transactionOpen = false;
      return res.status(409).json({ error: 'To konto Minecraft jest już przypisane do innego konta strony.' });
    }
    const now = Date.now();
    await client.query('UPDATE users SET minecraft_uuid = $1, minecraft_username = $2 WHERE id = $3', [codeRow.minecraft_uuid, codeRow.minecraft_username, req.user.id]);
    await client.query('UPDATE minecraft_link_codes SET used_at = $1, used_by = $2 WHERE code_hash = $3', [now, req.user.id, codeRow.code_hash]);
    await client.query('COMMIT'); transactionOpen = false;
    return res.json({ ok: true, minecraft: { uuid: codeRow.minecraft_uuid, username: codeRow.minecraft_username } });
  } catch (error) {
    if (transactionOpen) { try { await client.query('ROLLBACK'); } catch {} }
    if (error && error.code === '23505') return res.status(409).json({ error: 'To konto Minecraft jest już przypisane do innego konta strony.' });
    next(error);
  } finally { client.release(); }
});

`;
server = once(server, "app.post(\n  '/api/auth/register',", claimRoute + "app.post(\n  '/api/auth/register',", 'miejsce dodania endpointu profilu');

// 6) Add the code entry form inside the existing Moje konto modal.
const cssAnchor = '    </style>';
const cssAddition = `
      #tornadocode-account-modal .tc-account-minecraft-form { display: grid; gap: 10px; margin-top: 12px; }
      #tornadocode-account-modal .tc-account-minecraft-input { width: 100%; min-width: 0; border: 1px solid #31566b; border-radius: 9px; background: #07131d; color: #fff; padding: 13px 14px; font: 800 16px/1.3 Consolas, monospace; letter-spacing: 1.5px; text-align: center; text-transform: uppercase; }
      #tornadocode-account-modal .tc-account-minecraft-submit { border: 0; border-radius: 9px; padding: 13px 16px; background: linear-gradient(110deg,#5bd8fa,#688eff); color: #07131d; font-weight: 900; cursor: pointer; }
      #tornadocode-account-modal .tc-account-minecraft-submit:disabled { opacity: .6; cursor: wait; }
      #tornadocode-account-modal .tc-account-minecraft-status { margin: 8px 0 0; color: #91a9ba; font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }
` + cssAnchor;
widget = once(widget, cssAnchor, cssAddition, 'koniec stylów widgetu');

const htmlAnchor = '        <section class="tc-account-access-section"';
const htmlAddition = `        <section class="tc-account-section" id="tc-account-minecraft-section" aria-label="Połączenie konta Minecraft">
          <h3>Konto Minecraft</h3>
          <p class="tc-account-minecraft-status" id="tc-account-minecraft-status" role="status" aria-live="polite"></p>
          <form class="tc-account-minecraft-form" id="tc-account-minecraft-form" hidden>
            <label for="tc-account-minecraft-code">Kod wygenerowany w grze przez /strona</label>
            <input class="tc-account-minecraft-input" id="tc-account-minecraft-code" name="code" type="text" maxlength="14" autocomplete="one-time-code" placeholder="TM-ABCDE-FGHIJ" required>
            <button class="tc-account-minecraft-submit" id="tc-account-minecraft-submit" type="submit">Połącz konto Minecraft</button>
          </form>
        </section>

        <section class="tc-account-access-section"`;
widget = once(widget, htmlAnchor, htmlAddition, 'sekcja połączenia Minecraft w profilu');

const jsAnchor = `    modal.querySelector('#tc-account-detail-created').textContent = createdAtText;\n`;
const jsAddition = jsAnchor + `
    const minecraftStatus = modal.querySelector('#tc-account-minecraft-status');
    const minecraftForm = modal.querySelector('#tc-account-minecraft-form');
    const minecraftInput = modal.querySelector('#tc-account-minecraft-code');
    const minecraftSubmit = modal.querySelector('#tc-account-minecraft-submit');
    const currentMinecraftName = String(user.minecraftUsername || '').trim();
    const currentMinecraftUuid = String(user.minecraftUuid || '').trim();

    if (currentMinecraftUuid) {
      minecraftStatus.textContent = 'Połączono z kontem Minecraft: ' + (currentMinecraftName || currentMinecraftUuid) + '.';
      minecraftStatus.style.color = '#63e6a3';
      minecraftForm.hidden = true;
    } else {
      minecraftStatus.textContent = 'Nie połączono jeszcze konta Minecraft. W grze wpisz /strona, kliknij zieloną wełnę, a wygenerowany kod wpisz tutaj.';
      minecraftForm.hidden = false;
    }

    minecraftInput.addEventListener('input', () => {
      const raw = minecraftInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^TM/, '').slice(0, 10);
      minecraftInput.value = raw ? 'TM-' + raw.slice(0, 5) + (raw.length > 5 ? '-' + raw.slice(5) : '') : '';
    });

    minecraftForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const code = minecraftInput.value.trim().toUpperCase();
      if (!/^TM-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{5}-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{5}$/.test(code)) {
        minecraftStatus.textContent = 'Wpisz kod w formacie TM-XXXXX-XXXXX.';
        minecraftStatus.style.color = '#ffb36b';
        return;
      }
      minecraftSubmit.disabled = true;
      minecraftSubmit.textContent = 'Łączenie konta…';
      minecraftStatus.textContent = 'Weryfikuję kod…';
      minecraftStatus.style.color = '#91a9ba';
      try {
        const result = await request('/api/minecraft/link', {
          method: 'POST',
          headers: { 'X-CSRF-Token': csrfToken },
          body: JSON.stringify({ code })
        });
        const minecraft = result.minecraft || {};
        user.minecraftUuid = minecraft.uuid || '';
        user.minecraftUsername = minecraft.username || '';
        minecraftStatus.textContent = 'Połączono z kontem Minecraft: ' + (user.minecraftUsername || user.minecraftUuid) + '.';
        minecraftStatus.style.color = '#63e6a3';
        minecraftInput.value = '';
        minecraftForm.hidden = true;
      } catch (error) {
        minecraftStatus.textContent = error instanceof Error ? error.message : 'Nie udało się połączyć konta Minecraft.';
        minecraftStatus.style.color = '#ffb36b';
      } finally {
        if (minecraftSubmit.isConnected) {
          minecraftSubmit.disabled = false;
          minecraftSubmit.textContent = 'Połącz konto Minecraft';
        }
      }
    });
`;
widget = once(widget, jsAnchor, jsAddition, 'logika formularza profilu');

// Validate syntax before writing and preserve original files as backups.
const vm = require('node:vm');
new vm.Script(server, { filename: 'server.js' });
new vm.Script(widget, { filename: 'auth-widget.js' });
const serverBackup = serverPath + '.before-minecraft-link.bak';
const widgetBackup = widgetPath + '.before-minecraft-link.bak';
if (!fs.existsSync(serverBackup)) fs.copyFileSync(serverPath, serverBackup);
if (!fs.existsSync(widgetBackup)) fs.copyFileSync(widgetPath, widgetBackup);
fs.writeFileSync(serverPath, server, 'utf8');
fs.writeFileSync(widgetPath, widget, 'utf8');
console.log('Gotowe: backend i profil Moje konto zostały rozszerzone o łączenie Minecraft.');
console.log('Kopie plików: server.js.before-minecraft-link.bak oraz auth-widget.js.before-minecraft-link.bak');
console.log('Ustaw MINECRAFT_LINK_SECRET w Render i ten sam sekret w config.yml pluginu, a potem wykonaj deploy.');
