'use strict';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const api = window.vault;

const S = {
  screen: 'lock', items: [], folders: ['General'], settings: { autoLockMin: 5, clipboardSec: 20, blockCapture: true },
  filter: 'all', folder: null, q: '', twofa: false, mustChange: false
};

const ICONS = {
  key: '<circle cx="7.5" cy="15.5" r="4.5"/><path d="M10.7 12.3 21 2M16 7l3 3M14 9l2 2"/>',
  note: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>',
  file: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/>',
  video: '<rect x="2" y="5" width="14" height="14" rx="2"/><path d="m22 8-6 4 6 4z"/>',
  audio: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  star: '<path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
  eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/>',
  download: '<path d="M12 3v12m0 0-4-4m4 4 4-4M4 21h16"/>',
  upload: '<path d="M12 15V3m0 0L8 7m4-4 4 4M4 21h16"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  grid: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>'
};
const ic = n => `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[n] || ''}</svg>`;

function toast(msg, bad) {
  const t = $('#toast');
  t.textContent = msg; t.className = 'show' + (bad ? ' bad' : '');
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.className = ''), 3400);
}
const fmtSize = n => { const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; while (n >= 1024 && i < 4) { n /= 1024; i++; } return (i ? n.toFixed(1) : n) + ' ' + u[i]; };
const mimeOf = it => it.mime || '';
const cat = it => it.kind === 'login' ? 'login' : it.kind === 'note' ? 'note'
  : mimeOf(it).startsWith('image/') ? 'image' : mimeOf(it).startsWith('video/') ? 'video'
  : mimeOf(it).startsWith('audio/') ? 'audio' : 'doc';
const catIcon = { login: 'key', note: 'note', image: 'image', video: 'video', audio: 'audio', doc: 'file' };
const CATS = [['all', 'All items', 'grid'], ['fav', 'Favorites', 'star'], ['login', 'Passwords', 'key'], ['note', 'Notes', 'note'],
  ['image', 'Images', 'image'], ['video', 'Videos', 'video'], ['audio', 'Audio', 'audio'], ['doc', 'Files', 'file']];

function genPass(n = 20) {
  const cs = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*-_=+?';
  const lim = 256 - (256 % cs.length);
  let out = '';
  while (out.length < n) {
    for (const x of crypto.getRandomValues(new Uint8Array(32))) if (x < lim && out.length < n) out += cs[x % cs.length];
  }
  return out;
}

/* ---------- modal helpers ---------- */
function modal(title, html, { wide = false, locked = false } = {}) {
  const m = document.createElement('div');
  m.className = 'overlay';
  m.innerHTML = `<div class="modal ${wide ? 'wide' : ''}"><div class="mh"><h3>${esc(title)}</h3>${locked ? '' : `<button class="icon" data-close>${ic('x')}</button>`}</div><div class="mb">${html}</div></div>`;
  document.body.appendChild(m);
  m.close = () => { m.remove(); m.onclose?.(); };
  m.addEventListener('mousedown', e => { if (!locked && e.target === m) m.close(); });
  $$('[data-close]', m).forEach(b => b.addEventListener('click', m.close));
  return m;
}
function askText(title, label, val = '') {
  return new Promise(res => {
    const m = modal(title, `<form><label>${esc(label)}</label><input id="at" value="${esc(val)}"><div class="row end"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">OK</button></div></form>`);
    $('#at', m).focus();
    $$('[data-close]', m).forEach(b => b.addEventListener('click', () => res(null)));
    $('form', m).onsubmit = e => { e.preventDefault(); const v = $('#at', m).value.trim(); m.close(); res(v || null); };
  });
}
function confirmBox(msg) {
  return new Promise(res => {
    const m = modal('Confirm', `<p>${esc(msg)}</p><div class="row end"><button class="btn" data-close>Cancel</button><button class="btn danger" id="yes">Delete</button></div>`);
    $$('[data-close]', m).forEach(b => b.addEventListener('click', () => res(false)));
    $('#yes', m).onclick = () => { m.close(); res(true); };
  });
}

