
/*
 * TornadoMC - pełny widget konta + łączenie konta Minecraft.
 * Plik: discord-auth-backend/auth-widget.js
 */
(function () {
  'use strict';

  const API = String(
    window.TORNADOMC_AUTH_API ||
    window.tornadomc_AUTH_API ||
    'https://tornadomc.onrender.com'
  ).replace(/\/$/, '');

  window.TORNADOMC_AUTH_API = API;
  window.tornadomc_AUTH_API = API;

  // Zabezpieczenie przed ponownym uruchomieniem.
  if (window.__TORNADOMC_FULL_WIDGET_LOADER__) return;
  window.__TORNADOMC_FULL_WIDGET_LOADER__ = true;

  // Źródło pełnego widgetu.
  const WIDGET_URLS = [
    'https://raw.githubusercontent.com/sbkzaw2000-maker/Tornadocode/e340ba8a857ff79c268e3a481f3f658860ff0e31/discord-auth-backend/auth-widget.js',
    'https://cdn.jsdelivr.net/gh/sbkzaw2000-maker/Tornadocode@e340ba8a857ff79c268e3a481f3f658860ff0e31/discord-auth-backend/auth-widget.js'
  ];

  const minecraftIntegration = String.raw`
(function () {
  'use strict';

  if (window.__TORNADOMC_MINECRAFT_PROFILE__) return;
  window.__TORNADOMC_MINECRAFT_PROFILE__ = true;

  const apiBase = String(
    window.TORNADOMC_AUTH_API ||
    window.tornadomc_AUTH_API ||
    ''
  ).replace(/\/$/, '');

  const modalId = 'tornadomc-account-modal';

  function installMinecraftSection() {
    const modal = document.getElementById(modalId);
    const card = modal && modal.querySelector('.tc-account-pro-card');

    if (!card || card.querySelector('#tc-account-minecraft-section')) return;

    const section = document.createElement('section');
    section.id = 'tc-account-minecraft-section';
    section.className = 'tc-account-section';
    section.setAttribute('aria-label', 'Połączenie konta Minecraft');

    section.innerHTML = \`
      <style>
        #tc-account-minecraft-section .tc-mc-status {
          margin: 8px 0 12px;
          color: #91a9ba;
          font-size: 12px;
          line-height: 1.6;
          overflow-wrap: anywhere;
        }

        #tc-account-minecraft-section .tc-mc-form {
          display: grid;
          gap: 10px;
        }

        #tc-account-minecraft-section .tc-mc-input {
          width: 100%;
          min-width: 0;
          box-sizing: border-box;
          border: 1px solid #31566b;
          border-radius: 9px;
          background: #07131d;
          color: #fff;
          padding: 13px 14px;
          font: 800 16px/1.3 Consolas, monospace;
          letter-spacing: 1.5px;
          text-align: center;
          text-transform: uppercase;
        }

        #tc-account-minecraft-section .tc-mc-submit {
          width: 100%;
          border: 0;
          border-radius: 9px;
          padding: 13px 16px;
          background: linear-gradient(110deg,#5bd8fa,#688eff);
          color: #07131d;
          font-weight: 900;
          cursor: pointer;
        }

        #tc-account-minecraft-section .tc-mc-submit:disabled {
          opacity: .6;
          cursor: wait;
        }
      </style>

      <h3>Konto Minecraft</h3>

      <p class="tc-mc-status" id="tc-mc-status"
         role="status" aria-live="polite">
        Sprawdzam połączenie...
      </p>

      <form class="tc-mc-form" id="tc-mc-form" hidden>
        <label for="tc-mc-code">
          Kod wygenerowany w grze przez /strona
        </label>

        <input
          class="tc-mc-input"
          id="tc-mc-code"
          name="code"
          type="text"
          maxlength="14"
          autocomplete="one-time-code"
          placeholder="TM-ABCDE-FGHIJ"
          required
        >

        <button class="tc-mc-submit" id="tc-mc-submit" type="submit">
          Połącz konto Minecraft
        </button>
      </form>
    \`;

    card.appendChild(section);

    const status = section.querySelector('#tc-mc-status');
    const form = section.querySelector('#tc-mc-form');
    const input = section.querySelector('#tc-mc-code');
    const submit = section.querySelector('#tc-mc-submit');

    function setStatus(message, color) {
      status.textContent = message;
      if (color) status.style.color = color;
    }

    async function getSession() {
      if (!apiBase) {
        throw new Error('Brak konfiguracji API strony. Sprawdź auth-config.js.');
      }

      const response = await fetch(apiBase + '/api/auth/session', {
        method: 'GET',
        credentials: 'include',
        cache: 'no-store'
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(data.error || 'Nie udało się sprawdzić sesji.');
      }

      if (!data.user) {
        throw new Error('Zaloguj się na konto TornadoMC.');
      }

      return data;
    }

    getSession().then((data) => {
      if (!section.isConnected) return;

      const user = data.user || {};

      if (user.minecraftUuid) {
        setStatus(
          'Połączono z kontem Minecraft: ' +
          (user.minecraftUsername || user.minecraftUuid) + '.',
          '#63e6a3'
        );
        form.hidden = true;
      } else {
        setStatus(
          'Nie połączono konta. W grze wpisz /strona, kliknij zieloną wełnę, a otrzymany kod wpisz poniżej.',
          '#91a9ba'
        );
        form.hidden = false;
      }
    }).catch((error) => {
      if (!section.isConnected) return;

      setStatus(
        error instanceof Error ? error.message : 'Nie udało się sprawdzić konta.',
        '#ffb36b'
      );

      form.hidden = false;
    });

    input.addEventListener('input', () => {
      const raw = input.value
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .replace(/^TM/, '')
        .slice(0, 10);

      input.value = raw
        ? 'TM-' + raw.slice(0, 5) + (raw.length > 5 ? '-' + raw.slice(5) : '')
        : '';
    });

    form.addEventListener('submit', async (event) => {
      event.preventDefault();

      const code = input.value.trim().toUpperCase();

      if (!/^TM-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{5}-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{5}$/.test(code)) {
        setStatus('Wpisz kod w formacie TM-XXXXX-XXXXX.', '#ffb36b');
        return;
      }

      submit.disabled = true;
      submit.textContent = 'Łączenie konta...';
      setStatus('Weryfikuję kod...', '#91a9ba');

      try {
        const session = await getSession();

        const response = await fetch(apiBase + '/api/minecraft/link', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': session.csrfToken || ''
          },
          body: JSON.stringify({ code })
        });

        const data = await response.json().catch(() => ({}));

        if (!response.ok) {
          throw new Error(data.error || 'Nie udało się połączyć konta Minecraft.');
        }

        const minecraft = data.minecraft || {};

        setStatus(
          'Połączono z kontem Minecraft: ' +
          (minecraft.username || minecraft.uuid || 'konto Minecraft') + '.',
          '#63e6a3'
        );

        input.value = '';
        form.hidden = true;

      } catch (error) {
        setStatus(
          error instanceof Error ? error.message : 'Nie udało się połączyć konta.',
          '#ffb36b'
        );
      } finally {
        submit.disabled = false;
        submit.textContent = 'Połącz konto Minecraft';
      }
    });
  }

  function startObserver() {
    if (!document.body || window.__TORNADOMC_MINECRAFT_OBSERVER__) return;

    const observer = new MutationObserver(installMinecraftSection);

    observer.observe(document.body, {
      childList: true,
      subtree: true
    });

    window.__TORNADOMC_MINECRAFT_OBSERVER__ = observer;
    installMinecraftSection();
  }

  if (document.body) {
    startObserver();
  } else {
    document.addEventListener('DOMContentLoaded', startObserver, { once: true });
  }
})();
`;

  async function fetchWidgetSource() {
    let lastError = null;

    for (const url of WIDGET_URLS) {
      try {
        const response = await fetch(url, {
          method: 'GET',
          mode: 'cors',
          cache: 'no-store'
        });

        if (!response.ok) {
          throw new Error('HTTP ' + response.status);
        }

        let source = await response.text();

        if (source.length < 20000 || !source.includes('tc-account-pro-card')) {
          throw new Error('Pobrany plik nie zawiera pełnego widgetu.');
        }

        // Przepisanie nazw, identyfikatorów i tekstów na TornadoMC.
        source = source.replace(/tornadocode/gi, 'tornadomc');

        // Podłączenie API TornadoMC do starego kodu widgetu.
        source = source.replace(
          /window\.TORNADOMC_AUTH_API\s*\|\|\s*''/g,
          "window.TORNADOMC_AUTH_API || window.tornadomc_AUTH_API || ''"
        );

        return source;

      } catch (error) {
        lastError = error;
      }
    }

    throw lastError || new Error('Nie udało się pobrać widgetu.');
  }

  async function start() {
    try {
      const source = await fetchWidgetSource();

      const script = document.createElement('script');

      script.id = 'tornadomc-full-account-widget-runtime';

      script.textContent =
        source + '\n;\n' + minecraftIntegration;

      (document.head || document.documentElement).appendChild(script);
      script.remove();

    } catch (error) {
      console.error('TornadoMC: nie udało się uruchomić widgetu konta.', error);

      window.dispatchEvent(new CustomEvent('tornadomc-widget-error', {
        detail: {
          message: error instanceof Error ? error.message : String(error)
        }
      }));
    }
  }

  start();
})();
