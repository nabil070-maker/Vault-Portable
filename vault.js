'use strict';
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');

const CHUNK = 1024 * 1024;
const MAGIC = Buffer.from('VLT1');
const KDF = { N: 1 << 17, r: 8, p: 1, maxmem: 512 * 1024 * 1024 };

const MIME = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
  bmp: 'image/bmp', svg: 'image/svg+xml', mp4: 'video/mp4', webm: 'video/webm', mkv: 'video/x-matroska',
  mov: 'video/quicktime', avi: 'video/x-msvideo', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg',
  m4a: 'audio/mp4', flac: 'audio/flac', pdf: 'application/pdf', txt: 'text/plain', md: 'text/plain',
  log: 'text/plain', csv: 'text/plain', json: 'application/json', zip: 'application/zip'
};

const b64 = b => b.toString('base64');
const unb64 = s => Buffer.from(s, 'base64');

function kdf(secret, salt) {
  return new Promise((res, rej) =>
    crypto.scrypt(String(secret).normalize('NFKC'), salt, 32, KDF, (e, k) => (e ? rej(e) : res(k)))
  );
}

function seal(key, buf) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]);
}

function open(key, blob) {
  const d = crypto.createDecipheriv('aes-256-gcm', key, blob.subarray(0, 12));
  d.setAuthTag(blob.subarray(12, 28));
  return Buffer.concat([d.update(blob.subarray(28)), d.final()]);
}

const sub = (master, label) => crypto.createHmac('sha256', master).update(label).digest();
const fileKey = (master, id) => sub(master, 'file:' + id);
function ivFor(i) { const iv = Buffer.alloc(12); iv.writeBigUInt64BE(BigInt(i), 4); return iv; }

async function atomicWrite(p, data) {
  const tmp = p + '.tmp';
  await fsp.writeFile(tmp, data);
  await fsp.rename(tmp, p);
}

