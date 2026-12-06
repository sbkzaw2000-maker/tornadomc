(function () {
  'use strict';

  const apiBase = String(window.TORNADOCODE_AUTH_API || '').replace(/\/$/, '');
  const $ = (selector) => document.querySelector(selector);
  const state = { csrfToken: '', selectedTicketId: '', loggedIn: false };

  async function api(path, options) {
    if (!apiBase) throw new Error('Brakuje adresu API Tornadocode.');
    const response = await fetch(apiBase + path, {
      credentials: 'include',
      cache: 'no-store',
      ...(options || {}),
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...((options && options.headers) || {})
      }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Błąd serwera (${response.status}).`);
    if (data.csrfToken) state.csrfToken = data.csrfToken;
    return data;
  }

  function showStatus(selector, message, type) {
    const target = $(selector);
    target.textContent = message || '';
    target.dataset.type = type || 'info';
  }

  function formatDate(timestamp) {
    const value = Number(timestamp);
    return Number.isFinite(value) && value > 0
      ? new Date(value).toLocaleString('pl-PL')
      : '—';
  }

  async function checkSession() {
    try {
      const data = await api('/api/auth/session');
      state.loggedIn = Boolean(data.user);
      $('#ticket-auth-required').hidden = state.loggedIn;
      $('#ticket-app').hidden = !state.loggedIn;
      if (state.loggedIn) await loadTickets();
    } catch (error) {
      showStatus('#ticket-create-status', error.message, 'error');
    }
  }

  async function loadTickets() {
    const data = await api('/api/tickets');
    const list = $('#my-ticket-list');
    list.replaceChildren();
    const tickets = Array.isArray(data.tickets) ? data.tickets : [];

    if (!tickets.length) {
      const empty = document.createElement('p');
      empty.className = 'empty';
      empty.textContent = 'Nie masz jeszcze żadnych ticketów. Utwórz pierwsze zgłoszenie.';
      list.appendChild(empty);
      $('#my-ticket-conversation').hidden = true;
      state.selectedTicketId = '';
      return;
    }

    for (const ticket of tickets) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'ticket-item' + (ticket.id === state.selectedTicketId ? ' active' : '');
      button.addEventListener('click', () => openTicket(ticket.id));
      const top = document.createElement('div');
      top.className = 'ticket-item-top';
      const subject = document.createElement('strong');
      subject.textContent = `#${ticket.id} · ${ticket.subject}`;
      const pill = document.createElement('span');
      pill.className = 'pill' + (ticket.status === 'closed' ? ' closed' : '');
      pill.textContent = ticket.status === 'closed' ? 'Zamknięty' : ticket.needsAdminReply ? 'Oczekuje na obsługę' : 'Odpowiedź obsługi';
      top.append(subject, pill);
      const preview = document.createElement('small');
      preview.textContent = ticket.lastMessage || 'Brak wiadomości';
      const date = document.createElement('small');
      date.textContent = `Ostatnia aktualizacja: ${formatDate(ticket.updatedAt)}`;
      button.append(top, preview, date);
      list.appendChild(button);
    }
  }

  async function openTicket(ticketId) {
    try {
      const data = await api(`/api/tickets/${encodeURIComponent(ticketId)}`);
      const ticket = data.ticket;
      state.selectedTicketId = ticket.id;
      await loadTickets();
      $('#my-ticket-conversation').hidden = false;
      $('#my-ticket-title').textContent = `#${ticket.id} · ${ticket.subject}`;
      $('#my-ticket-meta').textContent = ticket.status === 'closed' ? 'Ticket zamknięty' : ticket.needsAdminReply ? 'Oczekuje na odpowiedź obsługi' : 'Odpowiedź od obsługi';
      $('#my-ticket-close').hidden = ticket.status === 'closed';

      const messages = $('#my-ticket-messages');
      messages.replaceChildren();
      for (const item of data.messages || []) {
        const bubble = document.createElement('div');
        bubble.className = `message ${item.senderType === 'admin' ? 'admin' : 'user'}`;
        const meta = document.createElement('div');
        meta.className = 'message-meta';
        const sender = document.createElement('span');
        sender.textContent = item.senderType === 'admin' ? 'OBSŁUGA TORNADOCODE' : 'TY';
        const date = document.createElement('span');
        date.textContent = formatDate(item.createdAt);
        const body = document.createElement('div');
        body.textContent = item.message;
        meta.append(sender, date);
        bubble.append(meta, body);
        messages.appendChild(bubble);
      }
      messages.scrollTop = messages.scrollHeight;
    } catch (error) {
      showStatus('#ticket-create-status', error.message, 'error');
    }
  }

  async function createTicket(event) {
    event.preventDefault();
    const subject = $('#ticket-subject').value.trim();
    const message = $('#ticket-first-message').value.trim();
    const button = $('#ticket-create-submit');
    button.disabled = true;
    try {
      const result = await api('/api/tickets', {
        method: 'POST',
        headers: { 'X-CSRF-Token': state.csrfToken },
        body: JSON.stringify({ subject, message })
      });
      $('#ticket-create-form').reset();
      showStatus('#ticket-create-status', 'Ticket został utworzony. Obsługa otrzymała Twoje zgłoszenie.', 'success');
      await loadTickets();
      await openTicket(result.ticketId);
    } catch (error) {
      showStatus('#ticket-create-status', error.message, 'error');
    } finally {
      button.disabled = false;
    }
  }

  async function replyTicket(event) {
    event.preventDefault();
    if (!state.selectedTicketId) return;
    const field = $('#my-ticket-reply');
    const message = field.value.trim();
    const button = $('#my-ticket-reply-submit');
    if (message.length < 2) return;
    button.disabled = true;
    try {
      await api(`/api/tickets/${encodeURIComponent(state.selectedTicketId)}/messages`, {
        method: 'POST',
        headers: { 'X-CSRF-Token': state.csrfToken },
        body: JSON.stringify({ message })
      });
      field.value = '';
      await loadTickets();
      await openTicket(state.selectedTicketId);
    } catch (error) {
      showStatus('#ticket-create-status', error.message, 'error');
    } finally {
      button.disabled = false;
    }
  }

  async function closeTicket() {
    if (!state.selectedTicketId || !window.confirm('Czy na pewno chcesz zamknąć ten ticket?')) return;
    try {
      await api(`/api/tickets/${encodeURIComponent(state.selectedTicketId)}/close`, {
        method: 'POST',
        headers: { 'X-CSRF-Token': state.csrfToken },
        body: JSON.stringify({})
      });
      await loadTickets();
      await openTicket(state.selectedTicketId);
      showStatus('#ticket-create-status', 'Ticket został zamknięty.', 'success');
    } catch (error) {
      showStatus('#ticket-create-status', error.message, 'error');
    }
  }

  $('#ticket-check-session').addEventListener('click', checkSession);
  $('#ticket-create-form').addEventListener('submit', createTicket);
  $('#ticket-refresh').addEventListener('click', () => loadTickets().catch(error => showStatus('#ticket-create-status', error.message, 'error')));
  $('#my-ticket-reply-form').addEventListener('submit', replyTicket);
  $('#my-ticket-close').addEventListener('click', closeTicket);
  checkSession();
})();