/* ---------- state ---------- */
async function syncStatus() {
  const st = await api.status();
  S.settings = st.settings; S.twofa = st.twofa; S.mustChange = st.mustChange;
  return st;
}
async function refresh() {
  const d = await api.list();
  S.items = d.items; S.folders = d.folders;
  if (S.folder && !S.folders.includes(S.folder)) S.folder = null;
  renderMain();
}

/* ---------- auto-lock ---------- */
let idleT;
function armIdle() {
  clearTimeout(idleT);
  const m = S.settings.autoLockMin;
  if (S.screen === 'main' && m > 0) idleT = setTimeout(doLock, m * 60000);
}
['mousemove', 'keydown', 'mousedown', 'wheel'].forEach(e => addEventListener(e, armIdle, { passive: true }));
async function doLock() {
  clearTimeout(idleT);
  try { await api.lock(); } catch {}
  $$('.overlay').forEach(x => x.remove());
  S.items = []; S.q = ''; S.filter = 'all'; S.folder = null;
  await syncStatus();
  renderLock();
}

/* ---------- lock + recovery screens ---------- */
function renderLock() {
  S.screen = 'lock';
  $('#app').innerHTML = `<div class="center"><form id="lf" class="panel auth">
    <img class="logo" src="logo.svg"><h1>VAULT</h1><p class="sub">ENCRYPTED STORAGE // LOCKED</p>
    <input id="pw" type="password" placeholder="Master password" autocomplete="off">
    ${S.mustChange ? '<p class="hint">First run: the password is <code>default</code>. You will be asked to change it.</p>' : ''}
    <button class="btn primary" type="submit">Unlock</button>
    <button class="link" type="button" id="fg">Forgot password?</button>
    <p class="err" id="err"></p></form></div>`;
  $('#pw').focus();
  $('#fg').onclick = renderRecover;
  $('#lf').onsubmit = async e => {
    e.preventDefault();
    const b = $('#lf button[type=submit]');
    b.disabled = true; b.textContent = 'Deriving key…';
    try {
      await api.unlock($('#pw').value);
      await syncStatus();
      S.screen = 'main';
      await refresh();
      armIdle();
      if (S.mustChange) openChangePw(true);
    } catch (err) {
      $('#err').textContent = err.message;
      b.disabled = false; b.textContent = 'Unlock';
      $('#pw').select();
    }
  };
}

function renderRecover() {
  S.screen = 'recover';
  $('#app').innerHTML = `<div class="center"><form id="rf" class="panel auth" style="text-align:left">
    <h1 style="font-size:17px;text-align:center">RESET PASSWORD</h1>
    <p class="sub" style="text-align:center">REQUIRES 2FA CODE + RECOVERY KEY</p>
    <label>Recovery key</label><input id="r-rk" placeholder="XXXX-XXXX-XXXX-…" autocomplete="off">
    <label>6-digit authenticator code</label><input id="r-code" maxlength="6" inputmode="numeric" placeholder="000000" autocomplete="off">
    <label>New password (min 8)</label><input id="r-n1" type="password" autocomplete="off">
    <label>Repeat new password</label><input id="r-n2" type="password" autocomplete="off">
    <p class="err" id="err"></p>
    <button class="btn primary" type="submit">Reset &amp; unlock</button>
    <button class="link" type="button" id="bk">← Back</button></form></div>`;
  $('#bk').onclick = renderLock;
  $('#rf').onsubmit = async e => {
    e.preventDefault();
    if ($('#r-n1').value !== $('#r-n2').value) return ($('#err').textContent = 'Passwords do not match');
    const b = $('#rf button[type=submit]'); b.disabled = true; b.textContent = 'Working…';
    try {
      await api.recover($('#r-rk').value, $('#r-code').value, $('#r-n1').value);
      await syncStatus(); S.screen = 'main'; await refresh(); armIdle();
      toast('Password reset');
    } catch (err) { $('#err').textContent = err.message; b.disabled = false; b.textContent = 'Reset & unlock'; }
  };
}

