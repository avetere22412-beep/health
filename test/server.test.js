'use strict';
// End-to-end: start the real server on a random port with a temp data dir, play over WebSockets.
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const WebSocket = require('ws');

const PORT = 4000 + Math.floor(Math.random() * 2000);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'hf-test-'));

function startServer() {
  const proc = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT, DATA_DIR: DATA, DATABASE_URL: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  return new Promise((resolve, reject) => {
    proc.stdout.on('data', d => { if (String(d).includes('listening')) resolve(proc); });
    proc.stderr.on('data', d => process.stderr.write(d));
    proc.on('exit', c => reject(new Error('server exited ' + c)));
  });
}
const post = (p, body) => fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(async r => ({ status: r.status, body: await r.json() }));

function client(code, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws?code=${code}&token=${token}`);
  const c = { ws, state: null, errors: [], waiters: [] };
  ws.on('message', raw => {
    const m = JSON.parse(raw);
    if (m.t === 'state') c.state = m.state;
    if (m.t === 'err') c.errors.push(m.msg);
    c.waiters = c.waiters.filter(w => !w(m));
  });
  c.until = pred => new Promise((res, rej) => {
    if (c.state && pred(c.state)) return res(c.state);
    const t = setTimeout(() => rej(new Error('timeout')), 4000);
    c.waiters.push(m => { if (m.t === 'state' && pred(m.state)) { clearTimeout(t); res(m.state); return true; } return false; });
  });
  c.act = (a, d = {}) => ws.send(JSON.stringify({ t: 'act', a, ...d }));
  c.open = new Promise(r => ws.on('open', r));
  return c;
}

test('multiplayer game over WebSockets with persistence', async () => {
  let proc = await startServer();
  try {
    const health = await fetch(BASE + '/healthz').then(r => r.json());
    assert.deepStrictEqual([health.ok, health.store], [true, 'file']);
    const meta = await fetch(BASE + '/api/meta').then(r => r.json());
    assert.strictEqual(meta.campaigns.length, 4);

    const host = await post('/api/rooms', { name: 'Teach', campaignId: 'pandemic-spire' });
    assert.strictEqual(host.status, 200);
    const code = host.body.code;
    const bad = await post('/api/rooms/ZZZZZ/join', { name: 'x' });
    assert.strictEqual(bad.status, 404);
    const p1 = (await post(`/api/rooms/${code}/join`, { name: 'Ana' })).body;
    const p2 = (await post(`/api/rooms/${code}/join`, { name: 'Ben' })).body;

    const gm = client(code, host.body.token), a = client(code, p1.token), b = client(code, p2.token);
    await Promise.all([gm.open, a.open, b.open]);
    await gm.until(s => s.players.length === 2 && s.players.every(p => p.online));

    a.act('pick', { team: 'britannia', cls: 'physician' });
    b.act('pick', { team: 'pocketland', cls: 'liaison' });
    await gm.until(s => s.players.every(p => p.team));
    gm.act('config', { nations: ['britannia', 'pocketland'] });
    gm.act('next'); gm.act('next');
    await a.until(s => s.phase === 'encounter');

    b.act('next');
    await new Promise(r => setTimeout(r, 150));
    assert.ok(b.errors.some(e => /Game Master/.test(e)));

    a.act('policy', { text: 'Free testing at every GP.' });
    a.act('roll');
    await b.until(s => s.round.plans.britannia.roll);
    gm.act('resolve');
    const st = await a.until(s => s.round.resolved);
    assert.ok(st.round.plans.pocketland.roll, 'absent team auto-rolled');
    assert.ok(!JSON.stringify(st).includes(p1.token), 'tokens never leak');

    a.act('free', { expr: '4d6kh3' });
    await gm.until(s => s.log.some(e => e.type === 'free' && e.text.includes('4d6kh3')));

    // Restart the server: state must survive.
    for (const c of [gm, a, b]) c.ws.close();
    await new Promise(r => setTimeout(r, 600));
    proc.kill('SIGTERM');
    await new Promise(r => proc.on('exit', r));
    proc = await startServer();
    const again = client(code, p1.token);
    const s2 = await again.until(s => s.phase === 'encounter');
    assert.strictEqual(s2.round.resolved, true);
    assert.ok(s2.round.plans.britannia.roll);
    const exp = await fetch(`${BASE}/api/rooms/${code}/export`, { headers: { 'x-token': p1.token } });
    assert.strictEqual(exp.status, 200);
    const denied = client(code, 'nope-nope-nope');
    await new Promise(r => denied.ws.on('close', r));
    again.ws.close();
  } finally {
    proc.kill('SIGTERM');
    fs.rmSync(DATA, { recursive: true, force: true });
  }
});
