'use strict';
// Authoritative game rules. All state lives in a plain JSON "room" object so it can be saved anywhere.
const C = require('./content');
const { die, rollExpr, describe } = require('./dice');

const NAT = Object.fromEntries(C.NATIONS.map(n => [n.id, n]));
const CLS = Object.fromEntries(C.CLASSES.map(c => [c.id, c]));
const CAMP = Object.fromEntries(C.CAMPAIGNS.map(c => [c.id, c]));
const R = C.RULES;
const MAX_LOG = 400;
const MAX_PLAYERS = 40;

class GameError extends Error {}
const fail = msg => { throw new GameError(msg); };
const clean = (s, max) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);

function newRoom({ code, gmName, campaignId, gmToken }) {
  if (!CAMP[campaignId]) fail('Unknown campaign.');
  const room = {
    v: 1, code, campaignId,
    createdAt: Date.now(), updatedAt: Date.now(),
    gm: { name: clean(gmName, 24) || 'Game Master', token: gmToken },
    players: {}, pseq: 0,
    nations: C.NATIONS.map(n => n.id),
    teams: {},
    phase: 'lobby', floor: -1, round: null, final: null,
    log: [], seq: 0,
  };
  log(room, 'sys', `[SYSTEM NOTICE] Table ${code} opened by ${room.gm.name}. Campaign: ${CAMP[campaignId].title}.`);
  return room;
}

function log(room, type, text, extra) {
  room.log.push({ id: ++room.seq, ts: Date.now(), type, text, ...extra });
  if (room.log.length > MAX_LOG) room.log.splice(0, room.log.length - MAX_LOG);
}

const camp = room => CAMP[room.campaignId];
const floorDef = room => camp(room).floors[room.floor];
const teamIds = room => room.nations.filter(id => room.teams[id]);
const liveTeams = room => teamIds(room).filter(id => !room.teams[id].out);
const nname = id => NAT[id].name;
const fx = (o = {}) => [o.ph ? `${o.ph > 0 ? '+' : ''}${o.ph} PH` : '', o.hd ? `${o.hd > 0 ? '+' : ''}${o.hd} HD` : ''].filter(Boolean).join(', ') || 'no change';

function addPlayer(room, name, token) {
  if (Object.keys(room.players).length >= MAX_PLAYERS) fail('This table is full.');
  const nm = clean(name, 24);
  if (!nm) fail('Enter a name.');
  const id = 'p' + (++room.pseq);
  room.players[id] = { id, name: nm, token, team: null, cls: null, joinedAt: Date.now() };
  log(room, 'join', `${nm} entered the dungeon.`);
  return room.players[id];
}

function newTeam(id) {
  const n = NAT[id];
  return { id, ph: n.start.ph, hd: n.start.hd, xp: 0, equity: [], used: {}, ds: { s: 0, f: 0 }, out: false, hits: 0, crits: 0, fumbles: 0 };
}

function blankPlan() {
  return { policy: '', hd: 0, adv: false, speech: false, leverage: false, audit: false, roll: null };
}

// ---------- phase flow ----------

function start(room) {
  if (!room.nations.length) fail('Pick at least one nation.');
  room.teams = {};
  for (const id of room.nations) room.teams[id] = newTeam(id);
  room.floor = 0;
  room.final = null;
  log(room, 'sys', `The crawl begins! ${room.nations.map(nname).join(', ')} descend into ${camp(room).title}.`);
  startFloor(room);
}

function startFloor(room) {
  const f = floorDef(room);
  room.phase = 'intro';
  room.round = null;
  room.encIdx = -1;
  log(room, 'floor', `Floor ${room.floor + 1}: ${f.title}. ${f.blurb}`);
  for (const id of liveTeams(room)) {
    const t = room.teams[id];
    t.used = {};
    if (id === 'libertalia') {
      t.hd = Math.max(0, t.hd - 1);
      log(room, 'curse', `Admin Bloat: Libertalia pays 1 HD overhead (${t.hd} HD left).`);
    }
  }
}

function plansFor(room) {
  return Object.fromEntries(liveTeams(room).map(id => [id, blankPlan()]));
}