/* ---------- main UI ---------- */
function visible() {
  const q = S.q.toLowerCase();
  return S.items.filter(it => {
    if (S.folder && it.folder !== S.folder) return false;
    if (S.filter === 'fav' && !it.fav) return false;
    if (!['all', 'fav'].includes(S.filter) && cat(it) !== S.filter) return false;
    if (q && !`${it.name} ${it.username || ''} ${it.url || ''}`.toLowerCase().includes(q)) return false;
    return true;
  }).sort((a, b) => b.modified - a.modified);
}

function renderMain() {
  if (S.screen !== 'main') return;
  const count = k => S.items.filter(i => k === 'all' ? true : k === 'fav' ? i.fav : cat(i) === k).length;
  $('#app').innerHTML = `<div class="shell">
    <aside>
      <div class="brand"><img src="logo.svg"><div><b>VAULT</b><small>SECURE STORAGE</small></div></div>
      ${CATS.map(([k, n, i]) => `<div class="nav ${S.filter === k ? 'on' : ''}" data-act="filter" data-v="${k}">${ic(i)} ${n}<span class="n">${count(k)}</span></div>`).join('')}
      <div class="side-h">FOLDERS <button data-act="addFolder" title="New folder">${ic('plus')}</button></div>
      <div class="nav ${S.folder === null ? 'on' : ''}" data-act="folder" data-v="">${ic('folder')} Everywhere</div>
      ${S.folders.map(f => `<div class="nav ${S.folder === f ? 'on' : ''}" data-act="folder" data-v="${esc(f)}">${ic('folder')} ${esc(f)}<span class="n">${S.items.filter(i => i.folder === f).length}</span>${f === 'General' ? '' : `<button class="x" data-act="delFolder" data-v="${esc(f)}">${ic('x')}</button>`}</div>`).join('')}
      <div class="side-foot">
        <button class="btn" data-act="settings">${ic('sliders')} Settings</button>
        <button class="btn" data-act="lock">${ic('lock')} Lock now</button>
      </div>
    </aside>
    <main>
      <header>
        <div class="search">${ic('search')}<input id="q" placeholder="Search vault…" value="${esc(S.q)}"></div>
        <div class="actions">
          <button class="btn primary" data-act="import">${ic('upload')} Add files</button>
          <button class="btn" data-act="newLogin">${ic('key')} Login</button>
          <button class="btn" data-act="newNote">${ic('note')} Note</button>
        </div>
      </header>
      <section id="list"></section>
    </main></div><div id="drop">DROP FILES TO ENCRYPT</div>`;
  $('#q').oninput = e => { S.q = e.target.value; renderList(); };
  renderList();
}

function card(it) {
  const c = cat(it);
  const thumb = c === 'image' && it.size < 8e6 ? `<img loading="lazy" src="vault://file/${it.id}">` : `<div class="gl">${ic(catIcon[c])}</div>`;
  const sub = it.kind === 'file' ? `${fmtSize(it.size)} · ${esc(it.folder)}` : it.kind === 'login' ? esc(it.username || it.url || '—') : 'Secure note';
  return `<div class="card" data-act="open" data-id="${it.id}"><div class="th">${thumb}${it.fav ? `<span class="fav">${ic('star')}</span>` : ''}</div><div class="nm" title="${esc(it.name)}">${esc(it.name)}</div><div class="sb">${sub}</div></div>`;
}
function renderList() {
  const v = visible();
  $('#list').innerHTML = v.length ? v.map(card).join('')
    : `<div class="empty">${ic('lock')}<p>${S.items.length ? 'NOTHING MATCHES' : 'VAULT IS EMPTY<br>Drop files here or use the buttons above'}</p></div>`;
}

/* ---------- item dialogs ---------- */
const folderSelect = sel => `<select id="f-folder">${S.folders.map(f => `<option ${f === sel ? 'selected' : ''}>${esc(f)}</option>`).join('')}</select>`;

