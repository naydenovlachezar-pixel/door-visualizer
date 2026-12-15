// Shared by /admin and /outreach: the ADMIN_TOKEN is kept in localStorage after the first login.
window.DV = (() => {
  const KEY = 'dv-admin-token';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  async function api(fn, opts = {}) {
    const r = await fetch(`/api/admin?fn=${fn}${opts.qs || ''}`, {
      method: opts.body ? 'POST' : 'GET',
      headers: { 'X-Admin-Token': localStorage.getItem(KEY) || '', ...(opts.body ? { 'Content-Type': 'application/json' } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined
    });
    if (r.status === 401) { localStorage.removeItem(KEY); login(); throw new Error('token'); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error === 'no_db' ? 'Няма база: добави Neon от Vercel → Storage.' : 'Грешка ' + r.status);
    return j;
  }
  function login(start) {
    if (localStorage.getItem(KEY)) return start && start();
    document.body.innerHTML = `<div class="login card"><h2>Вход</h2><input id="tok" type="password" placeholder="ADMIN_TOKEN"><button id="go">Влез</button><p class="err" id="lerr"></p></div>`;
    const go = () => { const t = document.getElementById('tok').value.trim(); if (!t) return; localStorage.setItem(KEY, t); location.reload(); };
    document.getElementById('go').onclick = go;
    document.getElementById('tok').onkeydown = (e) => { if (e.key === 'Enter') go(); };
  }
  const when = (t) => (t ? new Date(t).toLocaleString('bg-BG', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '–');
  const usd = (v) => '$' + (+v || 0).toFixed(2);
  return { api, login, esc, when, usd };
})();
