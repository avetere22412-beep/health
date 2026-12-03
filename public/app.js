'use strict';
(() => {
const $ = s => document.querySelector(s);
const app = $('#app');
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sgn = n => (n > 0 ? '+' : '') + n;

const S = { meta: null, sess: null, ws: null, state: null, you: null, view: 'home', conn: '', lastSeq: 0, retry: 0, pending: {} };
let NAT = {}, CLS = {};

// ---------- saved sessions (this browser) ----------
const KEY = 'hf-sessions-v1';
const Sessions = {
  list() { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; } },
  put(s) { const l = Sessions.list().filter(x => x.code !== s.code); l.unshift({ ...s, at: Date.now() }); try { localStorage.setItem(KEY, JSON.stringify(l.slice(0, 20))); } catch {} },
  get(code) { return Sessions.list().find(x => x.code === code); },
  drop(code) { try { localStorage.setItem(KEY, JSON.stringify(Sessions.list().filter(x => x.code !== code))); } catch {} },
};

// ---------- theme ----------
try { const t = localStorage.getItem('hf-theme'); if (t) document.documentElement.dataset.theme = t; } catch {}
function toggleTheme() {
  const r = document.documentElement;
  const dark = getComputedStyle(r).colorScheme === 'dark';
  r.dataset.theme = dark ? 'light' : 'dark';
  try { localStorage.setItem('hf-theme', r.dataset.theme); } catch {}
}

// ---------- feedback ----------
let errTimer;
function showErr(msg) {
  const el = $('#err');
  el.textContent = msg; el.hidden = false;
  clearTimeout(errTimer); errTimer = setTimeout(() => { el.hidden = true; }, 3800);
}
let toastTimer;
function showToast(entry) {
  const el = $('#toast');
  const cls = entry.nat === 20 ? 'crit' : entry.nat === 1 ? 'fumble' : '';
  const face = entry.nat != null ? entry.nat : entry.total != null ? entry.total : (entry.dice || [])[0];
  el.innerHTML = `<div class="d20 spin ${cls}" aria-hidden="true">${esc(face)}</div><div class="who">${esc(entry.text)}</div>`;
  el.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, 5200);
}

// ---------- networking ----------
async function api(path, body) {
  const r = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Request failed (${r.status})`);
  return j;
}

function setConn(c, text) {
  S.conn = c;
  const el = $('#conn');
  el.className = 'conn ' + (c === 'on' ? 'on' : c ? 'off' : '');
  el.textContent = text || '';
}

function connect(sess) {
  disconnect();
  S.sess = sess; S.state = null; S.view = 'room'; S.lastSeq = 0;
  history.replaceState(null, '', `/?room=${sess.code}`);
  render();
  open();
}
function open() {
  const sess = S.sess;
  if (!sess) return;
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${location.host}/ws?code=${encodeURIComponent(sess.code)}&token=${encodeURIComponent(sess.token)}`);
  S.ws = ws;
  setConn('off', 'Connecting…');
  ws.onopen = () => { S.retry = 0; setConn('on', 'Live'); };
  ws.onmessage = ev => {
    let m; try { m = JSON.parse(ev.data); } catch { return; }
    if (m.t === 'state') onState(m.state, m.you);
    else if (m.t === 'err') showErr(m.msg);
    else if (m.t === 'denied' || m.t === 'gone' || m.t === 'kicked') {
      const why = m.t === 'kicked' ? 'You were removed from this table.' : m.t === 'gone' ? 'That table no longer exists.' : 'This browser’s seat at that table is no longer valid.';
      Sessions.drop(sess.code); S.sess = null; disconnect(); goHome(); showErr(why);
    }
  };
  ws.onclose = () => {
    if (S.ws !== ws) return;
    S.ws = null;
    if (!S.sess) return;
    const wait = Math.min(15000, 600 * 2 ** S.retry++);
    setConn('off', `Reconnecting in ${Math.round(wait / 1000)}s…`);
    setTimeout(() => { if (S.sess === sess && !S.ws) open(); }, wait);
  };
}
function disconnect() {
  const ws = S.ws; S.ws = null;
  if (ws) try { ws.close(); } catch {}
  setConn('', '');
}
function send(a, data) {
  if (!S.ws || S.ws.readyState !== 1) return showErr('Not connected. Reconnecting…');
  S.ws.send(JSON.stringify({ t: 'act', a, ...data }));
}

function onState(state, you) {
  const first = !S.state;
  const fresh = state.log.filter(e => e.id > S.lastSeq);
  S.state = state; S.you = you;
  if (fresh.length) S.lastSeq = fresh[fresh.length - 1].id;
  if (!first) { const r = fresh.filter(e => e.type === 'roll' || e.type === 'free').pop(); if (r) showToast(r); }
  const sess = S.sess;
  Sessions.put({ ...sess, campaignTitle: state.campaignTitle, phase: state.phase });
  if (S.view === 'room') render();
}

// ---------- helpers ----------
const me = () => S.you && !S.you.gm && S.state.players.find(p => p.id === S.you.pid);
const isGM = () => !!(S.you && S.you.gm);
const myTeam = () => { const p = me(); return p && p.team; };
const membersOf = tid => S.state.players.filter(p => p.team === tid);
const hasCls = (tid, c) => membersOf(tid).some(p => p.cls === c);

function phaseLabel(st) {
  return { lobby: 'Lobby', intro: 'Floor intro', encounter: 'Event', boss: 'Boss fight', quest: 'Quest', ended: 'Campaign complete' }[st.phase] || st.phase;
}