function startEncounter(room, idx) {
  const e = floorDef(room).encounters[idx];
  room.encIdx = idx;
  room.phase = 'encounter';
  room.round = { kind: 'encounter', idx, event: e, stat: e.stat, dc: e.dc, tags: e.tags || [], plans: plansFor(room), resolved: false };
  log(room, 'event', `Event: ${e.title}. ${e.text} Check: ${e.stat} DC ${e.dc}.`);
}

function startBoss(room) {
  const b = floorDef(room).boss;
  const hp = b.hp * Math.max(1, liveTeams(room).length);
  room.phase = 'boss';
  room.round = {
    kind: 'boss', boss: { name: b.name, text: b.text, dmg: b.dmg, stats: b.stats, hp, maxHp: hp },
    bossRound: 1, stat: b.stats[0], dc: b.dc, tags: b.tags || [], plans: plansFor(room), resolved: false, outcome: null,
  };
  log(room, 'boss', `BOSS: ${b.name} appears with ${hp} HP! ${b.text} Round 1 tests ${b.stats[0]} (AC ${b.dc}).`);
}

function nextBossRound(room) {
  const r = room.round;
  r.bossRound++;
  r.stat = r.boss.stats[r.bossRound - 1];
  r.plans = plansFor(room);
  r.resolved = false;
  log(room, 'boss', `${r.boss.name}, round ${r.bossRound} of ${r.boss.stats.length}: ${r.stat} (AC ${r.dc}). Boss HP ${r.boss.hp}/${r.boss.maxHp}.`);
}

function startQuest(room) {
  const q = floorDef(room).quest;
  room.phase = 'quest';
  room.round = { kind: 'quest', question: q, answers: {}, awards: {} };
  log(room, 'quest', `Quest: ${q}`);
}

function finishQuest(room) {
  const r = room.round;
  for (const id of teamIds(room)) {
    const a = r.awards[id] || 0;
    if (!a) continue;
    const xp = a * (id === 'pocketland' ? 2 : 1);
    room.teams[id].xp += xp;
    log(room, 'xp', `${nname(id)} earns ${xp} XP${id === 'pocketland' ? ' (Underdog double XP)' : ''}.`);
  }
}

function endGame(room) {
  room.phase = 'ended';
  room.round = null;
  const ids = teamIds(room);
  const avg = id => { const e = room.teams[id].equity; return e.length ? e.reduce((a, b) => a + b, 0) / e.length : null; };
  const best = Math.max(...ids.map(id => avg(id) ?? -Infinity));
  room.final = ids.map(id => {
    const t = room.teams[id];
    const eq = avg(id);
    const bonus = eq !== null && eq === best ? R.equityBonus : 0;
    const total = t.ph + Math.floor(t.hd / 2) + t.xp + bonus;
    return { id, ph: t.ph, hdHalf: Math.floor(t.hd / 2), hd: t.hd, xp: t.xp, equityAvg: eq === null ? null : Math.round(eq * 10) / 10, bonus, total, out: t.out };
  }).sort((a, b) => b.total - a.total);
  const top = room.final[0];
  log(room, 'sys', `FLOOR CLEAR. ${nname(top.id)} wins with ${top.total} points. Now the debrief: whose citizens were better off, and who paid for it?`);
}

function next(room) {
  switch (room.phase) {
    case 'lobby': return start(room);
    case 'intro': return startEncounter(room, 0);
    case 'encounter':
      if (!room.round.resolved) fail('Resolve the event first.');
      if (room.encIdx + 1 < floorDef(room).encounters.length) return startEncounter(room, room.encIdx + 1);
      return startBoss(room);
    case 'boss':
      if (!room.round.resolved) fail('Resolve the boss round first.');
      return room.round.outcome ? startQuest(room) : nextBossRound(room);
    case 'quest':
      finishQuest(room);
      if (room.floor + 1 < camp(room).floors.length) { room.floor++; return startFloor(room); }
      return endGame(room);
    default: fail('The campaign is over. Restart to play again.');
  }
}

// ---------- rolling ----------

function sumBonuses(b) { return b.reduce((a, x) => a + x.v, 0); }

function judge(roll) {
  roll.total = roll.nat + sumBonuses(roll.bonuses);
  roll.crit = roll.nat === 20;
  roll.fumble = roll.nat === 1;
  roll.success = roll.crit || (!roll.fumble && roll.total >= roll.dc);
}

