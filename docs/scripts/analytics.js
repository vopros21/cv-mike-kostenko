// Cloudflare Web Analytics for https://singledev.eu (no cookies): adds one beacon per page load.
// Skipped on any other host, in an automated browser (navigator.webdriver) and in a browser that opted out:
// ?analytics=off stores "singledev:no-analytics" = "1" in localStorage, ?analytics=on removes it.
// Same approach as pnct-map (web/src/analytics.ts). The token is public: it is part of every page view.
// Never on /o/ (its address can hold private note names) nor in pdf/cv.html: tests/analytics.test.mjs.
(function () {
  'use strict';

  var HOST = 'singledev.eu';
  var KEY = 'singledev:no-analytics';
  var TOKEN = '183e13f61d00471ab848cc7be7e284c2';
  var BEACON = 'https://static.cloudflareinsights.com/beacon.min.js';

  function optedOut() {
    try { return localStorage.getItem(KEY) === '1'; } catch (e) { return false; } // no storage: nothing was ever stored
  }

  // Applies ?analytics=off|on and takes it out of the URL. The other parameters stay as they were typed, and so does the #hash.
  function takeChoice() {
    var parts = location.search.slice(1).split('&');
    var mine = parts.filter(function (p) { return /^analytics=/.test(p); });
    var choice = (/^analytics=(off|on)$/.exec(mine[0] || '') || [])[1];
    if (!choice) return;
    var saved = true;
    try {
      if (choice === 'off') localStorage.setItem(KEY, '1'); else localStorage.removeItem(KEY);
    } catch (e) { saved = false; }
    var rest = parts.filter(function (p) { return !/^analytics=/.test(p); }).join('&');
    history.replaceState(history.state, '', location.pathname + (rest ? '?' + rest : '') + location.hash);
    var text = /^pt/i.test(document.documentElement.lang)
      ? { failed: 'Este navegador não deixou o site guardar a sua escolha.', off: 'Estatísticas de visitas desativadas neste navegador.',
          on: 'Estatísticas de visitas ativadas neste navegador.' }
      : { failed: "This browser didn't let the site save your choice.", off: 'Visit statistics are off in this browser.',
          on: 'Visit statistics are on in this browser.' };
    notice(saved ? text[choice] : text.failed);
  }

  function notice(text) {
    var n = document.createElement('p');
    n.className = 'notice';
    n.setAttribute('role', 'status');
    n.textContent = text;
    document.body.appendChild(n);
    setTimeout(function () { n.remove(); }, 5000);
  }

  takeChoice();
  if (location.hostname !== HOST || navigator.webdriver === true || optedOut()) return;
  if (document.querySelector('script[data-cf-beacon]')) return;
  var s = document.createElement('script');
  s.type = 'module';
  s.src = BEACON;
  s.setAttribute('data-cf-beacon', JSON.stringify({ token: TOKEN, spa: false }));
  document.body.appendChild(s);
})();