// ---------- rendering ----------
function render() {
  const a = document.activeElement;
  const key = a && a.dataset && a.dataset.key;
  const keep = key ? { key, value: a.value, s: a.selectionStart, e: a.selectionEnd } : null;
  const y = window.scrollY;
  const openDetails = [...app.querySelectorAll('details[open][data-key]')].map(d => d.dataset.key);

  S.rendering = true;
  if (S.view === 'handbook') app.innerHTML = viewHandbook();
  else if (S.view === 'room' && S.state) app.innerHTML = viewRoom();
  else if (S.view === 'room') app.innerHTML = '<p class="loading">Opening the dungeon door…</p>';
  else app.innerHTML = viewHome();
  S.rendering = false;

  for (const k of openDetails) { const d = app.querySelector(`details[data-key="${CSS.escape(k)}"]`); if (d) d.open = true; }
  if (keep) {
    const el = app.querySelector(`[data-key="${CSS.escape(keep.key)}"]`);
    if (el) {
      if ('value' in el && el.tagName !== 'BUTTON') el.value = keep.value;
      el.focus({ preventScroll: true });
      try { if (keep.s != null) el.setSelectionRange(keep.s, keep.e); } catch {}
    }
  }
  window.scrollTo(0, y);
}

function viewHome() {
  const m = S.meta;
  const params = new URLSearchParams(location.search);
  const pre = (params.get('room') || '').toUpperCase();
  const sessions = Sessions.list();
  const campCards = m.campaigns.map((c, i) => `
    <label class="camp"><input type="radio" name="camp" value="${c.id}" ${i === 0 ? 'checked' : ''}>
      <div class="card"><h3>${esc(c.title)}</h3><p class="tag">${esc(c.tagline)}</p>
      <ol>${c.floors.map(f => `<li>${esc(f.title)} <span class="curse">· ${esc(f.boss)}</span></li>`).join('')}</ol></div></label>`).join('');
  return `
  <header class="hero">
    <div class="sys"><b>[SYSTEM NOTICE]</b> Welcome, crawlers. Your nation has a budget, a population, and a bad attitude. Every system has strengths. Every system has a curse. Nobody gets out clean. <b>Achievement unlocked: Opened the app.</b></div>
    <h1>Dungeon Crawl:<br>The Health Floor</h1>
    <p>A multiplayer d20 tabletop RPG about how nations pay for health care. The Game Master hosts a table, players join from their phones or laptops with a code, and every roll is made by the server and shown to everyone. Progress saves automatically, so you can stop and pick up next class.</p>
  </header>
  ${sessions.length ? `<section class="panel" style="margin-bottom:18px"><h2>Your saved tables</h2><ul class="sessions">${sessions.map(s => `
    <li><span class="code">${esc(s.code)}</span><span>${esc(s.campaignTitle || '')}</span><span class="tag">${s.role === 'gm' ? 'Game Master' : 'Player'}: ${esc(s.name)} · ${esc(s.phase || '')}</span>
    <span style="margin-left:auto" class="row"><button class="sm" data-ui="resume" data-code="${esc(s.code)}">Resume</button><button class="sm ghost" data-ui="forget" data-code="${esc(s.code)}" aria-label="Forget table ${esc(s.code)}">Forget</button></span></li>`).join('')}</ul></section>` : ''}
  <div class="grid2">
    <form class="panel stack" data-form="join">
      <h2>Join a table</h2>
      <p class="tag">Your Game Master will show a five-letter code.</p>
      <div><label for="jcode">Table code</label><input id="jcode" name="code" class="code" autocomplete="off" autocapitalize="characters" maxlength="8" required value="${esc(pre)}" placeholder="ABCDE"></div>
      <div><label for="jname">Your name</label><input id="jname" name="name" maxlength="24" required autocomplete="nickname" placeholder="First name or nickname"></div>
      <button type="submit">Enter the dungeon</button>
    </form>
    <form class="panel stack" data-form="host">
      <h2>Host as Game Master</h2>
      <div><label for="gname">Your name</label><input id="gname" name="name" maxlength="24" required placeholder="Ms. Rivera"></div>
      <fieldset style="border:0;padding:0;margin:0"><legend class="tag" style="margin-bottom:6px">Choose a campaign</legend>
      <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(220px,1fr))">${campCards}</div></fieldset>
      <button type="submit">Open a new table</button>
    </form>
  </div>
  ${handbookSections()}`;
}

function viewHandbook() {
  return `<p style="margin-top:14px"><button class="ghost sm" data-ui="back">← Back</button></p><h1>Handbook</h1>${handbookSections()}`;
}

