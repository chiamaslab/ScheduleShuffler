import test from 'node:test';
import assert from 'node:assert/strict';
import { solve } from '../docs/solver.js';

// Deliberately independent of both the solver and the calendar model.
// Each tiny case fits in one month, so days are just the last two digits.
function score({cards, providers, off, locks, minRest, sameRest}, owners) {
  const day = date => +date.slice(-2);
  let gap = Infinity;
  for (const [i, card] of cards.entries()) {
    const owner = owners[i];
    if (!providers.some(p => p.id === owner)) return -1;
    if (locks[card.id] && locks[card.id] !== owner) return -1;
    if (off.some(r => r.provider === owner && r.start <= card.end && card.start <= r.end)) return -1;
    for (let j = 0; j < i; j++) {
      if (owners[j] !== owner) continue;
      const other = cards[j];
      const [a,b] = card.start < other.start ? [card,other] : [other,card];
      if (a.type === b.type && day(b.start) - day(a.start) < Math.max(sameRest, a.sameRest)) return -1;
      gap = Math.min(gap, day(b.start) - day(a.end) - 1);
      if (gap < minRest) return -1;
    }
  }
  // A valid split of the remaining cards differs by at most one among
  // automatic providers. No floor/ceiling calculations needed here.
  for (const type of new Set(cards.map(c => c.type))) {
    const auto = [];
    for (const {id, quotas} of providers) {
      const count = cards.filter((c,i) => c.type === type && owners[i] === id).length;
      if (quotas[type] == null) auto.push(count);
      else if (count !== quotas[type]) return -1;
    }
    if (Math.max(...auto) - Math.min(...auto) > 1) return -1;
  }
  return gap;
}

function enumerate(input, owners = []) {
  if (owners.length === input.cards.length) return score(input, owners);
  return Math.max(...input.providers.map(p => enumerate(input, [...owners, p.id])));
}

test('solver agrees with exhaustive assignment on small seeded calendars', () => {
  let state = 5381;
  function draw(n) {
    state = state * 16807 % 2147483647;
    return Math.floor(n * state / 2147483647);
  }
  const date = n => '2028-03-' + String(n).padStart(2, '0');
  function range() {
    const start = 1 + draw(15);
    return {start:date(start), end:date(start + draw(3))};
  }
  for (let seed = 1; seed <= 1000; seed++) {
    const repeat = {a:draw(6), b:draw(6)};
    const cards = Array.from({length:2 + draw(5)}, (_,i) => {
      const type = draw(3) ? 'a' : 'b';
      return {id:'c'+i, type, sameRest:repeat[type], ...range()};
    });
    const types = new Set(cards.map(c => c.type));
    const providers = Array.from({length:2 + draw(2)}, (_,i) => {
      const quotas = {};
      for (const type of types) quotas[type] = draw(3) ? null : draw(3);
      return {id:'p'+i, name:'P'+i, quotas};
    });
    const who = () => providers[draw(providers.length)].id;
    const locks = {};
    for (const {id} of cards) if (!draw(5)) locks[id] = who();
    const off = Array.from({length:draw(4)}, () => ({provider:who(), ...range()}));
    const input = {cards, providers, locks, off, minRest:draw(3), sameRest:draw(4), maximize:true};
    const best = enumerate(input);
    const result = solve(input, {seed});
    assert.equal(result.status, best < 0 ? 'infeasible' : 'solved', 'case '+seed);
    if (best < 0) continue;
    assert.equal(result.optimal, true, 'case '+seed);
    assert.equal(result.gap ?? Infinity, best, 'case '+seed);
    assert.equal(score(input, cards.map(c => result.assignments[c.id])), best, 'case '+seed);
  }
});
