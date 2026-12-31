(function () {
  'use strict';

  const apiBase = String(window.TORNADOMC_AUTH_API || '').replace(/\/$/, '');
  const $ = (selector) => document.querySelector(selector);
  const state = { csrfToken: '', selectedTicketId: '', loggedIn: false, renderedMessagesTicketId: '', renderedMessageIds: new Set(), openTicketLoading: false };

  async function api(path, options) {
    if (!apiBase) throw new Error('Brakuje adresu API TornadoMC.');
    const response = await fetch(apiBase + path, {
      credentials: 'include',
      cache: 'no-store',
      ...(options || {}),
      headers: {
        Accept: 'application/json',
        ...(!(options && options.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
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

  const objectUrls = new Set();
  function clearAttachmentUrls() {
    for (const url of objectUrls) URL.revokeObjectURL(url);
    objectUrls.clear();
  }
  function validateFiles(input) {
    const files = Array.from(input.files || []);
    const allowed = /\.(png|jpe?g|webp|pdf|txt|zip)$/i;
    if (files.length > 5) throw new Error('Możesz dodać maksymalnie 5 plików do jednej wiadomości.');
    for (const file of files) {
      if (file.size > 5 * 1024 * 1024) throw new Error('Każdy plik może mieć maksymalnie 5 MB.');
      if (!allowed.test(file.name)) throw new Error('Dozwolone formaty: PNG, JPG, WEBP, PDF, TXT i ZIP.');
    }
    return files;
  }
  async function renderAttachments(parent, attachments, ticketId, endpointPrefix) {
    if (!Array.isArray(attachments) || !attachments.length) return;
    const wrap = document.createElement('div');
    wrap.className = 'attachments';
    parent.appendChild(wrap);
    for (const item of attachments) {
      if (item.deleted) {
        const expired = document.createElement('span');
        expired.className = 'attachment-expired';
        expired.textContent = item.isImage ? 'Obraz usunięty automatycznie po 3 dniach od odpowiedzi obsługi.' : 'Załącznik niedostępny.';
        wrap.appendChild(expired);
        continue;
      }
      const endpoint = endpointPrefix + encodeURIComponent(ticketId) + '/attachments/' + encodeURIComponent(item.id);
      if (item.isImage) {
        const placeholder = document.createElement('span');
        placeholder.className = 'attachment-file';
        placeholder.textContent = 'Wczytywanie obrazu: ' + item.filename;
        wrap.appendChild(placeholder);
        try {
          const response = await fetch(apiBase + endpoint, { credentials: 'include', cache: 'no-store' });
          if (!response.ok) {
            const err = await response.json().catch(() => ({}));
            throw new Error(err.error || 'Nie udało się pobrać obrazu.');
          }
          const objectUrl = URL.createObjectURL(await response.blob());
          objectUrls.add(objectUrl);
          const previewLink = document.createElement('a');
          previewLink.href = objectUrl; previewLink.target = '_blank'; previewLink.rel = 'noopener noreferrer'; previewLink.title = item.filename;
          const image = document.createElement('img');
          image.className = 'attachment-image'; image.alt = item.filename; image.src = objectUrl;
          previewLink.appendChild(image);
          placeholder.replaceWith(previewLink);
        } catch (error) {
          placeholder.textContent = 'Nie udało się wczytać obrazu: ' + item.filename;
          placeholder.title = error.message;
        }
      } else {
        const link = document.createElement('a');
        link.className = 'attachment-file';
        link.href = '#';
        link.textContent = '📎 ' + item.filename + ' · ' + Math.max(1, Math.round(item.size / 1024)) + ' KB';
        link.addEventListener('click', async event => {
          event.preventDefault();
          try {
            const response = await fetch(apiBase + endpoint, { credentials: 'include', cache: 'no-store' });
            if (!response.ok) {
              const err = await response.json().catch(() => ({}));
              throw new Error(err.error || 'Nie udało się pobrać pliku.');
            }
            const objectUrl = URL.createObjectURL(await response.blob());
            objectUrls.add(objectUrl);
            const download = document.createElement('a');
            download.href = objectUrl; download.download = item.filename; download.style.display = 'none';
            document.body.appendChild(download); download.click(); download.remove();
          } catch (error) { window.alert(error.message); }
        });
        wrap.appendChild(link);
      }
    }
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
    // Nie uruchamiaj równoległych odświeżeń, które mogłyby dublować wiadomości.
    if (state.openTicketLoading) return;
    state.openTicketLoading = true;
    try {
      const data = await api(`/api/tickets/${encodeURIComponent(ticketId)}`);
      const ticket = data.ticket;
      const ticketKey = String(ticket.id);
      const switchingTicket = state.renderedMessagesTicketId !== ticketKey;
      state.selectedTicketId = ticketKey;
      $('#my-ticket-conversation').hidden = false;
      $('#my-ticket-title').textContent = `#${ticket.id} · ${ticket.subject}`;
      $('#my-ticket-meta').textContent = ticket.status === 'closed' ? 'Ticket zamknięty' : ticket.needsAdminReply ? 'Oczekuje na odpowiedź obsługi' : 'Odpowiedź od obsługi';
      $('#my-ticket-close').hidden = ticket.status === 'closed';

      // Sprawdzaj dostęp Discord tylko przy zmianie wybranego ticketa.
      if (switchingTicket) {
        $('#my-ticket-discord').hidden = true;
        $('#my-ticket-discord').textContent = '💬 Zobacz w Discord';
        try {
          const discordAccess = await api('/api/tickets/' + encodeURIComponent(ticket.id) + '/discord');
          $('#my-ticket-discord').hidden = !discordAccess.available;
          if (discordAccess.reason) $('#my-ticket-discord').title = discordAccess.reason;
        } catch (_) { $('#my-ticket-discord').hidden = true; }
      }

      const messages = $('#my-ticket-messages');
      if (switchingTicket) {
        clearAttachmentUrls();
        messages.replaceChildren();
        state.renderedMessagesTicketId = ticketKey;
        state.renderedMessageIds.clear();
      }
      const wasAtBottom = messages.scrollHeight - messages.clientHeight - messages.scrollTop < 80;
      let addedMessages = 0;
      for (const item of data.messages || []) {
        const messageKey = String(item.id);
        if (state.renderedMessageIds.has(messageKey)) continue;

        const bubble = document.createElement('div');
        bubble.className = `message ${item.senderType === 'admin' ? 'admin' : 'user'}`;
        const meta = document.createElement('div');
        meta.className = 'message-meta';
        const sender = document.createElement('span');
        sender.textContent = item.senderType === 'admin' ? 'OBSŁUGA TORNADOMC' : 'TY';
        const date = document.createElement('span');
        date.textContent = formatDate(item.createdAt);
        const body = document.createElement('div');
        body.textContent = item.message;
        meta.append(sender, date);
        bubble.append(meta, body);
        messages.appendChild(bubble);

        // Zapisz ID przed pobieraniem plików, by kolejne odświeżenie nie dodało duplikatu.
        state.renderedMessageIds.add(messageKey);
        addedMessages += 1;
        await renderAttachments(bubble, item.attachments, ticket.id, '/api/tickets/');
      }

      if (switchingTicket || addedMessages > 0) await loadTickets();
      if ((switchingTicket || addedMessages > 0) && wasAtBottom) {
        messages.scrollTop = messages.scrollHeight;
      }
    } catch (error) {
      showStatus('#ticket-create-status', error.message, 'error');
    } finally {
      state.openTicketLoading = false;
    }
  }

  async function createTicket(event) {
    event.preventDefault();
    const subject = $('#ticket-subject').value.trim();
    const message = $('#ticket-first-message').value.trim();
    const filesInput = $('#ticket-create-files');
    const button = $('#ticket-create-submit');
    button.disabled = true;
    try {
      const files = validateFiles(filesInput);
      const payload = new FormData();
      payload.append('subject', subject);
      payload.append('message', message);
      for (const file of files) payload.append('attachments', file);
      const result = await api('/api/tickets', {
        method: 'POST',
        headers: { 'X-CSRF-Token': state.csrfToken },
        body: payload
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
    const filesInput = $('#my-ticket-reply-files');
    const button = $('#my-ticket-reply-submit');
    if (message.length < 2 && !filesInput.files.length) return;
    button.disabled = true;
    try {
      const files = validateFiles(filesInput);
      const payload = new FormData();
      payload.append('message', message);
      for (const file of files) payload.append('attachments', file);
      await api(`/api/tickets/${encodeURIComponent(state.selectedTicketId)}/messages`, {
        method: 'POST',
        headers: { 'X-CSRF-Token': state.csrfToken },
        body: payload
      });
      field.value = '';
      filesInput.value = '';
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

  $('#my-ticket-discord').addEventListener('click', async () => {
    if (!state.selectedTicketId) return;
    const button = $('#my-ticket-discord');
    button.disabled = true;
    try {
      const result = await api('/api/tickets/' + encodeURIComponent(state.selectedTicketId) + '/discord', {
        method: 'POST',
        headers: { 'X-CSRF-Token': state.csrfToken },
        body: JSON.stringify({})
      });
      window.location.href = result.url;
    } catch (error) {
      window.alert(error.message);
    } finally {
      button.disabled = false;
    }
  });

  setInterval(() => {
    if (state.loggedIn && state.selectedTicketId && !document.hidden && !state.openTicketLoading) {
      openTicket(state.selectedTicketId);
    }
  }, 7000);

  $('#ticket-check-session').addEventListener('click', checkSession);
  $('#ticket-create-form').addEventListener('submit', createTicket);
  $('#ticket-refresh').addEventListener('click', () => loadTickets().catch(error => showStatus('#ticket-create-status', error.message, 'error')));
  $('#my-ticket-reply-form').addEventListener('submit', replyTicket);
  $('#my-ticket-close').addEventListener('click', closeTicket);
  checkSession();
})();
