'use strict';
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { WebSocketServer } = require('ws');
const C = require('./src/content');
const E = require('./src/engine');
const { createStore } = require('./src/store');

const PORT = process.env.PORT || 3000;
const SAVE_DELAY = 400;
const IDLE_EVICT_MS = 30 * 60 * 1000;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const store = createStore();
/** code -> { room, sockets:Set<ws>, timer, dirty, lastSeen } */
const live = new Map();
const loading = new Map();

const token = () => crypto.randomBytes(24).toString('hex');
const normCode = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);

async function getEntry(code) {
  code = normCode(code);
  if (!code) return null;
  if (live.has(code)) return live.get(code);
  if (!loading.has(code)) {
    loading.set(code, store.load(code).then(room => {
      if (room && !live.has(code)) live.set(code, { room, sockets: new Set(), timer: null, dirty: false, lastSeen: Date.now() });
      return live.get(code) || null;
    }).finally(() => loading.delete(code)));
  }
  return loading.get(code);
}

function scheduleSave(entry) {
  entry.dirty = true;
  if (entry.timer) return;
  entry.timer = setTimeout(() => flush(entry), SAVE_DELAY);
}

async function flush(entry) {
  clearTimeout(entry.timer);
  entry.timer = null;
  if (!entry.dirty) return;
  entry.dirty = false;
  try { await store.save(entry.room); } catch (e) {
    console.error('[save] failed', entry.room.code, e.message);
    entry.dirty = true;
    entry.timer = setTimeout(() => flush(entry), 3000);
  }
}

function onlineSet(entry) {
  const s = new Set();
  for (const ws of entry.sockets) s.add(ws.actor.gm ? 'gm' : ws.actor.pid);
  return s;
}

function broadcast(entry) {
  const state = E.view(entry.room, onlineSet(entry));
  for (const ws of entry.sockets) {
    if (ws.readyState !== ws.OPEN) continue;
    const a = ws.actor;
    if (!a.gm && !entry.room.players[a.pid]) { ws.send(JSON.stringify({ t: 'kicked' })); ws.close(4003, 'removed'); continue; }
    ws.send(JSON.stringify({ t: 'state', state, you: a.gm ? { gm: true } : { gm: false, pid: a.pid } }));
  }
}

async function newCode() {
  for (let i = 0; i < 50; i++) {
    let c = '';
    for (let j = 0; j < 5; j++) c += CODE_CHARS[crypto.randomInt(CODE_CHARS.length)];
    if (!live.has(c) && !(await store.load(c))) return c;
  }
  throw new Error('Could not allocate a room code');
}

// ---------- HTTP ----------
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '16kb' }));
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'same-origin');
  next();
});
app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders(res, p) { res.set('Cache-Control', p.endsWith('.html') ? 'no-cache' : 'public, max-age=300'); },
}));

const wrap = fn => (req, res) => fn(req, res).catch(e => {
  if (e instanceof E.GameError) return res.status(400).json({ error: e.message });
  console.error(e);
  res.status(500).json({ error: 'The Ministry AI crashed. Try again.' });
});

app.get('/healthz', wrap(async (req, res) => { await store.ping(); res.json({ ok: true, store: store.kind, rooms: live.size }); }));
app.get('/api/meta', (req, res) => res.json(C.meta()));

app.post('/api/rooms', wrap(async (req, res) => {
  const { name, campaignId } = req.body || {};
  const code = await newCode();
  const gmToken = token();
  const room = E.newRoom({ code, gmName: name, campaignId, gmToken });
  await store.save(room);
  live.set(code, { room, sockets: new Set(), timer: null, dirty: false, lastSeen: Date.now() });
  res.json({ code, token: gmToken, role: 'gm', name: room.gm.name, campaignTitle: C.CAMPAIGNS.find(c => c.id === campaignId).title });
}));

app.post('/api/rooms/:code/join', wrap(async (req, res) => {
  const entry = await getEntry(req.params.code);
  if (!entry) return res.status(404).json({ error: 'No table with that code. Check the code with your Game Master.' });
  const t = token();
  const p = E.addPlayer(entry.room, (req.body || {}).name, t);
  entry.room.updatedAt = Date.now();
  await flush(Object.assign(entry, { dirty: true }));
  broadcast(entry);
  res.json({ code: entry.room.code, token: t, role: 'player', pid: p.id, name: p.name, campaignTitle: E.view(entry.room).campaignTitle });
}));

app.get('/api/rooms/:code/export', wrap(async (req, res) => {
  const entry = await getEntry(req.params.code);
  const tk = req.get('x-token') || req.query.token;
  if (!entry || !tk || !authActor(entry.room, tk)) return res.status(404).json({ error: 'Not found.' });
  res.set('Content-Disposition', `attachment; filename="health-floor-${entry.room.code}.json"`);
  res.json(E.exportRoom(entry.room));
}));

function authActor(room, tk) {
  if (typeof tk !== 'string' || tk.length < 10) return null;
  const eq = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
  if (eq(room.gm.token, tk)) return { gm: true };
  const p = Object.values(room.players).find(x => eq(x.token, tk));
  return p ? { gm: false, pid: p.id } : null;
}

// ---------- WebSocket ----------
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 8 * 1024 });

wss.on('connection', async (ws, req) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  const url = new URL(req.url, 'http://x');
  const entry = await getEntry(url.searchParams.get('code')).catch(() => null);
  if (ws.readyState !== ws.OPEN) return;
  if (!entry) { ws.send(JSON.stringify({ t: 'gone' })); return ws.close(4004, 'no room'); }
  const actor = authActor(entry.room, url.searchParams.get('token'));
  if (!actor) { ws.send(JSON.stringify({ t: 'denied' })); return ws.close(4001, 'bad token'); }
  ws.actor = actor;
  entry.sockets.add(ws);
  entry.lastSeen = Date.now();
  broadcast(entry);

  let last = 0, burst = 0;
  ws.on('message', raw => {
    const now = Date.now();
    burst = now - last < 150 ? burst + 1 : 0;
    last = now;
    if (burst > 20) return ws.send(JSON.stringify({ t: 'err', msg: 'Slow down, crawler.' }));
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || msg.t !== 'act') return;
    let err;
    try { err = E.act(entry.room, ws.actor, msg); } catch (e) { console.error('[act]', msg.a, e); err = 'Something went wrong.'; }
    if (err) return ws.send(JSON.stringify({ t: 'err', msg: err, a: msg.a }));
    entry.lastSeen = now;
    scheduleSave(entry);
    broadcast(entry);
  });
  ws.on('close', () => {
    entry.sockets.delete(ws);
    entry.lastSeen = Date.now();
    broadcast(entry);
  });
});

// Heartbeat keeps proxies from dropping idle sockets; also evicts idle rooms from memory.
const beat = setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
  const now = Date.now();
  for (const [code, entry] of live) {
    if (!entry.sockets.size && !entry.dirty && now - entry.lastSeen > IDLE_EVICT_MS) live.delete(code);
  }
}, 25000);

async function shutdown() {
  clearInterval(beat);
  await Promise.all([...live.values()].map(flush));
  await store.close().catch(() => {});
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

store.init().then(() => {
  server.listen(PORT, () => console.log(`Health Floor listening on :${PORT} (store: ${store.kind})`));
}).catch(e => { console.error('Store init failed:', e); process.exit(1); });

module.exports = { server };
