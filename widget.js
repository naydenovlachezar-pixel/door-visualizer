/* Door visualizer widget for a store's product pages.
 *
 * One line in the product template (Shopify: sections/main-product.liquid or theme.liquid):
 *   <script src="https://doors.tiletry.com/widget.js" data-store="floordecor" async></script>
 * Puts a "Пробвай в стаята си" button under the add-to-cart form of every door the visualizer has,
 * and opens the visualizer over the page with that door and the colour (variant) picked on the page.
 * Optional: <div data-tiletry-doors></div> where the button should go; data-door="<handle>" on the
 * script tag (instead of reading it from /products/<handle>); data-label for the button text.
 */
(function () {
  if (window.__tiletryDoors) return; window.__tiletryDoors = true;
  var me = document.currentScript || document.querySelector('script[src*="widget.js"][data-store]');
  var BASE = me ? new URL(me.src).origin : 'https://doors.tiletry.com';
  // ?ref= on the page wins (test links), else the store's own name
  var STORE = new URLSearchParams(location.search).get('ref') || (me && me.getAttribute('data-store')) || '';
  var LABEL = (me && me.getAttribute('data-label')) || 'Пробвай в стаята си';

  // anonymous, per browser on the store's site: how many product pages showed the button and how many clicked it
  var VISITOR = '';
  try { VISITOR = localStorage.getItem('tt-doors-visitor') || Math.random().toString(36).slice(2, 12); localStorage.setItem('tt-doors-visitor', VISITOR); } catch (e) { /* private mode */ }
  function track(kind, door) {
    try {
      fetch(BASE + '/api/event', { method: 'POST', mode: 'no-cors', keepalive: true, headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({ kind: kind, ref: STORE, visitor: VISITOR, door: door }) }).catch(function () {});
    } catch (e) { /* stats never break the store's page */ }
  }

  function handle() {
    if (me && me.getAttribute('data-door')) return me.getAttribute('data-door');
    var m = /\/products\/([^/?#]+)/.exec(location.pathname);
    return m ? decodeURIComponent(m[1]) : null;
  }
  function variant() {
    var f = document.querySelector('form[action*="/cart/add"] [name="id"]');
    var v = (f && f.value) || new URLSearchParams(location.search).get('variant');
    return v && /^\d+$/.test(v) ? v : null;
  }

  var css = '.tt-doors-btn{display:flex;align-items:center;justify-content:center;gap:10px;width:100%;margin:12px 0;padding:14px 18px;' +
    'border:2px solid #1f1d1a;border-radius:999px;background:#fff;color:#1f1d1a;font:600 15px/1.2 system-ui,-apple-system,"Segoe UI",sans-serif;cursor:pointer;transition:background .15s,color .15s}' +
    '.tt-doors-btn:hover{background:#1f1d1a;color:#fff}.tt-doors-btn svg{width:22px;height:22px;flex:none}' +
    '.tt-doors-modal{position:fixed;inset:0;z-index:2147483000;background:rgba(20,18,16,.55);display:flex;align-items:center;justify-content:center;padding:2vh 2vw}' +
    '.tt-doors-modal iframe{width:100%;max-width:1400px;height:100%;border:0;border-radius:14px;background:#f6f4f0;box-shadow:0 20px 60px rgba(0,0,0,.35)}' +
    '@media(max-width:700px){.tt-doors-modal{padding:0}.tt-doors-modal iframe{border-radius:0}}';
  var ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M6 21V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17"/><path d="M3 21h18"/><circle cx="15" cy="12" r=".9" fill="currentColor"/></svg>';

  function open(h) {
    var qs = new URLSearchParams({ embed: '1', door: variant() || h });
    if (STORE) qs.set('ref', STORE);
    var m = document.createElement('div');
    m.className = 'tt-doors-modal';
    m.innerHTML = '<iframe allow="camera" title="Врата в моята стая"></iframe>';
    m.querySelector('iframe').src = BASE + '/?' + qs;
    m.addEventListener('click', function (e) { if (e.target === m) close(); });
    document.body.appendChild(m);
    var overflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    function close() { m.remove(); document.documentElement.style.overflow = overflow; window.removeEventListener('message', onMsg); document.removeEventListener('keydown', onKey); }
    function onMsg(e) { if (e.origin === BASE && e.data && e.data.type === 'tiletry-doors-close') close(); }
    function onKey(e) { if (e.key === 'Escape') close(); }
    window.addEventListener('message', onMsg);
    document.addEventListener('keydown', onKey);
  }

  function start() {
    var h = handle(); if (!h) return;
    fetch(BASE + '/handles.json').then(function (r) { return r.json(); }).then(function (list) {
      if (list.indexOf(h) < 0) return; // not a door we have
      var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'tt-doors-btn'; b.innerHTML = ICON + '<span></span>';
      b.querySelector('span').textContent = LABEL;
      b.onclick = function () { track('button', variant() ? 'fd-' + variant() : h); open(h); };
      var spot = document.querySelector('[data-tiletry-doors]');
      var form = document.querySelector('form[action*="/cart/add"]');
      if (spot) spot.appendChild(b);
      else if (form) form.parentNode.insertBefore(b, form.nextSibling);
      else return;
      track('widget', h);
    }).catch(function () {});
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