function editItem(kind, it) {
  const isNew = !it;
  it = it || { folder: S.folder || 'General' };
  const body = kind === 'login' ? `
    <label>Title</label><input id="f-name" value="${esc(it.name)}">
    <label>Username / email</label><input id="f-user" value="${esc(it.username)}" autocomplete="off">
    <label>Password</label><div class="row"><input id="f-pass" type="password" value="${esc(it.password)}" autocomplete="off">
      <button class="btn sm" type="button" id="b-eye">${ic('eye')}</button><button class="btn sm" type="button" id="b-gen">Generate</button><button class="btn sm" type="button" id="b-cp">${ic('copy')}</button></div>
    <label>Website</label><input id="f-url" value="${esc(it.url)}">
    <label>Notes</label><textarea id="f-notes" rows="3">${esc(it.notes)}</textarea>`
    : `<label>Title</label><input id="f-name" value="${esc(it.name)}"><label>Note</label><textarea id="f-text" rows="11">${esc(it.text)}</textarea>`;
  const m = modal(`${isNew ? 'New' : 'Edit'} ${kind === 'login' ? 'login' : 'note'}`,
    `${body}<label>Folder</label>${folderSelect(it.folder)}
     <div class="row between">${isNew ? '<span></span>' : `<button class="btn danger" id="b-del">${ic('trash')} Delete</button>`}
     <div class="row"><button class="btn" data-close>Cancel</button><button class="btn primary" id="b-save">Save</button></div></div>`,
    { wide: kind === 'note' });
  if (kind === 'login') {
    $('#b-eye', m).onclick = () => { const p = $('#f-pass', m); p.type = p.type === 'password' ? 'text' : 'password'; };
    $('#b-gen', m).onclick = () => { const p = $('#f-pass', m); p.value = genPass(); p.type = 'text'; };
    $('#b-cp', m).onclick = async () => { await api.copy($('#f-pass', m).value, S.settings.clipboardSec); toast(`Copied · clears in ${S.settings.clipboardSec}s`); };
  }
  $('#b-save', m).onclick = async () => {
    const d = { kind, name: $('#f-name', m).value.trim() || 'Untitled', folder: $('#f-folder', m).value };
    if (kind === 'login') Object.assign(d, { username: $('#f-user', m).value, password: $('#f-pass', m).value, url: $('#f-url', m).value, notes: $('#f-notes', m).value });
    else d.text = $('#f-text', m).value;
    try { isNew ? await api.addItem(d) : await api.updateItem(it.id, d); m.close(); await refresh(); toast('Saved'); }
    catch (e) { toast(e.message, true); }
  };
  if (!isNew) $('#b-del', m).onclick = async () => {
    if (!(await confirmBox(`Delete "${it.name}" permanently?`))) return;
    try { await api.removeItem(it.id); m.close(); await refresh(); } catch (e) { toast(e.message, true); }
  };
}

