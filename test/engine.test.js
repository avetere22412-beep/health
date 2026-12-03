'use strict';
const test = require('node:test');
const assert = require('node:assert');
const C = require('../src/content');
const E = require('../src/engine');
const { rollExpr, describe } = require('../src/dice');

const GM = { gm: true };

function setup(campaignId = 'health-floor') {
  const room = E.newRoom({ code: 'TEST1', gmName: 'GM', campaignId, gmToken: 'gmtoken-xxxxxxxx' });
  const ids = {};
  const roster = [['Ana', 'britannia', 'physician'], ['Ben', 'bismarckia', 'treasurer'], ['Cy', 'libertalia', 'minister'], ['Di', 'pocketland', 'liaison'], ['Ed', 'pocketland', 'advocate']];
  for (const [name, team, cls] of roster) {
    const p = E.addPlayer(room, name, 'tok-' + name + '-xxxxxxxx');
    ids[name] = { gm: false, pid: p.id };
    assert.strictEqual(E.act(room, ids[name], { a: 'pick', team, cls }), null);
  }
  return { room, ids };
}

const ok = (room, actor, msg) => assert.strictEqual(E.act(room, actor, msg), null, `${msg.a} should succeed`);

test('dice expressions parse and stay in range', () => {
  for (let i = 0; i < 300; i++) {
    const r = rollExpr('2d6+3');
    assert.ok(r.total >= 5 && r.total <= 15);
    const k = rollExpr('4d6kh3');
    assert.strictEqual(k.parts[0].kept.length, 3);
    assert.ok(k.total >= 3 && k.total <= 18);
    const d = rollExpr('d%');
    assert.ok(d.total >= 1 && d.total <= 100);
  }
  assert.match(describe(rollExpr('d20-2')), /^1d20 \[\d+\] - 2 = -?\d+$/);
  for (const bad of ['', '2d7', '100d6', 'hello', '2d6++3', 'd20 d20', '3d6kh4']) {
    assert.throws(() => rollExpr(bad), `"${bad}" should be rejected`);
  }
});

test('every campaign has 5 floors with encounters, a boss and a quest', () => {
  assert.strictEqual(C.CAMPAIGNS.length, 4);
  for (const c of C.CAMPAIGNS) {
    assert.strictEqual(c.floors.length, 5, c.id);
    for (const f of c.floors) {
      assert.ok(f.encounters.length >= 1);
      for (const e of f.encounters) assert.ok(C.STATS.includes(e.stat) && e.dc >= 8 && e.dc <= 20, e.title);
      assert.ok(f.boss.stats.every(s => C.STATS.includes(s)));
      assert.doesNotThrow(() => rollExpr(f.boss.dmg));
      assert.ok(f.quest.length > 10);
    }
  }
});

test('players need a policy to roll; permissions are enforced', () => {
  const { room, ids } = setup();
  assert.match(E.act(room, ids.Ana, { a: 'next' }), /Game Master/);
  ok(room, GM, { a: 'next' }); // start -> intro
  assert.strictEqual(room.phase, 'intro');
  assert.strictEqual(room.teams.libertalia.hd, 13, 'Admin Bloat overhead paid');
  ok(room, GM, { a: 'next' }); // encounter
  assert.strictEqual(room.phase, 'encounter');
  assert.match(E.act(room, ids.Ana, { a: 'roll' }), /policy/);
  assert.match(E.act(room, ids.Ana, { a: 'toggle', k: 'leverage' }), /Cost/);
  assert.match(E.act(room, ids.Ben, { a: 'toggle', k: 'leverage' }), /Britannia/);
  ok(room, ids.Ana, { a: 'policy', text: 'We tax-fund clinics.' });
  ok(room, ids.Ana, { a: 'hd', n: 2 });
  ok(room, ids.Ana, { a: 'roll' });
  const roll = room.round.plans.britannia.roll;
  assert.ok(roll.bonuses.some(b => b.l.startsWith('Proficiency')), 'physician is proficient in Access');
  assert.strictEqual(room.teams.britannia.hd, 10);
  assert.match(E.act(room, ids.Ana, { a: 'roll' }), /already rolled/);
  // Treasurer controls Bismarckia budget; Cy (minister) can use Aura only for own team.
  ok(room, ids.Cy, { a: 'toggle', k: 'adv' });
  assert.match(E.act(room, ids.Cy, { a: 'toggle', k: 'speech' }), /Citizen Advocate/);
});