function handbookSections() {
  const m = S.meta;
  return `
  <section class="hb"><h2>The four nations</h2><p>Each team plays one health system. Stats are d20 modifiers. HD are Health Dollars (your budget). Population Health (PH) is your hit points. Every nation starts at 20 PH.</p>
  <div class="grid">${m.nations.map(n => `<div class="card" style="--c:${n.color}"><h3>${esc(n.name)}</h3><div class="tag">${esc(n.system)} · up to ${n.seats} players · like ${esc(n.real)}</div><p>${esc(n.blurb)}</p>
  <div class="mods">${m.stats.map(s => `<span>${s} ${sgn(n.mods[s])}</span>`).join('')}</div><p><b>Start:</b> ${n.start.ph} PH, ${n.start.hd} HD</p>
  <p class="perk"><b>Perk, ${esc(n.perk.name)}:</b> ${esc(n.perk.text)}</p><p class="curse"><b>Curse, ${esc(n.curse.name)}:</b> ${esc(n.curse.text)}</p></div>`).join('')}</div></section>
  <section class="hb"><h2>Classes</h2><div class="grid">${m.classes.map(c => `<div class="card"><h3>${c.icon} ${esc(c.name)} <span class="tag">(${esc(c.dnd)})</span></h3><p>${esc(c.job)}</p><p class="perk"><b>${esc(c.ability.name)}:</b> ${esc(c.ability.text)}</p></div>`).join('')}</div></section>
  <section class="hb"><h2>How a round works</h2><ol>
    <li><b>Event.</b> The Game Master reveals an event. It names a stat and a DC.</li>
    <li><b>Huddle.</b> Each team writes a one-sentence policy tied to its system. No policy, no roll.</li>
    <li><b>Roll.</b> d20 + stat modifier + HD spent (max +3) + proficiency (+2 if the roller’s class is proficient) + perks and abilities.</li>
    <li><b>Resolve.</b> Meet the DC and the win effect happens; miss it and the lose effect lands. Natural 20: critical, +2 PH. Natural 1: <b>Mimic!</b> −2 PH and −1 HD.</li>
    <li><b>Boss.</b> Each floor ends with a boss with HP. A hit deals 1d6 + HD spent (2d6 on a crit). A miss means the boss hits back. Beat it before its rounds run out (+2 PH each) or it escapes (−2 PH each).</li>
    <li><b>Quest.</b> Each team answers a policy question; the GM awards XP for a correct, system-specific answer.</li>
  </ol>
  <h3>Death saves</h3><p>A nation at 0 PH is <b>down</b>. Instead of a normal check it rolls a death save: 10 or more is a success. Three successes and it stabilizes at 1 PH; three failures and it collapses (a natural 1 counts as two). A natural 20 brings it back with 2 PH. Healing or aid also brings it back.</p>
  <h3>Advantage and disadvantage</h3><p>Advantage rolls two d20 and keeps the higher; disadvantage keeps the lower. If you have both, they cancel.</p>
  <h3>Dice tray</h3><p>Anyone at the table can roll free dice: <span class="code">d20</span>, <span class="code">2d6+3</span>, <span class="code">4d6kh3</span> (keep highest 3), <span class="code">2d20kl1</span> (keep lowest). Rolls are made on the server and posted to the table log.</p>
  <h3>Winning</h3><p>Final score = PH + (HD ÷ 2, rounded down) + XP + Equity bonus (+3 for the highest average Equity roll). The debrief asks every team: whose citizens were better off, and who paid for it?</p>
  <div class="scroll"><table><tr><th></th><th>Beveridge</th><th>Bismarck</th><th>Market / hybrid</th><th>Out-of-pocket</th></tr>
  <tr><th>Who pays</th><td>Taxes</td><td>Payroll contributions to funds</td><td>Premiums, taxes, and cash</td><td>The patient, in cash</td></tr>
  <tr><th>Who provides</th><td>Mostly public</td><td>Mostly private</td><td>Mostly private</td><td>Mixed, often informal</td></tr>
  <tr><th>Strength</th><td>Equity and cost control</td><td>Choice and quality</td><td>Innovation</td><td>Low overhead, community care</td></tr>
  <tr><th>Weakness</th><td>Waits and tax burden</td><td>Rising payroll costs</td><td>Gaps and high prices</td><td>Impoverishing and unequal</td></tr></table></div></section>
  <section class="hb"><h2>Game Master notes</h2><ul>
    <li><b>Teams:</b> 17 students split well into Britannia Prime (4), Bismarckia (4), Libertalia (4), and Pocketland (5). Assign nations by lottery so nobody feels Pocketland is a punishment.</li>
    <li><b>Pacing:</b> about 12 minutes a floor. Five floors plus a debrief fits 90 minutes, or two 50-minute periods. Progress saves, so stop any time.</li>
    <li><b>No devices?</b> The GM can type policies and roll for any nation from the projector.</li>
    <li><b>Voice:</b> Play the Ministry AI like a smug game-show host. Narrate failures with relish and successes with suspicion.</li>
    <li><b>Assessment:</b> Grade the policy sentences, quest answers and debrief (export them as JSON), not the dice.</li>
  </ul></section>`;
}

function tablebar(st) {
  const floor = st.floor >= 0 && st.floorInfo ? `Floor ${st.floor + 1}/${st.floorCount}: ${st.floorInfo.title}` : '';
  return `<div class="tablebar">
    <div><div class="tag">Table code</div><div class="code big">${esc(st.code)}</div></div>
    <div class="grow"><div class="tag">${esc(st.campaignTitle)}</div><div class="disp" style="font-size:1.3rem;margin:0">${esc(floor || phaseLabel(st))}</div></div>
    <div class="tag">${esc(phaseLabel(st))}${st.phase === 'encounter' ? ` ${st.encIdx + 1}/${st.encCount}` : ''}</div>
    <div class="row"><button class="sm ghost" data-ui="copy">Copy invite link</button><button class="sm ghost" data-ui="export">Export JSON</button><button class="sm ghost" data-ui="leave">Leave</button></div>
  </div>`;
}

function viewRoom() {
  const st = S.state;
  const body = st.phase === 'lobby' ? viewLobby(st) : st.phase === 'ended' ? viewEnded(st) : viewGame(st);
  return tablebar(st) + `<div class="layout"><div>${body}</div><aside class="side">${youCard(st)}${diceTray()}${logPanel(st)}</aside></div>`;
}

