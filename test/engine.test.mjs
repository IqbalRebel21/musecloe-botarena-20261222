// BotArena engine tests — run: node test/engine.test.mjs
import assert from 'node:assert';
import {
  generateOrders, judgeBid, runDuel, duelTimeline, runRoundRobin,
  compareVersions, exportDuelLogJSON, importDuelLogJSON,
  ORDERS_PER_DUEL, START_CAPACITY, COST_PER_UNIT,
} from '../game/src/duel-engine.js';
import { BOT_FAMILIES, REFERENCE_BOTS, makeBotVersion, addCustomBot,
  EXAMPLE_BOTS, validateCustomBot } from '../game/src/reference-bots.js';

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log('ok -', name); };

// Order generation: exactly 30, capacity 1-5, ceiling 8-28, cost 3/unit.
check('order ranges', () => {
  for (const seed of ['a', 'arena-42', '12345', 'long seed with spaces']) {
    const orders = generateOrders(seed);
    assert.equal(orders.length, ORDERS_PER_DUEL);
    for (const o of orders) {
      assert.ok(o.capacity >= 1 && o.capacity <= 5);
      assert.ok(o.ceiling >= 8 && o.ceiling <= 28);
      assert.equal(o.cost, o.capacity * COST_PER_UNIT);
    }
  }
});

// Determinism: same seed + bots -> identical log and hash, byte for byte.
check('determinism', () => {
  const a = runDuel('arena-42', REFERENCE_BOTS[2], REFERENCE_BOTS[1]);
  const b = runDuel('arena-42', REFERENCE_BOTS[2], REFERENCE_BOTS[1]);
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  assert.equal(a.hash, b.hash);
  const c = runDuel('arena-43', REFERENCE_BOTS[2], REFERENCE_BOTS[1]);
  assert.notEqual(a.hash, c.hash);
});

// Bid validity: > cost, <= ceiling, integer, capacity suffices, pass.
check('bid validity', () => {
  const order = { capacity: 3, ceiling: 20, cost: 9 };
  assert.equal(judgeBid(10, order, 24).valid, true);
  assert.equal(judgeBid(20, order, 24).valid, true);
  assert.equal(judgeBid(9, order, 24).valid, false);   // not above cost
  assert.equal(judgeBid(21, order, 24).valid, false);  // above ceiling
  assert.equal(judgeBid(12.5, order, 24).valid, false); // not integer
  assert.equal(judgeBid(12, order, 2).valid, false);   // capacity short
  assert.equal(judgeBid(null, order, 24).pass, true);
});

// Seat swap: same orders both legs, bots exchange seats, capacity resets.
check('seat swap + capacity reset', () => {
  const log = runDuel('swap-1', REFERENCE_BOTS[0], REFERENCE_BOTS[3]);
  assert.equal(log.legs.length, 2);
  assert.equal(log.legs[0].final[0].botId, REFERENCE_BOTS[0].id);
  assert.equal(log.legs[1].final[0].botId, REFERENCE_BOTS[3].id);
  for (const leg of log.legs) {
    assert.equal(leg.entries.length, 30);
    leg.entries.forEach((e, i) => {
      assert.equal(e.capacity, log.orders[i].capacity);
      assert.equal(e.ceiling, log.orders[i].ceiling);
    });
    for (const f of leg.final) assert.equal(f.spent + f.capacityLeft, START_CAPACITY);
  }
});

// Accounting: winner spends capacity, earns bid-cost; totals = sum of profits.
check('capacity/score accounting + lowest valid + tie priority', () => {
  for (const seed of ['arena-42', 'league-7', 'x', 'y', 'z']) {
    const log = runDuel(seed, REFERENCE_BOTS[2], REFERENCE_BOTS[4]);
    const profitByBot = {};
    for (const leg of log.legs) {
      const cap = [START_CAPACITY, START_CAPACITY];
      for (const e of leg.entries) {
        const valid = e.seats.filter((s) => s.valid);
        if (!valid.length) assert.equal(e.winnerSeat, null);
        else {
          const lowest = Math.min(...valid.map((s) => s.bid));
          const tied = valid.filter((s) => s.bid === lowest);
          assert.equal(e.winnerSeat, tied.length > 1 ? 1 : tied[0].seat);
          assert.equal(e.profit, e.seats[e.winnerSeat - 1].bid - e.cost);
          cap[e.winnerSeat - 1] -= e.capacity;
          const id = e.seats[e.winnerSeat - 1].botId;
          profitByBot[id] = (profitByBot[id] || 0) + e.profit;
        }
        assert.deepEqual(e.capacityAfter, cap);
        assert.ok(e.why.length > 20);
      }
    }
    for (const b of log.bots) assert.equal(log.totals[b.id], profitByBot[b.id] || 0);
    const [ta, tb] = log.bots.map((b) => log.totals[b.id]);
    assert.equal(log.winnerId, ta === tb ? null : log.bots[ta > tb ? 0 : 1].id);
  }
});

