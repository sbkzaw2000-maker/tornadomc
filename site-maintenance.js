
(function () {
  'use strict';

  const apiBase = String(window.TORNADOCODE_AUTH_API || '').replace(/\/$/, '');
  const overlayId = 'tc-site-maintenance-overlay';
  const refreshIntervalMs = 15000;

  // Tickety i Centrum pomocy pozostają dostępne podczas blokady.
  const pagePath = String(window.location.pathname || '').toLowerCase();
  const isTicketPage = /\/(?:tickets|ticket-staff)\.html$/.test(pagePath);

  const isMaintenanceExempt =
    document.documentElement.dataset.maintenanceExempt === 'true' ||
    isTicketPage;

  if (isMaintenanceExempt || !apiBase) return;

  let lastKnownMaintenance = null;
  const previousInertValues = new Map();
  let previousBodyOverflow = '';

  function setPageInert(enabled) {
    const allowedIds = new Set([
      overlayId,
      'tornadocode-auth-widget',
      'tornadocode-account-modal'
    ]);

    if (enabled) {
      for (const element of document.body.children) {
        if (allowedIds.has(element.id)) continue;

        if (!previousInertValues.has(element)) {
          previousInertValues.set(element, Boolean(element.inert));
        }

        element.inert = true;
      }

      return;
    }

    for (const [element, wasInert] of previousInertValues.entries()) {
      if (element && element.isConnected) {
        element.inert = wasInert;
      }
    }

    previousInertValues.clear();
  }

  function removeOverlay() {
    const existing = document.getElementById(overlayId);

    if (existing) existing.remove();

    setPageInert(false);
    document.documentElement.classList.remove('tc-maintenance-active');
    document.body.style.overflow = previousBodyOverflow;
  }

  function renderOverlay(maintenance) {
    const activeFeatures = Boolean(maintenance.features);
    const activeBugs = Boolean(maintenance.bugs);

    if (!activeFeatures && !activeBugs) {
      removeOverlay();
      return;
    }

    let overlay = document.getElementById(overlayId);

    if (!overlay) {
      const style = document.createElement('style');
      style.id = 'tc-site-maintenance-style';

      style.textContent = `
        #${overlayId} {
          position: fixed;
          inset: 0;
          z-index: 2147482999;
          display: grid;
          place-items: center;
          overflow: auto;
          padding: 24px;
          background:
            radial-gradient(circle at 50% 0%, rgba(35, 101, 139, .28), transparent 48%),
            #06101a;
          color: #edf7ff;
          font: 16px/1.6 Inter, Segoe UI, Arial, sans-serif;
          text-align: center;
        }

        #${overlayId} * {
          box-sizing: border-box;
        }

        #${overlayId} .tc-maintenance-card {
          width: min(620px, 100%);
          padding: clamp(26px, 6vw, 46px);
          border: 1px solid #28516a;
          border-radius: 18px;
          background: linear-gradient(145deg, #102637, #091722);
          box-shadow: 0 28px 90px rgba(0, 0, 0, .48);
        }

        #${overlayId} .tc-maintenance-mark {
          width: 58px;
          height: 58px;
          display: grid;
          place-items: center;
          margin: 0 auto 22px;
          border: 1px solid rgba(84, 213, 255, .35);
          border-radius: 16px;
          background: rgba(84, 213, 255, .1);
          color: #54d5ff;
          font-size: 28px;
        }

        #${overlayId} h1 {
          margin: 0 0 12px;
          color: #edf7ff;
          font-size: clamp(24px, 5vw, 36px);
          line-height: 1.2;
          letter-spacing: -.7px;
        }

        #${overlayId} p {
          margin: 8px 0 0;
          color: #a9bfce;
          font-size: clamp(14px, 2.5vw, 17px);
        }

        #${overlayId} .tc-maintenance-apology {
          margin-top: 20px;
          color: #54d5ff;
          font-weight: 700;
        }

        #${overlayId} .tc-maintenance-help-button {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 9px;
          margin-top: 24px;
          min-height: 46px;
          padding: 11px 20px;
          border: 1px solid rgba(84, 213, 255, .55);
          border-radius: 10px;
          background: linear-gradient(135deg, #54d5ff, #4d7cff);
          color: #06101a;
          font-size: 14px;
          font-weight: 800;
          text-decoration: none;
          box-shadow: 0 10px 28px rgba(34, 145, 210, .2);
          transition: transform .18s ease, filter .18s ease;
        }

        #${overlayId} .tc-maintenance-help-button:hover {
          filter: brightness(1.08);
          transform: translateY(-1px);
        }

        #${overlayId} .tc-maintenance-help-button:focus-visible {
          outline: 3px solid #fff;
          outline-offset: 3px;
        }
      `;

      document.head.appendChild(style);

      overlay = document.createElement('div');
      overlay.id = overlayId;
      overlay.setAttribute('role', 'alertdialog');
      overlay.setAttribute('aria-modal', 'true');
      overlay.setAttribute('aria-live', 'assertive');
      overlay.setAttribute('tabindex', '-1');

      overlay.innerHTML = `
        <section class="tc-maintenance-card">
          <div class="tc-maintenance-mark" aria-hidden="true">⚙</div>

          <h1 id="tc-maintenance-title"></h1>

          <p id="tc-maintenance-details"></p>

          <p class="tc-maintenance-apology">
            Przepraszamy za utrudnienia
          </p>

          <a class="tc-maintenance-help-button" href="./tickets.html">
            <span aria-hidden="true">?</span>
            Centrum pomocy
          </a>
        </section>
      `;

      document.body.appendChild(overlay);

      previousBodyOverflow = document.body.style.overflow;

      document.documentElement.classList.add('tc-maintenance-active');

      setPageInert(true);
    }

    const title = overlay.querySelector('#tc-maintenance-title');
    const details = overlay.querySelector('#tc-maintenance-details');

    if (activeFeatures && activeBugs) {
      title.textContent = 'Aktualnie pracujemy nad nowymi funkcjami';
      details.textContent = 'Jednocześnie naprawiamy błędy. Strona będzie ponownie dostępna po zakończeniu prac.';
    } else if (activeFeatures) {
      title.textContent = 'Aktualnie pracujemy nad nowymi funkcjami';
      details.textContent = 'Wróć ponownie za jakiś czas.';
    } else {
      title.textContent = 'Naprawiamy błędy';
      details.textContent = 'Strona będzie ponownie dostępna po zakończeniu prac.';
    }

    document.body.style.overflow = 'hidden';
    setPageInert(true);
  }

  async function refreshMaintenance() {
    try {
      const response = await fetch(apiBase + '/api/site/status', {
        method: 'GET',
        credentials: 'include',
        cache: 'no-store',
        headers: {
          Accept: 'application/json'
        }
      });

      if (!response.ok) {
        throw new Error('Nie udało się sprawdzić stanu strony.');
      }

      const data = await response.json();

      const maintenance = data && data.maintenance
        ? data.maintenance
        : {
            features: false,
            bugs: false
          };

      lastKnownMaintenance = maintenance;

      if (data.isAdmin) {
        removeOverlay();
        return;
      }

      renderOverlay(maintenance);

    } catch (error) {
      if (lastKnownMaintenance) {
        renderOverlay(lastKnownMaintenance);
      }
    }
  }

  function start() {
    refreshMaintenance();

    window.setInterval(
      refreshMaintenance,
      refreshIntervalMs
    );

    window.addEventListener(
      'focus',
      refreshMaintenance
    );
  }

  if (document.readyState === 'loading') {
    document.addEventListener(
      'DOMContentLoaded',
      start,
      { once: true }
    );
  } else {
    start();
  }
})();
