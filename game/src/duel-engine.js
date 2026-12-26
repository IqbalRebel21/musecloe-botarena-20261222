// BotArena duel engine — sealed-bid delivery orders, fully deterministic.
// Rules (brief, exactly): 30 orders, capacity 1-5, pay ceiling 8-28,
// each bot starts each playing with 24 capacity, hidden integer bid or pass,
// valid iff bid > cost (3/unit), bid <= ceiling, capacity suffices;
// lowest valid bid wins, equal bids -> fixed seat priority (Seat 1);
// winner spends capacity, earns bid - cost. The same order sequence is
// played twice with seats swapped; higher total wins, equal totals draw.
// An order with no valid bid goes to nobody.

export const ORDERS_PER_DUEL = 30;
export const START_CAPACITY = 24;
export const COST_PER_UNIT = 3;
export const SEAT_PRIORITY = 1; // Seat 1 wins equal bids, always, shown in UI.

// --- deterministic RNG: string seed -> mulberry32 stream -------------------
export function hashSeed(seed) {
  const s = String(seed);
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function mulberry32(a) {
  return function next() {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Short stable hash of any JSON-able value (FNV-1a, 8 hex chars).
export function shortHash(value) {
  const s = typeof value === 'string' ? value : JSON.stringify(value);
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

// --- order sequence ---------------------------------------------------------
export function generateOrders(seed) {
  const rng = mulberry32(hashSeed('orders:' + seed));
  const orders = [];
  for (let i = 0; i < ORDERS_PER_DUEL; i++) {
    const capacity = 1 + Math.floor(rng() * 5);        // 1..5
    const ceiling = 8 + Math.floor(rng() * 21);        // 8..28
    orders.push({ index: i, capacity, ceiling, cost: capacity * COST_PER_UNIT });
  }
  return orders;
}

// --- bid validity -----------------------------------------------------------
export function judgeBid(bid, order, capacityLeft) {
  if (bid === null || bid === undefined || bid === 'pass') {
    return { valid: false, pass: true, reason: 'passed' };
  }
  if (!Number.isInteger(bid)) return { valid: false, pass: false, reason: 'not an integer bid' };
  if (capacityLeft < order.capacity) return { valid: false, pass: false, reason: 'not enough capacity left' };
  if (bid <= order.cost) return { valid: false, pass: false, reason: 'bid not above cost ' + order.cost };
  if (bid > order.ceiling) return { valid: false, pass: false, reason: 'bid above ceiling ' + order.ceiling };
  return { valid: true, pass: false, reason: 'valid' };
}

// Why an order ended the way it did — shown verbatim in arena + replay.
export function explainOrder(entry) {
  const [a, b] = entry.seats;
  const name = (s) => s.botName + ' (Seat ' + s.seat + ')';
  if (!entry.winnerSeat) {
    const bits = entry.seats.map((s) => name(s) + ' ' + (s.pass ? 'passed' : 'bid ' + s.bid + ' — invalid: ' + s.reason));
    return 'Nobody wins order #' + (entry.index + 1) + ': no valid bid. ' + bits.join('; ') + '.';
  }
  const w = entry.seats[entry.winnerSeat - 1];
  const l = entry.seats[2 - entry.winnerSeat];
  let why;
  if (l.pass) why = name(l) + ' passed';
  else if (!l.valid) why = name(l) + ' bid ' + l.bid + ' was invalid (' + l.reason + ')';
  else if (l.bid === w.bid) why = 'equal bids ' + w.bid + ' — fixed seat priority gives it to Seat ' + SEAT_PRIORITY;
  else why = 'lowest valid bid beats ' + l.bid;
  return name(w) + ' wins order #' + (entry.index + 1) + ' at ' + w.bid +
    ' (' + why + '), spends ' + entry.capacity + ' capacity, earns ' +
    w.bid + ' − ' + entry.cost + ' cost = +' + entry.profit + '.';
}

// --- one playing of the sequence (one seat assignment) ----------------------
export function playLeg(seed, orders, seat1Bot, seat2Bot, legNumber) {
  const bots = [seat1Bot, seat2Bot];
  const state = bots.map((bot, i) => ({
    botId: bot.id, botName: bot.name, seat: i + 1,
    capacityLeft: START_CAPACITY, score: 0, won: 0, spent: 0,
  }));
  const history = [];
  const entries = [];
  for (const order of orders) {
    const seats = bots.map((bot, i) => {
      // The bot interface: visible state in, integer bid or null (pass) out.
      // A bot sees the order, the ceiling and its OWN remaining capacity.
      const view = {
        seed: String(seed),
        leg: legNumber,
        seat: i + 1,
        seatPriority: SEAT_PRIORITY,
        orderIndex: order.index,
        ordersLeft: ORDERS_PER_DUEL - order.index,
        order: { capacity: order.capacity, ceiling: order.ceiling },
        costPerUnit: COST_PER_UNIT,
        cost: order.cost,
        myCapacity: state[i].capacityLeft,
        myScore: state[i].score,
        history: history.slice(),
      };
      let bid = null;
      try { bid = bot.bid(view); } catch { bid = null; }
      const judged = judgeBid(bid, order, state[i].capacityLeft);
      return {
        seat: i + 1, botId: bot.id, botName: bot.name,
        bid: judged.pass ? null : bid,
        pass: judged.pass, valid: judged.valid, reason: judged.reason,
      };
    });
    const valid = seats.filter((s) => s.valid);
    let winnerSeat = null;
    if (valid.length) {
      const lowest = Math.min(...valid.map((s) => s.bid));
      const tied = valid.filter((s) => s.bid === lowest);
      winnerSeat = tied.length > 1 ? SEAT_PRIORITY : tied[0].seat;
    }
    let profit = 0;
    if (winnerSeat) {
      const w = state[winnerSeat - 1];
      profit = seats[winnerSeat - 1].bid - order.cost;
      w.capacityLeft -= order.capacity;
      w.spent += order.capacity;
      w.score += profit;
      w.won += 1;
    }
    const entry = {
      leg: legNumber, index: order.index,
      capacity: order.capacity, ceiling: order.ceiling, cost: order.cost,
      seats, winnerSeat, profit,
      capacityAfter: state.map((s) => s.capacityLeft),
      scoreAfter: state.map((s) => s.score),
    };
    entry.why = explainOrder(entry);
    entries.push(entry);
    history.push({
      index: order.index, capacity: order.capacity, ceiling: order.ceiling,
      bids: seats.map((s) => s.bid), winnerSeat,
    });
  }
  return { leg: legNumber, entries, final: state };
}

// --- a full duel: same sequence twice, seats swapped ------------------------
export function runDuel(seed, botA, botB) {
  const orders = generateOrders(seed);
  const leg1 = playLeg(seed, orders, botA, botB, 1); // A in Seat 1
  const leg2 = playLeg(seed, orders, botB, botA, 2); // seats swapped
  const totalA = leg1.final[0].score + leg2.final[1].score;
  const totalB = leg1.final[1].score + leg2.final[0].score;
  const log = {
    game: 'BotArena', version: 1, seed: String(seed),
    seatPriority: SEAT_PRIORITY,
    bots: [{ id: botA.id, name: botA.name }, { id: botB.id, name: botB.name }],
    orders,
    legs: [leg1, leg2],
    totals: { [botA.id]: totalA, [botB.id]: totalB },
    winnerId: totalA === totalB ? null : (totalA > totalB ? botA.id : botB.id),
  };
  log.hash = shortHash({ seed: log.seed, bots: log.bots, orders, legs: log.legs, totals: log.totals });
  return log;
}

// Flattened 60-order timeline (leg 1 orders 1-30, then leg 2 orders 1-30).
export function duelTimeline(log) {
  return [...log.legs[0].entries, ...log.legs[1].entries];
}

// Running totals per bot id after each timeline step (for score charts).
export function runningTotals(log, uptoStep) {
  const [a, b] = log.bots;
  const totals = { [a.id]: 0, [b.id]: 0 };
  const timeline = duelTimeline(log);
  for (let i = 0; i < Math.min(uptoStep, timeline.length); i++) {
    const e = timeline[i];
    if (e.winnerSeat) totals[e.seats[e.winnerSeat - 1].botId] += e.profit;
  }
  return totals;
}

// --- JSON export / import of a full duel log --------------------------------
export function exportDuelLogJSON(log) {
  return JSON.stringify(log, null, 2);
}

export function importDuelLogJSON(text) {
  const log = JSON.parse(text);
  if (!log || log.game !== 'BotArena' || !Array.isArray(log.legs) || log.legs.length !== 2) {
    throw new Error('Not a BotArena duel log (needs game:"BotArena" and two legs).');
  }
  for (const leg of log.legs) {
    if (!Array.isArray(leg.entries) || leg.entries.length !== ORDERS_PER_DUEL) {
      throw new Error('Each leg must hold exactly ' + ORDERS_PER_DUEL + ' orders.');
    }
  }
  const recomputed = shortHash({
    seed: log.seed, bots: log.bots, orders: log.orders, legs: log.legs, totals: log.totals,
  });
  log.hashVerified = recomputed === log.hash;
  log.hash = recomputed;
  return log;
}

// --- leaderboard: round-robin, each pair in both seat orders ----------------
// Every duel already plays both seat assignments; the league additionally
// runs each pair listed both ways (A-vs-B and B-vs-A), averaged over a
// fixed set of seed sets (default 5) so one lucky order sequence cannot
// crown a bot. Fully deterministic: same base seed, same table.
export function runRoundRobin(bots, baseSeed, seedSets = 5) {
  const table = new Map(bots.map((b) => [b.id, {
    botId: b.id, botName: b.name, played: 0, wins: 0, draws: 0, losses: 0,
    points: 0, scoreSum: 0, ordersWon: 0, capacitySpent: 0, bidsPlaced: 0, bidSum: 0,
  }]));
  const matches = [];
  const seedSetNames = Array.from({ length: seedSets }, (_, k) => baseSeed + '#' + (k + 1));
  for (let k = 0; k < seedSets; k++) {
   for (let i = 0; i < bots.length; i++) {
    for (let j = i + 1; j < bots.length; j++) {
      for (const [x, y, tag] of [[bots[i], bots[j], 'ab'], [bots[j], bots[i], 'ba']]) {
        const log = runDuel(baseSeed + '-' + x.id + '-vs-' + y.id + '-' + tag + '-s' + (k + 1), x, y);
        matches.push({ aId: x.id, bId: y.id, seed: log.seed, hash: log.hash, totals: log.totals, winnerId: log.winnerId });
        for (const bot of [x, y]) {
          const row = table.get(bot.id);
          row.played += 1;
          row.scoreSum += log.totals[bot.id];
          if (!log.winnerId) { row.draws += 1; row.points += 1; }
          else if (log.winnerId === bot.id) { row.wins += 1; row.points += 3; }
          else row.losses += 1;
        }
        for (const leg of log.legs) {
          leg.final.forEach((f) => {
            const row = table.get(f.botId);
            row.ordersWon += f.won; row.capacitySpent += f.spent;
          });
          for (const e of leg.entries) for (const s of e.seats) {
            if (s.valid) { const r = table.get(s.botId); r.bidsPlaced += 1; r.bidSum += s.bid; }
          }
        }
      }
    }
   }
  }
  const rows = [...table.values()].map((r) => ({
    ...r,
    avgScore: r.played ? r.scoreSum / r.played : 0,
    avgBid: r.bidsPlaced ? r.bidSum / r.bidsPlaced : 0,
    winRate: r.played ? r.wins / r.played : 0,
  })).sort((p, q) => q.points - p.points || q.avgScore - p.avgScore || p.botName.localeCompare(q.botName));
  rows.forEach((r, i) => { r.rank = i + 1; });
  return { rows, matches, baseSeed: String(baseSeed), seedSets, seedSetNames };
}

// --- version comparison: X vs Y against the same opponents, same seeds ------
export function compareVersions(botX, botY, opponents, seeds) {
  const perOpponent = [];
  const changedOrders = [];
  let totalX = 0, totalY = 0, winsX = 0, winsY = 0, drawsX = 0, drawsY = 0;
  for (const opp of opponents) {
    let sumX = 0, sumY = 0;
    for (const seed of seeds) {
      const logX = runDuel(seed, botX, opp);
      const logY = runDuel(seed, botY, opp);
      sumX += logX.totals[botX.id]; sumY += logY.totals[botY.id];
      if (!logX.winnerId) drawsX++; else if (logX.winnerId === botX.id) winsX++;
      if (!logY.winnerId) drawsY++; else if (logY.winnerId === botY.id) winsY++;
      const tx = duelTimeline(logX), ty = duelTimeline(logY);
      for (let i = 0; i < tx.length; i++) {
        const ex = tx[i], ey = ty[i];
        const outcome = (e, id) => {
          const mine = e.seats.find((s) => s.botId === id);
          const won = e.winnerSeat === mine.seat;
          return { bid: mine.bid, won, profit: won ? e.profit : 0 };
        };
        const ox = outcome(ex, botX.id), oy = outcome(ey, botY.id);
        if (ox.bid !== oy.bid || ox.won !== oy.won || ox.profit !== oy.profit) {
          changedOrders.push({
            opponent: opp.name, seed: String(seed), leg: ex.leg, index: ex.index,
            capacity: ex.capacity, ceiling: ex.ceiling,
            x: ox, y: oy, profitDiff: oy.profit - ox.profit,
          });
        }
      }
    }
    perOpponent.push({ opponent: opp.name, sumX, sumY, diff: sumY - sumX, duels: seeds.length });
    totalX += sumX; totalY += sumY;
  }
  changedOrders.sort((p, q) => Math.abs(q.profitDiff) - Math.abs(p.profitDiff));
  return {
    x: { id: botX.id, name: botX.name }, y: { id: botY.id, name: botY.name },
    opponents: opponents.map((o) => o.name), seeds: seeds.map(String),
    perOpponent, totalX, totalY, diff: totalY - totalX,
    winsX, winsY, drawsX, drawsY, changedOrders,
  };
}