function rollD20(mode) {
  const dice = mode === 'normal' ? [die(20)] : [die(20), die(20)];
  const nat = mode === 'adv' ? Math.max(...dice) : mode === 'dis' ? Math.min(...dice) : dice[0];
  return { dice, nat };
}

function bossDamage(roll, hdSpent) {
  const d = rollExpr(roll.crit ? '2d6' : '1d6');
  roll.dmg = d.total + hdSpent;
  roll.dmgText = `${describe(d)}${hdSpent ? ` + ${hdSpent} HD` : ''}`;
}

function doRoll(room, tid, actor, auto) {
  const r = room.round;
  if (!r || r.kind === 'quest') fail('There is nothing to roll for right now.');
  if (r.resolved) fail('This round is already resolved.');
  const t = room.teams[tid];
  const plan = r.plans[tid];
  if (!plan) fail('That nation is not in this round.');
  if (plan.roll) fail(`${nname(tid)} already rolled.`);
  const player = actor.gm ? null : room.players[actor.pid];
  const by = auto ? 'auto' : player ? player.name : room.gm.name + ' (GM)';

  if (t.ph <= 0) {
    const nat = die(20);
    plan.roll = { kind: 'death', dice: [nat], nat, bonuses: [], dc: 10, mode: 'normal', by };
    judge(plan.roll);
    log(room, 'roll', `${nname(tid)} is down and makes a death save: ${nat} (${plan.roll.success ? 'success' : 'failure'}).`, { team: tid, nat, dice: [nat] });
    return;
  }
  if (!actor.gm && !plan.policy.trim()) fail('Write your one-sentence policy before rolling.');

  const n = NAT[tid];
  const stat = r.stat;
  const bonuses = [{ l: `${stat} modifier`, v: n.mods[stat] }];
  const spend = Math.min(plan.hd, t.hd, R.maxHdSpend);
  if (spend > 0) { t.hd -= spend; bonuses.push({ l: 'HD spent', v: spend }); }
  // Proficiency: the roller's class, or for GM rolls any member of the team with a proficient class.
  const profCls = player
    ? (player.team === tid && player.cls && CLS[player.cls].prof.includes(stat) ? player.cls : null)
    : (Object.values(room.players).find(p => p.team === tid && p.cls && CLS[p.cls].prof.includes(stat)) || {}).cls;
  if (profCls) bonuses.push({ l: `Proficiency (${CLS[profCls].name})`, v: R.proficiency });
  if (tid === 'libertalia' && (stat === 'Quality' || r.tags.includes('pharma'))) bonuses.push({ l: 'Innovation Engine', v: 2 });
  if (plan.leverage) { t.used.leverage = true; bonuses.push({ l: 'Single Payer Leverage', v: 3 }); }
  if (plan.speech) { t.used.speech = true; bonuses.push({ l: 'Bardic Speech (d4)', v: die(4) }); }
  if (plan.audit) t.used.audit = true;
  const adv = !!plan.adv;
  if (adv) t.used.adv = true;
  const dis = tid === 'britannia' && stat === 'Quality' && t.hd < 6;
  const mode = adv && !dis ? 'adv' : dis && !adv ? 'dis' : 'normal';
  const { dice, nat } = rollD20(mode);
  const roll = { kind: r.kind, dice, nat, mode, dis, adv, bonuses, dc: r.dc, stat, by, hdSpent: spend };
  judge(roll);
  if (r.kind === 'boss' && roll.success) bossDamage(roll, spend);
  plan.roll = roll;
  const modeTxt = mode === 'adv' ? ' with advantage' : mode === 'dis' ? ' at disadvantage (The Queue)' : '';
  log(room, 'roll',
    `${by} rolls for ${nname(tid)}${modeTxt}: d20 [${dice.join(', ')}] → ${nat} + ${sumBonuses(bonuses)} = ${roll.total} vs ${r.kind === 'boss' ? 'AC' : 'DC'} ${r.dc}. ${roll.crit ? 'NATURAL 20!' : roll.fumble ? 'NATURAL 1! Mimic!' : roll.success ? 'Success.' : 'Failure.'}${roll.dmg ? ` Hits for ${roll.dmg} damage.` : ''}`,
    { team: tid, nat, dice });
}

