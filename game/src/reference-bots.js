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
// Headroom per capacity unit: what the ceiling could pay above cost.
const headroom = (s) => (s.order.ceiling - s.cost) / s.order.capacity;
// Signature shading: each family shades its margin by a deterministic
// -4..+4 rhythm keyed to the order, so two bots with similar margins
// rarely land on the identical integer (v2 tied 29% of contested
// orders; the league below ties under 18%). Same state, same shade.
const shade = (s, mul, add) =>
  (hashSeed('shade' + mul + ':' + add + ':' + s.orderIndex + ':' +
    s.order.capacity + ':' + s.order.ceiling) % 9) - 4;

// Sprint — bids keenest of the league to win volume, but now skips
// orders whose ceiling barely covers cost while orders remain.
function sprintBid(p) {
  return (s) => {
    if (headroom(s) < p.gate && s.ordersLeft > 8) return null;
    return clampBid(s.cost + Math.ceil(p.perUnit * s.order.capacity) + shade(s, 1, 2), s);
  };
}
// Marge — bids for margin: a fixed profit per capacity unit, and
// passes orders that cannot pay it while the duel is young.
function margeBid(p) {
  return (s) => {
    if (headroom(s) < p.gate && s.ordersLeft > 6) return null;
    const bid = s.cost + Math.ceil(p.perUnit * s.order.capacity) + shade(s, 2, 1);
    if (bid > s.order.ceiling) return p.fallback ? clampBid(s.order.ceiling, s) : null;
    return clampBid(bid, s);
  };
}
// Taktik — adapts margin to remaining capacity vs orders left
// (scarcity), and hoards capacity when scarce and the order is poor.
function taktikBid(p) {
  return (s) => {
    const scarcity = s.myCapacity / Math.max(1, s.ordersLeft);
    const perUnit = scarcity > 1.4 ? p.plenty : scarcity > 0.8 ? p.normal : p.scarce;
    if (headroom(s) < (scarcity > 0.8 ? 1.1 : 1.9) && s.ordersLeft > 6) return null;
    const bid = s.cost + Math.max(1, Math.round(perUnit * s.order.capacity)) + shade(s, 4, 3);
    if (bid > s.order.ceiling && scarcity <= 0.8) return null;
    return clampBid(bid, s);
  };
}
// Zufall-fix — seeded pseudo-random margin per unit: wild, but the
// same seed replays the same bids, and poor orders are usually skipped.
function zufallBid(p) {
  return (s) => {
    const rng = mulberry32(hashSeed(s.seed + ':' + s.leg + ':' + s.seat + ':' + s.orderIndex + ':' + p.salt));
    if (rng() < p.passRate) return null;
    if (headroom(s) < 1.0 && rng() < 0.7) return null;
    const perUnit = p.low + rng() * p.span;
    return clampBid(s.cost + Math.max(1, Math.round(perUnit * s.order.capacity)), s);
  };
}
// Sniper — passes early, strikes late or on rich orders only;
// unspent capacity at the end earns nothing, so late bids stay keen.
function sniperBid(p) {
  return (s) => {
    const late = s.ordersLeft <= p.lateWindow;
    const rich = headroom(s) >= p.richGate;
    if (!late && !rich) return null;
    const perUnit = late ? p.latePerUnit : p.richPerUnit;
    return clampBid(s.cost + Math.ceil(perUnit * s.order.capacity) + shade(s, 5, 2), s);
  };
}
// Wall — value gate: only orders rich enough per capacity unit get a
// bid, at the league's highest margin; the gate drops near the end
// so preserved capacity is not wasted.
function wallBid(p) {
  return (s) => {
    const gate = s.ordersLeft <= 5 ? p.lateGate : p.gate;
    if (headroom(s) < gate) return null;
    return clampBid(s.cost + Math.ceil(p.perUnit * s.order.capacity) + shade(s, 7, 1), s);
  };
}