test('a full campaign plays through to final scores', () => {
  for (const c of C.CAMPAIGNS) {
    const { room, ids } = setup(c.id);
    ok(room, GM, { a: 'next' });
    let guard = 0;
    while (room.phase !== 'ended' && guard++ < 200) {
      const r = room.round;
      if (r && r.kind !== 'quest' && !r.resolved) {
        // Some teams roll themselves, the rest are auto-rolled by resolve.
        if (r.plans.pocketland && !room.teams.pocketland.out && room.teams.pocketland.ph > 0) {
          ok(room, ids.Di, { a: 'policy', text: 'Community health workers go door to door.' });
          ok(room, ids.Di, { a: 'roll' });
        }
        ok(room, GM, { a: 'resolve' });
      } else if (r && r.kind === 'quest') {
        ok(room, ids.Ed, { a: 'answer', text: 'Families pay cash at the clinic.' });
        ok(room, GM, { a: 'award', team: 'pocketland', xp: 1 });
        ok(room, GM, { a: 'next' });
      } else ok(room, GM, { a: 'next' });
    }
    assert.strictEqual(room.phase, 'ended', c.id);
    assert.strictEqual(room.final.length, 4);
    const pl = room.final.find(f => f.id === 'pocketland');
    assert.strictEqual(pl.xp, 10, 'Underdog double XP for 5 quests');
    for (const f of room.final) assert.strictEqual(f.total, f.ph + f.hdHalf + f.xp + f.bonus);
    assert.ok(room.final.some(f => f.bonus === 3), 'someone gets the equity bonus');
    assert.ok(JSON.parse(JSON.stringify(room)), 'state is plain JSON');
  }
});

test('boss fights deal damage and end in victory or escape', () => {
  const { room } = setup();
  ok(room, GM, { a: 'next' }); ok(room, GM, { a: 'next' });
  ok(room, GM, { a: 'resolve' }); ok(room, GM, { a: 'next' });
  ok(room, GM, { a: 'resolve' }); ok(room, GM, { a: 'next' });
  assert.strictEqual(room.phase, 'boss');
  assert.strictEqual(room.round.boss.maxHp, 6 * 4);
  let rounds = 0;
  while (!room.round.outcome) {
    ok(room, GM, { a: 'resolve' });
    rounds++;
    if (!room.round.outcome) ok(room, GM, { a: 'next' });
  }
  assert.ok(rounds <= 3);
  assert.ok(['victory', 'escaped'].includes(room.round.outcome));
  ok(room, GM, { a: 'next' });
  assert.strictEqual(room.phase, 'quest');
});

test('death saves: downed nations roll saves and can collapse', () => {
  const { room } = setup();
  ok(room, GM, { a: 'next' }); ok(room, GM, { a: 'next' });
  room.teams.libertalia.ph = 0;
  let guard = 0;
  while (!room.teams.libertalia.out && room.teams.libertalia.ph === 0 && guard++ < 100) {
    room.round.plans = { libertalia: { policy: '', hd: 0, adv: false, speech: false, leverage: false, audit: false, roll: null } };
    room.round.resolved = false;
    ok(room, GM, { a: 'roll', team: 'libertalia' });
    assert.strictEqual(room.round.plans.libertalia.roll.kind, 'death');
    ok(room, GM, { a: 'resolve' });
  }
  const t = room.teams.libertalia;
  assert.ok(t.out || t.ph > 0);
});

test('HD transfers, NGO, heal and grant', () => {
  const { room, ids } = setup();
  ok(room, GM, { a: 'next' });
  const before = room.teams.pocketland.hd;
  ok(room, ids.Ben, { a: 'give', to: 'pocketland' });
  assert.strictEqual(room.teams.pocketland.hd, before + 1);
  ok(room, ids.Di, { a: 'ngo' });
  assert.match(E.act(room, ids.Di, { a: 'ngo' }), /already/);
  ok(room, ids.Di, { a: 'grant', to: 'britannia' });
  assert.match(E.act(room, ids.Ana, { a: 'grant', to: 'bismarckia' }), /Donor Liaison/);
  room.teams.britannia.ph = 10;
  ok(room, ids.Ana, { a: 'heal' });
  assert.ok(room.teams.britannia.ph >= 11 && room.teams.britannia.ph <= 14);
  assert.match(E.act(room, ids.Ana, { a: 'heal' }), /used/);
});

test('view hides tokens', () => {
  const { room } = setup();
  const s = JSON.stringify(E.view(room));
  assert.ok(!s.includes('tok-'));
  assert.ok(!s.includes('gmtoken'));
});