function reroll(room, tid) {
  const r = room.round;
  if (tid !== 'bismarckia') fail('Only Bismarckia has the Sickness Fund Shield.');
  if (!r || r.kind === 'quest' || r.resolved) fail('Nothing to reroll.');
  const t = room.teams[tid];
  const roll = r.plans[tid] && r.plans[tid].roll;
  if (!roll || roll.kind === 'death') fail('Roll first.');
  if (roll.success) fail('The Shield only rerolls failed checks.');
  if (t.used.shield) fail('The Shield is already used this floor.');
  t.used.shield = true;
  const old = roll.nat;
  const { dice, nat } = rollD20(roll.mode);
  Object.assign(roll, { dice, nat, rerolled: old });
  judge(roll);
  delete roll.dmg; delete roll.dmgText;
  if (r.kind === 'boss' && roll.success) bossDamage(roll, roll.hdSpent);
  log(room, 'roll', `Sickness Fund Shield! Bismarckia rerolls ${old} → ${nat}: total ${roll.total} (${roll.success ? 'success' : 'failure'}).`, { team: tid, nat, dice });
}

// ---------- resolution ----------

function applyFx(room, tid, d, why) {
  const t = room.teams[tid];
  const wasDown = t.ph <= 0;
  t.ph = Math.max(0, t.ph + (d.ph || 0));
  t.hd = Math.max(0, t.hd + (d.hd || 0));
  if (why) log(room, 'fx', `${nname(tid)}: ${why} (${fx(d)}). Now ${t.ph} PH, ${t.hd} HD.`, { team: tid });
  if (!wasDown && t.ph <= 0) { t.ds = { s: 0, f: 0 }; log(room, 'down', `${nname(tid)} is DOWN! Its health system is collapsing. Death saves begin next round.`, { team: tid }); }
  if (wasDown && t.ph > 0) { t.ds = { s: 0, f: 0 }; log(room, 'fx', `${nname(tid)} is back on its feet.`, { team: tid }); }
}

function deathSave(room, tid, roll) {
  const t = room.teams[tid];
  if (roll.crit) { t.ph = 2; t.ds = { s: 0, f: 0 }; log(room, 'fx', `${nname(tid)} rolls a natural 20 and surges back with 2 PH!`, { team: tid }); return; }
  if (roll.success) {
    t.ds.s++;
    if (t.ds.s >= 3) { t.ph = 1; t.ds = { s: 0, f: 0 }; log(room, 'fx', `${nname(tid)} stabilizes at 1 PH.`, { team: tid }); }
    return;
  }
  t.ds.f += roll.fumble ? 2 : 1;
  if (t.ds.f >= 3) { t.out = true; log(room, 'down', `${nname(tid)} has COLLAPSED. It is out of the crawl, but its score still counts.`, { team: tid }); }
}