// Six families, each shipped as version X (v1) and version Y (v2) so the
// version-comparison screen can diff two tunings on identical seeds.
// League balance (v3 tuning, 450 duels over 30 seed sets, each pair
// once per set): win rates Sprint 27%, Marge 52%, Taktik 53%,
// Zufall-fix 47%, Sniper 48%, Wall 67% — no bot above 75% or below
// 15%, and tied contested orders down from 29% to 17%.
export const BOT_FAMILIES = [
  { family: 'sprint', name: 'Sprint', color: '#22d3ee', glyph: 'S',
    blurb: 'Keenest bids in the league to win volume; skips orders that barely cover cost.',
    make: sprintBid, v1: { perUnit: 2.1, gate: 1.1 }, v2: { perUnit: 2.0, gate: 1.3 },
    v2note: 'v2 bids a touch keener and skips poorer orders.' },
  { family: 'marge', name: 'Marge', color: '#f472b6', glyph: 'M',
    blurb: 'Bids for margin — 2.2 profit per capacity unit, or passes poor orders.',
    make: margeBid, v1: { perUnit: 2.2, gate: 1.6, fallback: true }, v2: { perUnit: 2.35, gate: 1.8, fallback: true },
    v2note: 'v2 holds out for 2.35/unit and a richer gate.' },
  { family: 'taktik', name: 'Taktik', color: '#a3e635', glyph: 'T',
    blurb: 'Adapts margin to remaining capacity and orders left; hoards when scarce.',
    make: taktikBid, v1: { plenty: 1.8, normal: 2.2, scarce: 2.65 }, v2: { plenty: 1.7, normal: 2.1, scarce: 2.8 },
    v2note: 'v2 keener with plenty, greedier when scarce.' },
  { family: 'zufall', name: 'Zufall-fix', color: '#facc15', glyph: 'Z',
    blurb: 'Seeded pseudo-random margin — wild, but replayable to the last point.',
    make: zufallBid, v1: { passRate: 0.03, low: 1.95, span: 0.6, salt: 'z9' }, v2: { passRate: 0.02, low: 1.85, span: 0.75, salt: 'z10' },
    v2note: 'v2 widens the random margin band downward.' },
  { family: 'sniper', name: 'Sniper', color: '#fb923c', glyph: 'N',
    blurb: 'Passes early, strikes late or on rich orders — capacity left earns nothing.',
    make: sniperBid, v1: { lateWindow: 15, richGate: 2.4, latePerUnit: 2.1, richPerUnit: 2.5 },
    v2: { lateWindow: 18, richGate: 2.2, latePerUnit: 2.0, richPerUnit: 2.45 },
    v2note: 'v2 wakes earlier (18 orders left) at a keener late margin.' },
  { family: 'wall', name: 'Wall', color: '#c084fc', glyph: 'W',
    blurb: 'Value gate — only rich orders get a bid, at the highest margin in the league.',
    make: wallBid, v1: { gate: 2.55, lateGate: 1.6, perUnit: 2.75 }, v2: { gate: 2.4, lateGate: 1.3, perUnit: 2.65 },
    v2note: 'v2 lowers the gate so preserved capacity stops expiring.' },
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

// Ready-to-paste example bots for the Developer page test bench.
export const EXAMPLE_BOTS = [
  { name: 'ScarcityBot', source:
`// Margin follows scarcity: keen with plenty, greedy when scarce.
if (state.myCapacity < state.order.capacity) return null;
const scarcity = state.myCapacity / state.ordersLeft;
const perUnit = scarcity > 1.2 ? 1.8 : scarcity > 0.7 ? 2.2 : 2.7;
const bid = state.cost + Math.ceil(perUnit * state.order.capacity);
return bid <= state.order.ceiling ? bid : null;` },
  { name: 'RichOnlyBot', source:
`// Only chase orders whose ceiling pays well per unit.
if (state.myCapacity < state.order.capacity) return null;
const headroom = (state.order.ceiling - state.cost) / state.order.capacity;
if (headroom < 2.2 && state.ordersLeft > 6) return null;
const bid = state.cost + Math.ceil(2.4 * state.order.capacity);
return bid <= state.order.ceiling ? bid : null;` },
  { name: 'SeededDiceBot', source:
`// Deterministic pseudo-random margin from the duel seed.
if (state.myCapacity < state.order.capacity) return null;
let h = 2166136261;
const key = state.seed + ':' + state.leg + ':' + state.orderIndex;
for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 16777619); }
const roll = ((h >>> 0) % 100) / 100;         // 0..0.99, same every replay
const bid = state.cost + Math.ceil((1.8 + roll) * state.order.capacity);
return bid <= state.order.ceiling ? bid : null;` },
];

// Validate pasted bot source before it duels: syntax, return type on a
// spread of probe states, throws, and determinism (same state twice).
// Returns { ok, errors: [...], warnings: [...] } with plain messages.
export function validateCustomBot(name, source) {
  const errors = [], warnings = [];
  let bot;
  try {
    bot = addCustomBot(name || 'MyBot', source);
  } catch (err) {
    return { ok: false, errors: ['Syntax error: ' + err.message], warnings };
  }
  const probes = [];
  for (const capacity of [1, 3, 5]) for (const ceiling of [8, 18, 28]) {
    probes.push({ seed: 'probe', leg: 1, seat: 1, seatPriority: 1, orderIndex: 4,
      ordersLeft: 26, order: { capacity, ceiling }, costPerUnit: 3,
      cost: capacity * 3, myCapacity: 24, myScore: 0, history: [] });
  }
  probes.push({ seed: 'probe', leg: 2, seat: 2, seatPriority: 1, orderIndex: 29,
    ordersLeft: 1, order: { capacity: 5, ceiling: 28 }, costPerUnit: 3,
    cost: 15, myCapacity: 3, myScore: 40, history: [] });
  let passes = 0, invalid = 0;
  for (const probe of probes) {
    let first, second;
    try {
      first = bot.bid(probe);
      second = bot.bid(probe);
    } catch (err) {
      errors.push('Bot threw on capacity ' + probe.order.capacity +
        ' / ceiling ' + probe.order.ceiling + ': ' + err.message);
      continue;
    }
    if (first !== second) {
      errors.push('Not deterministic: same state returned ' + first + ' then ' + second +
        ' — seed any randomness from state.seed.');
    }
    if (first === null || first === undefined) { passes++; continue; }
    if (!Number.isInteger(first)) {
      errors.push('Bid must be an integer or null, got ' + JSON.stringify(first) +
        ' (capacity ' + probe.order.capacity + ', ceiling ' + probe.order.ceiling + ').');
    } else if (first <= probe.cost || first > probe.order.ceiling ||
               probe.myCapacity < probe.order.capacity) {
      invalid++;
    }
  }
  if (passes === probes.length) warnings.push('Bot passes every probe order — it will score 0.');
  if (invalid > 0) warnings.push(invalid + ' probe bid(s) would be invalid (at/below cost, above ceiling, or short on capacity) and lose the order.');
  return { ok: errors.length === 0, errors, warnings, bot: errors.length === 0 ? bot : null };
}
