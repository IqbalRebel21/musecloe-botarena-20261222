// BotArena app — five screens over one deterministic duel engine:
// Arena (live duel), Replay (seed + log hash, why each order was won),
// Leaderboard (round-robin), Version comparison, Developer page
// (bot interface + exportDuelLogJSON / importDuelLogJSON).
import {
  runDuel, duelTimeline, runningTotals, runRoundRobin, compareVersions,
  exportDuelLogJSON, importDuelLogJSON,
  ORDERS_PER_DUEL, START_CAPACITY, COST_PER_UNIT, SEAT_PRIORITY,
} from './duel-engine.js';
import { BOT_FAMILIES, REFERENCE_BOTS, makeBotVersion, addCustomBot } from './reference-bots.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const params = new URLSearchParams(location.search);

const state = {
  screen: params.get('shot') || 'arena',
  botAId: 'sprint-v1',
  botBId: 'taktik-v1',
  seed: params.get('seed') || 'arena-58',
  step: Number(params.get('step') || 12),
  playing: false,
  timer: null,
  customBots: [],
  log: null,
  leagueSeed: 'league-7',
  league: null,
  compareFamily: 'sprint',
  compareSeeds: 'cmp-1, cmp-2, cmp-3, cmp-4, cmp-5',
  compare: null,
  devMessage: '',
};
if (!['arena', 'replay', 'leaderboard', 'compare', 'developer'].includes(state.screen)) state.screen = 'arena';

const roster = () => [...REFERENCE_BOTS, ...state.customBots];
const botById = (id) => roster().find((b) => b.id === id) || REFERENCE_BOTS[0];
const botColor = (id) => (roster().find((b) => b.id === id) || {}).color || '#94a3b8';

function newDuel(step = 0) {
  stopPlaying();
  state.log = runDuel(state.seed, botById(state.botAId), botById(state.botBId));
  state.step = Math.max(0, Math.min(60, step));
}
function stopPlaying() {
  state.playing = false;
  if (state.timer) { clearInterval(state.timer); state.timer = null; }
}
function setStep(n) {
  state.step = Math.max(0, Math.min(60, n));
  if (state.step >= 60) stopPlaying();
  render();
}

// Snapshot of both bots after `step` revealed orders.
function snapshot(log, step) {
  const timeline = duelTimeline(log);
  const totals = runningTotals(log, step);
  const entry = step > 0 ? timeline[step - 1] : null;
  const leg = entry ? entry.leg : 1;
  const cap = {};
  for (const b of log.bots) cap[b.id] = START_CAPACITY;
  if (entry) entry.seats.forEach((s, i) => { cap[s.botId] = entry.capacityAfter[i]; });
  const won = {};
  for (const b of log.bots) won[b.id] = 0;
  for (let i = 0; i < step; i++) {
    const e = timeline[i];
    if (e.winnerSeat) won[e.seats[e.winnerSeat - 1].botId]++;
  }
  return { timeline, totals, entry, leg, cap, won };
}

function header() {
  const tabs = [['arena', '⚔ Arena'], ['replay', '↺ Replay'], ['leaderboard', '🏆 Leaderboard'],
    ['compare', '⇄ Compare versions'], ['developer', '</> Developer']];
  return `<header class="top">
    <div><div class="logo">BOT<span class="arena">ARENA</span></div></div>
    <div class="tagline">Autonomous bots duel over sealed-bid delivery orders.
      Every duel replays move by move from its seed.</div>
    <nav class="tabs">${tabs.map(([id, label]) =>
      `<button data-screen="${id}" class="${state.screen === id ? 'active' : ''}">${label}</button>`).join('')}</nav>
  </header>
  <div class="rules-strip">
    <span><b>${ORDERS_PER_DUEL} orders</b> · cap 1–5 · ceiling 8–28</span>
    <span>start <b>${START_CAPACITY} cap</b> · cost <b>${COST_PER_UNIT}/unit</b></span>
    <span>valid: <b>cost &lt; bid ≤ ceiling</b> · lowest wins</span>
    <span>ties → <b>Seat ${SEAT_PRIORITY} priority</b></span>
    <span><b>twice, seats swapped</b> · higher total wins</span>
  </div>`;
}