function resolve(room) {
  const r = room.round;
  if (!r || r.kind === 'quest') fail('Nothing to resolve.');
  if (r.resolved) fail('Already resolved.');
  for (const tid of Object.keys(r.plans)) {
    if (room.teams[tid].out) continue;
    if (!r.plans[tid].roll) doRoll(room, tid, { gm: true }, true);
  }
  for (const tid of Object.keys(r.plans)) {
    const t = room.teams[tid];
    if (t.out) continue;
    const plan = r.plans[tid];
    const roll = plan.roll;
    if (roll.kind === 'death') { deathSave(room, tid, roll); continue; }
    const d = { ph: 0, hd: 0 };
    const notes = [];
    if (r.kind === 'encounter') {
      const e = r.event;
      const eff = roll.success ? e.win : e.lose;
      let dh = eff.hd || 0;
      if (!roll.success && dh < 0 && tid === 'bismarckia' && r.tags.includes('recession')) { dh *= 2; notes.push('Payroll Dependency doubles the HD loss'); }
      d.ph += eff.ph || 0; d.hd += dh;
      notes.unshift(roll.success ? `${e.title} won` : `${e.title} lost`);
    } else {
      if (roll.success) {
        r.boss.hp = Math.max(0, r.boss.hp - roll.dmg);
        t.hits++;
        notes.push(`hits ${r.boss.name} for ${roll.dmg}`);
      } else {
        const b = rollExpr(r.boss.dmg);
        d.ph -= b.total;
        notes.push(`${r.boss.name} strikes back for ${describe(b)}`);
      }
    }
    if (roll.crit) {
      t.crits++;
      d.ph += R.critPh; notes.push('critical success');
      if (tid === 'libertalia' && (r.stat === 'Quality' || r.tags.includes('pharma'))) { d.ph += R.breakthroughPh; notes.push('BREAKTHROUGH'); }
    }
    if (roll.fumble) { t.fumbles++; d.ph += R.fumble.ph; d.hd += R.fumble.hd; notes.push('Mimic! natural 1'); }
    if (!roll.success && tid === 'pocketland') { d.ph -= 1; notes.push('Catastrophic Spending'); }
    if (!roll.success && tid === 'libertalia' && r.stat === 'Equity') { d.hd -= 1; notes.push('Admin Bloat bills'); }
    if (plan.audit && roll.success && roll.hdSpent) { d.hd += roll.hdSpent; notes.push('Cunning Audit refunds the HD spent'); }
    if (r.stat === 'Equity') t.equity.push(roll.total);
    applyFx(room, tid, d, notes.join('; '));
  }
  r.resolved = true;
  if (r.kind === 'boss') {
    if (r.boss.hp <= 0) {
      r.outcome = 'victory';
      log(room, 'boss', `${r.boss.name} is DEFEATED! Every standing nation gains ${R.bossVictoryPh} PH.`);
      for (const tid of liveTeams(room)) if (room.teams[tid].ph > 0) applyFx(room, tid, { ph: R.bossVictoryPh });
    } else if (r.bossRound >= r.boss.stats.length) {
      r.outcome = 'escaped';
      log(room, 'boss', `${r.boss.name} escapes with ${r.boss.hp} HP left! Every nation loses ${-R.bossEscapePh} PH.`);
      for (const tid of liveTeams(room)) applyFx(room, tid, { ph: R.bossEscapePh });
    } else {
      log(room, 'boss', `${r.boss.name} has ${r.boss.hp}/${r.boss.maxHp} HP left.`);
    }
  }
}

// ---------- actions ----------

function actorTeam(room, actor, msg) {
  if (actor.gm) {
    const tid = msg.team;
    if (!room.teams[tid]) fail('Pick a nation.');
    return tid;
  }
  const p = room.players[actor.pid];
  if (!p || !p.team) fail('Join a nation first.');
  if (!room.teams[p.team]) fail('Your nation is not in this game.');
  return p.team;
}

function openPlan(room, tid) {
  const r = room.round;
  if (!r || r.kind === 'quest') fail('There is no check right now.');
  if (r.resolved) fail('This round is resolved.');
  const plan = r.plans[tid];
  if (!plan) fail('Your nation is not in this round.');
  if (plan.roll) fail('Already rolled. Plans are locked.');
  return plan;
}

const hasClass = (room, tid, cls) => Object.values(room.players).some(p => p.team === tid && p.cls === cls);
const isClass = (room, actor, cls) => actor.gm || room.players[actor.pid].cls === cls;
const inGame = room => room.phase !== 'lobby' && room.phase !== 'ended' || fail('The crawl is not running.');