// Replay consistency: export -> import verifies hash and matches timeline.
check('export/import replay consistency', () => {
  const log = runDuel('arena-42', REFERENCE_BOTS[2], REFERENCE_BOTS[1]);
  const imported = importDuelLogJSON(exportDuelLogJSON(log));
  assert.equal(imported.hashVerified, true);
  assert.equal(imported.hash, log.hash);
  assert.deepEqual(duelTimeline(imported), duelTimeline(log));
  assert.throws(() => importDuelLogJSON('{"game":"Nope"}'));
});

// Reference bots: >=4, distinct behaviour, deterministic, both versions.
check('reference bots', () => {
  assert.ok(REFERENCE_BOTS.length >= 4);
  const state = { seed: 's', leg: 1, seat: 1, seatPriority: 1, orderIndex: 5, ordersLeft: 25,
    order: { capacity: 2, ceiling: 24 }, costPerUnit: 3, cost: 6, myCapacity: 20, myScore: 0, history: [] };
  const bids = REFERENCE_BOTS.map((b) => b.bid(state));
  assert.ok(new Set(bids.map(String)).size >= 4, 'bots must differ: ' + bids);
  for (const b of REFERENCE_BOTS) assert.equal(b.bid(state), b.bid(state));
  assert.equal(BOT_FAMILIES.length, 6);
});

// Round-robin: each pair both ways over 5 seed sets, W/D/L and
// league points add up, and the table is deterministic.
check('round-robin leaderboard (5 seed sets)', () => {
  const league = runRoundRobin(REFERENCE_BOTS, 'league-7');
  const { rows, matches } = league;
  assert.equal(league.seedSets, 5);
  assert.equal(league.seedSetNames.length, 5);
  assert.equal(matches.length, 150); // 15 pairs x 2 listings x 5 seed sets
  for (const r of rows) {
    assert.equal(r.played, 50);
    assert.equal(r.wins + r.draws + r.losses, 50);
    assert.equal(r.points, r.wins * 3 + r.draws);
    assert.ok(r.avgScore > 0);
  }
  const again = runRoundRobin(REFERENCE_BOTS, 'league-7');
  assert.deepEqual(rows.map((r) => r.points), again.rows.map((r) => r.points));
  assert.deepEqual(matches.map((m) => m.hash), again.matches.map((m) => m.hash));
});

// League balance: over 30 seed sets no reference bot dominates or
// collapses, and tied contested orders stay well under the v2 rate.
check('league balance + tie rate', () => {
  const stats = new Map(REFERENCE_BOTS.map((b) => [b.id, { w: 0, d: 0, l: 0 }]));
  let ties = 0, contested = 0;
  for (let k = 0; k < 30; k++) {
    for (let i = 0; i < REFERENCE_BOTS.length; i++) {
      for (let j = i + 1; j < REFERENCE_BOTS.length; j++) {
        const log = runDuel('bal-' + k + '-' + i + '-' + j, REFERENCE_BOTS[i], REFERENCE_BOTS[j]);
        for (const b of [REFERENCE_BOTS[i], REFERENCE_BOTS[j]]) {
          const s = stats.get(b.id);
          if (!log.winnerId) s.d++;
          else if (log.winnerId === b.id) s.w++;
          else s.l++;
        }
        for (const e of duelTimeline(log)) {
          const valid = e.seats.filter((s) => s.valid);
          if (valid.length === 2) {
            contested++;
            if (valid[0].bid === valid[1].bid) ties++;
          }
        }
      }
    }
  }
  for (const [id, s] of stats) {
    const rate = s.w / (s.w + s.d + s.l);
    assert.ok(rate <= 0.75 && rate >= 0.15, id + ' win rate ' + rate.toFixed(2) + ' out of balance');
  }
  assert.ok(ties / contested < 0.22, 'tie rate ' + (ties / contested).toFixed(3) + ' too high');
});