function seedHashBlock(log, huge = false) {
  if (huge) return `<div class="huge-seed">seed ${esc(log.seed)}<br><span class="hash">log #${log.hash}</span></div>`;
  return `<div class="seedhash"><div class="cap">SEED · DUEL-LOG HASH</div>
    <div class="seed">${esc(log.seed)}</div><div class="hash">#${log.hash}</div></div>`;
}

function botOptions(selected) {
  return roster().map((b) =>
    `<option value="${b.id}" ${b.id === selected ? 'selected' : ''}>${esc(b.name)}</option>`).join('');
}

function botCard(bot, snap, entry) {
  const seat = entry ? entry.seats.find((s) => s.botId === bot.id) : null;
  const seatNo = seat ? seat.seat : (bot.id === state.log.bots[0].id ? (snap.leg === 1 ? 1 : 2) : (snap.leg === 1 ? 2 : 1));
  const isWinner = entry && entry.winnerSeat === seatNo;
  const bidHtml = !entry ? '<div class="bid">—</div><div class="bidstate">waiting for order #1</div>'
    : seat.pass ? '<div class="bid">PASS</div><div class="bidstate">no bid submitted</div>'
    : `<div class="bid">${seat.bid}</div><div class="bidstate">${seat.valid
        ? (isWinner ? '★ WINNING BID · +' + entry.profit + ' profit' : 'valid bid')
        : '✗ invalid: ' + esc(seat.reason)}</div>`;
  const capLeft = snap.cap[bot.id];
  return `<div class="botcard ${isWinner ? 'winner' : ''}" style="border-top:8px solid ${bot.color}">
    <div class="seat">SEAT ${seatNo}${seatNo === SEAT_PRIORITY ? ' · TIE PRIORITY' : ''} · LEG ${snap.leg} OF 2</div>
    <div style="display:flex;gap:14px;align-items:center">
      <div class="avatar" style="background:${bot.color}">${esc(bot.glyph)}</div>
      <div><div class="bname">${esc(bot.name)}</div>
      <div class="bigscore">${snap.totals[bot.id]} <small>POINTS</small></div></div>
    </div>
    <div class="blurb">${esc(bot.blurb)}</div>
    <div class="bidbox"><div class="caplabel" style="margin:0"><span>HIDDEN BID REVEALED</span><span>${snap.won[bot.id]} orders won</span></div>${bidHtml}</div>
    <div class="caplabel"><span>Capacity left</span><span>${capLeft} / ${START_CAPACITY}</span></div>
    <div class="capbar"><div style="width:${(capLeft / START_CAPACITY) * 100}%;background:${bot.color}"></div></div>
  </div>`;
}