function youCard(st) {
  if (isGM()) return `<div class="panel"><div class="tag">You are</div><h3>${esc(st.gm.name)} <span class="tag">Game Master</span></h3><p class="tag">You control the flow, resolve rounds, award XP, and can act for any nation. ${st.players.length} player${st.players.length === 1 ? '' : 's'} at the table.</p></div>`;
  const p = me();
  if (!p) return '';
  const c = p.cls && CLS[p.cls], n = p.team && NAT[p.team];
  return `<div class="panel" style="${n ? `border-color:${n.color}` : ''}"><div class="tag">You are</div><h3>${esc(p.name)}</h3>
    <p>${n ? `<b>${esc(n.name)}</b>` : '<i>No nation yet</i>'}${c ? ` · ${c.icon} ${esc(c.name)} (${esc(c.dnd)})` : ''}</p>
    ${c ? `<p class="tag">${esc(c.job)}</p><p class="perk"><b>${esc(c.ability.name)}:</b> ${esc(c.ability.text)}</p>` : ''}</div>`;
}

function diceTray() {
  return `<div class="panel"><h3>Dice tray</h3>
    <div class="dicebtns">${['d4', 'd6', 'd8', 'd10', 'd12', 'd20', 'd100', '2d20kh1'].map(d => `<button class="ghost" data-ui="die" data-expr="${d}" ${d === '2d20kh1' ? 'title="Advantage"' : ''}>${d === '2d20kh1' ? 'ADV' : d}</button>`).join('')}</div>
    <form class="row" data-form="dice" style="flex-wrap:nowrap"><label class="sr" for="dexpr">Dice expression</label><input id="dexpr" name="expr" data-key="dexpr" placeholder="2d6+3" autocomplete="off" style="flex:1 1 auto"><button type="submit">Roll</button></form></div>`;
}

function logPanel(st) {
  const t = ts => new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return `<div class="panel"><h3>Table log</h3><div class="log" aria-label="Game log">${st.log.slice().reverse().map(e => `<p class="t-${e.type}"><time>${t(e.ts)}</time>${esc(e.text)}</p>`).join('')}</div></div>`;
}

function viewLobby(st) {
  const gm = isGM();
  const p = me();
  const m = S.meta;
  const unassigned = st.players.filter(x => !x.team);
  const camp = m.campaigns.find(c => c.id === st.campaignId);
  return `
  <div class="scene"><div class="kicker">Lobby</div><h2 style="margin-bottom:.2em">${esc(st.campaignTitle)}</h2><p>${esc(camp.tagline)}</p>
  <p>Players: go to <b>${esc(location.host)}</b> and join with code <span class="code">${esc(st.code)}</span>, then pick a nation and a class. Each nation needs a policy writer; the right class gets +2 on its checks.</p></div>
  ${gm ? `<div class="gmbar"><span class="lbl">GM</span>
    <label for="campsel" class="sr">Campaign</label><select id="campsel" data-ui="campaign" style="width:auto">${m.campaigns.map(c => `<option value="${c.id}" ${c.id === st.campaignId ? 'selected' : ''}>${esc(c.title)}</option>`).join('')}</select>
    ${m.nations.map(n => `<label class="row" style="margin:0;color:var(--ink)"><input type="checkbox" data-ui="nation" value="${n.id}" ${st.nations.includes(n.id) ? 'checked' : ''} style="width:auto"> ${esc(n.name)}</label>`).join('')}
    <button class="ok" data-act="next" style="margin-left:auto">Start the crawl</button></div>` : ''}
  <div class="teams">${st.nations.map(id => {
    const n = NAT[id];
    const mem = membersOf(id);
    const mine = p && p.team === id;
    const classes = S.meta.classes.filter(c => !c.only || c.only === id);
    return `<article class="team ${mine ? 'mine' : ''}" style="--c:${n.color}"><h3>${esc(n.name)}</h3><div class="tag">${esc(n.system)} · ${mem.length}/${n.seats} seats</div>
      <div class="mods">${m.stats.map(s => `<span>${s} ${sgn(n.mods[s])}</span>`).join('')}</div>
      <p class="perk" style="font-size:.85rem"><b>${esc(n.perk.name)}:</b> ${esc(n.perk.text)}</p>
      <p class="curse" style="font-size:.85rem"><b>${esc(n.curse.name)}:</b> ${esc(n.curse.text)}</p>
      <div class="members">${mem.map(x => `<span><i class="dot ${x.online ? 'on' : ''}"></i>${esc(x.name)}${x.cls ? ` ${CLS[x.cls].icon} ${esc(CLS[x.cls].name)}` : ''}${gm ? ` <button class="sm ghost" data-act="kick" data-pid="${x.id}" aria-label="Remove ${esc(x.name)}">×</button>` : ''}</span>`).join('') || '<i>Empty</i>'}</div>
      ${p ? `<div class="seat">${classes.map(c => {
        const taken = mem.some(x => x.cls === c.id && x.id !== p.id);
        const on = mine && p.cls === c.id;
        return `<button class="sm ${on ? 'on' : 'ghost'}" data-act="pick" data-team="${id}" data-cls="${c.id}" title="${esc(c.job)}">${c.icon} ${esc(c.name)}${taken ? ' ✓' : ''}</button>`;
      }).join('')}${mine ? `<button class="sm ghost" data-act="pick" data-team="">Leave</button>` : ''}</div>` : ''}
    </article>`;
  }).join('')}</div>
  ${unassigned.length ? `<p class="tag" style="margin-top:14px">Still choosing: ${unassigned.map(x => `<i class="dot ${x.online ? 'on' : ''}"></i>${esc(x.name)}${gm ? ` <button class="sm ghost" data-act="kick" data-pid="${x.id}" aria-label="Remove ${esc(x.name)}">×</button>` : ''}`).join(', ')}</p>` : ''}
  ${!gm && p && !p.team ? '<p class="sys" style="margin-top:16px"><b>[SYSTEM]</b> Pick a nation and class above. A ✓ means someone already has that class; you can double up.</p>' : ''}`;
}

