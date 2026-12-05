'use strict';
const { app, BrowserWindow, ipcMain, dialog, clipboard, protocol, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');
const QRCode = require('qrcode');
const { Vault } = require('./vault');

// Folder next to the .exe (portable build) or project folder (dev)
const baseDir = process.env.PORTABLE_EXECUTABLE_DIR ||
  (app.isPackaged ? path.dirname(process.execPath) : __dirname);
const dataDir = path.join(baseDir, 'data');
fs.mkdirSync(dataDir, { recursive: true });
if (process.platform === 'win32') execFile('attrib', ['+h', dataDir], () => {});

// Keep Chromium cache/state inside ./data too, nothing in AppData
app.setPath('userData', path.join(dataDir, '.runtime'));
app.setPath('sessionData', path.join(dataDir, '.runtime'));

protocol.registerSchemesAsPrivileged([
  { scheme: 'vault', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }
]);

if (!app.requestSingleInstanceLock()) app.quit();

const vault = new Vault(dataDir);
let win = null;
let clipTimer = null;
let clipText = null;
let qrOpen = false;
function applyCapture() {
  if (win) win.setContentProtection(!!vault.meta.settings.blockCapture && !qrOpen);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1240, height: 800, minWidth: 900, minHeight: 600,
    backgroundColor: '#060b16', title: 'Vault',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#060b16', symbolColor: '#22d3ee', height: 36 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
      devTools: !app.isPackaged
    }
  });
  Menu.setApplicationMenu(null);
  applyCapture();
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => {
  vault.lock();
  if (clipText && clipboard.readText() === clipText) clipboard.clear();
});

app.whenReady().then(async () => {
  await vault.init();

  // vault://file/<id> : decrypts on the fly, in memory only, supports Range (video seeking)
  protocol.handle('vault', async req => {
    try {
      if (!vault.key) return new Response('Locked', { status: 403 });
      const id = new URL(req.url).pathname.replace(/^\//, '');
      if (!/^[0-9a-f]{32}$/.test(id)) return new Response('Bad id', { status: 400 });
      const it = vault.findItem(id);
      const size = it.size;
      const headers = { 'Content-Type': it.mime, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
      if (size === 0) return new Response('', { status: 200, headers });
      const MAXR = 8 * 1024 * 1024;
      let start = 0, end = size - 1, status = 200;
      const rg = req.headers.get('range');
      const m = rg && /bytes=(\d*)-(\d*)/.exec(rg);
      if (m) {
        status = 206;
        if (m[1] === '') { start = Math.max(0, size - Number(m[2])); end = size - 1; }
        else { start = Number(m[1]); end = m[2] ? Number(m[2]) : size - 1; }
        end = Math.min(end, size - 1, start + MAXR - 1);
        headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
      }
      const buf = await vault.readRange(id, start, end);
      headers['Content-Length'] = String(buf.length);
      return new Response(buf, { status, headers });
    } catch (e) {
      return new Response(String(e.message), { status: 500 });
    }
  });

  createWindow();
});

/* ---------- IPC ---------- */
function h(name, fn) {
  ipcMain.handle(name, async (_e, ...a) => {
    try { return { ok: true, data: await fn(...a) }; }
    catch (err) { return { ok: false, error: err.message || String(err) }; }
  });
}

async function expand(paths) {
  const out = [];
  for (const p of paths) {
    const st = await fs.promises.stat(p);
    if (st.isDirectory()) {
      const names = await fs.promises.readdir(p);
      out.push(...(await expand(names.map(n => path.join(p, n)))));
    } else if (st.isFile()) out.push(p);
  }
  return out;
}

h('status', () => vault.status());
h('unlock', pw => vault.unlock(pw));
h('lock', () => { qrOpen = false; applyCapture(); vault.lock(); });
h('list', () => vault.list());
h('get', id => vault.get(id));
h('addItem', d => vault.addItem(d));
h('updateItem', (id, p) => vault.updateItem(id, p));
h('removeItem', id => vault.removeItem(id));
h('addFolder', n => vault.addFolder(n));
h('deleteFolder', n => vault.deleteFolder(n));

h('pickFiles', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'] });
  return r.canceled ? [] : r.filePaths;
});
h('importPaths', async (paths, folder) => {
  const files = await expand(paths);
  for (const f of files) await vault.importFile(f, folder);
  return files.length;
});
h('exportItem', async id => {
  const it = vault.findItem(id);
  const r = await dialog.showSaveDialog(win, { defaultPath: it.name });
  if (r.canceled || !r.filePath) return false;
  await vault.exportTo(id, r.filePath);
  return true;
});

h('changePassword', (o, n) => vault.changePassword(o, n));
h('twofaBegin', async () => {
  const d = await vault.twofaBegin();
    d.qr = await QRCode.toDataURL(d.uri, { margin: 4, scale: 6, errorCorrectionLevel: 'M' });
  delete d.uri;
  return d;
});
h('twofaConfirm', c => vault.twofaConfirm(c));
h('twofaDisable', pw => vault.twofaDisable(pw));
h('recover', (rk, code, pw) => vault.recover(rk, code, pw));
h('qrMode', on => { qrOpen = !!on; applyCapture(); });

h('setSettings', async p => {
  const s = await vault.setSettings(p || {});
    applyCapture();
  return s;
});

h('copy', (text, sec) => {
  clipboard.writeText(String(text));
  clipText = String(text);
  clearTimeout(clipTimer);
  clipTimer = setTimeout(() => {
    if (clipboard.readText() === clipText) clipboard.clear();
    clipText = null;
  }, Math.max(5, Number(sec) || 20) * 1000);
});