function orderStrip(log, snap) {
  const legEntries = log.legs[snap.leg - 1].entries;
  const curIndex = snap.entry ? snap.entry.index : -1;
  const revealedInLeg = snap.stepInLeg;
  return `<div class="strip">${legEntries.map((e) => {
    const winner = e.winnerSeat ? e.seats[e.winnerSeat - 1] : null;
    const shown = e.index < revealedInLeg;
    const bg = shown && winner ? botColor(winner.botId) : shown ? '#3a2f10' : '#16223f';
    const fg = shown && winner ? '#0a0f1e' : '#a9bce0';
    return `<div class="cell ${e.index === curIndex ? 'cur' : ''} ${shown ? '' : 'future'}"
      data-goto="${(snap.leg - 1) * 30 + e.index + 1}" title="Order #${e.index + 1}"
      style="background:${bg};color:${fg}">#${e.index + 1}<small>${e.capacity}u · ≤${e.ceiling}</small></div>`;
  }).join('')}</div>
  <div class="legend">
    <span><span class="swatch" style="background:${botColor(log.bots[0].id)}"></span>${esc(log.bots[0].name)} wins</span>
    <span><span class="swatch" style="background:${botColor(log.bots[1].id)}"></span>${esc(log.bots[1].name)} wins</span>
    <span><span class="swatch" style="background:#3a2f10"></span>nobody (no valid bid)</span>
    <span>cell = order · capacity units · pay ceiling · click a cell to jump</span>
  </div>`;
}

function scoreChart(log, step) {
  const [a, b] = log.bots;
  const series = { [a.id]: [0], [b.id]: [0] };
  const totals = { [a.id]: 0, [b.id]: 0 };
  duelTimeline(log).forEach((e) => {
    if (e.winnerSeat) totals[e.seats[e.winnerSeat - 1].botId] += e.profit;
    series[a.id].push(totals[a.id]); series[b.id].push(totals[b.id]);
  });
  const max = Math.max(10, ...series[a.id], ...series[b.id]);
  const pts = (id) => series[id].slice(0, step + 1)
    .map((v, i) => (i / 60 * 560 + 10).toFixed(1) + ',' + (86 - v / max * 76).toFixed(1)).join(' ');
  return `<svg viewBox="0 0 580 96" width="100%" height="84" role="img" aria-label="Running score chart">
    <line x1="290" y1="4" x2="290" y2="90" stroke="#35508c" stroke-dasharray="4 4"/>
    <text x="292" y="16" fill="#8fa6d4" font-size="12" font-weight="700">seats swap</text>
    <polyline points="${pts(a.id)}" fill="none" stroke="${botColor(a.id)}" stroke-width="3.5"/>
    <polyline points="${pts(b.id)}" fill="none" stroke="${botColor(b.id)}" stroke-width="3.5"/>
  </svg>`;
}

function duelScreen(isReplay) {
  const log = state.log;
  const snap = snapshot(log, state.step);
  snap.stepInLeg = state.step === 0 ? 0 : ((state.step - 1) % 30) + 1;
  const entry = snap.entry;
  const botA = botById(log.bots[0].id), botB = botById(log.bots[1].id);
  const demand = log.orders.reduce((s, o) => s + o.capacity, 0);
  const final = state.step >= 60;
  const winnerName = log.winnerId ? log.bots.find((b) => b.id === log.winnerId).name : null;
  const center = entry ? `
    <div class="leg">LEG ${entry.leg} OF 2 · ${entry.leg === 1 ? 'SEATS AS LISTED' : 'SEATS SWAPPED'} · STEP ${state.step}/60</div>
    <div class="ordno">Order #${entry.index + 1} of ${ORDERS_PER_DUEL}</div>
    <div class="pips">${'▰'.repeat(entry.capacity)}${'▱'.repeat(5 - entry.capacity)}</div>
    <div class="order-facts">
      <div class="fact"><div class="v">${entry.capacity}</div><div class="k">CAPACITY UNITS</div></div>
      <div class="fact"><div class="v">${entry.ceiling}</div><div class="k">PAY CEILING</div></div>
      <div class="fact"><div class="v">${entry.cost}</div><div class="k">COST (${COST_PER_UNIT}×${entry.capacity})</div></div>
    </div>
    <div class="why ${entry.winnerSeat ? '' : 'nobody'}">${esc(entry.why)}</div>`
    : `<div class="leg">LEG 1 OF 2 · SEATS AS LISTED</div>
       <div class="ordno">Ready — ${demand} capacity demanded, only ${START_CAPACITY * 2} supplied</div>
       <p class="muted">Both bots bid blind on every order. Press play or step forward:
       bids reveal together, the lowest valid bid wins, Seat ${SEAT_PRIORITY} takes ties.</p>`;
  const controls = isReplay ? `
    <div class="controls">
      <div><label>Replay seed</label><input type="text" id="seedInput" value="${esc(state.seed)}" size="14"></div>
      <div><label>Bot A</label><select id="botA">${botOptions(state.botAId)}</select></div>
      <div><label>Bot B</label><select id="botB">${botOptions(state.botBId)}</select></div>
      <button class="act" id="openReplay">Open replay from seed</button>
      <button class="act ghost" id="verifyReplay">Re-run &amp; verify hash</button>
      <span class="muted" id="verifyOut"></span>
    </div>
    <div class="panel" style="display:flex;gap:24px;align-items:center;flex-wrap:wrap">
      ${seedHashBlock(log, true)}
      <div class="muted" style="max-width:520px;font-size:17px">Same seed + same bots = exactly the same
      duel log, every time. Step through all 60 orders (30, then seats swapped);
      each order states <b>why</b> it was won or lost, ties included.</div>
    </div>`
    : `<div class="controls">
      <div><label>Bot A</label><select id="botA">${botOptions(state.botAId)}</select></div>
      <div><label>Bot B</label><select id="botB">${botOptions(state.botBId)}</select></div>
      <div><label>Seed</label><input type="text" id="seedInput" value="${esc(state.seed)}" size="14"></div>
      <button class="act" id="newDuel">New duel</button>
      <button class="act ghost" id="randomSeed">🎲 Random seed</button>
      ${seedHashBlock(log)}
    </div>`;
  const logRows = snap.timeline.slice(Math.max(0, state.step - 7), state.step).map((e) => `
    <tr class="${entry && e === entry ? 'cur' : ''}">
      <td>L${e.leg} #${e.index + 1}</td><td>${e.capacity}u</td><td>≤${e.ceiling}</td>
      <td>${e.seats.map((s) => s.pass ? 'pass' : s.bid).join(' vs ')}</td>
      <td>${e.winnerSeat ? esc(e.seats[e.winnerSeat - 1].botName) + ' +' + e.profit : 'nobody'}</td>
    </tr>`).join('');
  return `${controls}
  <div class="duel-grid">
    ${botCard(botA, snap, entry)}
    <div class="panel center-order">${center}
      <div class="transport">
        <button class="act ghost" id="toStart" ${state.step === 0 ? 'disabled' : ''}>⏮ Start</button>
        <button class="act ghost" id="stepBack" ${state.step === 0 ? 'disabled' : ''}>◀ Step back</button>
        <button class="act" id="playPause">${state.playing ? '⏸ Pause' : final ? '↺ Play again' : '▶ Play'}</button>
        <button class="act ghost" id="stepFwd" ${final ? 'disabled' : ''}>Step forward ▶</button>
        <button class="act ghost" id="toEnd" ${final ? 'disabled' : ''}>End ⏭</button>
      </div>
      <input type="range" id="scrub" min="0" max="60" value="${state.step}" aria-label="Scrub through the duel">
      ${final ? `<div class="versus">${winnerName ? '🏆 ' + esc(winnerName) + ' wins ' : '🤝 Draw '}
        ${log.totals[log.bots[0].id]} – ${log.totals[log.bots[1].id]}</div>` : ''}
    </div>
    ${botCard(botB, snap, entry)}
  </div>
  <div class="panel" style="margin-top:14px">
    <h3>Leg ${snap.leg} order map — who took what</h3>
    ${orderStrip(log, snap)}
  </div>
  <div class="grid2" style="margin-top:14px">
    <div class="panel"><h3>Running score — both legs</h3>${scoreChart(log, state.step)}
      <div class="legend"><span><span class="swatch" style="background:${botColor(botA.id)}"></span>${esc(botA.name)} ${snap.totals[botA.id]}</span>
      <span><span class="swatch" style="background:${botColor(botB.id)}"></span>${esc(botB.name)} ${snap.totals[botB.id]}</span>
      <span>final ${log.totals[botA.id]} – ${log.totals[botB.id]}${winnerName ? ' · ' + esc(winnerName) : ' · draw'}</span></div></div>
    <div class="panel"><h3>${isReplay ? 'Replay log — latest orders' : 'Duel log — latest orders'}</h3>
      <table><tr><th>Order</th><th>Size</th><th>Ceiling</th><th>Bids (Seat 1 vs 2)</th><th>Result</th></tr>
      ${logRows || '<tr><td colspan="5" class="muted">No orders revealed yet.</td></tr>'}</table></div>
  </div>`;
}

// --- Leaderboard: round-robin of all built-in bots ---------------------------
function leaderboardScreen() {
  if (!state.league) state.league = runRoundRobin(REFERENCE_BOTS, state.leagueSeed);
  const { rows, matches } = state.league;
  const maxPts = Math.max(...rows.map((r) => r.points), 1);
  return `<div class="controls">
      <div><label>League seed</label><input type="text" id="leagueSeed" value="${esc(state.leagueSeed)}" size="14"></div>
      <button class="act" id="runLeague">Run round-robin</button>
      <span class="muted">${REFERENCE_BOTS.length} bots · every pair listed both ways · each duel plays
      both seat orders · <b>${matches.length} duels</b> · ${matches.length * 60} orders judged</span>
    </div>
  <div class="grid2">
    <div class="panel"><h2>🏆 Leaderboard</h2>
      <table><tr><th># Bot</th><th>W</th><th>D</th><th>L</th><th>League pts</th><th>Avg score</th></tr>
      ${rows.map((r) => `<tr><td><span class="swatch" style="background:${botColor(r.botId)}"></span>
        <b>${r.rank}. ${esc(r.botName)}</b></td><td>${r.wins}</td><td>${r.draws}</td><td>${r.losses}</td>
        <td><b>${r.points}</b></td><td>${r.avgScore.toFixed(1)}</td></tr>`).join('')}
      </table>
      <p class="muted">League points: <b>3 per win, 1 per draw</b>. Average score is the mean
      two-leg total per duel. Same league seed → same table, always.</p>
      ${rows.map((r) => `<div class="bar-row"><span>${esc(r.botName)}</span>
        <div class="bar-track"><div class="bar-fill" style="width:${r.points / maxPts * 100}%;background:${botColor(r.botId)}"></div></div>
        <span>${r.points} pts</span></div>`).join('')}
    </div>
    <div class="panel"><h2>How each bot plays</h2>
      <table><tr><th>Bot</th><th>Win rate</th><th>Avg bid</th><th>Orders won</th><th>Capacity spent</th></tr>
      ${rows.map((r) => `<tr><td><b>${esc(r.botName)}</b></td><td>${Math.round(r.winRate * 100)}%</td>
        <td>${r.avgBid.toFixed(1)}</td><td>${r.ordersWon}</td><td>${r.capacitySpent}</td></tr>`).join('')}
      </table>
      ${BOT_FAMILIES.map((f) => `<p class="muted" style="margin:7px 0">
        <span class="swatch" style="background:${f.color}"></span><b style="color:#fff">${f.name}</b> — ${esc(f.blurb)}</p>`).join('')}
    </div>
  </div>
  <div class="panel" style="margin-top:14px"><h3>Every league duel (seed + log hash — open any of them in Replay)</h3>
    <div class="scrollbox"><table><tr><th>Match</th><th>Seed</th><th>Log hash</th><th>Total</th><th>Winner</th></tr>
    ${matches.map((m) => `<tr><td>${esc(botById(m.aId).name)} vs ${esc(botById(m.bId).name)}</td>
      <td><code>${esc(m.seed)}</code></td><td><code>#${m.hash}</code></td>
      <td>${m.totals[m.aId]} – ${m.totals[m.bId]}</td>
      <td>${m.winnerId ? esc(botById(m.winnerId).name) : 'draw'}</td></tr>`).join('')}
    </table></div></div>`;
}

// --- Version comparison: X vs Y, same three opponents, same seeds ------------
function compareScreen() {
  const family = BOT_FAMILIES.find((f) => f.family === state.compareFamily) || BOT_FAMILIES[2];
  if (!state.compare || state.compare.family !== family.family || state.compare.seedsKey !== state.compareSeeds) {
    const opponents = REFERENCE_BOTS.filter((b) => b.family !== family.family).slice(0, 3);
    const seeds = state.compareSeeds.split(',').map((s) => s.trim()).filter(Boolean);
    state.compare = { ...compareVersions(makeBotVersion(family, 1), makeBotVersion(family, 2), opponents, seeds),
      family: family.family, seedsKey: state.compareSeeds };
  }
  const c = state.compare;
  const verdict = c.diff > 0 ? `✅ v2 is better by ${c.diff} points`
    : c.diff < 0 ? `⚠ v2 is worse by ${-c.diff} points — keep v1` : '🤝 Dead even';
  const maxSum = Math.max(...c.perOpponent.flatMap((p) => [p.sumX, p.sumY]), 1);
  return `<div class="controls">
      <div><label>Bot family</label><select id="compareFamily">
        ${BOT_FAMILIES.map((f) => `<option value="${f.family}" ${f.family === family.family ? 'selected' : ''}>${f.name}</option>`).join('')}
      </select></div>
      <div><label>Identical seeds for X and Y</label>
        <input type="text" id="compareSeeds" value="${esc(state.compareSeeds)}" size="34"></div>
      <button class="act" id="runCompare">Compare v1 (X) vs v2 (Y)</button>
      <span class="muted">Same three opponents, same seeds — only the bot version changes.</span>
    </div>
  <div class="panel">
    <h2>${esc(family.name)} v1 (X) vs ${esc(family.name)} v2 (Y)</h2>
    <p class="muted">${esc(family.v2note)} Opponents: <b>${c.opponents.map(esc).join(', ')}</b> ·
      seeds: <code>${c.seeds.map(esc).join(', ')}</code> · ${c.perOpponent.length * c.seeds.length} duels per version.</p>
    <div class="versus">${c.totalX} <span style="color:#8fa6d4">vs</span> ${c.totalY}
      <span class="${c.diff >= 0 ? 'delta-pos' : 'delta-neg'}">(${c.diff >= 0 ? '+' : ''}${c.diff})</span></div>
    <p style="text-align:center;font-size:21px;font-weight:900;margin:4px 0">${verdict}
      <span class="muted">· duel wins X ${c.winsX} · Y ${c.winsY} · draws X ${c.drawsX} / Y ${c.drawsY}</span></p>
    ${c.perOpponent.map((p) => `
      <div class="bar-row"><span>vs ${esc(p.opponent)} v1</span>
        <div class="bar-track"><div class="bar-fill" style="width:${p.sumX / maxSum * 100}%;background:#64748b"></div></div><span>${p.sumX}</span></div>
      <div class="bar-row"><span>vs ${esc(p.opponent)} v2</span>
        <div class="bar-track"><div class="bar-fill" style="width:${p.sumY / maxSum * 100}%;background:${family.color}"></div></div>
        <span>${p.sumY} <span class="${p.diff >= 0 ? 'delta-pos' : 'delta-neg'}">${p.diff >= 0 ? '+' : ''}${p.diff}</span></span></div>`).join('')}
  </div>
  <div class="panel" style="margin-top:14px">
    <h3>Orders where the result changed — ${c.changedOrders.length} of ${c.perOpponent.length * c.seeds.length * 60} (biggest swings first)</h3>
    <div class="scrollbox"><table>
      <tr><th>Opponent</th><th>Seed</th><th>Order</th><th>Size / ceiling</th><th>X (v1)</th><th>Y (v2)</th><th>Profit Δ</th></tr>
      ${c.changedOrders.slice(0, 40).map((o) => `<tr>
        <td>${esc(o.opponent)}</td><td><code>${esc(o.seed)}</code></td><td>L${o.leg} #${o.index + 1}</td>
        <td>${o.capacity}u / ≤${o.ceiling}</td>
        <td>${o.x.bid === null ? 'pass' : 'bid ' + o.x.bid}${o.x.won ? ' ★ +' + o.x.profit : ''}</td>
        <td>${o.y.bid === null ? 'pass' : 'bid ' + o.y.bid}${o.y.won ? ' ★ +' + o.y.profit : ''}</td>
        <td class="${o.profitDiff >= 0 ? 'delta-pos' : 'delta-neg'}">${o.profitDiff >= 0 ? '+' : ''}${o.profitDiff}</td></tr>`).join('')}
    </table></div>
    <p class="muted" style="margin-bottom:0">Developer: a bot is <code>bid(state) → integer | null</code> —
      full interface, JSON export/import of a duel log, and add-your-own-bot on the
      <b>&lt;/&gt; Developer</b> tab.</p>
  </div>`;
}

// --- Developer page: bot interface, add a bot, export / import duel log ------
function developerScreen() {
  const log = state.log;
  return `<div class="grid2">
    <div class="panel"><h2>&lt;/&gt; Bot interface</h2>
      <p class="muted">A bot is a JavaScript function or module that receives the visible
      state and returns one hidden integer bid — or <code>null</code> to pass. It sees the
      order size, the price ceiling and its <b>own</b> remaining capacity, never the
      opponent's bid. Keep it deterministic: seed randomness from <code>state.seed</code>.</p>
      <pre>// my-bot.js — drop this shape into any module