function scene(st) {
  const r = st.round;
  const fi = st.floorInfo;
  if (st.phase === 'intro') {
    return `<div class="scene pop"><div class="kicker">Floor ${st.floor + 1} of ${st.floorCount}</div><h2>${esc(fi.title)}</h2><p>${esc(fi.blurb)}</p><p class="curse">Boss waiting below: <b>${esc(fi.boss)}</b></p><p class="tag">Per-floor abilities have recharged.${st.teams.libertalia ? ' Libertalia paid its Admin Bloat overhead.' : ''}</p></div>`;
  }
  if (r.kind === 'encounter') {
    const e = r.event;
    const efx = o => [o.ph ? `${sgn(o.ph)} PH` : '', o.hd ? `${sgn(o.hd)} HD` : ''].filter(Boolean).join(', ') || 'No loss';
    return `<div class="scene pop"><div class="kicker">Event ${r.idx + 1} of ${st.encCount}${e.tags.length ? ' · ' + e.tags.join(', ') : ''}</div><h2>${esc(e.title)}</h2><p>${esc(e.text)}</p>
      <div class="check">${esc(e.stat)} check · DC ${e.dc}</div>
      <p><span class="perk"><b>Win:</b> ${efx(e.win)}</span> &nbsp; <span class="curse"><b>Lose:</b> ${efx(e.lose)}</span></p>
      ${r.resolved ? '<p class="status good">Resolved</p>' : '<p class="tag">Huddle, write your policy, then roll.</p>'}</div>`;
  }
  if (r.kind === 'boss') {
    const b = r.boss;
    const pct = Math.round((b.hp / b.maxHp) * 100);
    return `<div class="scene boss pop"><div class="kicker">Boss · round ${r.bossRound} of ${b.stats.length}</div><h2 style="color:var(--hot)">${esc(b.name)}</h2><p>${esc(b.text)}</p>
      <div class="hpbar" role="meter" aria-valuemin="0" aria-valuemax="${b.maxHp}" aria-valuenow="${b.hp}" aria-label="Boss HP"><i style="width:${pct}%"></i></div>
      <p><b>${b.hp}</b> / ${b.maxHp} HP · strikes back for <span class="code">${esc(b.dmg)}</span></p>
      <div class="check">${esc(r.stat)} attack · AC ${r.dc}</div>
      <div class="chips">${b.stats.map((s, i) => `<span class="chip ${i < r.bossRound - 1 ? 'used' : ''}" ${i === r.bossRound - 1 ? 'style="border-color:var(--hot);color:var(--hot)"' : ''}>R${i + 1}: ${s}</span>`).join('')}</div>
      ${r.outcome === 'victory' ? '<p class="status good" style="font-size:1.6rem">DEFEATED!</p>' : r.outcome === 'escaped' ? '<p class="status bad" style="font-size:1.6rem">IT ESCAPED!</p>' : r.resolved ? '<p class="status">Round over</p>' : '<p class="tag">A hit deals 1d6 + HD spent. A miss and the boss hits you back.</p>'}</div>`;
  }
  if (r.kind === 'quest') {
    return `<div class="scene pop"><div class="kicker">Quest · floor ${st.floor + 1}</div><h2>${esc(r.question)}</h2><p class="tag">Answer as your nation. A correct, system-specific answer earns XP (Pocketland earns double).</p></div>`;
  }
  return '';
}

function gmBar(st) {
  if (!isGM()) return '';
  const r = st.round;
  const btns = [];
  if (r && r.kind !== 'quest' && !r.resolved) {
    const waiting = Object.keys(r.plans).filter(t => !r.plans[t].roll && !st.teams[t].out).length;
    btns.push(`<button class="hot" data-act="resolve">Resolve${waiting ? ` (auto-roll ${waiting})` : ''}</button>`);
  }
  let nextLabel = null;
  if (st.phase === 'intro') nextLabel = 'Reveal first event';
  else if (st.phase === 'encounter' && r.resolved) nextLabel = st.encIdx + 1 < st.encCount ? 'Next event' : 'Summon the boss';
  else if (st.phase === 'boss' && r.resolved) nextLabel = r.outcome ? 'Open the quest' : 'Next boss round';
  else if (st.phase === 'quest') nextLabel = st.floor + 1 < st.floorCount ? 'Award XP & descend' : 'Award XP & finish';
  if (nextLabel) btns.push(`<button class="ok" data-act="next">${nextLabel}</button>`);
  btns.push(`<button class="ghost sm" data-ui="restart" style="margin-left:auto">Restart campaign</button>`);
  return `<div class="gmbar"><span class="lbl">GM</span>${btns.join('')}</div>`;
}

function rollView(roll) {
  if (!roll) return '';
  const cls = roll.crit ? 'crit' : roll.fumble ? 'fumble' : '';
  if (roll.kind === 'death') {
    return `<div class="result"><div class="d20 ${cls}">${roll.nat}</div><div><div class="status ${roll.success ? 'good' : 'bad'}">Death save: ${roll.crit ? 'NAT 20!' : roll.success ? 'success' : roll.fumble ? 'NAT 1 (two failures)' : 'failure'}</div><div class="breakdown">needs 10+</div></div></div>`;
  }
  const other = roll.dice.length > 1 ? roll.dice.filter((d, i) => i !== roll.dice.indexOf(roll.nat)) : [];
  const word = roll.crit ? 'CRITICAL!' : roll.fumble ? 'MIMIC!' : roll.success ? (roll.kind === 'boss' ? 'HIT' : 'SUCCESS') : (roll.kind === 'boss' ? 'MISS' : 'FAIL');
  return `<div class="result"><div class="d20 ${cls}">${roll.nat}</div>${other.map(d => `<div class="d20 ghost" title="dropped">${d}</div>`).join('')}
    <div><div class="status ${roll.success ? 'good' : 'bad'}">${word} · ${roll.total} vs ${roll.kind === 'boss' ? 'AC' : 'DC'} ${roll.dc}</div>
    ${roll.dmg ? `<div class="perk"><b>${roll.dmg} damage</b> <span class="breakdown">${esc(roll.dmgText)}</span></div>` : ''}
    <div class="breakdown">${roll.mode === 'adv' ? 'advantage · ' : roll.mode === 'dis' ? 'disadvantage · ' : ''}${roll.bonuses.map(b => `${esc(b.l)} ${sgn(b.v)}`).join(' · ')}${roll.rerolled ? ` · rerolled from ${roll.rerolled}` : ''} · by ${esc(roll.by)}</div></div></div>`;
}

