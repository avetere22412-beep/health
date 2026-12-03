'use strict';
const crypto = require('crypto');

/** Roll one die with `sides` faces using a cryptographic RNG. */
function die(sides) {
  return crypto.randomInt(1, sides + 1);
}

const ALLOWED = new Set([2, 3, 4, 6, 8, 10, 12, 20, 100]);

/**
 * Roll a dice expression such as "d20", "2d6+3", "4d6kh3", "2d20kl1-1", "d%".
 * Returns { expr, total, parts:[{n,sides,rolls,kept,sign}|{value,sign}] }.
 */
function rollExpr(input) {
  const s = String(input || '').toLowerCase().replace(/\s+/g, '');
  if (!s || s.length > 40) throw new Error('Enter a dice expression like 2d6+3.');
  const re = /([+-]?)(?:(\d*)d(\d+|%)(?:(kh|kl)(\d+))?|(\d+))/y;
  const parts = [];
  let total = 0, pos = 0, diceCount = 0;
  while (pos < s.length) {
    re.lastIndex = pos;
    const m = re.exec(s);
    if (!m || m[0] === '' || (pos > 0 && !m[1])) throw new Error(`Could not read "${input}". Try 2d6+3 or 4d6kh3.`);
    pos = re.lastIndex;
    const sign = m[1] === '-' ? -1 : 1;
    if (m[6] !== undefined) {
      const value = parseInt(m[6], 10);
      if (value > 1000) throw new Error('Modifiers must be 1000 or less.');
      parts.push({ value, sign });
      total += sign * value;
      continue;
    }
    const n = m[2] === '' ? 1 : parseInt(m[2], 10);
    const sides = m[3] === '%' ? 100 : parseInt(m[3], 10);
    if (!ALLOWED.has(sides)) throw new Error(`No d${sides} in this dungeon. Use d4, d6, d8, d10, d12, d20 or d100.`);
    if (n < 1 || n > 30) throw new Error('Roll between 1 and 30 dice at a time.');
    diceCount += n;
    if (diceCount > 60) throw new Error('Too many dice in one roll.');
    const rolls = Array.from({ length: n }, () => die(sides));
    let kept = rolls.map((_, i) => i);
    if (m[4]) {
      const k = parseInt(m[5], 10);
      if (k < 1 || k > n) throw new Error('Keep count must be between 1 and the number of dice.');
      const order = rolls.map((v, i) => [v, i]).sort((a, b) => (m[4] === 'kh' ? b[0] - a[0] : a[0] - b[0]));
      kept = order.slice(0, k).map(x => x[1]).sort((a, b) => a - b);
    }
    const sum = kept.reduce((acc, i) => acc + rolls[i], 0);
    parts.push({ n, sides, rolls, kept, keep: m[4] ? m[4] + m[5] : null, sign });
    total += sign * sum;
  }
  if (!parts.some(p => p.sides)) throw new Error('Include at least one die, like d20.');
  return { expr: s, total, parts };
}

/** Human-readable breakdown: "2d6 [3, 5] + 3 = 11". */
function describe(result) {
  const bits = result.parts.map((p, i) => {
    const sign = p.sign < 0 ? '- ' : i ? '+ ' : '';
    if (p.value !== undefined) return `${sign}${p.value}`;
    const rolls = p.rolls.map((v, j) => (p.kept.includes(j) ? String(v) : `~${v}~`)).join(', ');
    return `${sign}${p.n}d${p.sides}${p.keep || ''} [${rolls}]`;
  });
  return `${bits.join(' ')} = ${result.total}`;
}

module.exports = { die, rollExpr, describe };