function openFile(it) {
  const url = `vault://file/${it.id}`, c = cat(it);
  let prev;
  if (c === 'image') prev = `<img class="prev" src="${url}">`;
  else if (c === 'video') prev = `<video class="prev" src="${url}" controls></video>`;
  else if (c === 'audio') prev = `<div class="nopv"><audio src="${url}" controls style="width:100%"></audio></div>`;
  else if ((mimeOf(it).startsWith('text/') || mimeOf(it) === 'application/json') && it.size < 512 * 1024) prev = '<pre class="txt" id="tp">Loading…</pre>';
  else prev = `<div class="nopv">${ic('file')}<p>No in-app preview for this type. Use Export to open it.</p></div>`;
  let fav = !!it.fav;
  const m = modal(it.name, `${prev}
    <label>Name</label><input id="f-name" value="${esc(it.name)}">
    <label>Folder</label>${folderSelect(it.folder)}
    <p class="sb" style="margin-top:10px">${esc(it.mime)} · ${fmtSize(it.size)} · added ${new Date(it.created).toLocaleString()}</p>
    <div class="row between"><button class="btn danger" id="b-del">${ic('trash')} Delete</button>
      <div class="row"><button class="btn" id="b-fav">${ic('star')} <span>${fav ? 'Unfavorite' : 'Favorite'}</span></button>
      <button class="btn" id="b-exp">${ic('download')} Export</button><button class="btn primary" id="b-save">Save</button></div></div>`, { wide: true });
  if ($('#tp', m)) fetch(url).then(r => r.text()).then(t => ($('#tp', m).textContent = t)).catch(() => ($('#tp', m).textContent = 'Preview failed'));
  $('#b-fav', m).onclick = e => { fav = !fav; e.currentTarget.querySelector('span').textContent = fav ? 'Unfavorite' : 'Favorite'; };
  $('#b-save', m).onclick = async () => {
    try { await api.updateItem(it.id, { name: $('#f-name', m).value.trim() || it.name, folder: $('#f-folder', m).value, fav }); m.close(); await refresh(); } catch (e) { toast(e.message, true); }
  };
  $('#b-exp', m).onclick = async () => { try { if (await api.exportItem(it.id)) toast('Exported (decrypted copy)'); } catch (e) { toast(e.message, true); } };
  $('#b-del', m).onclick = async () => {
    if (!(await confirmBox(`Delete "${it.name}" permanently?`))) return;
    try { await api.removeItem(it.id); m.close(); await refresh(); } catch (e) { toast(e.message, true); }
  };
}

/* ---------- settings ---------- */
function openChangePw(forced) {
  const m = modal(forced ? 'Set a new master password' : 'Change password', `
    ${forced ? '<p class="hint">You are using the default password. Choose your own to continue.</p>' : ''}
    <label>Current password</label><input id="p0" type="password" ${forced ? 'placeholder="default"' : ''}>
    <label>New password (min 8)</label><input id="p1" type="password">
    <label>Repeat new password</label><input id="p2" type="password">
    <div class="row end">${forced ? '' : '<button class="btn" data-close>Cancel</button>'}<button class="btn primary" id="ok">Change password</button></div>`, { locked: forced });
  $('#ok', m).onclick = async () => {
    if ($('#p1', m).value !== $('#p2', m).value) return toast('Passwords do not match', true);
    try { await api.changePassword($('#p0', m).value, $('#p1', m).value); await syncStatus(); m.close(); toast('Password changed'); }
    catch (e) { toast(e.message, true); }
  };
}

function renderTf(m) {
  const box = $('#tf', m);
  if (S.twofa) {
    box.innerHTML = `<p class="ok">● 2FA recovery is ON</p><input id="tf-pw" type="password" placeholder="Master password to disable"><button class="btn danger" id="tf-off">Disable 2FA</button>`;
    $('#tf-off', m).onclick = async () => {
      try { await api.twofaDisable($('#tf-pw', m).value); await syncStatus(); renderTf(m); toast('2FA disabled'); } catch (e) { toast(e.message, true); }
    };
    return;
  }
  box.innerHTML = `<p>Adds a way back in if you forget the password: authenticator code + one-time recovery key.</p><button class="btn" id="tf-on">Enable 2FA</button>`;
  $('#tf-on', m).onclick = async () => {
    try {
      const d = await api.twofaBegin();
      await api.qrMode(true);
      box.innerHTML = `<div class="qr"><img src="${d.qr}"><div>
        <p>1. Scan with your authenticator app, or type this key:</p><code class="sel">${esc(d.secret)}</code>
        <p>2. Save this <b>recovery key</b> somewhere safe. It is shown only once:</p><code class="sel big">${esc(d.recoveryKey)}</code>
        <button class="btn sm" id="tf-cpk">${ic('copy')} Copy recovery key</button>
        <p>3. Enter the 6-digit code to confirm:</p>
        <div class="row"><input id="tf-code" maxlength="6" inputmode="numeric" placeholder="000000"><button class="btn primary sm" id="tf-ok">Confirm</button></div></div></div>`;
      $('#tf-cpk', m).onclick = async () => { await api.copy(d.recoveryKey, 30); toast('Copied · clears in 30s'); };
      $('#tf-ok', m).onclick = async () => {
        try { await api.twofaConfirm($('#tf-code', m).value); await api.qrMode(false); await syncStatus(); renderTf(m); toast('2FA enabled'); } catch (e) { toast(e.message, true); }
      };
    } catch (e) { toast(e.message, true); }
  };
}