const ACTIONS = {
  pick(room, actor, msg) {
    if (actor.gm) fail('The Game Master runs the dungeon and does not join a nation.');
    const p = room.players[actor.pid];
    const team = msg.team || null;
    const cls = msg.cls || null;
    if (team && !room.nations.includes(team)) fail('That nation is not in this game.');
    if (cls && !CLS[cls]) fail('Unknown class.');
    if (cls && CLS[cls].only && CLS[cls].only !== team) fail(`${CLS[cls].name} is only for ${nname(CLS[cls].only)}.`);
    if (team && room.phase !== 'lobby' && !room.teams[team]) fail('That nation is not in this game.');
    p.team = team; p.cls = team ? cls : null;
    log(room, 'join', team ? `${p.name} joins ${nname(team)}${cls ? ` as ${CLS[cls].name} (${CLS[cls].dnd})` : ''}.` : `${p.name} leaves their nation.`);
  },
  config(room, actor, msg) {
    if (room.phase !== 'lobby') fail('Settings are locked once the crawl starts.');
    if (Array.isArray(msg.nations)) {
      const ns = C.NATIONS.map(n => n.id).filter(id => msg.nations.includes(id));
      if (!ns.length) fail('Keep at least one nation.');
      room.nations = ns;
      for (const p of Object.values(room.players)) if (p.team && !ns.includes(p.team)) { p.team = null; p.cls = null; }
    }
    if (msg.campaignId) {
      if (!CAMP[msg.campaignId]) fail('Unknown campaign.');
      if (msg.campaignId !== room.campaignId) {
        room.campaignId = msg.campaignId;
        log(room, 'sys', `Campaign changed to ${camp(room).title}.`);
      }
    }
  },
  next(room) { next(room); },
  resolve(room) { resolve(room); },
  restart(room) {
    room.phase = 'lobby'; room.floor = -1; room.round = null; room.teams = {}; room.final = null;
    log(room, 'sys', 'The Ministry AI resets the dungeon. Back to the lobby.');
  },
  policy(room, actor, msg) {
    const tid = actorTeam(room, actor, msg);
    openPlan(room, tid).policy = clean(msg.text, 240);
  },
  hd(room, actor, msg) {
    const tid = actorTeam(room, actor, msg);
    const plan = openPlan(room, tid);
    if (!actor.gm && hasClass(room, tid, 'treasurer') && room.players[actor.pid].cls !== 'treasurer') fail('Your Treasurer controls the budget.');
    plan.hd = Math.max(0, Math.min(R.maxHdSpend, room.teams[tid].hd, parseInt(msg.n, 10) || 0));
  },
  toggle(room, actor, msg) {
    const tid = actorTeam(room, actor, msg);
    const plan = openPlan(room, tid);
    const t = room.teams[tid];
    const k = msg.k;
    const need = { adv: 'minister', speech: 'advocate', audit: 'treasurer' }[k];
    if (k === 'leverage') {
      if (tid !== 'britannia') fail('Only Britannia Prime has Single Payer Leverage.');
      if (room.round.stat !== 'Cost') fail('Leverage only works on Cost checks.');
    } else if (need) {
      if (!isClass(room, actor, need)) fail(`Only your ${CLS[need].name} can use ${CLS[need].ability.name}.`);
      if (actor.gm && !hasClass(room, tid, need)) fail(`${nname(tid)} has no ${CLS[need].name}.`);
    } else fail('Unknown ability.');
    if (!plan[k] && t.used[k]) fail('Already used this floor.');
    plan[k] = !plan[k];
  },
  roll(room, actor, msg) { doRoll(room, actorTeam(room, actor, msg), actor); },
  reroll(room, actor, msg) { reroll(room, actorTeam(room, actor, msg)); },
  heal(room, actor, msg) {
    inGame(room);
    const tid = actorTeam(room, actor, msg);
    const t = room.teams[tid];
    if (t.out) fail('Your nation has collapsed.');
    if (!isClass(room, actor, 'physician')) fail('Only the Chief Physician can heal.');
    if (actor.gm && !hasClass(room, tid, 'physician')) fail(`${nname(tid)} has no Chief Physician.`);
    if (t.used.heal) fail('Healing Word is used for this floor.');
    t.used.heal = true;
    const h = die(4);
    applyFx(room, tid, { ph: h }, `Healing Word restores 1d4 [${h}]`);
  },
  ngo(room, actor, msg) {
    inGame(room);
    const tid = actorTeam(room, actor, msg);
    if (tid !== 'pocketland') fail('Only Pocketland can call the NGO.');
    const t = room.teams[tid];
    if (t.out) fail('Your nation has collapsed.');
    if (t.used.ngo) fail('The NGO already came this floor.');
    t.used.ngo = true;
    const h = die(4);
    applyFx(room, tid, { hd: h }, `NGO aid call: 1d4 [${h}]`);
  },
  grant(room, actor, msg) {
    inGame(room);
    const tid = actorTeam(room, actor, msg);
    if (!isClass(room, actor, 'liaison')) fail('Only the Donor Liaison can grant donor money.');
    if (actor.gm && !hasClass(room, tid, 'liaison')) fail(`${nname(tid)} has no Donor Liaison.`);
    const to = msg.to;
    if (!room.teams[to] || to === tid || room.teams[to].out) fail('Pick another nation still in the crawl.');
    const t = room.teams[tid];
    if (t.used.grant) fail('Donor Grant is used for this floor.');
    t.used.grant = true;
    applyFx(room, to, { hd: 1 }, `Donor Grant from ${nname(tid)}`);
  },
  give(room, actor, msg) {
    inGame(room);
    const tid = actorTeam(room, actor, msg);
    const to = msg.to;
    if (!room.teams[to] || to === tid || room.teams[to].out) fail('Pick another nation still in the crawl.');
    const t = room.teams[tid];
    if (t.hd < 1) fail('No HD to give.');
    t.hd -= 1;
    applyFx(room, to, { hd: 1 }, `Aid package: 1 HD from ${nname(tid)}`);
  },
  answer(room, actor, msg) {
    const tid = actorTeam(room, actor, msg);
    if (room.phase !== 'quest') fail('No quest is open.');
    room.round.answers[tid] = clean(msg.text, 600);
  },
  award(room, actor, msg) {
    if (room.phase !== 'quest') fail('No quest is open.');
    if (!room.teams[msg.team]) fail('Pick a nation.');
    room.round.awards[msg.team] = msg.xp ? 1 : 0;
  },
  adjust(room, actor, msg) {
    inGame(room);
    const t = room.teams[msg.team];
    if (!t) fail('Pick a nation.');
    const k = msg.k;
    if (!['ph', 'hd', 'xp'].includes(k)) fail('Unknown stat.');
    const d = Math.max(-5, Math.min(5, parseInt(msg.d, 10) || 0));
    if (k === 'xp') t.xp = Math.max(0, t.xp + d);
    else applyFx(room, msg.team, { [k]: d });
    if (k === 'ph' && t.out && t.ph > 0) t.out = false;
    log(room, 'gm', `GM adjusts ${nname(msg.team)} ${k.toUpperCase()} by ${d > 0 ? '+' : ''}${d}.`);
  },
  kick(room, actor, msg) {
    const p = room.players[msg.pid];
    if (!p) fail('No such player.');
    delete room.players[msg.pid];
    log(room, 'join', `${p.name} was removed from the table.`);
  },
  free(room, actor, msg) {
    const res = rollExpr(msg.expr);
    const who = actor.gm ? room.gm.name + ' (GM)' : room.players[actor.pid].name;
    const label = clean(msg.label, 40);
    const dice = res.parts.filter(p => p.sides).flatMap(p => p.rolls);
    const d20 = res.parts.find(p => p.sides === 20 && p.n === 1 && !p.keep);
    log(room, 'free', `${who} rolls ${label ? label + ': ' : ''}${describe(res)}`, { total: res.total, dice, nat: d20 ? d20.rolls[0] : undefined, by: who });
  },
};