function teamCard(st, tid) {
  const n = NAT[tid];
  const t = st.teams[tid];
  const r = st.round;
  const gm = isGM();
  const mine = myTeam() === tid;
  const can = gm || mine;
  const p = me();
  const myCls = p && p.cls;
  const mem = membersOf(tid);
  const dt = gm ? ` data-team="${tid}"` : '';
  const adj = k => gm ? `<span class="adj"><button class="ghost" data-act="adjust" data-team="${tid}" data-k="${k}" data-d="-1" aria-label="Lower ${k} for ${esc(n.name)}">−</button><button class="ghost" data-act="adjust" data-team="${tid}" data-k="${k}" data-d="1" aria-label="Raise ${k} for ${esc(n.name)}">+</button></span>` : '';
  const down = t.ph <= 0 && !t.out;
  const plan = r && r.plans && r.plans[tid];
  const checkOpen = plan && !r.resolved;

  // per-floor abilities status
  const abil = [
    tid === 'britannia' && ['leverage', 'Leverage'], tid === 'bismarckia' && ['shield', 'Shield'], tid === 'pocketland' && ['ngo', 'NGO'],
    hasCls(tid, 'minister') && ['adv', 'Aura'], hasCls(tid, 'treasurer') && ['audit', 'Audit'], hasCls(tid, 'physician') && ['heal', 'Heal'],
    hasCls(tid, 'advocate') && ['speech', 'Speech'], hasCls(tid, 'liaison') && ['grant', 'Grant'],
  ].filter(Boolean);

  let planHtml = '';
  if (plan && !t.out) {
    if (plan.roll) {
      planHtml = `${plan.policy ? `<p class="policy">“${esc(plan.policy)}”</p>` : ''}${rollView(plan.roll)}`;
      if (can && !r.resolved && tid === 'bismarckia' && !plan.roll.success && plan.roll.kind !== 'death' && !t.used.shield) {
        planHtml += `<button class="sm" data-act="reroll"${dt}>Sickness Fund Shield: reroll</button>`;
      }
    } else if (checkOpen && can && !down) {
      const treasLock = !gm && hasCls(tid, 'treasurer') && myCls !== 'treasurer';
      const maxHd = Math.min(3, t.hd);
      const tog = (k, label, ok) => ok ? `<button class="sm ${plan[k] ? 'on' : 'ghost'}" data-act="toggle" data-k="${k}"${dt} ${!plan[k] && t.used[k] ? 'disabled' : ''} aria-pressed="${plan[k]}">${label}</button>` : '';
      const clsOk = c => gm ? hasCls(tid, c) : myCls === c;
      planHtml = `
        <label for="pol-${tid}">One-sentence policy</label>
        <textarea id="pol-${tid}" data-key="pol-${tid}" data-input="policy"${dt} maxlength="240" rows="2" placeholder="We tax-fund a mobile vaccine campaign…">${esc(plan.policy)}</textarea>
        <div class="row" style="margin-top:6px"><span class="tag">HD to spend</span>
          ${[0, 1, 2, 3].map(v => `<button class="sm ${plan.hd === v ? 'on' : 'ghost'}" data-act="hd" data-n="${v}"${dt} ${v > maxHd || treasLock ? 'disabled' : ''}>${v}</button>`).join('')}
          ${treasLock ? '<span class="tag">(Treasurer decides)</span>' : ''}</div>
        <div class="row" style="margin-top:6px">
          ${tog('leverage', 'Leverage +3', tid === 'britannia' && r.stat === 'Cost')}
          ${tog('adv', '⚜ Aura: advantage', clsOk('minister'))}
          ${tog('speech', '♫ Speech +1d4', clsOk('advocate'))}
          ${tog('audit', '🗝 Audit refund', clsOk('treasurer'))}
        </div>
        <div class="row" style="margin-top:8px"><button data-act="roll"${dt} ${!gm && !plan.policy.trim() ? 'disabled title="Write a policy first"' : ''}>Roll d20${gm && !mine ? ` for ${esc(n.name)}` : ''}</button></div>`;
    } else if (checkOpen && can && down) {
      planHtml = `<p class="curse">Your nation is down. Roll a death save (10+).</p><button class="hot" data-act="roll"${dt}>Roll death save</button>`;
    } else if (checkOpen) {
      planHtml = `<p class="tag">${plan.policy ? `Drafting: “${esc(plan.policy)}”` : 'Huddling…'}</p>`;
    }
  }
  if (r && r.kind === 'quest') {
    const ans = r.answers[tid] || '';
    if (can) {
      planHtml = `<label for="ans-${tid}">Quest answer</label><textarea id="ans-${tid}" data-key="ans-${tid}" data-input="answer"${dt} rows="3" maxlength="600" placeholder="Answer for ${esc(n.name)}…">${esc(ans)}</textarea>`;
    } else planHtml = ans ? `<p class="policy">“${esc(ans)}”</p>` : '<p class="tag">Writing an answer…</p>';
    if (gm) {
      const aw = r.awards[tid] || 0;
      planHtml += `<div class="row" style="margin-top:6px"><span class="tag">Award</span><button class="sm ${aw ? 'ghost' : 'on'}" data-act="award" data-team="${tid}" data-xp="0">0 XP</button><button class="sm ${aw ? 'on' : 'ghost'}" data-act="award" data-team="${tid}" data-xp="1">${tid === 'pocketland' ? '2 XP' : '1 XP'}</button></div>`;
    } else if (r.awards[tid]) planHtml += '<p class="perk">The GM is awarding XP.</p>';
  }

  // out-of-roll actions
  let extra = '';
  if (can && !t.out && st.phase !== 'ended') {
    const others = st.nations.filter(o => o !== tid && st.teams[o] && !st.teams[o].out);
    const b = [];
    if ((gm ? hasCls(tid, 'physician') : myCls === 'physician') && !t.used.heal) b.push(`<button class="sm ghost" data-act="heal"${dt}>✚ Heal 1d4</button>`);
    if (tid === 'pocketland' && !t.used.ngo) b.push(`<button class="sm ghost" data-act="ngo"${dt}>Call the NGO (1d4 HD)</button>`);
    if ((gm ? hasCls(tid, 'liaison') : myCls === 'liaison') && !t.used.grant) others.forEach(o => b.push(`<button class="sm ghost" data-act="grant" data-to="${o}"${dt}>✦ Grant → ${esc(NAT[o].name)}</button>`));
    if (t.hd > 0) others.forEach(o => b.push(`<button class="sm ghost" data-act="give" data-to="${o}"${dt}>Give 1 HD → ${esc(NAT[o].name)}</button>`));
    if (b.length) extra = `<details data-key="ab-${tid}" style="margin-top:8px"><summary class="tag">Abilities &amp; aid</summary><div class="row" style="margin-top:6px">${b.join('')}</div></details>`;
  }

  return `<article class="team ${mine ? 'mine' : ''} ${down ? 'down' : ''} ${t.out ? 'out' : ''}" style="--c:${n.color}">
    <h3>${esc(n.name)}</h3>
    <div class="hpbar ph" role="meter" aria-label="${esc(n.name)} Population Health" aria-valuemin="0" aria-valuemax="20" aria-valuenow="${t.ph}"><i style="width:${Math.min(100, t.ph * 5)}%"></i></div>
    <div class="nums"><span>PH <b>${t.ph}</b>${adj('ph')}</span><span>HD <b>${t.hd}</b>${adj('hd')}</span><span>XP <b>${t.xp}</b>${adj('xp')}</span></div>
    ${t.out ? '<p class="status bad">COLLAPSED</p>' : down ? `<p class="status bad">DOWN <span class="ds">saves ${'●'.repeat(t.ds.s)}${'○'.repeat(3 - t.ds.s)} · fails ${'●'.repeat(Math.min(3, t.ds.f))}${'○'.repeat(Math.max(0, 3 - t.ds.f))}</span></p>` : ''}
    <div class="mods">${S.meta.stats.map(s => `<span class="${r && r.stat === s && r.kind !== 'quest' ? 'hl' : ''}">${s} ${sgn(n.mods[s])}</span>`).join('')}</div>
    <div class="members">${mem.map(x => `<span><i class="dot ${x.online ? 'on' : ''}"></i>${esc(x.name)}${x.cls ? ' ' + CLS[x.cls].icon : ''}</span>`).join('') || '<i>No players: GM acts for this nation</i>'}</div>
    ${abil.length ? `<div class="chips">${abil.map(([k, l]) => `<span class="chip ${t.used[k] ? 'used' : ''}">${l}</span>`).join('')}</div>` : ''}
    ${planHtml ? `<div class="plan">${planHtml}</div>` : ''}
    ${extra}
  </article>`;
}

