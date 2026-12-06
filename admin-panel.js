
(function () {
  'use strict';

  const apiBase = String(
    window.TORNADOCODE_AUTH_API || ''
  ).replace(/\/$/, '');

  const $ = (selector) => document.querySelector(selector);

  const state = {
    csrfToken: '',
    authorized: false,
    maintenance: {
      features: false,
      bugs: false
    },
    selectedTicketId: '',
    ticketUserFilter: '',
  };

  const gate = $('#admin-gate');
  const panel = $('#admin-panel');
  const status = $('#admin-status');
  const search = $('#user-search');
  const userRows = $('#user-rows');
  const auditRows = $('#audit-rows');

  function setStatus(message, type) {
    status.textContent = message || '';
    status.dataset.type = type || 'info';
  }

  async function api(path, options) {
    if (!apiBase) {
      throw new Error('Brakuje adresu API w auth-config.js.');
    }

    const response = await fetch(apiBase + path, {
      credentials: 'include',
      ...(options || {}),
      headers: {
        'Content-Type': 'application/json',
        ...((options && options.headers) || {})
      }
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      throw new Error(
        data.error || `Błąd serwera (${response.status}).`
      );
    }

    if (data.csrfToken) {
      state.csrfToken = data.csrfToken;
    }

    return data;
  }

  function showGate(message) {
    gate.hidden = false;
    panel.hidden = true;
    $('#admin-gate-message').textContent = message;
  }

  function showPanel() {
    gate.hidden = true;
    panel.hidden = false;
  }

  function stat(id, value) {
    const element = document.getElementById(id);
    if (element) element.textContent = String(value ?? 0);
  }

  async function loadStats() {
    const data = await api('/api/admin/stats');

    stat('stat-users', data.users);
    stat('stat-premium', data.premium);
    stat('stat-discord', data.linkedDiscord);
    stat('stat-unanswered-tickets', data.unansweredTickets);
  }

  function makeCell(text) {
    const cell = document.createElement('td');
    cell.textContent =
      text == null || text === ''
        ? '—'
        : String(text);

    return cell;
  }

  function makeButton(label, className, handler) {
    const button = document.createElement('button');

    button.type = 'button';
    button.className = className || 'tc-button';
    button.textContent = label;
    button.addEventListener('click', handler);

    return button;
  }

  function formatDate(timestamp) {
    const value = Number(timestamp);

    return Number.isFinite(value) && value > 0
      ? new Date(value).toLocaleString('pl-PL')
      : 'Brak informacji';
  }

  async function changePremium(discordId, action) {
    if (!discordId) {
      setStatus(
        'To konto nie ma połączonego Discorda.',
        'error'
      );
      return;
    }

    const label = action === 'grant'
      ? 'nadać Premium'
      : 'odebrać Premium';

    if (!window.confirm(
      `Czy na pewno chcesz ${label} temu użytkownikowi?`
    )) {
      return;
    }

    try {
      await api('/api/admin/premium', {
        method: 'POST',
        headers: {
          'X-CSRF-Token': state.csrfToken
        },
        body: JSON.stringify({
          discordId,
          action
        })
      });

      setStatus(
        action === 'grant'
          ? 'Premium zostało aktywowane.'
          : 'Premium zostało dezaktywowane.',
        'success'
      );

      await Promise.all([
        loadUsers(),
        loadStats(),
        loadAudit()
      ]);
    } catch (error) {
      setStatus(error.message, 'error');
    }
  }

  async function loadUsers() {
    const query = encodeURIComponent(
      search.value.trim()
    );

    const data = await api(
      `/api/admin/users?search=${query}`
    );

    const users = Array.isArray(data.users)
      ? data.users
      : [];

    userRows.replaceChildren();

    if (users.length === 0) {
      const row = document.createElement('tr');
      const cell = document.createElement('td');

      cell.colSpan = 5;
      cell.className = 'empty-cell';
      cell.textContent = 'Nie znaleziono użytkowników.';

      row.appendChild(cell);
      userRows.appendChild(row);
      return;
    }

    for (const user of users) {
      const row = document.createElement('tr');

      row.append(
        makeCell(user.email),
        makeCell(user.username || 'Nazwa niedostępna'),
        makeCell(user.premium ? 'Aktywne' : 'Nieaktywne'),
        makeCell(formatDate(user.createdAt))
      );

      const actions = document.createElement('td');
      const actionGroup = document.createElement('div');
      actionGroup.className = 'user-row-actions';

      const action = user.premium
        ? 'revoke'
        : 'grant';

      actionGroup.appendChild(
        makeButton(
          user.premium
            ? 'Odbierz Premium'
            : 'Nadaj Premium',
          user.premium
            ? 'tc-button tc-danger'
            : 'tc-button tc-primary',
          () => changePremium(user.discordId, action)
        )
      );
      actionGroup.appendChild(
        makeButton(
          'Przejdź do ticketa',
          'tc-button',
          () => openUserTickets(user.id, user.username || 'Nazwa niedostępna')
        )
      );

      actions.appendChild(actionGroup);
      row.appendChild(actions);
      userRows.appendChild(row);
    }
  }

  function formatTicketStatus(ticket) {
    if (ticket.status === 'closed') return 'Zamknięty';
    return ticket.needsAdminReply ? 'Czeka na odpowiedź' : 'Otwarty';
  }

  async function loadTickets() {
    const params = new URLSearchParams();
    params.set('status', $('#ticket-filter').value || 'needs-reply');
    const query = $('#ticket-search').value.trim();
    if (query) params.set('search', query);
    if (state.ticketUserFilter) params.set('userId', state.ticketUserFilter);

    const data = await api(`/api/admin/tickets?${params.toString()}`);
    const tickets = Array.isArray(data.tickets) ? data.tickets : [];
    const list = $('#ticket-list');
    list.replaceChildren();

    if (tickets.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'empty-cell';
      empty.textContent = state.ticketUserFilter
        ? 'Ten użytkownik nie ma ticketów pasujących do wybranego filtra.'
        : 'Brak ticketów w tej kategorii.';
      list.appendChild(empty);
      // Jeśli operator ma już otwartą rozmowę, nie zamykamy jej tylko dlatego,
      // że ticket po odpowiedzi wypadł z filtra „Wymagają odpowiedzi”.
      if (!state.selectedTicketId) {
        $('#ticket-conversation').hidden = true;
        $('#ticket-empty-detail').hidden = false;
      }
      return [];
    }

    for (const ticket of tickets) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'ticket-item' + (ticket.id === state.selectedTicketId ? ' is-selected' : '');
      button.addEventListener('click', () => openAdminTicket(ticket.id));

      const top = document.createElement('div');
      top.className = 'ticket-item-top';
      const subject = document.createElement('strong');
      subject.textContent = `#${ticket.id} · ${ticket.subject}`;
      const pill = document.createElement('span');
      pill.className = 'ticket-pill' + (ticket.status === 'closed' ? ' closed' : ticket.needsAdminReply ? ' needs-reply' : '');
      pill.textContent = formatTicketStatus(ticket);
      top.append(subject, pill);

      const email = document.createElement('small');
      email.textContent = ticket.username || 'Nazwa niedostępna';
      const preview = document.createElement('small');
      preview.textContent = ticket.lastMessage.length > 100
        ? `${ticket.lastMessage.slice(0, 100)}…`
        : ticket.lastMessage;
      button.append(top, email, preview);
      list.appendChild(button);
    }
    return tickets;
  }

  async function openUserTickets(userId, email) {
    state.ticketUserFilter = String(userId);
    state.selectedTicketId = '';
    $('#ticket-conversation').hidden = true;
    $('#ticket-empty-detail').hidden = false;
    $('#ticket-owner-label').textContent = `Tickety — Nazwa użytkownika: ${email}`;
    $('#ticket-clear-user-filter').hidden = false;
    $('#ticket-filter').value = 'all';
    $('#admin-tickets-panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
    try {
      const tickets = await loadTickets();
      if (tickets.length === 1) {
        await openAdminTicket(tickets[0].id);
      }
    } catch (error) {
      setStatus(error.message, 'error');
    }
  }

  async function openAdminTicket(ticketId) {
    try {
      const data = await api(`/api/admin/tickets/${encodeURIComponent(ticketId)}`);
      const ticket = data.ticket;
      state.selectedTicketId = ticket.id;
      await loadTickets();

      $('#ticket-conversation').hidden = false;
      $('#ticket-empty-detail').hidden = true;
      $('#ticket-detail-subject').textContent = `#${ticket.id} · ${ticket.subject}`;
      $('#ticket-detail-meta').textContent = `${ticket.username || 'Nazwa niedostępna'} · ${ticket.status === 'closed' ? 'Zamknięty' : formatTicketStatus(ticket)}`;
      $('#ticket-close-button').textContent = ticket.status === 'closed' ? 'Otwórz ponownie' : 'Zamknij ticket';
      $('#ticket-close-button').dataset.status = ticket.status === 'closed' ? 'open' : 'closed';
      $('#ticket-close-button').disabled = false;

      const messages = $('#ticket-messages');
      messages.replaceChildren();
      for (const message of data.messages || []) {
        const bubble = document.createElement('div');
        bubble.className = `ticket-message ${message.senderType === 'admin' ? 'admin' : 'user'}`;
        const header = document.createElement('div');
        header.className = 'ticket-message-head';
        const sender = document.createElement('span');
        sender.textContent = message.senderType === 'admin' ? 'OBSŁUGA TORNADOCODE' : (message.senderName || 'NAZWA UŻYTKOWNIKA');
        const date = document.createElement('span');
        date.textContent = formatDate(message.createdAt);
        const body = document.createElement('div');
        body.textContent = message.message;
        header.append(sender, date);
        bubble.append(header, body);
        messages.appendChild(bubble);
      }
      messages.scrollTop = messages.scrollHeight;
      $('#ticket-reply-message').focus();
    } catch (error) {
      setStatus(error.message, 'error');
    }
  }

  async function sendAdminTicketReply(event) {
    event.preventDefault();
    if (!state.selectedTicketId) return;
    const field = $('#ticket-reply-message');
    const message = field.value.trim();
    if (message.length < 2) {
      setStatus('Wpisz odpowiedź przed wysłaniem.', 'error');
      return;
    }

    const button = $('#ticket-reply-submit');
    button.disabled = true;
    try {
      await api(`/api/admin/tickets/${encodeURIComponent(state.selectedTicketId)}/messages`, {
        method: 'POST',
        headers: { 'X-CSRF-Token': state.csrfToken },
        body: JSON.stringify({ message })
      });
      field.value = '';
      const tasks = [openAdminTicket(state.selectedTicketId)];
      tasks.push(loadStats(), loadAudit());
      await Promise.all(tasks);
      setStatus('Odpowiedź została wysłana.', 'success');
    } catch (error) {
      setStatus(error.message, 'error');
    } finally {
      button.disabled = false;
    }
  }

  async function changeAdminTicketStatus() {
    if (!state.selectedTicketId) return;
    const button = $('#ticket-close-button');
    const nextStatus = button.dataset.status;
    button.disabled = true;
    try {
      await api(`/api/admin/tickets/${encodeURIComponent(state.selectedTicketId)}/status`, {
        method: 'POST',
        headers: { 'X-CSRF-Token': state.csrfToken },
        body: JSON.stringify({ status: nextStatus })
      });
      const tasks = [openAdminTicket(state.selectedTicketId)];
      tasks.push(loadStats(), loadAudit());
      await Promise.all(tasks);
      setStatus(nextStatus === 'closed' ? 'Ticket został zamknięty.' : 'Ticket został ponownie otwarty.', 'success');
    } catch (error) {
      setStatus(error.message, 'error');
    } finally {
      button.disabled = false;
    }
  }

  async function deleteAdminTicket() {
    const ticketId = state.selectedTicketId;
    if (!ticketId) return;

    const confirmed = window.confirm(
      `Czy na pewno chcesz TRWALE usunąć ticket #${ticketId}?\n\n` +
      'Ticket i cała historia wiadomości zostaną usunięte bez możliwości odzyskania.'
    );
    if (!confirmed) return;

    const button = $('#ticket-delete-button');
    button.disabled = true;

    try {
      await api(`/api/admin/tickets/${encodeURIComponent(ticketId)}`, {
        method: 'DELETE',
        headers: { 'X-CSRF-Token': state.csrfToken }
      });

      state.selectedTicketId = '';
      $('#ticket-conversation').hidden = true;
      $('#ticket-empty-detail').hidden = false;
      $('#ticket-detail-subject').textContent = 'Ticket';
      $('#ticket-detail-meta').textContent = '';
      $('#ticket-messages').replaceChildren();

      await Promise.all([loadTickets(), loadStats(), loadAudit()]);
      setStatus(`Ticket #${ticketId} i jego wiadomości zostały trwale usunięte.`, 'success');
    } catch (error) {
      setStatus(error.message, 'error');
    } finally {
      button.disabled = false;
    }
  }

  async function loadAudit() {
    const data = await api('/api/admin/audit');

    auditRows.replaceChildren();

    const entries = Array.isArray(data.entries)
      ? data.entries
      : [];

    if (entries.length === 0) {
      const row = document.createElement('tr');
      const cell = document.createElement('td');

      cell.colSpan = 4;
      cell.className = 'empty-cell';
      cell.textContent = 'Nie ma jeszcze zapisanych działań.';

      row.appendChild(cell);
      auditRows.appendChild(row);
      return;
    }

    for (const entry of entries) {
      const row = document.createElement('tr');

      row.append(
        makeCell(entry.action),
        makeCell(entry.actorDiscordId),
        makeCell(entry.targetDiscordId),
        makeCell(formatDate(entry.createdAt))
      );

      auditRows.appendChild(row);
    }
  }

  function renderMaintenanceControls() {
    const featureButton = $('#feature-button');
    const bugsButton = $('#bugs-button');
    const featureStatus = $('#feature-maintenance-state');
    const bugsStatus = $('#bugs-maintenance-state');

    featureButton.textContent = state.maintenance.features
      ? 'Wyłącz blokadę nowych funkcji'
      : 'Dodaj nowe funkcje';
    bugsButton.textContent = state.maintenance.bugs
      ? 'Wyłącz blokadę naprawiania błędów'
      : 'Naprawianie błędów';

    featureStatus.textContent = state.maintenance.features
      ? 'Blokada aktywna — użytkownicy bez ADMIN_ROLE_ID widzą ekran prac.'
      : 'Blokada wyłączona.';
    bugsStatus.textContent = state.maintenance.bugs
      ? 'Blokada aktywna — użytkownicy bez ADMIN_ROLE_ID widzą ekran prac.'
      : 'Blokada wyłączona.';

    featureStatus.dataset.active = String(state.maintenance.features);
    bugsStatus.dataset.active = String(state.maintenance.bugs);
  }

  async function loadMaintenance() {
    const data = await api('/api/admin/maintenance');
    state.maintenance = {
      features: Boolean(data.maintenance && data.maintenance.features),
      bugs: Boolean(data.maintenance && data.maintenance.bugs)
    };
    renderMaintenanceControls();
  }

  async function toggleMaintenance(kind) {
    if (!state.authorized) {
      setStatus('Nie masz uprawnień administratora.', 'error');
      return;
    }

    const enabled = !state.maintenance[kind];
    const label = kind === 'features'
      ? 'blokadę nowych funkcji'
      : 'blokadę naprawiania błędów';

    const confirmed = window.confirm(
      enabled
        ? `Czy na pewno chcesz włączyć ${label} dla użytkowników bez roli ADMIN_ROLE_ID?`
        : `Czy na pewno chcesz wyłączyć ${label}? Ekran zniknie u użytkowników po odświeżeniu statusu.`
    );
    if (!confirmed) return;

    const button = kind === 'features' ? $('#feature-button') : $('#bugs-button');
    button.disabled = true;

    try {
      const data = await api('/api/admin/maintenance', {
        method: 'POST',
        headers: { 'X-CSRF-Token': state.csrfToken },
        body: JSON.stringify({ kind, enabled })
      });

      state.maintenance = {
        features: Boolean(data.maintenance && data.maintenance.features),
        bugs: Boolean(data.maintenance && data.maintenance.bugs)
      };
      renderMaintenanceControls();

      setStatus(
        enabled
          ? `Włączono ${label}. Użytkownicy bez ADMIN_ROLE_ID zobaczą ekran blokady.`
          : `Wyłączono ${label}.`,
        'success'
      );
      await loadAudit();
    } catch (error) {
      setStatus(error.message, 'error');
    } finally {
      button.disabled = false;
    }
  }

  async function refreshAccess() {
    try {
      const session = await api('/api/auth/session');
      if (!session.user) {
        state.authorized = false;
        showGate('Zaloguj się przez panel konta, a następnie kliknij „Sprawdź ponownie”.');
        return;
      }
      await api('/api/admin/me');
      state.authorized = true;
      showPanel();
      document.querySelectorAll('[data-admin-only]').forEach(el => {
        el.hidden = false;
      });
      $('#admin-tickets-panel').hidden = false;

      const title = $('#admin-page-title');
      const description = $('#admin-page-description');
      if (title) title.textContent = 'Panel administratora';
      if (description) description.textContent = 'Zarządzaj kontami, dostępem Premium i zgłoszeniami użytkowników.';

      setStatus('Zalogowano jako administrator.', 'success');
      await Promise.all([loadStats(), loadUsers(), loadAudit(), loadMaintenance(), loadTickets()]);
    } catch (error) {
      state.authorized = false;
      const message = error && error.message
        ? error.message
        : 'Nie udało się zweryfikować uprawnień.';
      if (message.toLowerCase().includes('roli administratora')) {
        // Jeżeli konto ma VIEV_TICKETS, przekieruj je od razu do
        // osobnego panelu obsługi. Nie pokazuj mu panelu administratora.
        try {
          const ticketAccess = await api('/api/ticket-staff/me');
          if (ticketAccess && ticketAccess.canManageTickets) {
            window.location.replace('ticket-staff.html');
            return;
          }
        } catch (_) {
          // Brak VIEV_TICKETS — pozostajemy na ekranie odmowy dostępu.
        }
        showGate('To konto nie ma roli ADMIN_ROLE_ID. Dostęp do panelu administratora jest zablokowany.');
      } else {
        showGate(message);
      }
    }
  }

  $('#admin-refresh').addEventListener(
    'click',
    refreshAccess
  );

  $('#user-search-button').addEventListener('click', () => {
    loadUsers().catch(error =>
      setStatus(error.message, 'error')
    );
  });

  search.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      loadUsers().catch(error =>
        setStatus(error.message, 'error')
      );
    }
  });

  $('#ticket-filter').addEventListener('change', () => {
    loadTickets().catch(error => setStatus(error.message, 'error'));
  });

  $('#ticket-reload').addEventListener('click', () => {
    loadTickets().catch(error => setStatus(error.message, 'error'));
  });

  $('#ticket-search').addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      loadTickets().catch(error => setStatus(error.message, 'error'));
    }
  });

  $('#ticket-clear-user-filter').addEventListener('click', () => {
    state.ticketUserFilter = '';
    state.selectedTicketId = '';
    $('#ticket-owner-label').textContent = 'Obsługuj zgłoszenia i odpowiadaj użytkownikom.';
    $('#ticket-clear-user-filter').hidden = true;
    $('#ticket-filter').value = 'needs-reply';
    $('#ticket-conversation').hidden = true;
    $('#ticket-empty-detail').hidden = false;
    loadTickets().catch(error => setStatus(error.message, 'error'));
  });

  $('#ticket-reply-form').addEventListener('submit', sendAdminTicketReply);
  $('#ticket-close-button').addEventListener('click', changeAdminTicketStatus);
  $('#ticket-delete-button').addEventListener('click', deleteAdminTicket);

  $('#feature-button').addEventListener('click', () => {
    toggleMaintenance('features');
  });

  $('#bugs-button').addEventListener('click', () => {
    toggleMaintenance('bugs');
  });

  $('#reload-data').addEventListener('click', async () => {
    try {
      await Promise.all([
        loadStats(),
        loadUsers(),
        loadAudit(),
        loadMaintenance(),
        loadTickets()
      ]);

      setStatus(
        'Dane panelu zostały odświeżone.',
        'success'
      );
    } catch (error) {
      setStatus(error.message, 'error');
    }
  });

  showGate(
    'Kliknij „Sprawdź ponownie”, aby zweryfikować zalogowane konto i uprawnienia administratora.'
  );
})();