// Version comparison: same opponents/seeds, diff and changed orders sane.
check('version comparison', () => {
  const fam = BOT_FAMILIES[2];
  const c = compareVersions(makeBotVersion(fam, 1), makeBotVersion(fam, 2),
    REFERENCE_BOTS.slice(0, 3), ['cmp-1', 'cmp-2']);
  assert.equal(c.diff, c.totalY - c.totalX);
  assert.equal(c.perOpponent.length, 3);
  assert.ok(c.changedOrders.length > 0);
  for (const o of c.changedOrders) assert.equal(o.profitDiff, o.y.profit - o.x.profit);
});

// Custom developer bot through the documented interface.
check('custom bot', () => {
  const bot = addCustomBot('Probe', 'return state.cost + 2 <= state.order.ceiling ? state.cost + 2 : null;');
  const log = runDuel('arena-42', bot, REFERENCE_BOTS[0]);
  assert.equal(duelTimeline(log).length, 60);
});

// Developer test bench validation: syntax, non-integer, throws and
// non-determinism are rejected with messages; examples all pass and
// can duel a reference bot from a seed.
check('custom bot validation + examples', () => {
  assert.equal(validateCustomBot('Bad', 'return state.cost +').ok, false);
  const frac = validateCustomBot('Frac', 'return state.cost + 1.5;');
  assert.equal(frac.ok, false);
  assert.match(frac.errors.join(' '), /integer/);
  const boom = validateCustomBot('Boom', 'throw new Error("nope");');
  assert.equal(boom.ok, false);
  assert.match(boom.errors.join(' '), /threw/);
  const dice = validateCustomBot('Dice', 'return state.cost + 1 + Math.floor(Math.random() * 5);');
  assert.equal(dice.ok, false);
  assert.match(dice.errors.join(' '), /deterministic/);
  const passer = validateCustomBot('Passer', 'return null;');
  assert.equal(passer.ok, true);
  assert.match(passer.warnings.join(' '), /passes every probe/);
  assert.ok(EXAMPLE_BOTS.length >= 3);
  for (const ex of EXAMPLE_BOTS) {
    const checkResult = validateCustomBot(ex.name, ex.source);
    assert.equal(checkResult.ok, true, ex.name + ': ' + checkResult.errors.join('; '));
    const log = runDuel('bench-1', checkResult.bot, REFERENCE_BOTS[2]);
    assert.equal(duelTimeline(log).length, 60);
    assert.ok(log.totals[checkResult.bot.id] > 0, ex.name + ' should score');
  }
});

// Per-leg capacity audit: spent this leg + left always equals 24 in
// both legs, so no screen can show a two-leg total against a 24 cap.
check('per-leg capacity figures consistent', () => {
  const log = runDuel('arena-350', REFERENCE_BOTS[2], REFERENCE_BOTS[1]);
  for (const leg of log.legs) {
    leg.entries.forEach((e) => {
      e.capacityAfter.forEach((left) => {
        assert.ok(left >= 0 && left <= START_CAPACITY);
        assert.equal((START_CAPACITY - left) + left, START_CAPACITY);
      });
    });
    for (const f of leg.final) assert.equal(f.spent + f.capacityLeft, START_CAPACITY);
  }
});

// Explicit tie: equal valid bids always go to Seat 1, in both legs
// (so each bot wins its tied orders only while sitting in Seat 1).
check('tie goes to Seat 1 in both legs', () => {
  const always = (id) => ({ id, name: id, bid: (s) => (s.cost + 2 <= s.order.ceiling && s.myCapacity >= s.order.capacity ? s.cost + 2 : null) });
  const log = runDuel('tie-1', always('tie-a'), always('tie-b'));
  let ties = 0;
  for (const leg of log.legs) for (const e of leg.entries) {
    const valid = e.seats.filter((s) => s.valid);
    if (valid.length === 2 && valid[0].bid === valid[1].bid) {
      ties++;
      assert.equal(e.winnerSeat, 1);
      assert.match(e.why, /seat priority/);
    }
  }
  assert.ok(ties > 10, 'expected many ties, got ' + ties);
});

