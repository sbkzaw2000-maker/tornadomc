(function () {
  'use strict';

  const apiBase = String(
    window.TORNADOMC_AUTH_API || 'https://tornadomc.onrender.com'
  ).replace(/\/$/, '');

  if (!apiBase || typeof window.fetch !== 'function') return;

  const params = new URLSearchParams(window.location.search);
  const payload = {
    referrer: document.referrer || '',
    utmSource: params.get('utm_source') || ''
  };

  window.fetch(apiBase + '/api/analytics/visit', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    keepalive: true
  }).catch(function () {
    // Analityka nie może wpływać na działanie ani szybkość strony.
  });
})();