function viewGame(st) {
  const mine = myTeam();
  const order = st.nations.filter(id => st.teams[id]).sort((a, b) => (b === mine) - (a === mine));
  return `${scene(st)}${gmBar(st)}<div class="teams">${order.map(id => teamCard(st, id)).join('')}</div>`;
}

function viewEnded(st) {
  const f = st.final || [];
  const w = f[0];
  return `<div class="scene pop"><div class="kicker">Floor clear · ${esc(st.campaignTitle)}</div>
    ${w ? `<div class="disp winner">${esc(NAT[w.id].name)} wins</div>` : ''}
    <p>Score = PH + ⌊HD ÷ 2⌋ + XP + Equity bonus. But the real question: whose citizens were better off, and who paid for it?</p></div>
    <div class="panel scroll"><table class="score"><tr><th>Nation</th><th>PH</th><th>HD ÷ 2</th><th>XP</th><th>Avg Equity roll</th><th>Equity bonus</th><th>Total</th></tr>
    ${f.map((x, i) => `<tr><td><b style="color:${NAT[x.id].color}">${i === 0 ? '👑 ' : ''}${esc(NAT[x.id].name)}</b>${x.out ? ' <span class="curse">(collapsed)</span>' : ''}</td><td>${x.ph}</td><td>${x.hdHalf} <span class="tag">(${x.hd})</span></td><td>${x.xp}</td><td>${x.equityAvg ?? '—'}</td><td>${x.bonus ? '+' + x.bonus : '—'}</td><td><b>${x.total}</b></td></tr>`).join('')}</table></div>
    <div class="panel" style="margin-top:16px"><h2>Debrief</h2><ol>${S.meta.debrief.map(q => `<li>${esc(q)}</li>`).join('')}</ol>
    <div class="row"><button data-ui="export">Download the full log (JSON)</button>${isGM() ? '<button class="ghost" data-ui="restart">Play again with this table</button>' : ''}</div></div>`;
}