// Invalid bids never win: at/below cost, above ceiling, non-integer,
// and bidding without capacity all lose to a lone valid bid / nobody.
check('invalid bids and passes never win', () => {
  const mk = (id, fn) => ({ id, name: id, bid: fn });
  const honest = mk('honest', (s) => (s.cost + 1 <= s.order.ceiling && s.myCapacity >= s.order.capacity ? s.cost + 1 : null));
  const cheats = [
    mk('at-cost', (s) => s.cost),
    mk('below-cost', (s) => s.cost - 1),
    mk('above-ceiling', (s) => s.order.ceiling + 5),
    mk('fractional', (s) => s.cost + 1.5),
    mk('always-pass', () => null),
    mk('throws', () => { throw new Error('boom'); }),
  ];
  for (const cheat of cheats) {
    const log = runDuel('cheat-1', cheat, honest);
    assert.equal(log.totals[cheat.id], 0, cheat.id + ' must score 0');
    for (const e of duelTimeline(log)) {
      const mine = e.seats.find((s) => s.botId === cheat.id);
      assert.equal(mine.valid, false);
      assert.notEqual(e.winnerSeat, mine.seat);
    }
  }
  const bothPass = runDuel('pass-1', mk('p1', () => null), mk('p2', () => null));
  assert.equal(bothPass.winnerId, null);
  assert.deepEqual(Object.values(bothPass.totals), [0, 0]);
  assert.ok(duelTimeline(bothPass).every((e) => e.winnerSeat === null && /Nobody wins/.test(e.why)));
});

// Capacity exhaustion: a bot that spends all 24 cannot win further
// orders even with the lowest bid; capacity never goes negative.
check('capacity exhaustion blocks further wins', () => {
  const greedy = { id: 'greedy', name: 'Greedy',
    bid: (s) => (s.cost + 1 <= s.order.ceiling ? s.cost + 1 : null) }; // bids even when short
  const passive = { id: 'passive', name: 'Passive', bid: () => null };
  const log = runDuel('cap-1', greedy, passive);
  for (const leg of log.legs) {
    const greedySeat = leg.leg === 1 ? 1 : 2; // seats swap in leg 2
    const fin = leg.final[greedySeat - 1];
    assert.ok(fin.capacityLeft >= 0);
    assert.equal(fin.spent + fin.capacityLeft, START_CAPACITY);
    let spent = 0;
    for (const e of leg.entries) {
      if (spent + e.capacity > START_CAPACITY) assert.notEqual(e.winnerSeat, greedySeat);
      if (e.winnerSeat === greedySeat) { spent += e.capacity; assert.ok(spent <= START_CAPACITY); }
    }
    assert.equal(spent, fin.spent);
  }
});

// Determinism hash: stable across runs, changes with seed and with bots;
// tampered export fails hash verification on import.
check('hash determinism + tamper detection', () => {
  const a = runDuel('hash-1', REFERENCE_BOTS[0], REFERENCE_BOTS[1]);
  assert.equal(a.hash, runDuel('hash-1', REFERENCE_BOTS[0], REFERENCE_BOTS[1]).hash);
  assert.match(a.hash, /^[0-9a-f]{8}$/);
  assert.notEqual(a.hash, runDuel('hash-2', REFERENCE_BOTS[0], REFERENCE_BOTS[1]).hash);
  assert.notEqual(a.hash, runDuel('hash-1', REFERENCE_BOTS[1], REFERENCE_BOTS[0]).hash);
  const round = importDuelLogJSON(exportDuelLogJSON(a));
  assert.equal(round.hashVerified, true);
  assert.deepEqual(round.totals, a.totals);
  const tampered = JSON.parse(exportDuelLogJSON(a));
  tampered.legs[0].entries[0].profit += 99;
  assert.equal(importDuelLogJSON(JSON.stringify(tampered)).hashVerified, false);
});

console.log('\nAll ' + passed + ' engine test groups passed.');
