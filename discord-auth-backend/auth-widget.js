/*
 * TornadoMC - widget konta Discord + łączenie konta Minecraft.
 * Plik statyczny (bez pobierania kodu z GitHuba w przeglądarce).
 */
(function () {
  'use strict';
  window.TORNADOMC_AUTH_API = String(window.TORNADOMC_AUTH_API || 'https://tornadomc.onrender.com').replace(/\/$/, '');
  if (window.__TORNADOMC_FULL_WIDGET_LOADER__) return;
  window.__TORNADOMC_FULL_WIDGET_LOADER__ = true;
})();
(function () {
  'use strict';

  if (document.getElementById('tornadomc-auth-widget')) return;

  const apiBase = String(window.TORNADOMC_AUTH_API || '').replace(/\/$/, '');

  const widget = document.createElement('aside');
  widget.id = 'tornadomc-auth-widget';
  widget.setAttribute('aria-live', 'polite');

  widget.innerHTML = `
    <style>
      #tornadomc-auth-widget {
        position: fixed;
        z-index: 2147483000;
        top: 12px;
        right: 12px;
        font: 14px/1.45 Arial, sans-serif;
        color: #edf7ff;
      }
      #tornadomc-auth-widget * { box-sizing: border-box; }
      #tornadomc-auth-widget .tc-card {
        max-width: min(360px, calc(100vw - 24px));
        padding: 12px 14px;
        border: 1px solid #315164;
        border-radius: 10px;
        background: #0b1925;
        box-shadow: 0 12px 40px #0008;
      }
      #tornadomc-auth-widget .tc-row {
        display: flex;
        align-items: center;
        justify-content: flex-end;
        gap: 8px;
        flex-wrap: wrap;
      }
      #tornadomc-auth-widget .tc-button {
        border: 1px solid #54d5ff;
        border-radius: 6px;
        padding: 7px 10px;
        background: #102b3c;
        color: #fff;
        font: inherit;
        cursor: pointer;
      }
      #tornadomc-auth-widget .tc-button:hover,
      #tornadomc-auth-widget .tc-button:focus-visible { background: #16425b; }
      #tornadomc-auth-widget .tc-button:disabled { cursor: wait; opacity: .65; }
      #tornadomc-auth-widget .tc-muted {
        color: #b4c6d2;
        font-size: 12px;
        margin: 6px 0 0;
      }
      #tornadomc-account-modal {
        position: fixed; inset: 0; z-index: 2147483100;
        display: grid; place-items: center; padding: 18px;
        background: rgba(2, 8, 14, .78);
        font: 14px/1.5 Arial, sans-serif; color: #edf7ff;
      }
      #tornadomc-account-modal[hidden] { display: none !important; }
      #tornadomc-account-modal .tc-account-card {
        width: min(440px, 100%); padding: 22px;
        border: 1px solid #315164; border-radius: 14px;
        background: #0b1925; box-shadow: 0 24px 80px #000b;
      }
      #tornadomc-account-modal .tc-account-head {
        display: flex; align-items: center; justify-content: space-between;
        gap: 14px; margin-bottom: 16px;
      }
      #tornadomc-account-modal h2 { margin: 0; font-size: 21px; }
      #tornadomc-account-modal .tc-account-close {
        width: 34px; height: 34px; padding: 0;
        border: 1px solid #496171; border-radius: 7px;
        background: #102b3c; color: #fff; font-size: 20px; cursor: pointer;
      }
      #tornadomc-account-modal .tc-account-grid { display: grid; gap: 10px; margin: 0; }
      #tornadomc-account-modal .tc-account-row {
        display: grid; grid-template-columns: minmax(110px, .8fr) minmax(0, 1.2fr);
        gap: 12px; padding: 10px 0; border-bottom: 1px solid #1d3545;
      }
      #tornadomc-account-modal dt { color: #99afc0; }
      #tornadomc-account-modal dd {
        margin: 0; overflow-wrap: anywhere; text-align: right; color: #edf7ff;
      }
      #tornadomc-account-modal .tc-account-actions {
        display: flex; justify-content: flex-end; gap: 8px;
        flex-wrap: wrap; margin-top: 18px;
      }
      #tornadomc-account-modal .tc-logout { border-color: #a64b58; background: #3a1820; }
      #tornadomc-account-modal .tc-account-foot { margin: 14px 0 0; color: #99afc0; font-size: 12px; }
      #tornadomc-auth-widget .tc-form { display: grid; gap: 8px; margin-top: 10px; }
      #tornadomc-auth-widget label { display: grid; gap: 4px; font-size: 12px; color: #c5d6e0; }
      #tornadomc-auth-widget input {
        width: 100%; padding: 8px; border: 1px solid #456274;
        border-radius: 5px; background: #07131c; color: #fff; font: inherit;
      }
      #tornadomc-auth-widget [hidden] { display: none !important; }

      /* Nowy, responsywny ekran logowania i rejestracji */
      #tornadomc-auth-widget .tc-card {
        max-width: min(390px, calc(100vw - 24px));
        padding: 11px 13px;
        border: 1px solid rgba(84, 213, 255, .24);
        border-radius: 13px;
        background: rgba(7, 19, 29, .94);
        backdrop-filter: blur(16px);
        box-shadow: 0 16px 48px rgba(0, 0, 0, .35);
      }
      #tornadomc-auth-widget .tc-button {
        border-radius: 8px;
        padding: 8px 12px;
        font-weight: 700;
        transition: transform .18s ease, border-color .18s ease, background .18s ease;
      }
      #tornadomc-auth-widget .tc-button:hover { transform: translateY(-1px); }
      #tornadomc-auth-widget .tc-muted { color: #9fb5c5; }
      #tornadomc-account-modal.tc-auth-modal {
        z-index: 2147483100;
        padding: 18px;
        background:
          radial-gradient(circle at 18% 18%, rgba(35, 155, 210, .2), transparent 34%),
          radial-gradient(circle at 82% 82%, rgba(77, 124, 255, .16), transparent 34%),
          rgba(2, 8, 14, .86);
        backdrop-filter: blur(12px);
      }
      #tornadomc-account-modal .tc-auth-card {
        display: grid;
        grid-template-columns: minmax(250px, .88fr) minmax(340px, 1.12fr);
        width: min(900px, 100%);
        max-height: min(740px, calc(100dvh - 36px));
        padding: 0;
        overflow: auto;
        border: 1px solid rgba(112, 190, 226, .28);
        border-radius: 22px;
        background: #0a1722;
        box-shadow: 0 35px 110px rgba(0, 0, 0, .62);
      }
      #tornadomc-account-modal .tc-auth-brand {
        position: relative;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        min-height: 570px;
        overflow: hidden;
        padding: 34px;
        isolation: isolate;
        background: linear-gradient(145deg, #123f59 0%, #102b46 48%, #121d3b 100%);
      }
      #tornadomc-account-modal .tc-auth-brand::before,
      #tornadomc-account-modal .tc-auth-brand::after {
        position: absolute;
        z-index: -1;
        content: "";
        border: 1px solid rgba(154, 225, 255, .18);
        border-radius: 50%;
      }
      #tornadomc-account-modal .tc-auth-brand::before {
        width: 430px; height: 430px; right: -210px; top: 80px;
        box-shadow: 0 0 0 34px rgba(84, 213, 255, .035), 0 0 0 76px rgba(84, 213, 255, .025);
      }
      #tornadomc-account-modal .tc-auth-brand::after {
        width: 270px; height: 270px; left: -180px; bottom: -90px;
        background: rgba(84, 213, 255, .055);
      }
      #tornadomc-account-modal .tc-auth-brand-logo {
        color: #f2fbff;
        font-size: 23px;
        font-weight: 900;
        letter-spacing: -.8px;
        text-decoration: none;
      }
      #tornadomc-account-modal .tc-auth-brand-logo span { color: #65ddff; }
      #tornadomc-account-modal .tc-auth-brand-copy { margin: auto 0; }
      #tornadomc-account-modal .tc-auth-kicker {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        padding: 7px 10px;
        border: 1px solid rgba(150, 224, 255, .24);
        border-radius: 999px;
        background: rgba(5, 24, 41, .32);
        color: #a9eaff;
        font-size: 10px;
        font-weight: 800;
        letter-spacing: 1.8px;
        text-transform: uppercase;
      }
      #tornadomc-account-modal .tc-auth-kicker::before {
        width: 7px; height: 7px; border-radius: 50%; background: #66e4b0; content: "";
        box-shadow: 0 0 12px rgba(102, 228, 176, .8);
      }
      #tornadomc-account-modal .tc-auth-brand h2 {
        max-width: 360px;
        margin: 22px 0 14px;
        color: #f2fbff;
        font-size: clamp(32px, 4vw, 43px);
        line-height: 1.05;
        letter-spacing: -1.8px;
      }
      #tornadomc-account-modal .tc-auth-brand h2 span { color: #68dcff; }
      #tornadomc-account-modal .tc-auth-brand-desc {
        max-width: 340px;
        margin: 0;
        color: #c3d9e7;
        font-size: 14px;
        line-height: 1.8;
      }
      #tornadomc-account-modal .tc-auth-brand-foot {
        color: rgba(220, 241, 252, .65);
        font-size: 11px;
        letter-spacing: .3px;
      }
      #tornadomc-account-modal .tc-auth-main {
        position: relative;
        display: flex;
        flex-direction: column;
        justify-content: center;
        min-width: 0;
        padding: clamp(24px, 5vw, 48px);
      }
      #tornadomc-account-modal .tc-auth-top {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        margin-bottom: 32px;
      }
      #tornadomc-account-modal .tc-auth-overline {
        color: #6bcff1;
        font-size: 10px;
        font-weight: 800;
        letter-spacing: 2px;
        text-transform: uppercase;
      }
      #tornadomc-account-modal .tc-auth-close {
        display: grid;
        width: 36px;
        height: 36px;
        place-items: center;
        border: 1px solid #284353;
        border-radius: 10px;
        background: #102331;
        color: #c8dce8;
        font-size: 22px;
        cursor: pointer;
      }
      #tornadomc-account-modal .tc-auth-close:hover { border-color: #65d8ff; color: white; }
      #tornadomc-account-modal .tc-auth-heading h2 {
        margin: 0 0 8px;
        color: #f0f8fc;
        font-size: 29px;
        letter-spacing: -.9px;
      }
      #tornadomc-account-modal .tc-auth-heading p {
        margin: 0;
        color: #95aebf;
        font-size: 13px;
      }
      #tornadomc-account-modal .tc-auth-tabs {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 5px;
        margin: 25px 0 22px;
        padding: 5px;
        border: 1px solid #1e3a4b;
        border-radius: 11px;
        background: #07131d;
      }
      #tornadomc-account-modal .tc-auth-tab {
        min-height: 39px;
        border: 0;
        border-radius: 7px;
        background: transparent;
        color: #8fa9ba;
        font: inherit;
        font-size: 13px;
        font-weight: 700;
        cursor: pointer;
      }
      #tornadomc-account-modal .tc-auth-tab[aria-selected="true"] {
        background: linear-gradient(110deg, #183d53, #18324c);
        color: #eaf9ff;
        box-shadow: inset 0 0 0 1px rgba(92, 207, 246, .22);
      }
      #tornadomc-account-modal .tc-auth-form { display: grid; gap: 15px; margin: 0; }
      #tornadomc-account-modal .tc-auth-field { display: grid; gap: 7px; min-width: 0; }
      #tornadomc-account-modal .tc-auth-field label {
        color: #d3e2eb;
        font-size: 12px;
        font-weight: 700;
      }
      #tornadomc-account-modal .tc-auth-input-wrap { position: relative; }
      #tornadomc-account-modal .tc-auth-input {
        width: 100%;
        min-height: 46px;
        padding: 11px 13px;
        border: 1px solid #2b4a5c;
        border-radius: 9px;
        outline: none;
        background: #07131d;
        color: #f1f8fc;
        font: 14px/1.4 Arial, sans-serif;
        transition: border-color .18s ease, box-shadow .18s ease, background .18s ease;
      }
      #tornadomc-account-modal .tc-auth-input::placeholder { color: #627c8d; }
      #tornadomc-account-modal .tc-auth-input:focus {
        border-color: #55ccef;
        background: #091a27;
        box-shadow: 0 0 0 3px rgba(84, 213, 255, .12);
      }
      #tornadomc-account-modal .tc-auth-input.has-toggle { padding-right: 68px; }
      #tornadomc-account-modal .tc-auth-show-password {
        position: absolute;
        top: 50%;
        right: 9px;
        transform: translateY(-50%);
        padding: 5px 7px;
        border: 0;
        border-radius: 5px;
        background: transparent;
        color: #71cde9;
        font-size: 11px;
        font-weight: 700;
        cursor: pointer;
      }
      #tornadomc-account-modal .tc-auth-hint {
        margin: -7px 0 0;
        color: #7f9aaa;
        font-size: 11px;
        line-height: 1.5;
      }
      #tornadomc-account-modal .tc-auth-remember {
        display: flex;
        align-items: center;
        gap: 9px;
        color: #b7cbd7;
        font-size: 12px;
        cursor: pointer;
      }
      #tornadomc-account-modal .tc-auth-remember input {
        width: 16px;
        height: 16px;
        accent-color: #59cbed;
      }
      #tornadomc-account-modal .tc-auth-minecraft {
        min-height: 42px;
        padding: 10px 12px;
        border: 1px solid #31566b;
        border-radius: 9px;
        background: #102434;
        color: #bdefff;
        font: inherit;
        font-size: 12px;
        font-weight: 700;
        cursor: pointer;
      }
      #tornadomc-account-modal .tc-auth-minecraft:hover { background: #17364b; }
      #tornadomc-account-modal .tc-auth-submit {
        display: flex;
        min-height: 48px;
        align-items: center;
        justify-content: center;
        gap: 10px;
        margin-top: 3px;
        border: 0;
        border-radius: 9px;
        background: linear-gradient(110deg, #55d5f5, #668cff);
        color: #06121b;
        font: inherit;
        font-size: 14px;
        font-weight: 900;
        cursor: pointer;
        box-shadow: 0 12px 28px rgba(47, 150, 213, .19);
        transition: transform .18s ease, filter .18s ease;
      }
      #tornadomc-account-modal .tc-auth-submit:hover { transform: translateY(-1px); filter: brightness(1.06); }
      #tornadomc-account-modal .tc-auth-submit:disabled { opacity: .65; cursor: wait; transform: none; }
      #tornadomc-account-modal .tc-auth-divider {
        display: flex; align-items: center; gap: 12px;
        color: #7893a4; font-size: 11px; font-weight: 800;
      }
      #tornadomc-account-modal .tc-auth-divider::before,
      #tornadomc-account-modal .tc-auth-divider::after {
        content: ''; height: 1px; flex: 1; background: rgba(105, 155, 181, .2);
      }
      #tornadomc-account-modal .tc-auth-discord {
        display: flex; min-height: 46px; align-items: center; justify-content: center; gap: 10px;
        border: 1px solid rgba(133, 153, 255, .48); border-radius: 9px;
        background: linear-gradient(110deg, #303f88, #4655ad); color: #fff;
        font: inherit; font-size: 13px; font-weight: 900; cursor: pointer;
        transition: transform .18s ease, filter .18s ease;
      }
      #tornadomc-account-modal .tc-auth-discord:hover { transform: translateY(-1px); filter: brightness(1.08); }
      #tornadomc-account-modal .tc-auth-discord:disabled { opacity: .65; cursor: wait; transform: none; }
      #tornadomc-account-modal .tc-auth-discord-mark { font-size: 17px; line-height: 1; }
      #tornadomc-account-modal .tc-auth-discord-hint { margin: -8px 0 0; text-align: center; }
      #tornadomc-account-modal .tc-auth-feedback {
        min-height: 18px;
        margin: -4px 0 0;
        color: #9bb1c0;
        font-size: 12px;
      }
      #tornadomc-account-modal .tc-auth-feedback[data-type="error"] { color: #ff9a9a; }
      #tornadomc-account-modal .tc-auth-feedback[data-type="success"] { color: #79e0ad; }
      #tornadomc-account-modal .tc-auth-legal {
        margin: 19px 0 0;
        color: #708b9b;
        font-size: 10px;
        line-height: 1.6;
        text-align: center;
      }
      @media (max-width: 680px) {
        #tornadomc-account-modal.tc-auth-modal { padding: 10px; }
        #tornadomc-account-modal .tc-auth-card {
          display: block;
          width: min(480px, 100%);
          max-height: calc(100dvh - 20px);
          border-radius: 17px;
        }
        #tornadomc-account-modal .tc-auth-brand {
          min-height: 0;
          padding: 19px 22px;
        }
        #tornadomc-account-modal .tc-auth-brand-copy { margin: 24px 0 8px; }
        #tornadomc-account-modal .tc-auth-brand h2 { margin: 12px 0 7px; font-size: 27px; }
        #tornadomc-account-modal .tc-auth-brand-desc { font-size: 12px; line-height: 1.55; }
        #tornadomc-account-modal .tc-auth-brand-foot { display: none; }
        #tornadomc-account-modal .tc-auth-top { margin-bottom: 18px; }
        #tornadomc-account-modal .tc-auth-main { padding: 22px; }
        #tornadomc-account-modal .tc-auth-heading h2 { font-size: 25px; }
        #tornadomc-account-modal .tc-auth-tabs { margin: 18px 0; }
      }
      /* Ulepszone menu konta */
      #tornadomc-auth-widget .tc-card {
        max-width: min(430px, calc(100vw - 28px));
        padding: 0;
        border: 0;
        border-radius: 0;
        background: transparent;
        box-shadow: none;
        backdrop-filter: none;
      }
      #tornadomc-auth-widget .tc-row {
        display: flex;
        align-items: center;
        justify-content: flex-end;
        gap: 8px;
      }
      #tornadomc-auth-widget .tc-profile-trigger {
        display: flex;
        max-width: min(380px, calc(100vw - 28px));
        align-items: center;
        gap: 11px;
        padding: 8px 13px 8px 8px;
        border: 1px solid rgba(105, 204, 239, .32);
        border-radius: 15px;
        background: linear-gradient(145deg, rgba(13, 34, 49, .97), rgba(7, 18, 29, .97));
        color: #edf7ff;
        box-shadow: 0 12px 38px rgba(0, 0, 0, .34), inset 0 1px 0 rgba(255,255,255,.035);
        font: inherit;
        text-align: left;
        cursor: pointer;
        transition: border-color .18s ease, transform .18s ease, box-shadow .18s ease;
      }
      #tornadomc-auth-widget .tc-profile-trigger:hover,
      #tornadomc-auth-widget .tc-profile-trigger:focus-visible {
        border-color: rgba(96, 215, 255, .78);
        box-shadow: 0 15px 44px rgba(0, 0, 0, .42), 0 0 0 3px rgba(84, 213, 255, .08);
        transform: translateY(-1px);
        outline: none;
      }
      #tornadomc-auth-widget .tc-profile-avatar {
        display: grid;
        width: 42px;
        height: 42px;
        flex: 0 0 42px;
        place-items: center;
        border: 1px solid rgba(140, 231, 255, .45);
        border-radius: 12px;
        background: linear-gradient(135deg, #1d779a, #465bd1);
        color: #fff;
        font-size: 16px;
        font-weight: 900;
        text-transform: uppercase;
        box-shadow: inset 0 1px 0 rgba(255,255,255,.18);
      }
      #tornadomc-auth-widget .tc-profile-meta {
        display: grid;
        min-width: 0;
        gap: 2px;
        flex: 1;
      }
      #tornadomc-auth-widget .tc-profile-name {
        overflow: hidden;
        color: #f0f8fc;
        font-size: 12px;
        font-weight: 800;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      #tornadomc-auth-widget .tc-profile-chevron {
        color: #72dafa;
        font-size: 17px;
        transition: transform .18s ease;
      }
      #tornadomc-auth-widget .tc-profile-trigger:hover .tc-profile-chevron { transform: translateX(2px); }
      #tornadomc-auth-widget .tc-button {
        border-radius: 10px;
        padding: 10px 14px;
        font-weight: 800;
      }
      #tornadomc-account-modal.tc-account-pro {
        z-index: 2147483100;
        box-sizing: border-box;
        width: 100vw;
        max-width: 100vw;
        grid-template-columns: minmax(0, 1fr);
        overflow-x: hidden;
        overflow-y: auto;
        padding: 22px;
        background:
          radial-gradient(circle at 15% 12%, rgba(39, 163, 213, .19), transparent 34%),
          radial-gradient(circle at 88% 88%, rgba(77, 104, 221, .17), transparent 36%),
          rgba(2, 8, 14, .84);
        backdrop-filter: blur(13px);
      }
      #tornadomc-account-modal .tc-account-pro-card {
        box-sizing: border-box;
        width: min(690px, 100%);
        min-width: 0;
        max-width: 100%;
        max-height: min(850px, calc(100dvh - 44px));
        overflow-x: hidden;
        overflow-y: auto;
        padding: clamp(20px, 4vw, 32px);
        border: 1px solid rgba(105, 194, 226, .28);
        border-radius: 22px;
        background: linear-gradient(150deg, #0d202e 0%, #091722 58%, #0a1626 100%);
        color: #edf7ff;
        box-shadow: 0 34px 100px rgba(0,0,0,.62), inset 0 1px 0 rgba(255,255,255,.035);
        animation: tcAccountEnter .2s ease-out;
      }
      @keyframes tcAccountEnter {
        from { opacity: 0; transform: translateY(9px) scale(.99); }
        to { opacity: 1; transform: translateY(0) scale(1); }
      }
      #tornadomc-account-modal .tc-account-pro-card,
      #tornadomc-account-modal .tc-account-pro-card * {
        box-sizing: border-box;
      }
      #tornadomc-account-modal .tc-account-pro-head {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 16px;
        min-width: 0;
        margin-bottom: 22px;
        text-align: left;
      }
      #tornadomc-account-modal .tc-account-pro-head > div {
        flex: 1 1 auto;
        min-width: 0;
        text-align: left;
      }
      #tornadomc-account-modal .tc-account-overline {
        display: block;
        margin-bottom: 5px;
        color: #65d8ff;
        font-size: 9px;
        font-weight: 900;
        letter-spacing: 2px;
      }
      #tornadomc-account-modal .tc-account-pro-title {
        margin: 0;
        text-align: left;
        overflow-wrap: anywhere;
        color: #f3faff;
        font-size: 23px;
        font-weight: 900;
        letter-spacing: -.7px;
      }
      #tornadomc-account-modal .tc-account-pro-close {
        display: grid;
        width: 38px;
        height: 38px;
        flex: 0 0 38px;
        place-items: center;
        border: 1px solid #2c4a5b;
        border-radius: 11px;
        background: #102735;
        color: #d7ebf5;
        font-size: 23px;
        cursor: pointer;
      }
      #tornadomc-account-modal .tc-account-pro-close:hover { border-color: #65d8ff; color: white; }
      #tornadomc-account-modal .tc-account-hero {
        display: flex;
        align-items: center;
        gap: 16px;
        padding: 19px;
        border: 1px solid rgba(94, 195, 233, .22);
        border-radius: 16px;
        background: linear-gradient(110deg, rgba(20, 66, 91, .8), rgba(16, 34, 57, .72));
      }
      #tornadomc-account-modal .tc-account-avatar {
        display: grid;
        width: 62px;
        height: 62px;
        flex: 0 0 62px;
        place-items: center;
        border: 1px solid rgba(145, 226, 255, .48);
        border-radius: 18px;
        background: linear-gradient(135deg, #247da0, #4a5ed0);
        color: white;
        font-size: 24px;
        font-weight: 900;
        text-transform: uppercase;
      }
      #tornadomc-account-modal .tc-account-identity { min-width: 0; flex: 1; }
      #tornadomc-account-modal .tc-account-identity-label {
        margin: 0 0 4px;
        color: #8eb3c5;
        font-size: 10px;
        font-weight: 800;
        letter-spacing: .8px;
        text-transform: uppercase;
      }
      #tornadomc-account-modal .tc-account-email {
        margin: 0;
        overflow-wrap: anywhere;
        color: #f3faff;
        font-size: clamp(15px, 2.4vw, 19px);
        font-weight: 800;
      }
      #tornadomc-account-modal .tc-account-id-note {
        margin: 5px 0 0;
        color: #9ab5c5;
        font-size: 11px;
      }
      #tornadomc-account-modal .tc-account-summary {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: 12px;
        margin-top: 14px;
      }
      #tornadomc-account-modal .tc-account-summary-card {
        display: flex;
        min-width: 0;
        align-items: center;
        gap: 12px;
        padding: 15px;
        border: 1px solid #1d3b4d;
        border-radius: 14px;
        background: rgba(6, 19, 29, .72);
      }
      #tornadomc-account-modal .tc-account-summary-icon {
        display: grid;
        width: 40px;
        height: 40px;
        flex: 0 0 40px;
        place-items: center;
        border-radius: 12px;
        background: rgba(84, 213, 255, .11);
        color: #69d9fa;
        font-size: 19px;
      }
      #tornadomc-account-modal .tc-account-summary-copy { display: grid; min-width: 0; gap: 2px; }
      #tornadomc-account-modal .tc-account-summary-label { color: #88a6b7; font-size: 10px; font-weight: 800; }
      #tornadomc-account-modal .tc-account-summary-value { overflow-wrap: anywhere; color: #eff8fc; font-size: 13px; font-weight: 900; }
      #tornadomc-account-modal .tc-account-section {
        margin-top: 22px;
        padding-top: 20px;
        border-top: 1px solid #1b3545;
      }
      #tornadomc-account-modal .tc-account-section h3 {
        margin: 0 0 12px;
        color: #eaf5fa;
        font-size: 13px;
        font-weight: 900;
      }
      #tornadomc-account-modal .tc-account-detail-list { display: grid; gap: 0; }
      #tornadomc-account-modal .tc-account-detail-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 16px;
        padding: 12px 2px;
        border-bottom: 1px solid rgba(34, 62, 78, .7);
      }
      #tornadomc-account-modal .tc-account-detail-row:last-child { border-bottom: 0; }
      #tornadomc-account-modal .tc-account-detail-label { color: #8daaba; font-size: 12px; }
      #tornadomc-account-modal .tc-account-detail-value { max-width: 65%; color: #e8f4fa; font-size: 12px; font-weight: 800; text-align: right; overflow-wrap: anywhere; }
      #tornadomc-account-modal .tc-account-tickets-link {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        width: 100%;
        box-sizing: border-box;
        margin-top: 18px;
        padding: 13px 15px;
        border: 1px solid #28546b;
        border-radius: 11px;
        background: linear-gradient(110deg, rgba(84, 213, 255, .13), rgba(102, 140, 255, .12));
        color: #eaf7fc;
        text-decoration: none;
        font-size: 13px;
        font-weight: 900;
      }
      #tornadomc-account-modal .tc-account-tickets-link.tc-account-redeem-link { margin-top: 10px; }
      #tornadomc-account-modal .tc-account-tickets-link:hover {
        border-color: #66d8fb;
        background: rgba(84, 213, 255, .2);
      }
      #tornadomc-account-modal .tc-account-tickets-link span:last-child {
        color: #68dafa;
        font-size: 18px;
      }
      #tornadomc-account-modal .tc-account-access-section {
        margin-top: 18px;
        padding: 15px;
        border: 1px solid rgba(84, 213, 255, .22);
        border-radius: 12px;
        background: rgba(8, 24, 35, .72);
      }
      #tornadomc-account-modal .tc-account-access-title {
        margin: 0 0 10px;
        color: #eaf5fa;
        font-size: 13px;
        font-weight: 900;
      }
      #tornadomc-account-modal .tc-account-role-badges {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        margin-bottom: 12px;
      }
      #tornadomc-account-modal .tc-account-role-badge {
        display: inline-flex;
        align-items: center;
        padding: 5px 10px;
        border: 1px solid rgba(115, 223, 161, .35);
        border-radius: 999px;
        background: rgba(31, 111, 76, .2);
        color: #91efbd;
        font-size: 11px;
        font-weight: 900;
        letter-spacing: .3px;
      }
      #tornadomc-account-modal .tc-account-role-links {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
        gap: 8px;
      }
      #tornadomc-account-modal .tc-account-role-link {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        min-width: 0;
        padding: 11px 12px;
        border: 1px solid #28546b;
        border-radius: 9px;
        background: rgba(84, 213, 255, .09);
        color: #eaf7fc;
        text-decoration: none;
        font-size: 12px;
        font-weight: 900;
      }
      #tornadomc-account-modal .tc-account-role-link:hover {
        border-color: #66d8fb;
        background: rgba(84, 213, 255, .18);
      }
      #tornadomc-account-modal .tc-account-role-link[hidden] { display: none !important; }
      #tornadomc-account-modal .tc-account-role-status {
        margin: 0;
        color: #99afc0;
        font-size: 11px;
      }
      #tornadomc-account-modal .tc-account-pro-footer {
        display: flex;
        min-width: 0;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        flex-wrap: wrap;
        margin-top: 21px;
      }
      #tornadomc-account-modal .tc-account-actions {
        display: flex;
        min-width: 0;
        max-width: 100%;
        gap: 9px;
        flex-wrap: wrap;
        justify-content: flex-end;
        margin: 0;
      }
      #tornadomc-account-modal .tc-account-action {
        box-sizing: border-box;
        min-width: 0;
        min-height: 40px;
        padding: 9px 14px;
        border: 1px solid #345467;
        border-radius: 10px;
        background: #102b3c;
        color: #edf7ff;
        font: inherit;
        font-size: 12px;
        font-weight: 800;
        cursor: pointer;
      }
      #tornadomc-account-modal .tc-account-action:hover { border-color: #66d8fb; background: #16415a; }
      #tornadomc-account-modal .tc-account-action-primary {
        border-color: transparent;
        background: linear-gradient(110deg, #55d5f5, #668cff);
        color: #07131d;
      }
      #tornadomc-account-modal .tc-account-action-danger { border-color: #743b49; background: #351a24; color: #ffc0c5; }
      #tornadomc-account-modal .tc-account-action:disabled { opacity: .6; cursor: default; }
      #tornadomc-account-modal .tc-account-foot { margin: 0; color: #7894a5; font-size: 10px; }
      @media (max-width: 760px) {
        #tornadomc-account-modal.tc-account-pro { padding: 12px; }
        #tornadomc-account-modal .tc-account-pro-card {
          width: 100%;
          max-height: calc(100dvh - 24px);
          padding: clamp(16px, 3vw, 24px);
        }
        #tornadomc-account-modal .tc-account-pro-footer { align-items: stretch; }
        #tornadomc-account-modal .tc-account-foot { flex: 1 1 100%; }
        #tornadomc-account-modal .tc-account-actions { width: 100%; }
      }

      @media (max-width: 560px) {
        #tornadomc-auth-widget { top: 9px; right: 9px; }
        #tornadomc-auth-widget .tc-profile-trigger { max-width: calc(100vw - 18px); padding: 7px 10px 7px 7px; }
        #tornadomc-auth-widget .tc-profile-avatar { width: 36px; height: 36px; flex-basis: 36px; border-radius: 10px; }
        #tornadomc-account-modal.tc-account-pro { padding: 10px; }
        #tornadomc-account-modal .tc-account-pro-card { max-height: calc(100dvh - 20px); padding: 18px; border-radius: 17px; }
        #tornadomc-account-modal .tc-account-hero { align-items: flex-start; flex-wrap: wrap; padding: 14px; }
        #tornadomc-account-modal .tc-account-avatar { width: 50px; height: 50px; flex-basis: 50px; border-radius: 14px; font-size: 20px; }
        #tornadomc-account-modal .tc-account-summary { grid-template-columns: 1fr; gap: 8px; }
        #tornadomc-account-modal .tc-account-summary-card { padding: 12px; }
        #tornadomc-account-modal .tc-account-pro-footer { align-items: stretch; }
        #tornadomc-account-modal .tc-account-actions { width: 100%; }
        #tornadomc-account-modal .tc-account-action {
          flex: 1 1 auto;
          white-space: normal;
        }
      }

      @media (prefers-reduced-motion: reduce) {
        #tornadomc-account-modal *, #tornadomc-auth-widget * { transition: none !important; }
      }

    </style>

    <div class="tc-card">
      <div class="tc-row" id="tc-auth-main">
        <span id="tc-auth-status">Sprawdzam konto…</span>
      </div>
      <div id="tc-auth-form-area" hidden></div>
      <p class="tc-muted" id="tc-auth-message"></p>
    </div>
  `;

  document.body.appendChild(widget);

  const status = widget.querySelector('#tc-auth-status');
  const main = widget.querySelector('#tc-auth-main');
  const formArea = widget.querySelector('#tc-auth-form-area');
  const message = widget.querySelector('#tc-auth-message');

  let csrfToken = '';
  let user = null;
  let loading = false;

  function showMessage(text) {
    message.textContent = typeof text === 'string' ? text : '';
  }

  async function request(path, options) {
    if (!apiBase) throw new Error('Najpierw ustaw adres API w pliku auth-config.js.');

    const send = async (requestOptions) => {
      const response = await fetch(apiBase + path, {
        credentials: 'include',
        cache: 'no-store',
        ...(requestOptions || {}),
        headers: {
          'Content-Type': 'application/json',
          ...(requestOptions && requestOptions.headers ? requestOptions.headers : {})
        }
      });
      const data = await response.json().catch(() => ({}));
      return { response, data };
    };

    let result;
    try {
      result = await send(options);
    } catch (error) {
      throw new Error('Nie udało się połączyć z serwerem. Sprawdź połączenie z internetem.');
    }

    // Gdy przeglądarka odrzuciła pierwsze ciasteczko sesji albo token jest
    // nieaktualny, pobierz świeżą sesję i powtórz żądanie dokładnie jeden raz.
    const hasCsrfHeader = Boolean(options && options.headers && options.headers['X-CSRF-Token'] !== undefined);
    if (result.response.status === 403 && result.data.code === 'CSRF_INVALID' && hasCsrfHeader) {
      const sessionResponse = await fetch(apiBase + '/api/auth/session', {
        method: 'GET',
        credentials: 'include',
        cache: 'no-store'
      });
      const sessionData = await sessionResponse.json().catch(() => ({}));
      if (!sessionResponse.ok || typeof sessionData.csrfToken !== 'string' || !sessionData.csrfToken) {
        throw new Error(sessionData.error || 'Nie udało się odświeżyć sesji.');
      }
      csrfToken = sessionData.csrfToken;
      const retryOptions = {
        ...(options || {}),
        headers: {
          ...(options && options.headers ? options.headers : {}),
          'X-CSRF-Token': csrfToken
        }
      };
      result = await send(retryOptions);
    }

    if (!result.response.ok) {
      throw new Error(typeof result.data.error === 'string' ? result.data.error : 'Nie udało się połączyć z serwerem.');
    }

    if (typeof result.data.csrfToken === 'string' && result.data.csrfToken) csrfToken = result.data.csrfToken;
    return result.data;
  }

  function syncOwnMinecraftProfileLink() {
    const link = document.querySelector("[data-tornadomc-own-minecraft-profile]");
    if (!link) return;

    const minecraftUsername = String(user && user.minecraftUsername || "").trim();
    const linked = Boolean(user && user.minecraftUuid && minecraftUsername);
    link.hidden = !linked;
    link.setAttribute("aria-hidden", String(!linked));

    if (linked) {
      link.href = "./player.html?name=" + encodeURIComponent(minecraftUsername);
    } else {
      link.removeAttribute("href");
    }
  }

  function render() {
    syncOwnMinecraftProfileLink();
    main.replaceChildren();
    formArea.hidden = true;

    if (loading) {
      const loadingLabel = document.createElement('span');
      loadingLabel.className = 'tc-muted';
      loadingLabel.textContent = 'Łączenie z TornadoMC…';
      main.appendChild(loadingLabel);
      return;
    }

    if (!user) {
      const signInButton = document.createElement('button');
      signInButton.className = 'tc-button';
      signInButton.type = 'button';
      signInButton.textContent = 'Zaloguj się / Załóż konto';
      signInButton.addEventListener('click', showAuthForm);
      main.appendChild(signInButton);
      return;
    }

    const profileLabel = 'Mój profil';
    const profileButton = document.createElement('button');
    profileButton.type = 'button';
    profileButton.className = 'tc-profile-trigger';
    profileButton.setAttribute('aria-haspopup', 'dialog');
    profileButton.setAttribute('aria-label', 'Otwórz Mój profil');

    const avatar = document.createElement('span');
    avatar.className = 'tc-profile-avatar';
    avatar.setAttribute('aria-hidden', 'true');
    avatar.textContent = 'T';

    const meta = document.createElement('span');
    meta.className = 'tc-profile-meta';
    const name = document.createElement('span');
    name.className = 'tc-profile-name';
    name.textContent = profileLabel;
    meta.append(name);

    const chevron = document.createElement('span');
    chevron.className = 'tc-profile-chevron';
    chevron.setAttribute('aria-hidden', 'true');
    chevron.textContent = '›';

    profileButton.append(avatar, meta, chevron);
    profileButton.addEventListener('click', showAccountModal);
    main.appendChild(profileButton);
  }

  function addButton(label, action) {
    const button = document.createElement('button');
    button.className = 'tc-button';
    button.type = 'button';
    button.textContent = label;
    button.addEventListener('click', action);
    main.appendChild(button);
  }

  function showPasswordModal() {
    if (!user) return;

    const hasPassword = user.hasPassword === true;
    const previousFocus = document.activeElement;
    const modal = document.createElement('div');
    modal.id = 'tornadomc-account-modal';
    modal.className = 'tc-account-pro';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'tc-password-title');

    modal.innerHTML = `
      <section class="tc-account-pro-card" style="width:min(520px, 100%);">
        <div class="tc-account-pro-head">
          <div>
            <span class="tc-account-overline">TORNADOMC / BEZPIECZEŃSTWO</span>
            <h2 class="tc-account-pro-title" id="tc-password-title">${hasPassword ? 'Zmień hasło' : 'Ustaw hasło'}</h2>
          </div>
          <button class="tc-account-pro-close" id="tc-password-close" type="button" aria-label="Zamknij">×</button>
        </div>

        <p class="tc-account-foot" style="margin:0 0 18px; font-size:13px; line-height:1.6;">
          ${hasPassword
            ? 'Potwierdź obecne hasło, a następnie wpisz nowe.'
            : 'Twoje konto zostało utworzone przez Discord. Ustaw hasło, aby móc logować się również adresem e-mail.'}
        </p>

        <form class="tc-auth-form" id="tc-password-form">
          ${hasPassword ? `
            <div class="tc-auth-field">
              <label for="tc-current-password">Obecne hasło</label>
              <input class="tc-auth-input" id="tc-current-password" name="currentPassword"
                type="password" autocomplete="current-password" required>
            </div>
          ` : ''}
          <div class="tc-auth-field">
            <label for="tc-new-password">Nowe hasło</label>
            <input class="tc-auth-input" id="tc-new-password" name="newPassword"
              type="password" autocomplete="new-password" minlength="12" maxlength="72" required>
            <p class="tc-auth-hint">Minimum 12 znaków.</p>
          </div>
          <div class="tc-auth-field">
            <label for="tc-confirm-password">Powtórz nowe hasło</label>
            <input class="tc-auth-input" id="tc-confirm-password" name="confirmPassword"
              type="password" autocomplete="new-password" minlength="12" maxlength="72" required>
          </div>
          <div class="tc-account-actions">
            <button class="tc-account-action tc-account-action-primary" id="tc-password-submit" type="submit">Zapisz hasło</button>
            <button class="tc-account-action" id="tc-password-cancel" type="button">Wróć</button>
          </div>
          <p class="tc-auth-feedback" id="tc-password-feedback" role="status" aria-live="polite"></p>
        </form>
      </section>
    `;

    document.body.appendChild(modal);

    function close() {
      modal.remove();
      document.removeEventListener('keydown', onKeyDown);
      if (previousFocus && typeof previousFocus.focus === 'function' && previousFocus.isConnected) {
        previousFocus.focus();
      }
    }

    function onKeyDown(event) {
      if (event.key === 'Escape') close();
      if (event.key === 'Tab') {
        const focusable = Array.from(modal.querySelectorAll('button:not([disabled]), input:not([disabled])'));
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    }

    const form = modal.querySelector('#tc-password-form');
    const submitButton = modal.querySelector('#tc-password-submit');
    const feedback = modal.querySelector('#tc-password-feedback');

    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (loading) return;

      const newPassword = form.elements.newPassword.value;
      const confirmPassword = form.elements.confirmPassword.value;
      if (newPassword !== confirmPassword) {
        feedback.textContent = 'Wpisane hasła nie są takie same.';
        feedback.dataset.state = 'error';
        form.elements.confirmPassword.focus();
        return;
      }

      loading = true;
      submitButton.disabled = true;
      submitButton.textContent = 'Zapisywanie…';
      feedback.textContent = '';

      try {
        const data = await request('/api/auth/password', {
          method: 'POST',
          headers: { 'X-CSRF-Token': csrfToken },
          body: JSON.stringify({
            currentPassword: hasPassword ? form.elements.currentPassword.value : '',
            newPassword
          })
        });

        if (!data || !data.user || data.user.hasPassword !== true) {
          throw new Error('Serwer nie potwierdził zapisania hasła.');
        }

        user = data.user;
        close();
        showMessage('Hasło zostało ustawione. Od teraz możesz logować się także adresem e-mail i hasłem.');
        render();
      } catch (error) {
        feedback.textContent = error instanceof Error ? error.message : 'Nie udało się zapisać hasła.';
        feedback.dataset.state = 'error';
      } finally {
        loading = false;
        if (submitButton && submitButton.isConnected) {
          submitButton.disabled = false;
          submitButton.textContent = 'Zapisz hasło';
        }
      }
    });

    modal.querySelector('#tc-password-close').addEventListener('click', () => {
      close();
      showAccountModal();
    });
    modal.querySelector('#tc-password-cancel').addEventListener('click', () => {
      close();
      showAccountModal();
    });
    modal.addEventListener('click', event => {
      if (event.target === modal) close();
    });
    document.addEventListener('keydown', onKeyDown);
    (hasPassword ? form.elements.currentPassword : form.elements.newPassword).focus();
  }

  function showAccountModal() {
    if (!user) return;

    const existing = document.getElementById('tornadomc-account-modal');
    if (existing) existing.remove();

    const previousFocus = document.activeElement;
    const modal = document.createElement('div');
    modal.id = 'tornadomc-account-modal';
    modal.className = 'tc-account-pro';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'tc-account-title');

    modal.innerHTML = `
      <section class="tc-account-pro-card">
        <div class="tc-account-pro-head">
          <div>
            <span class="tc-account-overline">TORNADOMC / MÓJ PROFIL</span>
            <h2 class="tc-account-pro-title" id="tc-account-title">Mój profil</h2>
          </div>
          <button class="tc-account-pro-close" id="tc-account-close" type="button" aria-label="Zamknij menu">×</button>
        </div>

        <section class="tc-account-hero" aria-label="Profil użytkownika">
          <div class="tc-account-avatar" id="tc-account-avatar" aria-hidden="true">T</div>
          <div class="tc-account-identity">
            <p class="tc-account-identity-label">Zalogowano jako</p>
            <p class="tc-account-email" id="tc-account-email"></p>
            <p class="tc-account-id-note">Twoje konto TornadoMC</p>
          </div>
        </section>

        <section class="tc-account-summary" aria-label="Status konta">
          <article class="tc-account-summary-card">
            <div class="tc-account-summary-icon" aria-hidden="true">◈</div>
            <div class="tc-account-summary-copy">
              <span class="tc-account-summary-label">Discord</span>
              <strong class="tc-account-summary-value" id="tc-account-discord-summary"></strong>
            </div>
          </article>
        </section>

        <section class="tc-account-section">
          <h3>Informacje o koncie</h3>
          <div class="tc-account-detail-list">
            <div class="tc-account-detail-row">
              <span class="tc-account-detail-label">Nazwa użytkownika</span>
              <strong class="tc-account-detail-value" id="tc-account-detail-username"></strong>
            </div>
            <div class="tc-account-detail-row">
              <span class="tc-account-detail-label">E-mail do logowania</span>
              <strong class="tc-account-detail-value" id="tc-account-detail-email"></strong>
            </div>
            <div class="tc-account-detail-row">
              <span class="tc-account-detail-label">Konto Discord</span>
              <strong class="tc-account-detail-value" id="tc-account-detail-discord"></strong>
            </div>
            <div class="tc-account-detail-row">
              <span class="tc-account-detail-label">Data rejestracji</span>
              <strong class="tc-account-detail-value" id="tc-account-detail-created"></strong>
            </div>
          </div>
        </section>

        <section class="tc-account-access-section" id="tc-account-access-section" hidden aria-label="Uprawnienia konta">
          <h3 class="tc-account-access-title">Uprawnienia i panele</h3>
          <div class="tc-account-role-badges" id="tc-account-role-badges"></div>
          <div class="tc-account-role-links">
            <a class="tc-account-role-link" id="tc-account-admin-link" href="./admin.html" hidden>
              <span>Panel administratora</span><span aria-hidden="true">→</span>
            </a>
            <a class="tc-account-role-link" id="tc-account-staff-link" href="./ticket-staff.html" hidden>
              <span>Panel obsługi ticketów</span><span aria-hidden="true">→</span>
            </a>
          </div>
          <p class="tc-account-role-status" id="tc-account-role-status" role="status" aria-live="polite"></p>
        </section>

        <a class="tc-account-tickets-link" href="./tickets.html">
          <span>Centrum pomocy · Moje tickety</span>
          <span aria-hidden="true">→</span>
        </a>

        <a class="tc-account-tickets-link tc-account-redeem-link" href="./redeem-code.html">
          <span>Obbierz kod</span>
          <span aria-hidden="true">→</span>
        </a>

        <footer class="tc-account-pro-footer">
          <p class="tc-account-foot">Ustawienia i status są pobierane z serwera TornadoMC.</p>
          <div class="tc-account-actions">
            <button class="tc-account-action" id="tc-account-password-action" type="button">Ustaw hasło</button>
            <button class="tc-account-action tc-account-action-primary" id="tc-account-discord-action" type="button"></button>
            <button class="tc-account-action" id="tc-account-close-action" type="button">Zamknij</button>
            <button class="tc-account-action tc-account-action-danger" id="tc-account-logout" type="button">Wyloguj się</button>
          </div>
        </footer>
      </section>
    `;

    const email = String(user.email || 'Brak informacji');
    const discordName = String(user.discordUsername || user.discordGlobalName || '').trim();
    const discordLinked = Boolean(user.discordLinked);
    const discordText = discordLinked ? 'Połączono' : 'Niepołączono';
    const createdAt = Number(user.createdAt);
    const createdAtText = Number.isFinite(createdAt) && createdAt > 0
      ? new Date(createdAt).toLocaleDateString('pl-PL', {
          day: '2-digit', month: 'long', year: 'numeric'
        })
      : 'Brak informacji';

    const displayIdentity = discordName || email;
    modal.querySelector('#tc-account-avatar').textContent = (displayIdentity.trim()[0] || 'T').toUpperCase();
    modal.querySelector('#tc-account-email').textContent = displayIdentity;
    modal.querySelector('#tc-account-detail-username').textContent = discordName || (discordLinked ? 'Nazwa niedostępna' : 'Niepołączono');
    modal.querySelector('#tc-account-detail-email').textContent = email;
    modal.querySelector('#tc-account-discord-summary').textContent = discordText;
    modal.querySelector('#tc-account-detail-discord').textContent = discordLinked
      ? 'Połączono'
      : 'Niepołączono';
    modal.querySelector('#tc-account-detail-created').textContent = createdAtText;

    const passwordAction = modal.querySelector('#tc-account-password-action');
    passwordAction.textContent = user.hasPassword ? 'Zmień hasło' : 'Ustaw hasło';
    passwordAction.addEventListener('click', () => {
      close();
      showPasswordModal();
    });

    const discordAction = modal.querySelector('#tc-account-discord-action');
    if (discordLinked) {
      discordAction.textContent = 'Odśwież zgodę Discord';
      discordAction.addEventListener('click', rejoinDiscord);
    } else {
      discordAction.textContent = 'Połącz Discord';
      discordAction.addEventListener('click', linkDiscord);
    }

    document.body.appendChild(modal);

    async function loadAccountPermissions() {
      const section = modal.querySelector('#tc-account-access-section');
      const badges = modal.querySelector('#tc-account-role-badges');
      const adminLink = modal.querySelector('#tc-account-admin-link');
      const staffLink = modal.querySelector('#tc-account-staff-link');
      const roleStatus = modal.querySelector('#tc-account-role-status');

      try {
        const permissions = await request('/api/account/permissions', {
          method: 'GET',
          cache: 'no-store'
        });

        if (!modal.isConnected) return;

        const isAdmin = Boolean(permissions.isAdmin);
        const hasTicketRole = Boolean(permissions.hasTicketRole);

        if (!isAdmin && !hasTicketRole) {
          section.hidden = true;
          return;
        }

        badges.replaceChildren();
        if (isAdmin) {
          const badge = document.createElement('span');
          badge.className = 'tc-account-role-badge';
          badge.textContent = '<ADMIN>';
          badges.appendChild(badge);
          adminLink.hidden = false;
        }

        if (hasTicketRole) {
          const badge = document.createElement('span');
          badge.className = 'tc-account-role-badge';
          badge.textContent = '<tickety>';
          badges.appendChild(badge);
          staffLink.hidden = false;
        }

        roleStatus.textContent = 'Uprawnienia potwierdzone przez Discord.';
        section.hidden = false;
      } catch (error) {
        if (!modal.isConnected) return;
        section.hidden = false;
        roleStatus.textContent = 'Nie udało się pobrać uprawnień. Spróbuj ponownie później.';
      }
    }

    loadAccountPermissions();

    function close() {
      modal.remove();
      document.removeEventListener('keydown', onKeyDown);
      if (previousFocus && typeof previousFocus.focus === 'function' && previousFocus.isConnected) {
        previousFocus.focus();
      }
    }

    function onKeyDown(event) {
      if (event.key === 'Escape') close();
      if (event.key === 'Tab') {
        const focusable = Array.from(modal.querySelectorAll('button:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex="-1"])'));
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    }

    modal.querySelector('#tc-account-close').addEventListener('click', close);
    modal.querySelector('#tc-account-close-action').addEventListener('click', close);
    modal.querySelector('#tc-account-logout').addEventListener('click', logout);
    modal.addEventListener('click', event => {
      if (event.target === modal) close();
    });
    document.addEventListener('keydown', onKeyDown);
    modal.querySelector('#tc-account-close').focus();
  }

  function showAuthForm(initialMode = 'login') {
    if (!apiBase) {
      showMessage('Najpierw ustaw adres API w pliku auth-config.js.');
      return;
    }

    const previousModal = document.getElementById('tornadomc-account-modal');
    if (previousModal) previousModal.remove();

    const modal = document.createElement('div');
    modal.id = 'tornadomc-account-modal';
    modal.className = 'tc-auth-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'tc-auth-title');

    modal.innerHTML = `
      <section class="tc-account-card tc-auth-card">
        <aside class="tc-auth-brand">
          <a class="tc-auth-brand-logo" href="home.html">tornado<span>mc</span></a>
          <div class="tc-auth-brand-copy">
            <span class="tc-auth-kicker">Twoje konto gracza</span>
            <h2>Twoja przygoda zaczyna się <span>na TornadoMC.</span></h2>
            <p class="tc-auth-brand-desc">Zaloguj się do swojego konta TornadoMC i zarządzaj profilem oraz połączonymi usługami.</p>
          </div>
          <div class="tc-auth-brand-foot">TORNADOMC.PL · TWÓJ POMYSŁ, NASZE ZADANIE</div>
        </aside>

        <div class="tc-auth-main">
          <div class="tc-auth-top">
            <span class="tc-auth-overline">Strefa użytkownika</span>
            <button type="button" class="tc-auth-close" id="tc-auth-close" aria-label="Zamknij okno">×</button>
          </div>

          <div class="tc-auth-heading">
            <h2 id="tc-auth-title">Witaj ponownie</h2>
            <p id="tc-auth-subtitle">Zaloguj się, aby kontynuować.</p>
          </div>

          <div class="tc-auth-tabs" role="tablist" aria-label="Logowanie lub rejestracja">
            <button type="button" class="tc-auth-tab" data-auth-mode="login" role="tab">Logowanie</button>
            <button type="button" class="tc-auth-tab" data-auth-mode="register" role="tab">Rejestracja</button>
          </div>

          <form class="tc-auth-form" id="tc-auth-form" novalidate></form>
          <p class="tc-auth-legal">Korzystając z konta, dbaj o bezpieczeństwo swojego hasła. Nigdy nie udostępniaj go innym osobom.</p>
        </div>
      </section>
    `;

    document.body.appendChild(modal);

    const form = modal.querySelector('#tc-auth-form');
    const title = modal.querySelector('#tc-auth-title');
    const subtitle = modal.querySelector('#tc-auth-subtitle');
    const tabs = Array.from(modal.querySelectorAll('[data-auth-mode]'));
    let mode = initialMode === 'register' ? 'register' : 'login';

    function setFeedback(text, type = 'info') {
      const feedback = form.querySelector('#tc-auth-feedback');
      if (!feedback) return;
      feedback.textContent = text || '';
      feedback.dataset.type = type;
    }

    function bindPasswordToggles() {
      for (const toggle of form.querySelectorAll('[data-password-target]')) {
        toggle.addEventListener('click', () => {
          const input = form.querySelector('#' + toggle.dataset.passwordTarget);
          if (!input) return;
          const showing = input.type === 'text';
          input.type = showing ? 'password' : 'text';
          toggle.textContent = showing ? 'Pokaż' : 'Ukryj';
          toggle.setAttribute('aria-label', showing ? 'Pokaż hasło' : 'Ukryj hasło');
        });
      }
    }

    function renderForm(nextMode, preservedEmail = '') {
      mode = nextMode;
      const registering = mode === 'register';
      title.textContent = registering ? 'Utwórz konto' : 'Witaj ponownie';
      subtitle.textContent = registering
        ? 'Załóż konto TornadoMC i dołącz do społeczności.'
        : 'Zaloguj się, aby kontynuować.';

      for (const tab of tabs) {
        const selected = tab.dataset.authMode === mode;
        tab.setAttribute('aria-selected', String(selected));
        tab.tabIndex = selected ? 0 : -1;
      }

      form.innerHTML = `
        <div class="tc-auth-field">
          <label for="tc-auth-email">Adres e-mail</label>
          <input class="tc-auth-input" id="tc-auth-email" name="email" type="email"
            autocomplete="email" placeholder="np. nazwa@email.com"
            required maxlength="254" value="">
        </div>

        <div class="tc-auth-field">
          <label for="tc-auth-password">Hasło</label>
          <div class="tc-auth-input-wrap">
            <input class="tc-auth-input has-toggle" id="tc-auth-password" name="password"
              type="password" autocomplete="${registering ? 'new-password' : 'current-password'}"
              placeholder="${registering ? 'Utwórz bezpieczne hasło' : 'Wpisz swoje hasło'}"
              required minlength="12" maxlength="72">
            <button class="tc-auth-show-password" type="button"
              data-password-target="tc-auth-password" aria-label="Pokaż hasło">Pokaż</button>
          </div>
          ${registering ? '<p class="tc-auth-hint">Hasło musi mieć co najmniej 12 znaków.</p>' : ''}
        </div>

        ${registering ? `
          <div class="tc-auth-field">
            <label for="tc-auth-confirm-password">Powtórz hasło</label>
            <div class="tc-auth-input-wrap">
              <input class="tc-auth-input has-toggle" id="tc-auth-confirm-password"
                name="confirmPassword" type="password" autocomplete="new-password"
                placeholder="Wpisz hasło ponownie" required minlength="12" maxlength="72">
              <button class="tc-auth-show-password" type="button"
                data-password-target="tc-auth-confirm-password" aria-label="Pokaż powtórzone hasło">Pokaż</button>
            </div>
          </div>
        ` : ''}

        <label class="tc-auth-remember"><input type="checkbox" name="rememberMe"><span>Zapamiętaj mnie</span></label>
        <button class="tc-auth-submit" type="submit">
          <span>${registering ? 'Utwórz konto' : 'Zaloguj się'}</span><span aria-hidden="true">→</span>
        </button>
        <div class="tc-auth-divider"><span>lub</span></div>
        <button class="tc-auth-discord" type="button" data-discord-auth>
          <span class="tc-auth-discord-mark" aria-hidden="true">◈</span>
          <span>${registering ? 'Zarejestruj się przez Discord' : 'Zaloguj się przez Discord'}</span>
        </button>
        <p class="tc-auth-hint tc-auth-discord-hint">Nazwa użytkownika i zweryfikowany e-mail zostaną pobrane automatycznie z Discorda.</p>
        <button class="tc-auth-minecraft" type="button" data-minecraft-auth>⛏ Zaloguj / zarejestruj przez Minecraft</button>
        <p class="tc-auth-feedback" id="tc-auth-feedback" role="status" aria-live="polite"></p>
      `;

      form.querySelector('#tc-auth-email').value = preservedEmail;
      bindPasswordToggles();
      form.querySelector('[data-discord-auth]')?.addEventListener('click', event => {
        startDiscordLogin(event.currentTarget, setFeedback, form.querySelector('[name="rememberMe"]')?.checked === true);
      });
      form.querySelector('[data-minecraft-auth]')?.addEventListener('click', () => renderMinecraftForm());
    }

    function renderMinecraftForm() {
      mode = 'minecraft';
      title.textContent = 'Konto Minecraft';
      subtitle.textContent = 'Wpisz jednorazowy kod wygenerowany w grze komendą /strona.';
      tabs.forEach(tab => { tab.setAttribute('aria-selected', 'false'); tab.tabIndex = -1; });
      form.innerHTML = `
        <div class="tc-auth-field">
          <label for="tc-minecraft-code">Kod z Minecrafta</label>
          <input class="tc-auth-input" id="tc-minecraft-code" name="minecraftCode"
            type="text" autocomplete="one-time-code" placeholder="TM-XXXXX-XXXXX"
            required maxlength="14" pattern="(TM-)?[A-Za-z0-9]{5}-?[A-Za-z0-9]{5}">
          <p class="tc-auth-hint">Kod jest jednorazowy i ważny przez 5 minut.</p>
        </div>
        <label class="tc-auth-remember"><input type="checkbox" name="rememberMe"><span>Zapamiętaj mnie</span></label>
        <button class="tc-auth-submit" type="submit"><span>Zaloguj / utwórz konto</span><span aria-hidden="true">→</span></button>
        <button class="tc-auth-minecraft" type="button" data-back-auth>← Wróć do logowania e-mail</button>
        <p class="tc-auth-feedback" id="tc-auth-feedback" role="status" aria-live="polite"></p>
      `;
      form.querySelector('[data-back-auth]').addEventListener('click', () => renderForm('login'));
      form.querySelector('#tc-minecraft-code').focus();
    }

    async function submitMinecraftCode() {
      if (loading) return;
      const codeInput = form.querySelector('[name="minecraftCode"]');
      const rememberMe = form.querySelector('[name="rememberMe"]')?.checked === true;
      const submitButton = form.querySelector('button[type="submit"]');
      loading = true;
      submitButton.disabled = true;
      submitButton.innerHTML = '<span>Sprawdzanie kodu…</span><span aria-hidden="true">◌</span>';
      try {
        const data = await request('/api/auth/minecraft-code', {
          method: 'POST',
          headers: { 'X-CSRF-Token': csrfToken },
          body: JSON.stringify({ code: codeInput.value, rememberMe })
        });
        if (!data || !data.user || !data.csrfToken) throw new Error('Serwer zwrócił niepoprawną odpowiedź.');
        user = data.user;
        csrfToken = data.csrfToken;
        modal.remove();
        showMessage(data.created ? 'Konto Minecraft utworzone. Zalogowano pomyślnie.' : 'Zalogowano przez Minecraft.');
        render();
      } catch (error) {
        setFeedback(error instanceof Error ? error.message : 'Nie udało się zalogować przez Minecraft.', 'error');
      } finally {
        loading = false;
        if (submitButton && submitButton.isConnected) {
          submitButton.disabled = false;
          submitButton.innerHTML = '<span>Zaloguj / utwórz konto</span><span aria-hidden="true">→</span>';
        }
        // Render musi nastąpić po wyłączeniu loading, inaczej widget
        // zostaje na stałe na komunikacie „Łączenie z TornadoMC…”.
        render();
      }
    }

    tabs.forEach(tab => {
      tab.addEventListener('click', () => {
        const email = form.querySelector('[name="email"]')?.value || '';
        renderForm(tab.dataset.authMode, email);
      });
    });

    form.addEventListener('submit', event => {
      event.preventDefault();
      if (!form.reportValidity()) return;
      if (mode === 'minecraft') { submitMinecraftCode(); return; }

      const password = form.querySelector('[name="password"]').value;
      if (mode === 'register') {
        const confirmPassword = form.querySelector('[name="confirmPassword"]').value;
        if (password !== confirmPassword) {
          setFeedback('Podane hasła nie są identyczne.', 'error');
          form.querySelector('[name="confirmPassword"]').focus();
          return;
        }
      }

      submitAuth(mode, new FormData(form), form, modal, setFeedback);
    });

    function close() {
      modal.remove();
      document.removeEventListener('keydown', onKeyDown);
    }

    function onKeyDown(event) {
      if (event.key === 'Escape') close();
    }

    modal.querySelector('#tc-auth-close').addEventListener('click', close);
    modal.addEventListener('click', event => {
      if (event.target === modal) close();
    });
    document.addEventListener('keydown', onKeyDown);

    renderForm(mode);
    window.setTimeout(() => form.querySelector('#tc-auth-email')?.focus(), 0);
  }

  async function startDiscordLogin(button, setFeedback, rememberMe = false) {
    if (loading) return;

    loading = true;
    const originalText = button.querySelector('span:last-child')?.textContent || 'Zaloguj się przez Discord';
    button.disabled = true;
    if (button.querySelector('span:last-child')) {
      button.querySelector('span:last-child').textContent = 'Przekierowywanie do Discorda…';
    }

    try {
      const data = await request('/api/auth/discord', {
        method: 'POST',
        headers: { 'X-CSRF-Token': csrfToken },
        body: JSON.stringify({ rememberMe })
      });

      if (!data || typeof data.authorizationUrl !== 'string') {
        throw new Error('Serwer nie zwrócił adresu logowania Discord.');
      }

      window.location.assign(data.authorizationUrl);
    } catch (error) {
      if (typeof setFeedback === 'function') {
        setFeedback(error instanceof Error ? error.message : 'Nie udało się rozpocząć logowania Discord.', 'error');
      }
      loading = false;
      button.disabled = false;
      if (button.querySelector('span:last-child')) {
        button.querySelector('span:last-child').textContent = originalText;
      }
    }
  }

  async function submitAuth(action, formData, form, modal, setFeedback) {
    if (loading) return;

    const submitButton = form.querySelector('button[type="submit"]');
    const originalLabel = action === 'register' ? 'Utwórz konto' : 'Zaloguj się';
    loading = true;
    submitButton.disabled = true;
    submitButton.innerHTML = '<span>Przetwarzanie…</span><span aria-hidden="true">◌</span>';

    try {
      const data = await request('/api/auth/' + action, {
        method: 'POST',
        headers: { 'X-CSRF-Token': csrfToken },
        body: JSON.stringify({
          email: String(formData.get('email') || '').trim().toLowerCase(),
          password: String(formData.get('password') || ''),
          rememberMe: formData.get('rememberMe') === 'on'
        })
      });

      if (!data || !data.user) {
        throw new Error('Serwer zwrócił niepoprawną odpowiedź logowania.');
      }

      user = data.user;
      const modalIsConnected = modal && modal.isConnected;
      if (modalIsConnected) modal.remove();
      showMessage(action === 'register'
        ? 'Konto utworzone. Możesz teraz korzystać z TornadoMC.'
        : 'Zalogowano pomyślnie.');
      render();
    } catch (error) {
      const errorMessage = error instanceof Error
        ? error.message
        : 'Wystąpił nieoczekiwany błąd.';
      if (typeof setFeedback === 'function') {
        setFeedback(errorMessage, 'error');
      } else {
        showMessage(errorMessage);
      }
    } finally {
      loading = false;
      if (submitButton && submitButton.isConnected) {
        submitButton.disabled = false;
        submitButton.innerHTML = `<span>${originalLabel}</span><span aria-hidden="true">→</span>`;
      }
      render();
    }
  }

  async function linkDiscord() {
    if (loading) return;

    loading = true;
    render();

    try {
      const data = await request('/api/discord/link', {
        method: 'POST',
        headers: { 'X-CSRF-Token': csrfToken }
      });

      if (!data.authorizationUrl) throw new Error('Serwer nie zwrócił adresu autoryzacji Discord.');
      window.location.assign(data.authorizationUrl);
    } catch (error) {
      showMessage(error instanceof Error ? error.message : 'Nie udało się połączyć Discorda.');
      loading = false;
      render();
    }
  }

  async function rejoinDiscord() {
    if (loading) return;

    loading = true;
    render();

    try {
      const data = await request('/api/discord/rejoin', {
        method: 'POST',
        headers: { 'X-CSRF-Token': csrfToken }
      });

      if (!data.authorizationUrl) throw new Error('Serwer nie zwrócił adresu ponownej autoryzacji Discord.');
      window.location.assign(data.authorizationUrl);
    } catch (error) {
      showMessage(error instanceof Error
        ? error.message
        : 'Nie udało się odświeżyć zgody Discord.');
      loading = false;
      render();
    }
  }

  async function logout() {
    if (loading) return;

    const accountModal = document.getElementById('tornadomc-account-modal');
    if (accountModal) accountModal.remove();

    loading = true;
    render();

    try {
      const data = await request('/api/auth/logout', {
        method: 'POST',
        headers: { 'X-CSRF-Token': csrfToken }
      });

      csrfToken = typeof data.csrfToken === 'string' ? data.csrfToken : '';
      user = null;
      showMessage('Wylogowano.');
    } catch (error) {
      showMessage(error instanceof Error ? error.message : 'Nie udało się wylogować.');
    } finally {
      loading = false;
      render();
    }
  }

  async function initialize() {
    const query = new URLSearchParams(window.location.search);
    const hashQuery = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const discordResult = query.get('discord');
    const discordTicket = query.get('ticket') || hashQuery.get('discord-ticket');

    if (!apiBase) {
      render();
      showMessage('Ustaw adres API w pliku auth-config.js, aby uruchomić logowanie.');
      return;
    }

    // Consume the one-time handoff ticket while GitHub Pages is the top-level
    // site. This makes the browser store the Partitioned API cookie in the
    // same cookie partition used by all subsequent TornadoMC API requests.
    if (discordResult === 'complete' && discordTicket) {
      query.delete('discord');
      query.delete('ticket');
      hashQuery.delete('discord-ticket');
      const cleanUrl = window.location.pathname
        + (query.toString() ? '?' + query.toString() : '')
        + (hashQuery.toString() ? '#' + hashQuery.toString() : '');
      window.history.replaceState({}, '', cleanUrl);

      try {
        const completion = await request('/api/auth/discord/complete', {
          method: 'POST',
          body: JSON.stringify({ ticket: discordTicket })
        });
        if (typeof completion.csrfToken === 'string' && completion.csrfToken) {
          csrfToken = completion.csrfToken;
        }
        if (completion.user) {
          user = completion.user;
          showMessage('Zalogowano przez Discord. Konto jest gotowe do użycia.');
        } else if (completion.linked) {
          showMessage('Konto Discord zostało połączone.');
        } else if (completion.joined) {
          showMessage('Zgoda Discord została odświeżona. Bot może teraz dodać Cię na serwer TornadoMC.');
        } else {
          throw new Error('Serwer nie potwierdził zakończenia logowania Discord.');
        }
      } catch (error) {
        showMessage(error instanceof Error
          ? error.message
          : 'Nie udało się dokończyć logowania Discord. Rozpocznij próbę ponownie.');
      }
    } else if (query.has('discord')) {
      const discordMessages = {
        linked: 'Konto Discord zostało połączone.',
        'logged-in': 'Zalogowano przez Discord. Konto jest gotowe do użycia.',
        'email-not-verified': 'Discord nie zwrócił potwierdzonego adresu e-mail. Zweryfikuj e-mail w Discordzie i spróbuj ponownie.',
        'email-in-use': 'Ten adres e-mail jest już przypisany do innego konta TornadoMC.',
        'guild-join-failed': 'Discord nie przyznał uprawnienia do dołączenia na serwer. Spróbuj ponownie i zaakceptuj prośbę o dostęp.',
        error: 'Nie udało się zalogować lub połączyć konta Discord.'
      };
      showMessage(discordMessages[discordResult] || discordMessages.error);

      query.delete('discord');
      query.delete('ticket');
      const cleanUrl = window.location.pathname
        + (query.toString() ? '?' + query.toString() : '')
        + window.location.hash;
      window.history.replaceState({}, '', cleanUrl);
    }

    try {
      const data = await request('/api/auth/session');
      if (!data || typeof data !== 'object') throw new Error('Serwer zwrócił niepoprawną odpowiedź sesji.');
      user = data.user || null;
      render();
    } catch (error) {
      showMessage(error instanceof Error ? error.message : 'Nie można sprawdzić sesji.');
      status.textContent = 'Logowanie niedostępne';
    }
  }

  initialize();
})();

