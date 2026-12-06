(function () {
  'use strict';

  const apiBase = String(window.TORNADOCODE_AUTH_API || '').replace(/\/$/, '');
  const $ = (selector) => document.querySelector(selector);
  const state = { csrfToken: '', selectedTicketId: '', authorized: false };

  function setStatus(message, type) {
    const element = $('#staff-status');
    element.textContent = message || '';
    element.dataset.type = type || 'info';
  }

  async function api(path, options) {
    if (!apiBase) throw new Error('Brakuje adresu API w auth-config.js.');
    const response = await fetch(apiBase + path, {
      credentials: 'include',
      cache: 'no-store',
      ...(options || {}),
      headers: {
        'Content-Type': 'application/json',
        ...((options && options.headers) || {})
      }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Błąd serwera (${response.status}).`);
    if (data.csrfToken) state.csrfToken = data.csrfToken;
    return data;
  }

  function showGate(message) {
    $('#staff-gate').hidden = false;
    $('#staff-app').hidden = true;
    $('#staff-gate-message').textContent = message;
  }

  function formatDate(timestamp) {
    const value = Number(timestamp);
    return Number.isFinite(value) && value > 0 ? new Date(value).toLocaleString('pl-PL') : '—';
  }

  function ticketStatus(ticket) {
    if (ticket.status === 'closed') return 'Zamknięty';
    return ticket.needsAdminReply ? 'Czeka na odpowiedź' : 'Otwarty';
  }

  async function loadTickets() {
    const params = new URLSearchParams();
    params.set('status', $('#ticket-filter').value || 'needs-reply');
    const search = $('#ticket-search').value.trim();
    if (search) params.set('search', search);

    const data = await api(`/api/admin/tickets?${params.toString()}`);
    const tickets = Array.isArray(data.tickets) ? data.tickets : [];
    const list = $('#ticket-list');
    list.replaceChildren();

    if (!tickets.length) {
      const empty = document.createElement('p');
      empty.className = 'empty-detail';
      empty.textContent = 'Brak zgłoszeń w tej kategorii.';
      list.appendChild(empty);
      if (!state.selectedTicketId) {
        $('#ticket-conversation').hidden = true;
        $('#ticket-empty-detail').hidden = false;
      }
      return tickets;
    }

    for (const ticket of tickets) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'ticket-item' + (ticket.id === state.selectedTicketId ? ' selected' : '');
      button.addEventListener('click', () => openTicket(ticket.id));

      const top = document.createElement('div');
      top.className = 'ticket-item-top';
      const subject = document.createElement('strong');
      subject.textContent = `#${ticket.id} · ${ticket.subject}`;
      const badge = document.createElement('span');
      badge.className = 'pill' + (ticket.status === 'closed' ? ' closed' : ticket.needsAdminReply ? ' waiting' : '');
      badge.textContent = ticketStatus(ticket);
      top.append(subject, badge);

      const owner = document.createElement('small');
      owner.textContent = ticket.username || 'Nazwa niedostępna';
      const preview = document.createElement('small');
      const lastMessage = ticket.lastMessage || 'Brak wiadomości';
      preview.textContent = lastMessage.length > 110 ? `${lastMessage.slice(0, 110)}…` : lastMessage;
      const date = document.createElement('small');
      date.textContent = `Aktualizacja: ${formatDate(ticket.updatedAt)}`;
      button.append(top, owner, preview, date);
      list.appendChild(button);
    }
    return tickets;
  }

  async function openTicket(ticketId) {
    try {
      const data = await api(`/api/admin/tickets/${encodeURIComponent(ticketId)}`);
      const ticket = data.ticket;
      state.selectedTicketId = String(ticket.id);
      $('#ticket-conversation').hidden = false;
      $('#ticket-empty-detail').hidden = true;
      $('#ticket-detail-subject').textContent = `#${ticket.id} · ${ticket.subject}`;
      $('#ticket-detail-meta').textContent = `${ticket.username || 'Nazwa niedostępna'} · ${ticket.status === 'closed' ? 'Zamknięty' : ticketStatus(ticket)}`;
      const statusButton = $('#ticket-status-button');
      statusButton.textContent = ticket.status === 'closed' ? 'Otwórz ponownie' : 'Zamknij ticket';
      statusButton.dataset.nextStatus = ticket.status === 'closed' ? 'open' : 'closed';

      const messages = $('#ticket-messages');
      messages.replaceChildren();
      for (const message of data.messages || []) {
        const bubble = document.createElement('div');
        bubble.className = `message ${message.senderType === 'admin' ? 'staff' : 'user'}`;
        const head = document.createElement('div');
        head.className = 'message-head';
        const sender = document.createElement('span');
        sender.textContent = message.senderType === 'admin' ? 'OBSŁUGA TORNADOCODE' : (message.senderName || 'NAZWA UŻYTKOWNIKA');
        const date = document.createElement('span');
        date.textContent = formatDate(message.createdAt);
        const body = document.createElement('div');
        body.textContent = message.message;
        head.append(sender, date);
        bubble.append(head, body);
        messages.appendChild(bubble);
      }
      await loadTickets();
      messages.scrollTop = messages.scrollHeight;
    } catch (error) {
      setStatus(error.message, 'error');
    }
  }

  async function sendReply(event) {
    event.preventDefault();
    if (!state.selectedTicketId) return;
    const field = $('#ticket-reply-message');
    const message = field.value.trim();
    if (message.length < 2) {
      setStatus('Odpowiedź musi mieć co najmniej 2 znaki.', 'error');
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
      await openTicket(state.selectedTicketId);
      setStatus('Odpowiedź została wysłana.', 'success');
    } catch (error) {
      setStatus(error.message, 'error');
    } finally {
      button.disabled = false;
    }
  }

  async function changeStatus() {
    if (!state.selectedTicketId) return;
    const button = $('#ticket-status-button');
    const nextStatus = button.dataset.nextStatus;
    button.disabled = true;
    try {
      await api(`/api/admin/tickets/${encodeURIComponent(state.selectedTicketId)}/status`, {
        method: 'POST',
        headers: { 'X-CSRF-Token': state.csrfToken },
        body: JSON.stringify({ status: nextStatus })
      });
      await openTicket(state.selectedTicketId);
      setStatus(nextStatus === 'closed' ? 'Ticket został zamknięty.' : 'Ticket został ponownie otwarty.', 'success');
    } catch (error) {
      setStatus(error.message, 'error');
    } finally {
      button.disabled = false;
    }
  }

  async function refreshAccess() {
    try {
      const session = await api('/api/auth/session');
      state.csrfToken = session.csrfToken || state.csrfToken;
      if (!session.user) {
        state.authorized = false;
        showGate('Zaloguj się na konto Tornadocode, a następnie kliknij „Sprawdź ponownie”.');
        return;
      }
      const access = await api('/api/ticket-staff/me');
      if (!access.canManageTickets) throw new Error('To konto nie ma dostępu do obsługi ticketów.');
      state.authorized = true;
      $('#staff-gate').hidden = true;
      $('#staff-app').hidden = false;
      setStatus(`Dostęp potwierdzony: ${access.staff && access.staff.role === 'ADMIN_ROLE_ID' ? 'administrator' : 'obsługa ticketów'}.`, 'success');
      await loadTickets();
    } catch (error) {
      state.authorized = false;
      showGate(error.message);
    }
  }

  $('#staff-refresh').addEventListener('click', refreshAccess);
  $('#ticket-filter').addEventListener('change', () => loadTickets().catch(error => setStatus(error.message, 'error')));
  $('#ticket-reload').addEventListener('click', () => loadTickets().catch(error => setStatus(error.message, 'error')));
  $('#ticket-search').addEventListener('keydown', event => {
    if (event.key === 'Enter') loadTickets().catch(error => setStatus(error.message, 'error'));
  });
  $('#ticket-reply-form').addEventListener('submit', sendReply);
  $('#ticket-status-button').addEventListener('click', changeStatus);

  showGate('Sprawdzam konto i role Discord…');
  refreshAccess();
})();