async function openSettings() {
  await syncStatus();
  const m = modal('Settings', `
    <div class="sec"><h4>${ic('key')} Master password</h4><button class="btn" id="s-pw">Change password…</button></div>
    <div class="sec"><h4>${ic('lock')} Two-factor recovery</h4><div id="tf"></div></div>
    <div class="sec"><h4>${ic('sliders')} Preferences</h4>
      <label>Auto-lock after (minutes, 0 = off)</label><input id="s-al" type="number" min="0" max="240" value="${S.settings.autoLockMin}">
      <label>Clear clipboard after (seconds)</label><input id="s-cb" type="number" min="5" max="300" value="${S.settings.clipboardSec}">
      <label class="chk"><input id="s-bc" type="checkbox" ${S.settings.blockCapture ? 'checked' : ''}> Block screenshots / screen recording of this window</label>
      <button class="btn" id="s-save">Save preferences</button></div>
    <p class="foot">AES-256-GCM · scrypt N=2¹⁷ · data lives in ./data</p>`, { wide: true });
  renderTf(m);
  m.onclose = () => api.qrMode(false).catch(() => {});
  $('#s-pw', m).onclick = () => openChangePw(false);
  $('#s-save', m).onclick = async () => {
    try {
      await api.setSettings({ autoLockMin: Number($('#s-al', m).value), clipboardSec: Number($('#s-cb', m).value), blockCapture: $('#s-bc', m).checked });
      await syncStatus(); armIdle(); toast('Preferences saved');
    } catch (e) { toast(e.message, true); }
  };
}

/* ---------- import ---------- */
async function doImport(paths) {
  if (!paths.length) return;
  toast('Encrypting…');
  try {
    const n = await api.importPaths(paths, S.folder || 'General');
    await refresh();
    toast(`${n} file${n === 1 ? '' : 's'} encrypted`);
  } catch (e) { toast(e.message, true); }
}

/* ---------- events ---------- */
const ACTIONS = {
  filter: el => { S.filter = el.dataset.v; renderMain(); },
  folder: el => { S.folder = el.dataset.v || null; renderMain(); },
  addFolder: async () => { const n = await askText('New folder', 'Folder name'); if (n) { await api.addFolder(n); await refresh(); } },
  delFolder: async el => {
    if (await confirmBox(`Delete folder "${el.dataset.v}"? Items move to General.`)) { await api.deleteFolder(el.dataset.v); await refresh(); }
  },
  settings: () => openSettings(),
  lock: () => doLock(),
  import: async () => doImport(await api.pickFiles()),
  newLogin: () => editItem('login'),
  newNote: () => editItem('note'),
  open: async el => { const it = await api.get(el.dataset.id); it.kind === 'file' ? openFile(it) : editItem(it.kind, it); }
};
document.addEventListener('click', async e => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  e.stopPropagation();
  try { await ACTIONS[el.dataset.act]?.(el); } catch (err) { toast(err.message, true); }
});

let dragDepth = 0;
addEventListener('dragenter', e => { e.preventDefault(); if (S.screen === 'main') { dragDepth++; $('#drop')?.classList.add('on'); } });
addEventListener('dragover', e => e.preventDefault());
addEventListener('dragleave', () => { if (S.screen === 'main' && --dragDepth <= 0) { dragDepth = 0; $('#drop')?.classList.remove('on'); } });
addEventListener('drop', e => {
  e.preventDefault(); dragDepth = 0; $('#drop')?.classList.remove('on');
  if (S.screen !== 'main') return;
  doImport([...e.dataTransfer.files].map(f => api.pathFor(f)).filter(Boolean));
});

(async () => {
  const st = await syncStatus();
  if (st.unlocked) { S.screen = 'main'; await refresh(); armIdle(); } else renderLock();
})();
