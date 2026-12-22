// BotArena reference bots + the bot interface every developer bot follows.
//
// BOT INTERFACE — a bot is a plain object with a bid function:
//   { id: 'my-bot', name: 'MyBot', bid(state) { return 12; } }  // or null = pass
// state = { seed, leg, seat, seatPriority, orderIndex, ordersLeft,
//           order: { capacity, ceiling }, costPerUnit, cost,
//           myCapacity, myScore, history: [{index, capacity, ceiling, bids, winnerSeat}] }
// Return one hidden integer bid, or null to pass. A bid is valid only if
// cost < bid <= ceiling and myCapacity >= order.capacity; anything else
// counts as no valid bid for that order. Bots must be deterministic:
// same state in, same bid out (seed any randomness from state.seed).
// addCustomBot() below registers a developer bot exactly like the built-ins.

import { hashSeed, mulberry32 } from './duel-engine.js';

const clampBid = (bid, s) => {
  if (s.myCapacity < s.order.capacity) return null;
  if (s.order.ceiling <= s.cost) return null; // no bid can be valid
  return Math.max(s.cost + 1, Math.min(s.order.ceiling, Math.round(bid)));
};

// Sprint — bids low to win volume, but keeps some capacity for late orders.
function sprintBid(p) {
  return (s) => {
    if (s.myCapacity <= 8 && s.ordersLeft > 10 && s.order.capacity > 2) return null;
    if (s.order.ceiling - s.cost < 2 && s.ordersLeft > 6) return null;
    return clampBid(s.cost + p.edge + (s.order.capacity >= 4 ? p.bigEdge : 0), s);
  };
}
// Marge — bids for margin: a fixed profit per capacity unit, or passes.
function margeBid(p) {
  return (s) => {
    const bid = s.cost + Math.ceil(p.perUnit * s.order.capacity);
    if (bid > s.order.ceiling) return p.fallback ? clampBid(s.order.ceiling, s) : null;
    return clampBid(bid, s);
  };
}
// Taktik — adapts margin to remaining capacity vs orders left (scarcity).
function taktikBid(p) {
  return (s) => {
    const scarcity = s.myCapacity / Math.max(1, s.ordersLeft);
    const perUnit = scarcity > 1.4 ? p.plenty : scarcity > 0.8 ? p.normal : p.scarce;
    const bid = s.cost + Math.max(1, Math.round(perUnit * s.order.capacity));
    if (bid > s.order.ceiling && scarcity <= 0.8) return null;
    return clampBid(bid, s);
  };
}
// Zufall-fix — seeded pseudo-random: same seed, same bids, every replay.
function zufallBid(p) {
  return (s) => {
    const rng = mulberry32(hashSeed(s.seed + ':' + s.leg + ':' + s.seat + ':' + s.orderIndex + ':' + p.salt));
    if (rng() < p.passRate) return null;
    const span = s.order.ceiling - s.cost;
    if (span < 1) return null;
    return clampBid(s.cost + 1 + Math.floor(rng() * span * p.reach), s);
  };
}
// Sniper — passes early, strikes late; unspent capacity is wasted capacity.
function sniperBid(p) {
  return (s) => {
    const late = s.ordersLeft <= p.lateWindow;
    const rich = s.order.ceiling - s.cost >= p.richGap;
    if (!late && !rich && s.myCapacity <= s.ordersLeft * 1.1) return null;
    return clampBid(s.cost + (late ? p.lateEdge : p.richEdge), s);
  };
}
// Wall — value gate: only orders paying enough profit per unit get a bid.
function wallBid(p) {
  return (s) => {
    const profitPerUnit = (s.order.ceiling - s.cost) / s.order.capacity;
    if (profitPerUnit < p.gate) return null;
    return clampBid(s.cost + Math.ceil(p.perUnit * s.order.capacity), s);
  };
}

// Six families, each shipped as version X (v1) and version Y (v2) so the
// version-comparison screen can diff two tunings on identical seeds.
export const BOT_FAMILIES = [
  { family: 'sprint', name: 'Sprint', color: '#22d3ee', glyph: 'S',
    blurb: 'Bids low to win volume — cost + 2, takes almost every order it can afford.',
    make: sprintBid, v1: { edge: 2, bigEdge: 1 }, v2: { edge: 2, bigEdge: 3 },
    v2note: 'v2 stops giving big orders away: +3 extra on capacity 4-5.' },
  { family: 'marge', name: 'Marge', color: '#f472b6', glyph: 'M',
    blurb: 'Bids for margin — a fixed profit per capacity unit, or passes.',
    make: margeBid, v1: { perUnit: 1.6, fallback: true }, v2: { perUnit: 1.15, fallback: true },
    v2note: 'v2 trims margin to 1.15/unit to win more orders.' },
  { family: 'taktik', name: 'Taktik', color: '#a3e635', glyph: 'T',
    blurb: 'Adapts margin to remaining capacity and orders left; hoards when scarce.',
    make: taktikBid, v1: { plenty: 0.5, normal: 1.0, scarce: 1.8 }, v2: { plenty: 0.4, normal: 0.8, scarce: 1.4 },
    v2note: 'v2 bids keener at every scarcity level.' },
  { family: 'zufall', name: 'Zufall-fix', color: '#facc15', glyph: 'Z',
    blurb: 'Seeded pseudo-random bids — wild, but replayable to the last point.',
    make: zufallBid, v1: { passRate: 0.06, reach: 0.5, salt: 'z1' }, v2: { passRate: 0.03, reach: 0.35, salt: 'z2' },
    v2note: 'v2 passes less and keeps bids lower in the range.' },
  { family: 'sniper', name: 'Sniper', color: '#fb923c', glyph: 'N',
    blurb: 'Passes early, strikes late — capacity left at the end earns nothing.',
    make: sniperBid, v1: { lateWindow: 16, richGap: 7, lateEdge: 2, richEdge: 3 }, v2: { lateWindow: 20, richGap: 5, lateEdge: 2, richEdge: 2 },
    v2note: 'v2 wakes earlier (20 orders left) and bites on smaller gaps.' },
  { family: 'wall', name: 'Wall', color: '#c084fc', glyph: 'W',
    blurb: 'Value gate — only orders rich enough per capacity unit get a bid.',
    make: wallBid, v1: { gate: 1.0, perUnit: 1.3 }, v2: { gate: 0.6, perUnit: 1.0 },
    v2note: 'v2 lowers the gate so capacity stops expiring unused.' },
];

export function makeBotVersion(family, version) {
  const params = version === 2 ? family.v2 : family.v1;
  return {
    id: family.family + '-v' + version,
    name: family.name + ' v' + version,
    family: family.family, version,
    color: family.color, glyph: family.glyph, blurb: family.blurb,
    params, bid: family.make(params),
  };
}

// The arena roster: v1 of every family (version comparison uses v1 vs v2).
export const REFERENCE_BOTS = BOT_FAMILIES.map((f) => makeBotVersion(f, 1));
export const ALL_BOT_VERSIONS = BOT_FAMILIES.flatMap((f) => [makeBotVersion(f, 1), makeBotVersion(f, 2)]);

// Register a developer bot from pasted source: a function body receiving
// `state` and returning an integer bid or null. Runs locally, offline.
export function addCustomBot(name, source) {
  const fn = new Function('state', '"use strict";\n' + source);
  const id = 'custom-' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return {
    id, name, family: id, version: 1, color: '#e2e8f0', glyph: name.slice(0, 1).toUpperCase(),
    blurb: 'Developer bot added on the Developer page.',
    bid: (state) => fn(state),
  };
}