export const myBot = {
  id: 'my-bot', name: 'MyBot',
  bid(state) {
    // state: { seed, leg, seat, seatPriority,
    //   orderIndex, ordersLeft,
    //   order: { capacity, ceiling },
    //   costPerUnit, cost, myCapacity, myScore,
    //   history: [{ index, capacity, ceiling,
    //               bids, winnerSeat }] }
    if (state.myCapacity &lt; state.order.capacity)
      return null;                    // pass
    const margin = state.ordersLeft &lt; 8 ? 1 : 3;
    const bid = state.cost + margin;
    return bid &lt;= state.order.ceiling ? bid : null;
  },
};</pre>
      <h3 style="margin-top:14px">Add your bot and duel it now</h3>
      <div class="controls" style="margin:0 0 8px">
        <div><label>Bot name</label><input type="text" id="customName" value="MyBot" size="12"></div>
        <button class="act" id="addBot">Add bot to arena</button>
      </div>
      <textarea id="customSource" rows="6">// function body: state in, integer bid or null out
if (state.myCapacity &lt; state.order.capacity) return null;
const scarcity = state.myCapacity / state.ordersLeft;
const margin = scarcity &gt; 1 ? 2 : 4;
const bid = state.cost + margin;
return bid &lt;= state.order.ceiling ? bid : null;</textarea>
      <p class="muted" id="devMessage">${esc(state.devMessage)}</p>
    </div>
    <div class="panel"><h2>⇅ Duel log JSON — export / import</h2>
      <p class="muted">Full log of the current duel: seed <code>${esc(log.seed)}</code>,
      hash <code>#${log.hash}</code>, both legs, every bid and every reason.
      Import verifies the hash before replaying.</p>
      <div class="controls" style="margin:0 0 8px">
        <button class="act" id="exportLog">Export current duel</button>
        <button class="act ghost" id="downloadLog">Download .json</button>
        <button class="act" id="importLog">Import &amp; open replay</button>
      </div>
      <textarea id="logJson" rows="18" placeholder="Export fills this box — or paste a duel log here and import it."></textarea>
      <p class="muted">Determinism contract: <code>runDuel(seed, botA, botB)</code> always
      returns the identical log and hash. The engine (<code>duel-engine.js</code>) and the
      six reference bots (<code>reference-bots.js</code>) ship as readable source — no build
      step, no network, static files only.</p>
    </div>
  </div>`;
}

function render() {
  const screens = {
    arena: () => duelScreen(false),
    replay: () => duelScreen(true),
    leaderboard: leaderboardScreen,
    compare: compareScreen,
    developer: developerScreen,
  };
  document.getElementById('app').innerHTML = header() + screens[state.screen]() + `
    <footer><span>BotArena · static files · no network · desktop Chrome</span>
    <span>6 reference bots × 2 versions · 30 orders × 2 legs · seat ${SEAT_PRIORITY} tie priority</span>
    <span>seed + log hash on every duel — replay any loss move by move</span></footer>`;
  bind();
}

function bind() {
  document.querySelectorAll('[data-screen]').forEach((b) => b.onclick = () => {
    stopPlaying(); state.screen = b.dataset.screen; render();
  });
  document.querySelectorAll('[data-goto]').forEach((c) => c.onclick = () => setStep(Number(c.dataset.goto)));
  const $ = (id) => document.getElementById(id);
  const readDuelControls = () => {
    if ($('botA')) state.botAId = $('botA').value;
    if ($('botB')) state.botBId = $('botB').value;
    if ($('seedInput')) state.seed = $('seedInput').value.trim() || 'arena-42';
  };
  if ($('newDuel')) $('newDuel').onclick = () => { readDuelControls(); newDuel(0); render(); };
  if ($('openReplay')) $('openReplay').onclick = () => { readDuelControls(); newDuel(0); render(); };
  if ($('randomSeed')) $('randomSeed').onclick = () => {
    readDuelControls();
    state.seed = 'seed-' + Math.floor(Math.random() * 90000 + 10000);
    newDuel(0); render();
  };
  if ($('verifyReplay')) $('verifyReplay').onclick = () => {
    const again = runDuel(state.log.seed, botById(state.log.bots[0].id), botById(state.log.bots[1].id));
    $('verifyOut').textContent = again.hash === state.log.hash
      ? '✓ re-ran from seed: identical log, hash #' + again.hash
      : '✗ hash mismatch: #' + again.hash;
  };
  if ($('stepFwd')) $('stepFwd').onclick = () => { stopPlaying(); setStep(state.step + 1); };
  if ($('stepBack')) $('stepBack').onclick = () => { stopPlaying(); setStep(state.step - 1); };
  if ($('toStart')) $('toStart').onclick = () => { stopPlaying(); setStep(0); };
  if ($('toEnd')) $('toEnd').onclick = () => { stopPlaying(); setStep(60); };
  if ($('scrub')) $('scrub').oninput = (e) => { stopPlaying(); setStep(Number(e.target.value)); };
  if ($('playPause')) $('playPause').onclick = () => {
    if (state.playing) { stopPlaying(); render(); return; }
    if (state.step >= 60) state.step = 0;
    state.playing = true;
    state.timer = setInterval(() => setStep(state.step + 1), 650);
    render();
  };
  if ($('runLeague')) $('runLeague').onclick = () => {
    state.leagueSeed = $('leagueSeed').value.trim() || 'league-7';
    state.league = runRoundRobin(REFERENCE_BOTS, state.leagueSeed);
    render();
  };
  if ($('runCompare')) $('runCompare').onclick = () => {
    state.compareFamily = $('compareFamily').value;
    state.compareSeeds = $('compareSeeds').value;
    state.compare = null;
    render();
  };
  if ($('addBot')) $('addBot').onclick = () => {
    try {
      const bot = addCustomBot($('customName').value.trim() || 'MyBot', $('customSource').value);
      bot.bid({ seed: 'probe', leg: 1, seat: 1, seatPriority: 1, orderIndex: 0, ordersLeft: 30,
        order: { capacity: 2, ceiling: 20 }, costPerUnit: 3, cost: 6, myCapacity: 24, myScore: 0, history: [] });
      state.customBots = state.customBots.filter((b) => b.id !== bot.id).concat(bot);
      state.botBId = bot.id;
      state.devMessage = '✓ ' + bot.name + ' added and seated as Bot B — open the Arena to duel it.';
      newDuel(0);
    } catch (err) {
      state.devMessage = '✗ Bot rejected: ' + err.message;
    }
    render();
  };
  if ($('exportLog')) $('exportLog').onclick = () => { $('logJson').value = exportDuelLogJSON(state.log); };
  if ($('downloadLog')) $('downloadLog').onclick = () => {
    const blob = new Blob([exportDuelLogJSON(state.log)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'botarena-' + state.log.seed + '-' + state.log.hash + '.json';
    a.click();
    URL.revokeObjectURL(a.href);
  };
  if ($('importLog')) $('importLog').onclick = () => {
    try {
      const log = importDuelLogJSON($('logJson').value);
      state.log = log; state.seed = log.seed;
      state.botAId = log.bots[0].id; state.botBId = log.bots[1].id;
      state.screen = 'replay'; state.step = 60;
      state.devMessage = log.hashVerified ? '✓ Imported, hash verified #' + log.hash : 'Imported (hash recomputed #' + log.hash + ')';
    } catch (err) {
      state.devMessage = '✗ Import failed: ' + err.message;
    }
    render();
  };
}

// Boot: curated defaults double as screenshot states (?shot=arena|replay|
// leaderboard|compare&seed=arena-42&step=11).
newDuel(state.step);
render();
