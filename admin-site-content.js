(() => {
  'use strict';

  const API = 'https://tornadomc.onrender.com/api';
  let csrf = '';
  const $ = (id) => document.getElementById(id);

  function setStatus(message) {
    const status = $('site-content-admin-status');
    if (status) status.textContent = message || '';
  }

  async function request(url, options = {}) {
    const response = await fetch(API + url, {
      credentials: 'include',
      ...options,
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrf,
        ...(options.headers || {})
      }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Błąd API.');
    if (data.csrfToken) csrf = data.csrfToken;
    return data;
  }

  async function load() {
    const [events, changes] = await Promise.all([
      request('/site-content/events'),
      request('/site-content/changelog')
    ]);
    const all = [...events, ...changes].sort((a, b) => b.created_at - a.created_at);
    const container = $('site-content-admin-list');

    if (!all.length) {
      container.textContent = 'Brak opublikowanych eventów i zmian serwera.';
      return;
    }

    const table = document.createElement('table');
    table.innerHTML = '<thead><tr><th>Typ</th><th>Tytuł</th><th>Akcje</th></tr></thead>';
    const body = document.createElement('tbody');

    all.forEach((item) => {
      const row = document.createElement('tr');
      const typeCell = document.createElement('td');
      typeCell.textContent = item.type === 'events' ? 'Event' : 'Zmiana serwera';

      const titleCell = document.createElement('td');
      titleCell.textContent = item.title;

      const actionsCell = document.createElement('td');
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'tc-button';
      edit.textContent = 'Edytuj';
      edit.addEventListener('click', () => fill(item));

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'tc-button tc-danger';
      remove.textContent = 'Usuń';
      remove.addEventListener('click', async () => {
        if (!confirm('Usunąć ten wpis?')) return;
        try {
          await request('/site-content/' + item.type + '/' + encodeURIComponent(item.id), {
            method: 'DELETE'
          });
          setStatus('Wpis został usunięty.');
          await load();
        } catch (error) {
          setStatus(error.message);
        }
      });

      actionsCell.append(edit, remove);
      row.append(typeCell, titleCell, actionsCell);
      body.append(row);
    });

    table.append(body);
    container.replaceChildren(table);
  }

  function fill(item) {
    const form = $(item.type === 'events' ? 'site-event-form' : 'site-changelog-form');
    if (!form) return;

    form.elements.id.value = item.id;
    form.elements.title.value = item.title || '';
    form.elements.description.value = item.description || '';
    form.elements.reward.value = item.reward || '';

    if (form.elements.eventDate) {
      // datetime-local expects local wall-clock time, not UTC.
      const date = item.event_date ? new Date(Number(item.event_date)) : null;
      const pad = (value) => String(value).padStart(2, '0');
      form.elements.eventDate.value = date
        ? date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' +
          pad(date.getDate()) + 'T' + pad(date.getHours()) + ':' + pad(date.getMinutes())
        : '';
    }
    if (form.elements.status) form.elements.status.value = item.status || 'Nadchodzący';

    setStatus('Edytujesz: ' + item.title);
    form.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function bindForm(formId, type) {
    const form = $(formId);
    if (!form) return;

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const data = Object.fromEntries(new FormData(form));
      const id = data.id;
      delete data.id;

      // datetime-local has no timezone suffix. Convert it in the browser to
      // an ISO UTC timestamp before sending it to Render, whose timezone may be UTC.
      if (data.eventDate) {
        const localDate = new Date(data.eventDate);
        if (!Number.isFinite(localDate.getTime())) {
          setStatus('Nieprawidłowa data lub godzina eventu.');
          return;
        }
        data.eventDate = localDate.toISOString();
      }

      try {
        await request('/site-content/' + type + (id ? '/' + encodeURIComponent(id) : ''), {
          method: id ? 'PUT' : 'POST',
          body: JSON.stringify(data)
        });
        form.reset();
        form.elements.id.value = '';
        setStatus(id ? 'Zmiany zostały zapisane.' : 'Wpis został opublikowany na stronie głównej.');
        await load();
      } catch (error) {
        setStatus(error.message);
      }
    });
  }

  async function init() {
    try {
      const response = await fetch(API + '/auth/session', { credentials: 'include' });
      const session = await response.json();
      csrf = session.csrfToken || '';
      await load();
    } catch (error) {
      setStatus('Nie udało się połączyć z API.');
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    bindForm('site-event-form', 'events');
    bindForm('site-changelog-form', 'changelog');

    document.querySelectorAll('[data-reset-form]').forEach((button) => {
      button.addEventListener('click', () => {
        const form = $(button.dataset.resetForm);
        if (form) {
          form.reset();
          form.elements.id.value = '';
        }
      });
    });

    const reload = $('site-content-reload');
    if (reload) {
      reload.addEventListener('click', async () => {
        reload.disabled = true;
        setStatus('Odświeżanie listy…');
        try {
          await load();
          setStatus('Lista została odświeżona.');
        } catch (error) {
          setStatus(error.message);
        } finally {
          reload.disabled = false;
        }
      });
    }

    init();
  });
})();
