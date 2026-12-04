#!/usr/bin/env node
/* =====================================================================
   NTPC Simhadri Car Pool — intranet server
   Pure Node.js (v16+), no npm packages, no internet access needed.

   node server.js                 start on port 8080
   node server.js --port 80       choose port
   node server.js --demo          start with sample data (trial only)
   node server.js --reset-admin   reset ADMIN password to Admin@123

   Data: ./data/carpool-data.json (+ daily copies in ./data/backups)
   ===================================================================== */
'use strict';
process.env.TZ = process.env.TZ || 'Asia/Kolkata';

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Engine = require('./engine.js');

const args = process.argv.slice(2);
const arg = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const PORT = +(arg('--port') || process.env.PORT || 8080);
const HOST = arg('--host') || process.env.HOST || '0.0.0.0';
const DATA_DIR = path.resolve(arg('--data') || process.env.DATA_DIR || path.join(__dirname, 'data'));
const DATA_FILE = path.join(DATA_DIR, 'carpool-data.json');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const INDEX = path.join(__dirname, 'public', 'index.html');
const KEEP_BACKUPS = 45;

const hasher = {
  now: () => new Date(),
  salt: () => crypto.randomBytes(16).toString('hex'),
  hash: (pw, salt) => crypto.pbkdf2Sync(String(pw), String(salt), 60000, 32, 'sha256').toString('hex'),
  token: () => crypto.randomBytes(32).toString('hex')
};

/* ---------------- persistence ---------------- */
fs.mkdirSync(BACKUP_DIR, { recursive: true });
function loadState() {
  if (fs.existsSync(DATA_FILE)) {
    const st = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    if (st.app !== 'simhadri-carpool') throw new Error(DATA_FILE + ' is not a car pool data file');
    return { st, fresh: false };
  }
  return { st: args.includes('--demo') ? Engine.demoState(hasher) : Engine.initialState(hasher), fresh: true };
}
function writeNow() {
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state));
  fs.renameSync(tmp, DATA_FILE);
  const day = Engine.util.ymd(new Date());
  const bk = path.join(BACKUP_DIR, 'carpool-' + day + '.json');
  if (!fs.existsSync(bk)) {
    fs.copyFileSync(DATA_FILE, bk);
    const old = fs.readdirSync(BACKUP_DIR).filter(f => /^carpool-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
    old.slice(0, Math.max(0, old.length - KEEP_BACKUPS)).forEach(f => fs.unlinkSync(path.join(BACKUP_DIR, f)));
  }
}
let saveTimer = null;
function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => { saveTimer = null; try { writeNow(); } catch (e) { console.error('SAVE FAILED', e); } }, 400);
}
function flush() { if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; } try { writeNow(); } catch (e) { console.error('SAVE FAILED', e); } }

const loaded = loadState();
const state = loaded.st;
const engine = Engine.create(state, hasher);
if (args.includes('--demo') && Engine.ensureDemoLive(state, hasher)) loaded.fresh || writeNow();

if (args.includes('--reset-admin')) {
  let u = state.users.find(x => x.empno === 'ADMIN');
  if (!u) { u = Engine.initialState(hasher).users[0]; u.id = 'U' + (++state.seq); state.users.push(u); }
  u.salt = hasher.salt(); u.pwdHash = hasher.hash('Admin@123', u.salt); u.mustChange = true; u.active = true; u.isAdmin = true; u.failCount = 0; u.lockUntil = '';
  writeNow();
  console.log('ADMIN password reset to Admin@123 (must be changed at next login).');
  process.exit(0);
}
if (loaded.fresh) {
  writeNow();
  console.log('\n  New data file created: ' + DATA_FILE);
  console.log(args.includes('--demo') ? '  DEMO data loaded — every demo login uses password demo1234.' : '  First login:  Emp No ADMIN   Password Admin@123   (you will be asked to change it)');
}

/* ---------------- http ---------------- */
let html = null, htmlMtime = 0;
function indexHtml() {
  const m = fs.statSync(INDEX).mtimeMs;
  if (!html || m !== htmlMtime) { html = Buffer.from(fs.readFileSync(INDEX, 'utf8').replace('window.__CP_SERVED__=0', 'window.__CP_SERVED__=1')); htmlMtime = m; }
  return html;
}
const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'geolocation=(self), camera=(), microphone=()',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self'; frame-ancestors 'self'; form-action 'self'; base-uri 'self'"
};
function send(res, code, body, type, extra) {
  res.writeHead(code, Object.assign({ 'Content-Type': type || 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, SEC_HEADERS, extra || {}));
  res.end(body);
}
const json = (res, code, obj) => send(res, code, JSON.stringify(obj));
const READ_ONLY = new Set(['ping', 'state', 'adminUsers', 'adminReport', 'adminTrips', 'adminAudit', 'liveStatus', 'liveShare', 'liveStop']);

function handler(req, res) {
  const t0 = Date.now();
  const url = new URL(req.url, 'http://x');
  const p = url.pathname.replace(/\/+$/, '') || '/';
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();

  if ((req.method === 'GET' || req.method === 'HEAD') && (p === '/' || p === '/index.html')) return send(res, 200, indexHtml(), 'text/html; charset=utf-8');
  if (req.method === 'GET' && p === '/api/health') return json(res, 200, { ok: true, users: state.users.length, rides: state.rides.length, time: new Date().toISOString() });

  const m = /^\/api\/([A-Za-z]+)$/.exec(p);
  if (!m) return send(res, 404, 'Not found', 'text/plain; charset=utf-8');
  if (req.method !== 'POST' && !(req.method === 'GET' && m[1] === 'ping')) return json(res, 405, { ok: false, error: 'Method not allowed', status: 405 });

  const chunks = []; let size = 0, aborted = false;
  req.on('data', c => { size += c.length; if (size > 12 * 1024 * 1024) { aborted = true; json(res, 413, { ok: false, error: 'Upload too large (max 12 MB).', status: 413 }); req.destroy(); } else chunks.push(c); });
  req.on('end', () => {
    if (aborted) return;
    let body = {};
    try { body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}; }
    catch (e) { return json(res, 400, { ok: false, error: 'Invalid request body', status: 400 }); }
    const auth = req.headers.authorization || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    const action = m[1];
    let code = 200;
    try {
      const data = engine.handle(token, action, body);
      json(res, 200, { ok: true, data });
    } catch (e) {
      code = e instanceof Engine.AppError ? e.status : 500;
      if (code === 500) console.error(new Date().toISOString(), action, e);
      json(res, code, { ok: false, error: code === 500 ? 'Server error — please try again.' : e.message, status: code });
    } finally {
      if (engine.isDirty()) { engine.clearDirty(); scheduleSave(); }
      if (!READ_ONLY.has(action) || code >= 400) console.log(new Date().toISOString().slice(0, 19), ip, action, code, (Date.now() - t0) + 'ms');
    }
  });
}

const tls = process.env.SSL_KEY && process.env.SSL_CERT;
const server = tls
  ? https.createServer({ key: fs.readFileSync(process.env.SSL_KEY), cert: fs.readFileSync(process.env.SSL_CERT) }, handler)
  : http.createServer(handler);
server.listen(PORT, HOST, () => {
  console.log('\n  Simhadri Car Pool v' + Engine.VERSION + ' running');
  console.log('  Open: ' + (tls ? 'https' : 'http') + '://<this-server-ip>' + (PORT === 80 || PORT === 443 ? '' : ':' + PORT) + '/');
  console.log('  Data: ' + DATA_FILE + '\n');
});
const stop = () => { flush(); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