;

(function () {
  'use strict';

  if (window.__TORNADOMC_MINECRAFT_PROFILE__) return;
  window.__TORNADOMC_MINECRAFT_PROFILE__ = true;

  const apiBase = String(window.TORNADOMC_AUTH_API || '').replace(/\/$/, '');

  function installMinecraftSection() {
    const modal = document.getElementById('tornadomc-account-modal');
    const card = modal && modal.querySelector('.tc-account-pro-card');

    if (!card || card.querySelector('#tc-account-minecraft-section')) return;

    const section = document.createElement('section');
    section.id = 'tc-account-minecraft-section';
    section.className = 'tc-account-section';

    const style = document.createElement('style');
    style.textContent = [
      '#tc-account-minecraft-section .tc-mc-status{margin:8px 0 12px;color:#91a9ba;font-size:12px;line-height:1.6;overflow-wrap:anywhere}',
      '#tc-account-minecraft-section .tc-mc-profile-link{display:flex;align-items:center;gap:12px;width:100%;margin:8px 0 12px;padding:11px 13px;border:1px solid rgba(99,230,163,.38);border-radius:10px;background:rgba(35,120,82,.15);color:#eafaf2;text-decoration:none;font-size:13px;font-weight:900}',
      '#tc-account-minecraft-section .tc-mc-profile-link[hidden]{display:none!important}',
      '#tc-account-minecraft-section .tc-mc-profile-link img{width:34px;height:34px;image-rendering:pixelated;border-radius:6px;background:#10232f}',
      '#tc-account-minecraft-section .tc-mc-profile-link span{flex:1;min-width:0;overflow-wrap:anywhere}',
      '#tc-account-minecraft-section .tc-mc-profile-link:hover{border-color:#63e6a3;background:rgba(35,120,82,.24)}',
      '#tc-account-minecraft-section .tc-mc-form{display:grid;gap:10px}',
      '#tc-account-minecraft-section .tc-mc-input{width:100%;box-sizing:border-box;border:1px solid #31566b;border-radius:9px;background:#07131d;color:#fff;padding:13px;font:800 16px Consolas,monospace;letter-spacing:1.5px;text-align:center;text-transform:uppercase}',
      '#tc-account-minecraft-section .tc-mc-submit{width:100%;border:0;border-radius:9px;padding:13px;background:linear-gradient(110deg,#5bd8fa,#688eff);color:#07131d;font-weight:900;cursor:pointer}',
      '#tc-account-minecraft-section .tc-mc-submit:disabled{opacity:.6;cursor:wait}'
    ].join('');
    section.appendChild(style);

    const heading = document.createElement('h3');
    heading.textContent = 'Minecraft info';
    section.appendChild(heading);

    const status = document.createElement('p');
    status.className = 'tc-mc-status';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    status.textContent = 'Sprawdzam połączenie...';
    section.appendChild(status);

    const profileLink = document.createElement('a');
    profileLink.className = 'tc-mc-profile-link';
    profileLink.hidden = true;
    const profileAvatar = document.createElement('img');
    profileAvatar.alt = 'Skin połączonego konta Minecraft';
    profileAvatar.width = 34;
    profileAvatar.height = 34;
    const profileLinkText = document.createElement('span');
    profileLink.append(profileAvatar, profileLinkText);
    section.appendChild(profileLink);

    function showLinkedMinecraft(username, uuid) {
      const name = String(username || '').trim();
      const identity = name || String(uuid || '').trim();
      setStatus('Połączono konto Minecraft: ' + identity + '.', '#63e6a3');
      profileAvatar.src = 'https://mc-heads.net/avatar/' + encodeURIComponent(identity) + '/40';
      profileLink.href = './player.html';
      profileLinkText.textContent = 'Mój profil Minecraft: ' + identity + ' →';
      profileLink.hidden = false;
      form.hidden = true;
    }

    const form = document.createElement('form');
    form.className = 'tc-mc-form';
    form.hidden = true;

    const label = document.createElement('label');
    label.textContent = 'Kod wygenerowany w grze przez /strona';
    form.appendChild(label);

    const input = document.createElement('input');
    input.className = 'tc-mc-input';
    input.type = 'text';
    input.maxLength = 14;
    input.autocomplete = 'one-time-code';
    input.placeholder = 'TM-ABCDE-FGHIJ';
    input.required = true;
    form.appendChild(input);

    const submit = document.createElement('button');
    submit.className = 'tc-mc-submit';
    submit.type = 'submit';
    submit.textContent = 'Połącz konto Minecraft';
    form.appendChild(submit);

    section.appendChild(form);
    const accountDetails = card.querySelector('.tc-account-section');
    if (accountDetails) accountDetails.after(section);
    else card.appendChild(section);

    function setStatus(message, color) {
      status.textContent = message;
      if (color) status.style.color = color;
    }

    async function getSession() {
      if (!apiBase) {
        throw new Error('Brak konfiguracji API strony.');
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
        showLinkedMinecraft(user.minecraftUsername, user.minecraftUuid);
      } else {
        setStatus(
          'Nie masz jeszcze połączonego konta Minecraft. Wejdź na serwer, wpisz /strona, kliknij zieloną wełnę i wpisz otrzymany kod poniżej.',
          '#91a9ba'
        );
        form.hidden = false;
      }
    }).catch((error) => {
      if (!section.isConnected) return;
      setStatus(error.message || 'Nie udało się sprawdzić konta.', '#ffb36b');
      form.hidden = false;
    });

    input.addEventListener('input', () => {
      const raw = input.value
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .replace(/^TM/, '')
        .slice(0, 10);

      input.value = raw
        ? 'TM-' + raw.slice(0, 5) +
          (raw.length > 5 ? '-' + raw.slice(5) : '')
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

        showLinkedMinecraft(minecraft.username, minecraft.uuid);
        input.value = '';
        form.hidden = true;
      } catch (error) {
        setStatus(error.message || 'Nie udało się połączyć konta.', '#ffb36b');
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
