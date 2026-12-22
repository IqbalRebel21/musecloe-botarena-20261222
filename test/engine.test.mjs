// BotArena engine tests — run: node test/engine.test.mjs
import assert from 'node:assert';
import {
  generateOrders, judgeBid, runDuel, duelTimeline, runRoundRobin,
  compareVersions, exportDuelLogJSON, importDuelLogJSON,
  ORDERS_PER_DUEL, START_CAPACITY, COST_PER_UNIT,
} from '../game/src/duel-engine.js';
import { BOT_FAMILIES, REFERENCE_BOTS, makeBotVersion, addCustomBot } from '../game/src/reference-bots.js';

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

// Round-robin: each pair both ways, W/D/L and league points add up.
check('round-robin leaderboard', () => {
  const { rows, matches } = runRoundRobin(REFERENCE_BOTS, 'league-7');
  assert.equal(matches.length, 30); // 15 pairs x 2 listings
  for (const r of rows) {
    assert.equal(r.played, 10);
    assert.equal(r.wins + r.draws + r.losses, 10);
    assert.equal(r.points, r.wins * 3 + r.draws);
    assert.ok(r.avgScore > 0);
  }
  const again = runRoundRobin(REFERENCE_BOTS, 'league-7');
  assert.deepEqual(rows.map((r) => r.points), again.rows.map((r) => r.points));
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

console.log('\nAll ' + passed + ' engine test groups passed.');