// ---------- events ----------
function goHome() {
  S.view = 'home'; S.state = null;
  history.replaceState(null, '', '/');
  render();
}

const typing = {};
const sentText = {};
function sendText(el, force) {
  const k = el.dataset.key;
  clearTimeout(typing[k]);
  if (!force && sentText[k] === el.value) return;
  sentText[k] = el.value;
  send(el.dataset.input, { text: el.value, team: el.dataset.team });
}
app.addEventListener('input', e => {
  const el = e.target;
  if (!el.dataset.input) return;
  clearTimeout(typing[el.dataset.key]);
  typing[el.dataset.key] = setTimeout(() => sendText(el), 350);
});
app.addEventListener('focusout', e => {
  const el = e.target;
  // Re-rendering replaces the focused element, which fires focusout; ignore those.
  if (S.rendering || !el.dataset || !el.dataset.input) return;
  sendText(el);
});

app.addEventListener('change', e => {
  const el = e.target;
  if (el.dataset.ui === 'campaign') send('config', { campaignId: el.value });
  if (el.dataset.ui === 'nation') {
    const ns = [...app.querySelectorAll('[data-ui="nation"]')].filter(x => x.checked).map(x => x.value);
    if (!ns.length) { el.checked = true; return showErr('Keep at least one nation.'); }
    send('config', { nations: ns });
  }
});

app.addEventListener('submit', async e => {
  const f = e.target;
  e.preventDefault();
  const data = Object.fromEntries(new FormData(f));
  const btn = f.querySelector('button[type="submit"]');
  try {
    if (f.dataset.form === 'dice') {
      if (!data.expr.trim()) return;
      send('free', { expr: data.expr });
      f.reset();
      return;
    }
    btn.disabled = true;
    if (f.dataset.form === 'join') {
      const code = data.code.toUpperCase().replace(/[^A-Z0-9]/g, '');
      const res = await api(`/api/rooms/${code}/join`, { name: data.name });
      Sessions.put(res); connect(res);
    } else if (f.dataset.form === 'host') {
      const res = await api('/api/rooms', { name: data.name, campaignId: data.camp });
      Sessions.put(res); connect(res);
    }
  } catch (err) { showErr(err.message); btn.disabled = false; }
});

document.addEventListener('click', async e => {
  const el = e.target.closest('[data-act],[data-ui]');
  if (!el || el.disabled) return;
  const d = el.dataset;
  if (d.act) {
    const msg = {};
    for (const k of ['team', 'cls', 'k', 'to', 'pid']) if (d[k] !== undefined) msg[k] = d[k];
    if (d.d !== undefined) msg.d = +d.d;
    if (d.n !== undefined) msg.n = +d.n;
    if (d.xp !== undefined) msg.xp = +d.xp;
    if (d.act === 'pick' && !msg.team) msg.team = null;
    if (d.act === 'kick' && !confirm('Remove this player from the table?')) return;
    // Make sure the latest typed policy reaches the server before rolling.
    if (d.act === 'roll') {
      const ta = app.querySelector(`[data-input="policy"]${d.team ? `[data-team="${d.team}"]` : ''}`);
      if (ta) sendText(ta, true);
    }
    send(d.act, msg);
    return;
  }
  switch (d.ui) {
    case 'home': e.preventDefault(); disconnect(); S.sess = null; goHome(); break;
    case 'handbook': S.prevView = S.view; S.view = 'handbook'; render(); window.scrollTo(0, 0); break;
    case 'back': S.view = S.prevView || 'home'; render(); break;
    case 'theme': toggleTheme(); break;
    case 'resume': { const s = Sessions.get(d.code); if (s) connect(s); break; }
    case 'forget': if (confirm(`Forget table ${d.code} on this device? You will lose your seat.`)) { Sessions.drop(d.code); render(); } break;
    case 'leave': disconnect(); S.sess = null; goHome(); break;
    case 'die': send('free', { expr: d.expr }); break;
    case 'restart': if (confirm('Restart the campaign? Scores reset; players stay at the table.')) send('restart', {}); break;
    case 'copy': {
      const url = `${location.origin}/?room=${S.state.code}`;
      try { await navigator.clipboard.writeText(url); showToast({ text: `Invite link copied: ${url}`, total: '✓' }); } catch { prompt('Copy this link:', url); }
      break;
    }
    case 'export': {
      try {
        const r = await fetch(`/api/rooms/${S.sess.code}/export`, { headers: { 'x-token': S.sess.token } });
        if (!r.ok) throw new Error('Export failed');
        const blob = await r.blob();
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob); a.download = `health-floor-${S.sess.code}.json`;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      } catch (err) { showErr(err.message); }
      break;
    }
  }
});

// ---------- boot ----------
(async function boot() {
  try {
    S.meta = await api('/api/meta');
  } catch {
    app.innerHTML = '<p class="loading">The server is waking up. Refresh in a few seconds.</p>';
    return;
  }
  NAT = Object.fromEntries(S.meta.nations.map(n => [n.id, n]));
  CLS = Object.fromEntries(S.meta.classes.map(c => [c.id, c]));
  const code = (new URLSearchParams(location.search).get('room') || '').toUpperCase();
  const sess = code && Sessions.get(code);
  if (sess) connect(sess); else render();
})();
})();
