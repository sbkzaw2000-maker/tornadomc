(function () {
  'use strict';

  const apiBase = String(window.TORNADOMC_AUTH_API || '').replace(/\/$/, '');
  const $ = (selector) => document.querySelector(selector);

  const stateText = $('#rc-state');
  const form = $('#rc-form');
  const input = $('#rc-code');
  const submit = $('#rc-submit');
  const feedback = $('#rc-feedback');
  const hint = $('#rc-hint');
  const historyPanel = $('#rc-history-panel');
  const historyList = $('#rc-history');

  let csrfToken = '';
  let busy = false;
  let pollTimer = 0;

  const STATUS = {
    pending: ['Czeka na wejście na serwer', 'warn'],
    sent: ['Przyznawanie…', 'warn'],
    done: ['Odebrano', 'ok'],
    failed: ['Błąd – napisz do administracji', 'bad']
  };

  function setFeedback(text, type) {
    feedback.textContent = text || '';
    feedback.dataset.type = type || 'info';
  }

  async function api(path, options) {
    if (!apiBase) throw new Error('Brakuje adresu API w auth-config.js.');

    let response;
    try {
      response = await fetch(apiBase + path, {
        credentials: 'include',
        cache: 'no-store',
        ...(options || {}),
        headers: {
          'Content-Type': 'application/json',
          ...((options && options.headers) || {})
        }
      });
    } catch (error) {
      throw new Error('Nie udało się połączyć z serwerem. Jeśli strona dopiero się budzi, spróbuj za chwilę.');
    }

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(typeof data.error === 'string' ? data.error : 'Błąd serwera (' + response.status + ').');
    }
    if (typeof data.csrfToken === 'string' && data.csrfToken) csrfToken = data.csrfToken;
    return data;
  }

  function renderState(html) {
    stateText.replaceChildren(...html);
  }

  function text(value) { return document.createTextNode(value); }
  function strong(value) { const e = document.createElement('strong'); e.textContent = value; return e; }

  function renderHistory(items) {
    historyList.replaceChildren();
    if (!items.length) { historyPanel.hidden = true; return; }

    for (const item of items) {
      const info = STATUS[item.status] || [item.status, 'warn'];
      const li = document.createElement('li');

      const left = document.createElement('div');
      const code = document.createElement('code');
      code.textContent = item.code;
      const small = document.createElement('small');
      small.textContent = new Date(item.createdAt).toLocaleString('pl-PL');
      left.append(code, small);

      const pill = document.createElement('span');
      pill.className = 'pill ' + info[1];
      pill.textContent = info[0];

      li.append(left, pill);
      historyList.appendChild(li);
    }
    historyPanel.hidden = false;
  }

  async function loadHistory() {
    try {
      const data = await api('/api/redeem-code/history');
      renderHistory(Array.isArray(data.redemptions) ? data.redemptions : []);
    } catch (_) {
      /* historia jest dodatkiem - błąd nie blokuje strony */
    }
  }

  async function refresh() {
    try {
      const data = await api('/api/auth/session');
      const user = data && data.user;

      if (!user) {
        form.hidden = true;
        hint.hidden = true;
        historyPanel.hidden = true;
        renderState([text('Zaloguj się, aby odebrać nagrodę — użyj przycisku '), strong('Zaloguj się / Załóż konto'), text(' w prawym górnym rogu.')]);
        return false;
      }

      if (!user.minecraftUuid) {
        form.hidden = true;
        hint.hidden = true;
        renderState([
          text('Zalogowano jako '), strong(user.email), text('. Najpierw połącz konto Minecraft: na serwerze wpisz '),
          strong('/strona'), text(', kliknij zieloną wełnę, a otrzymany kod wpisz w menu konta (prawy górny róg → „Konto Minecraft”).')
        ]);
        return false;
      }

      renderState([text('Połączone konto Minecraft: '), strong(user.minecraftUsername || user.minecraftUuid), text('.')]);
      form.hidden = false;
      hint.hidden = false;
      await loadHistory();
      return true;
    } catch (error) {
      form.hidden = true;
      renderState([text(error.message || 'Nie można sprawdzić konta.')]);
      return false;
    }
  }

  // Po zalogowaniu / połączeniu konta w widżecie strona sama się odświeży.
  async function startPolling() {
    window.clearInterval(pollTimer);
    const ready = await refresh();
    if (ready) return;
    pollTimer = window.setInterval(async () => {
      if (await refresh()) window.clearInterval(pollTimer);
    }, 5000);
  }

  input.addEventListener('input', () => {
    input.value = input.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 40);
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;

    const code = input.value.trim().toUpperCase();
    if (!/^[A-Z0-9_-]{3,40}$/.test(code)) {
      setFeedback('Wpisz poprawny kod (3-40 znaków: litery, cyfry, „-” i „_”).', 'error');
      return;
    }

    busy = true;
    submit.disabled = true;
    submit.textContent = 'Sprawdzam kod…';
    setFeedback('', 'info');

    try {
      // Świeży token CSRF z aktualnej sesji.
      await api('/api/auth/session');
      const data = await api('/api/redeem-code', {
        method: 'POST',
        headers: { 'X-CSRF-Token': csrfToken },
        body: JSON.stringify({ code })
      });
      input.value = '';
      setFeedback(data.message || 'Kod zrealizowany!', 'success');
      await loadHistory();
    } catch (error) {
      setFeedback(error.message || 'Nie udało się zrealizować kodu.', 'error');
    } finally {
      busy = false;
      submit.disabled = false;
      submit.textContent = 'Zrealizuj kod';
    }
  });

  window.addEventListener('focus', () => { if (!busy) refresh(); });

  startPolling();
})();