const GM_ONLY = new Set(['config', 'next', 'resolve', 'restart', 'award', 'adjust', 'kick']);

/** Apply an action. Returns null on success or an error message. */
function act(room, actor, msg) {
  const fn = ACTIONS[msg && msg.a];
  try {
    if (!fn) fail('Unknown action.');
    if (GM_ONLY.has(msg.a) && !actor.gm) fail('Only the Game Master can do that.');
    if (!actor.gm && !room.players[actor.pid]) fail('You are no longer at this table.');
    fn(room, actor, msg);
    room.updatedAt = Date.now();
    return null;
  } catch (e) {
    if (e instanceof GameError) return e.message;
    throw e;
  }
}

/** The state every client sees: no tokens. */
function view(room, online) {
  const c = camp(room);
  const players = Object.values(room.players).map(p => ({ id: p.id, name: p.name, team: p.team, cls: p.cls, online: online ? online.has(p.id) : false }));
  return {
    code: room.code, campaignId: room.campaignId, campaignTitle: c.title,
    floorCount: c.floors.length,
    floor: room.floor,
    floorInfo: room.floor >= 0 && room.floor < c.floors.length ? { title: c.floors[room.floor].title, blurb: c.floors[room.floor].blurb, boss: c.floors[room.floor].boss.name } : null,
    encIdx: room.encIdx, encCount: room.floor >= 0 && c.floors[room.floor] ? c.floors[room.floor].encounters.length : 0,
    gm: { name: room.gm.name, online: online ? online.has('gm') : false },
    players, nations: room.nations, teams: room.teams,
    phase: room.phase, round: room.round, final: room.final,
    log: room.log.slice(-150),
    createdAt: room.createdAt, updatedAt: room.updatedAt,
  };
}

function exportRoom(room) {
  const v = view(room);
  v.log = room.log;
  return v;
}

module.exports = { newRoom, addPlayer, act, view, exportRoom, GameError };
