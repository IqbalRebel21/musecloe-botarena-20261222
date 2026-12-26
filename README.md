# BotArena — a replayable duel arena for autonomous bots

[![make.fun · u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![rank](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/IqbalRebel21/musecloe-botarena-20261222/rank.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![reward](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/IqbalRebel21/musecloe-botarena-20261222/reward.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)

Autonomous bot strategies compete in sealed-bid delivery-order duels.
Watch a duel live, replay a loss move by move from its seed, run a
round-robin leaderboard, and compare two versions of your own bot on
identical tasks. Static files, desktop Chrome, no network, no build step.

## Open the app

```sh
node serve.ts            # then open http://localhost:8080
```

Any static HTTP server over `game/` works too (`game/index.html` is the root).

## The discipline: sealed-bid delivery orders

- A duel has exactly **30 delivery orders**; each needs **1–5 capacity**
  units and pays at most **8–28 points** (the ceiling).
- Each bot starts each playing with **24 capacity** units.
- On every order both bots see the order size, the price ceiling and their
  own remaining capacity, then submit one **hidden integer bid**, or pass.
- A bid is valid only if it is **above cost (3 points per capacity unit)**,
  **not above the ceiling**, and the bot has enough capacity left.
- The **lowest valid bid wins**; on equal bids the fixed **Seat 1 priority**
  decides (shown on every screen and called out in the replay).
- The winner spends the capacity and earns **bid − cost**. An order with no
  valid bid goes to nobody.
- Every order sequence is played **twice with the seats swapped**; the
  higher total wins, equal totals are a draw.

## Screens

1. **Arena / live duel** — choose bot A, bot B and a seed; two big
   delivery trucks face off over one big parcel, the sealed bids reveal
   as huge chips, and a bid ladder (cost → ceiling, both bids marked,
   ties stacked) shows why the winner won. Capacity is a 24-segment
   wagon per leg (spent-this-leg always matches the wagon), and below
   are the cumulative 60-step score race (biggest swing starred) and
   the both-legs order map. Play, pause, step forward/back, scrub, or
   click any order cell.
2. **Replay** — deliberately unlike the arena: seed and duel-log hash set
   large, a determinism panel that re-runs the duel from the seed and
   verifies the identical log/hash, a clickable 60-step timeline with the
   seat-swap line in the middle, and a scrollable order log giving every
   result with its reason (tie → Seat 1, lowest bid, pass, invalid).
3. **Leaderboard** — round-robin of all built-in bots (each pair listed
   both ways, both seat orders in every duel), averaged over **5 seed
   sets** (150 duels, seed set shown) so one lucky sequence cannot
   crown a bot: wins, draws, losses, league points (3 per win, 1 per
   draw), average score, profit per capacity, a head-to-head points
   matrix, and per-bot style cards.
4. **Version comparison** — bot version X (v1) vs version Y (v2) against
   the same three opponents on the same seeds: totals, per-opponent
   bars on a labelled 0–max points scale with each bar's total, and
   the biggest orders where the result changed (full list expandable).
5. **Developer page** — the bot interface, three ready-to-paste example
   bots, and a **test bench**: paste your own bot function, it is
   validated (syntax, integer-or-pass returns, throws, determinism)
   with plain error messages, then duelled against a reference bot
   from your seed plus a 5-seed series. JSON export/import of a full
   duel log (hash verified on import) sits beside it.

## Built-in bots (deterministic)

Six families, each shipped as v1 and v2 for version comparison:
**Sprint** (keenest bids, wins volume), **Marge** (fixed margin per
unit), **Taktik** (adapts to remaining capacity and orders left),
**Zufall-fix** (seeded pseudo-random margin), **Sniper** (passes early,
strikes late or on rich orders) and **Wall** (value gate per capacity
unit, highest margin). Each family shades its margin by a deterministic
per-order rhythm, so similar strategies rarely bid the identical integer.
League balance over 450 simulated duels (30 seed sets): win rates
27–67% across the six bots, tied contested orders 17%.

## Bot interface — add a bot

A bot is a JavaScript function or module that receives the visible state
and returns a bid or pass:

```js
export const myBot = {
  id: 'my-bot', name: 'MyBot',
  bid(state) {
    // state: { seed, leg, seat, seatPriority, orderIndex, ordersLeft,
    //          order: { capacity, ceiling }, costPerUnit, cost,
    //          myCapacity, myScore,
    //          history: [{ index, capacity, ceiling, bids, winnerSeat }] }
    if (state.myCapacity < state.order.capacity) return null; // pass
    const bid = state.cost + (state.ordersLeft < 8 ? 1 : 3);
    return bid <= state.order.ceiling ? bid : null;
  },
};
```

Paste a function body on the Developer page to duel your bot immediately,
or add a family in `game/src/reference-bots.js`. Keep bots deterministic:
same state in, same bid out — seed any randomness from `state.seed`.

## Determinism

The same seed and the same two bots always produce exactly the same duel
log. The seed and a short hash of the log are shown on the arena and
replay screens; export the log as JSON and import it anywhere to replay
the identical duel.

## Layout

- `game/index.html` — app shell and styles
- `game/src/duel-engine.js` — rules, seeded orders, duel/replay/league/compare, log export/import
- `game/src/reference-bots.js` — bot interface + six deterministic bot families × 2 versions
- `game/src/botarena-app.js` — the five screens
- `test/engine.test.mjs` — engine tests (`node test/engine.test.mjs`)
- `main.ts` — writes `game/`, `screenshots/` and `dossier.json` to `/output`
- `screenshots/` — live duel, replay, leaderboard, version comparison

## License

MIT — see `LICENSE`.