/* ---------- TOTP (RFC 6238) ---------- */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function b32enc(buf) {
  let bits = 0, val = 0, out = '';
  for (const b of buf) {
    val = ((val << 8) | b) & 0xffff; bits += 8;
    while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31];
  return out;
}
function hotp(secret, counter) {
  const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', secret).update(b).digest();
  const o = h[19] & 15;
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1000000).padStart(6, '0');
}
function totpVerify(secret, code) {
  code = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(code)) return false;
  const t = Math.floor(Date.now() / 30000);
  let ok = false;
  for (let w = -1; w <= 1; w++) {
    if (crypto.timingSafeEqual(Buffer.from(hotp(secret, t + w)), Buffer.from(code))) ok = true;
  }
  return ok;
}
const normRk = s => String(s || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
const groupRk = s => s.match(/.{1,4}/g).join('-');

function checkPw(pw) {
  if (typeof pw !== 'string' || pw.length < 8) throw new Error('New password must be at least 8 characters');
  if (pw.toLowerCase() === 'default') throw new Error('Choose a password other than "default"');
}

class Vault {
  constructor(dir) {
    this.dir = dir;
    this.metaPath = path.join(dir, 'core.dat');
    this.indexPath = path.join(dir, 'index.dat');
    this.blobs = path.join(dir, 'blobs');
    this.key = null;
    this.index = null;
    this.meta = null;
    this.pending = null;
  }

  async init() {
    await fsp.mkdir(this.blobs, { recursive: true });
    try {
      this.meta = JSON.parse(await fsp.readFile(this.metaPath, 'utf8'));
    } catch (e) {
      if (e.code !== 'ENOENT') throw e; // never recreate over a corrupt file
      const master = crypto.randomBytes(32);
      const salt = crypto.randomBytes(32);
      const k = await kdf('default', salt);
      this.meta = {
        v: 1, salt: b64(salt), wrap: b64(seal(k, master)), mustChange: true, twofa: null,
        fails: 0, lockUntil: 0,
        settings: { autoLockMin: 5, clipboardSec: 20, blockCapture: true }
      };
      await this._saveMeta();
      master.fill(0);
    }
  }

  _saveMeta() { return atomicWrite(this.metaPath, JSON.stringify(this.meta)); }
  _req() { if (!this.key) throw new Error('Vault is locked'); }
  _throttle() {
    const w = this.meta.lockUntil - Date.now();
    if (w > 0) throw new Error(`Too many attempts. Try again in ${Math.ceil(w / 1000)}s`);
  }
  async _fail() {
    this.meta.fails = (this.meta.fails || 0) + 1;
    if (this.meta.fails >= 3) {
      this.meta.lockUntil = Date.now() + Math.min(2 ** (this.meta.fails - 2) * 1000, 15 * 60 * 1000);
    }
    await this._saveMeta();
  }
  async _ok() { this.meta.fails = 0; this.meta.lockUntil = 0; await this._saveMeta(); }

  status() {
    return {
      unlocked: !!this.key, mustChange: !!this.meta.mustChange,
      twofa: !!this.meta.twofa, settings: this.meta.settings
    };
  }

  async _loadIndex() {
    try {
      const raw = await fsp.readFile(this.indexPath);
      this.index = JSON.parse(open(sub(this.key, 'index'), raw).toString('utf8'));
    } catch (e) {
      if (e.code === 'ENOENT') this.index = { items: [], folders: ['General'] };
      else throw e;
    }
  }
  _saveIndex() {
    return atomicWrite(this.indexPath, seal(sub(this.key, 'index'), Buffer.from(JSON.stringify(this.index))));
  }

  async unlock(pw) {
    this._throttle();
    const k = await kdf(pw, unb64(this.meta.salt));
    let master;
    try { master = open(k, unb64(this.meta.wrap)); }
    catch { await this._fail(); throw new Error('Wrong password'); }
    await this._ok();
    this.key = master;
    await this._loadIndex();
  }

  lock() {
    if (this.key) this.key.fill(0);
    this.key = null; this.index = null; this.pending = null;
  }

  async _verifyPw(pw) {
    this._throttle();
    const k = await kdf(pw, unb64(this.meta.salt));
    try { open(k, unb64(this.meta.wrap)); }
    catch { await this._fail(); throw new Error('Wrong password'); }
    await this._ok();
  }

  async _rewrap(master, newPw) {
    const salt = crypto.randomBytes(32);
    const k = await kdf(newPw, salt);
    this.meta.salt = b64(salt);
    this.meta.wrap = b64(seal(k, master));
    this.meta.mustChange = false;
    await this._saveMeta();
  }

  async changePassword(oldPw, newPw) {
    this._req(); checkPw(newPw);
    await this._verifyPw(oldPw);
    await this._rewrap(this.key, newPw);
  }

  /* ---------- 2FA ---------- */
  async twofaBegin() {
    this._req();
    const secret = crypto.randomBytes(20);
    const rk = b32enc(crypto.randomBytes(20));
    this.pending = { secret, rk };
    const s = b32enc(secret);
    return {
      secret: s, recoveryKey: groupRk(rk),
      uri: `otpauth://totp/Vault:Vault%20Portable?secret=${s}&issuer=Vault&algorithm=SHA1&digits=6&period=30`
    };
  }
  async twofaConfirm(code) {
    this._req();
    if (!this.pending) throw new Error('Start 2FA setup first');
    if (!totpVerify(this.pending.secret, code)) throw new Error('Invalid code');
    const salt = crypto.randomBytes(32);
    const k = await kdf(this.pending.rk, salt);
    this.meta.twofa = {
      salt: b64(salt), wrap: b64(seal(k, this.key)), totp: b64(seal(k, this.pending.secret))
    };
    this.pending = null;
    await this._saveMeta();
  }
  async twofaDisable(pw) {
    this._req();
    await this._verifyPw(pw);
    this.meta.twofa = null;
    await this._saveMeta();
  }
  async recover(rk, code, newPw) {
    checkPw(newPw);
    if (!this.meta.twofa) throw new Error('2FA was not enabled, so recovery is not possible');
    this._throttle();
    const t = this.meta.twofa;
    const k = await kdf(normRk(rk), unb64(t.salt));
    let secret, master;
    try { secret = open(k, unb64(t.totp)); master = open(k, unb64(t.wrap)); }
    catch { await this._fail(); throw new Error('Recovery key or code is incorrect'); }
    if (!totpVerify(secret, code)) { await this._fail(); throw new Error('Recovery key or code is incorrect'); }
    await this._ok();
    await this._rewrap(master, newPw);
    this.key = master;
    await this._loadIndex();
  }

  /* ---------- settings ---------- */
  async setSettings(p) {
    const s = this.meta.settings;
    if (Number.isFinite(p.autoLockMin)) s.autoLockMin = Math.min(Math.max(0, Math.floor(p.autoLockMin)), 240);
    if (Number.isFinite(p.clipboardSec)) s.clipboardSec = Math.min(Math.max(5, Math.floor(p.clipboardSec)), 300);
    if (typeof p.blockCapture === 'boolean') s.blockCapture = p.blockCapture;
    await this._saveMeta();
    return s;
  }

  /* ---------- items ---------- */
  list() {
    this._req();
    return {
      items: this.index.items.map(({ password, text, notes, ...rest }) => rest),
      folders: this.index.folders
    };
  }
  findItem(id) {
    this._req();
    const it = this.index.items.find(i => i.id === id);
    if (!it) throw new Error('Item not found');
    return it;
  }
  get(id) { return this.findItem(id); }

  async addItem(d) {
    this._req();
    if (!['login', 'note'].includes(d.kind)) throw new Error('Bad item type');
    const now = Date.now();
    const it = {
      id: crypto.randomBytes(16).toString('hex'), kind: d.kind, name: String(d.name || 'Untitled'),
      folder: this.index.folders.includes(d.folder) ? d.folder : 'General', fav: false,
      created: now, modified: now,
      username: d.username || '', password: d.password || '', url: d.url || '',
      notes: d.notes || '', text: d.text || ''
    };
    this.index.items.push(it);
    await this._saveIndex();
    return it.id;
  }
  async updateItem(id, p) {
    const it = this.findItem(id);
    for (const k of ['name', 'username', 'password', 'url', 'notes', 'text']) {
      if (typeof p[k] === 'string') it[k] = p[k];
    }
    if (typeof p.fav === 'boolean') it.fav = p.fav;
    if (typeof p.folder === 'string' && this.index.folders.includes(p.folder)) it.folder = p.folder;
    it.modified = Date.now();
    await this._saveIndex();
  }
  async removeItem(id) {
    const it = this.findItem(id);
    if (it.kind === 'file') await fsp.rm(path.join(this.blobs, id + '.vlt'), { force: true });
    this.index.items = this.index.items.filter(i => i.id !== id);
    await this._saveIndex();
  }
  async addFolder(name) {
    this._req();
    name = String(name || '').trim().slice(0, 40);
    if (!name) throw new Error('Name required');
    if (!this.index.folders.includes(name)) this.index.folders.push(name);
    await this._saveIndex();
  }
  async deleteFolder(name) {
    this._req();
    if (name === 'General') throw new Error('General cannot be deleted');
    this.index.items.forEach(i => { if (i.folder === name) i.folder = 'General'; });
    this.index.folders = this.index.folders.filter(f => f !== name);
    await this._saveIndex();
  }

  /* ---------- encrypted files (chunked AES-256-GCM, seekable) ---------- */
  async importFile(src, folder) {
    this._req();
    const st = await fsp.stat(src);
    const id = crypto.randomBytes(16).toString('hex');
    const header = Buffer.alloc(12);
    MAGIC.copy(header, 0);
    header.writeBigUInt64BE(BigInt(st.size), 4);
    const key = fileKey(this.key, id);
    const out = path.join(this.blobs, id + '.vlt');
    const tmp = out + '.tmp';
    const fh = await fsp.open(src, 'r');
    const wh = await fsp.open(tmp, 'w');
    try {
      await wh.write(header);
      const buf = Buffer.alloc(CHUNK);
      let pos = 0, i = 0;
      while (pos < st.size) {
        const want = Math.min(CHUNK, st.size - pos);
        let got = 0;
        while (got < want) {
          const { bytesRead } = await fh.read(buf, got, want - got, pos + got);
          if (!bytesRead) throw new Error('Unexpected end of file: ' + src);
          got += bytesRead;
        }
        const c = crypto.createCipheriv('aes-256-gcm', key, ivFor(i));
        c.setAAD(header);
        const ct = Buffer.concat([c.update(buf.subarray(0, got)), c.final()]);
        await wh.write(Buffer.concat([ct, c.getAuthTag()]));
        pos += got; i++;
      }
    } catch (e) {
      await fh.close(); await wh.close();
      await fsp.rm(tmp, { force: true });
      throw e;
    }
    await fh.close(); await wh.close();
    await fsp.rename(tmp, out);

    const ext = path.extname(src).slice(1).toLowerCase();
    const now = Date.now();
    this.index.items.push({
      id, kind: 'file', name: path.basename(src), mime: MIME[ext] || 'application/octet-stream',
      size: st.size, folder: this.index.folders.includes(folder) ? folder : 'General',
      fav: false, created: now, modified: now
    });
    await this._saveIndex();
    return id;
  }

  async readRange(id, start, end) {
    const it = this.findItem(id);
    const fh = await fsp.open(path.join(this.blobs, id + '.vlt'), 'r');
    try {
      const header = Buffer.alloc(12);
      await fh.read(header, 0, 12, 0);
      if (!header.subarray(0, 4).equals(MAGIC)) throw new Error('Corrupt file');
      const size = Number(header.readBigUInt64BE(4));
      if (size !== it.size) throw new Error('Size mismatch');
      end = Math.min(end, size - 1);
      if (size === 0 || start > end) return Buffer.alloc(0);
      const key = fileKey(this.key, id);
      const first = Math.floor(start / CHUNK), last = Math.floor(end / CHUNK);
      const parts = [];
      for (let i = first; i <= last; i++) {
        const plainLen = Math.min(CHUNK, size - i * CHUNK);
        const rec = Buffer.alloc(plainLen + 16);
        await fh.read(rec, 0, rec.length, 12 + i * (CHUNK + 16));
        const d = crypto.createDecipheriv('aes-256-gcm', key, ivFor(i));
        d.setAAD(header);
        d.setAuthTag(rec.subarray(plainLen));
        const pt = Buffer.concat([d.update(rec.subarray(0, plainLen)), d.final()]);
        const s = i === first ? start - i * CHUNK : 0;
        const e = i === last ? end - i * CHUNK + 1 : pt.length;
        parts.push(pt.subarray(s, e));
      }
      return Buffer.concat(parts);
    } finally { await fh.close(); }
  }

  async exportTo(id, dest) {
    const it = this.findItem(id);
    const wh = await fsp.open(dest, 'w');
    try {
      for (let pos = 0; pos < it.size; pos += CHUNK * 4) {
        await wh.write(await this.readRange(id, pos, pos + CHUNK * 4 - 1));
      }
    } finally { await wh.close(); }
  }
}

module.exports = { Vault };
