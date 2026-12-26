// BotArena app — five screens over one deterministic duel engine:
// Arena (live duel on an arena floor), Replay (60-step timeline + reason
// log + hash verification), Leaderboard (round-robin + head-to-head
// matrix), Version comparison, Developer page (bot interface +
// exportDuelLogJSON / importDuelLogJSON).
import {
  runDuel, duelTimeline, runningTotals, runRoundRobin, compareVersions,
  exportDuelLogJSON, importDuelLogJSON,
  ORDERS_PER_DUEL, START_CAPACITY, COST_PER_UNIT, SEAT_PRIORITY,
} from './duel-engine.js';
import { BOT_FAMILIES, REFERENCE_BOTS, makeBotVersion, addCustomBot,
  EXAMPLE_BOTS, validateCustomBot } from './reference-bots.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const params = new URLSearchParams(location.search);

const state = {
  screen: params.get('shot') || 'arena',
  botAId: params.get('a') || 'marge-v1',
  botBId: params.get('b') || 'sprint-v1',
  seed: params.get('seed') || 'arena-44',
  step: Number(params.get('step') || 40),
  playing: false,
  timer: null,
  customBots: [],
  log: null,
  leagueSeed: 'league-7',
  league: null,
  compareFamily: 'marge',
  compareSeeds: 'cmp-1, cmp-2, cmp-3, cmp-4, cmp-5',
  compare: null,
  devMessage: '',
  devName: 'MyBot',
  devSource: EXAMPLE_BOTS[0].source,
  devOpponentId: 'taktik-v1',
  devSeed: 'bench-1',
  devResult: null,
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
  const cap = {}, won = {}, spent = {};
  for (const b of log.bots) { cap[b.id] = START_CAPACITY; won[b.id] = 0; spent[b.id] = 0; }
  if (entry) entry.seats.forEach((s, i) => { cap[s.botId] = entry.capacityAfter[i]; });
  let biggest = null, ties = 0;
  for (let i = 0; i < step; i++) {
    const e = timeline[i];
    if (e.winnerSeat) {
      const id = e.seats[e.winnerSeat - 1].botId;
      won[id]++; spent[id] += e.capacity;
      if (!biggest || e.profit > biggest.profit) biggest = { step: i + 1, entry: e, profit: e.profit, botId: id };
    }
    const valid = e.seats.filter((s) => s.valid);
    if (valid.length === 2 && valid[0].bid === valid[1].bid) ties++;
  }
  // Capacity is per leg (24 each): spentThisLeg always matches the
  // wagon (24 - left); `spent`/`won` are both-legs totals so far.
  const spentThisLeg = {};
  for (const b of log.bots) spentThisLeg[b.id] = START_CAPACITY - cap[b.id];
  return { timeline, totals, entry, leg, cap, won, spent, spentThisLeg, biggest, ties };
}

function header() {
  const tabs = [['arena', '⚔ Arena'], ['replay', '↺ Replay'], ['leaderboard', '🏆 Leaderboard'],
    ['compare', '⇄ Compare versions'], ['developer', '</> Developer']];
  return `<header class="top">
    <div class="logo">BOT<span class="arena">ARENA</span></div>
    <div class="tagline">Sealed-bid delivery duels for autonomous bots — replay every move from its seed.</div>
    <nav class="tabs">${tabs.map(([id, label]) =>
      `<button data-screen="${id}" class="${state.screen === id ? 'active' : ''}">${label}</button>`).join('')}</nav>
  </header>
  <div class="rules-strip">
    <span><b>${ORDERS_PER_DUEL} orders</b> · size 1–5 · ceiling 8–28</span>
    <span>start <b>${START_CAPACITY} capacity</b> · cost <b>${COST_PER_UNIT}/unit</b></span>
    <span>valid: <b>cost &lt; bid ≤ ceiling</b> · lowest wins</span>
    <span>ties → <b>Seat ${SEAT_PRIORITY} priority</b></span>
    <span>played <b>twice, seats swapped</b> · higher total wins</span>
  </div>`;
}

function seedHashBlock(log) {
  return `<div class="seedhash"><div class="cap">SEED · DUEL-LOG HASH</div>
    <div class="seed">${esc(log.seed)}</div><div class="hash">#${log.hash}</div></div>`;
}
function botOptions(selected) {
  return roster().map((b) =>
    `<option value="${b.id}" ${b.id === selected ? 'selected' : ''}>${esc(b.name)}</option>`).join('');
}

// Distinct avatar per bot family: bolt / coin / compass / dice / crosshair / shield.
function avatarSVG(bot) {
  const c = bot.color, ink = '#071224';
  const shapes = {
    sprint: `<polygon points="36,6 16,38 29,38 24,58 48,26 34,26" fill="${ink}"/>`,
    marge: `<circle cx="32" cy="32" r="19" fill="none" stroke="${ink}" stroke-width="6"/>
      <text x="32" y="43" text-anchor="middle" font-size="30" font-weight="900" fill="${ink}">$</text>`,
    taktik: `<circle cx="32" cy="32" r="20" fill="none" stroke="${ink}" stroke-width="5"/>
      <polygon points="32,14 39,32 32,50 25,32" fill="${ink}"/><circle cx="32" cy="32" r="4" fill="${c}"/>`,
    zufall: `<rect x="13" y="13" width="38" height="38" rx="9" fill="none" stroke="${ink}" stroke-width="5"/>
      ${[[23, 23], [41, 23], [32, 32], [23, 41], [41, 41]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="4.5" fill="${ink}"/>`).join('')}`,
    sniper: `<circle cx="32" cy="32" r="17" fill="none" stroke="${ink}" stroke-width="5"/>
      <path d="M32 6v14M32 44v14M6 32h14M44 32h14" stroke="${ink}" stroke-width="6"/><circle cx="32" cy="32" r="4" fill="${ink}"/>`,
    wall: `<path d="M32 7l19 7v16c0 13-8 21-19 27C21 51 13 43 13 30V14z" fill="none" stroke="${ink}" stroke-width="5"/>
      <path d="M22 32h20M32 20v24" stroke="${ink}" stroke-width="5"/>`,
  };
  const inner = shapes[bot.family] ||
    `<text x="32" y="45" text-anchor="middle" font-size="36" font-weight="900" fill="${ink}">${esc(bot.glyph || '?')}</text>`;
  return `<svg class="avatar" viewBox="0 0 64 64" role="img" aria-label="${esc(bot.name)} avatar">
    <rect x="2" y="2" width="60" height="60" rx="15" fill="${c}"/>${inner}</svg>`;
}

// Delivery truck in the bot's colour, facing right (CSS flips the right one).
function truckSVG(bot, won, flip = false, width = 132) {
  // The right truck is CSS-mirrored; counter-mirror its label so it reads.
  const label = flip
    ? `<text x="-47" y="39" text-anchor="middle" font-size="19" font-weight="900" fill="#071224" transform="scale(-1 1)">${esc(bot.name.replace(/ v\d$/, '').toUpperCase())}</text>`
    : `<text x="47" y="39" text-anchor="middle" font-size="19" font-weight="900" fill="#071224">${esc(bot.name.replace(/ v\d$/, '').toUpperCase())}</text>`;
  return `<svg class="${won ? 'won' : ''}" viewBox="0 0 150 74" width="${width}" aria-hidden="true" style="display:block">
    <rect x="4" y="8" width="86" height="44" rx="7" fill="${bot.color}"/>
    <rect x="4" y="8" width="86" height="44" rx="7" fill="none" stroke="rgba(255,255,255,.55)" stroke-width="2"/>
    ${label}
    <path d="M90 52V24h24l20 16v12z" fill="${bot.color}" opacity=".82"/>
    <path d="M97 30h14l12 10H97z" fill="#bfe9ff"/>
    <rect x="4" y="50" width="130" height="6" fill="#0a142c"/>
    <circle cx="30" cy="62" r="10" fill="#0a142c" stroke="#c7d5f5" stroke-width="3"/>
    <circle cx="112" cy="62" r="10" fill="#0a142c" stroke="#c7d5f5" stroke-width="3"/>
    ${won ? '<text x="47" y="6" text-anchor="middle" font-size="15">★</text>' : ''}
  </svg>`;
}

function wagon(bot, capLeft) {
  return `<div class="wagon" title="Capacity left ${capLeft} of ${START_CAPACITY}">${
    Array.from({ length: START_CAPACITY }, (_, i) =>
      `<i style="${i < capLeft ? 'background:' + bot.color : ''}"></i>`).join('')}</div>`;
}

// Bid ladder: cost .. ceiling track, both bids marked, winner starred.
function bidLadder(entry, log) {
  if (!entry) return '';
  const lo = Math.min(entry.cost, ...entry.seats.filter((s) => !s.pass).map((s) => s.bid));
  const hi = Math.max(entry.ceiling, ...entry.seats.filter((s) => !s.pass).map((s) => s.bid));
  const pos = (v) => Math.max(4, Math.min(96, (v - lo) / Math.max(1, hi - lo) * 100));
  const placed = entry.seats.filter((s) => !s.pass);
  const overlap = placed.length === 2 && Math.abs(pos(placed[0].bid) - pos(placed[1].bid)) < 20;
  const marks = entry.seats.map((s, i) => {
    if (s.pass) return '';
    const bot = botById(s.botId);
    const star = entry.winnerSeat === s.seat ? '★ ' : '';
    const below = overlap && i === 1 ? ' below' : '';
    return `<span class="mark${below}" style="left:${pos(s.bid)}%;background:${bot.color}">${star}${esc(bot.name.replace(/ v\d$/, ''))} ${s.bid}</span>`;
  }).join('');
  const passNote = entry.seats.filter((s) => s.pass)
    .map((s) => esc(s.botName) + ' passed').join(' · ');
  return `<div class="ladder"><div class="lt"><span>BID LADDER — lower wins${overlap ? ' · close bids stacked' : ''}</span>
    <span>${passNote}</span></div>
    <div class="track" style="${overlap ? 'margin-bottom:24px' : ''}">${marks}</div>
    <div class="lt"><span>cost ${entry.cost} (bid must beat it)</span><span>ceiling ${entry.ceiling}</span></div></div>`;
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
  const eff = snap.spent[bot.id] ? (snap.totals[bot.id] / snap.spent[bot.id]).toFixed(2) : '—';
  return `<div class="botcard ${isWinner ? 'winner' : ''}" style="border-top:8px solid ${bot.color}">
    <div class="seat">SEAT ${seatNo}${seatNo === SEAT_PRIORITY ? ' · TIE FIRST' : ''} · LEG ${snap.leg}/2</div>
    <div style="display:flex;gap:12px;align-items:center;margin-top:3px">
      ${avatarSVG(bot)}
      <div><div class="bname">${esc(bot.name)}</div>
      <div class="bigscore">${snap.totals[bot.id]} <small>POINTS</small></div></div>
    </div>
    <div class="blurb">${esc(bot.blurb)}</div>
    <div class="bidbox"><div class="caplabel" style="margin:0"><span>BID REVEALED</span><span>${snap.won[bot.id]} won</span></div>${bidHtml}</div>
    <div class="caplabel"><span>🚚 Capacity left · leg ${snap.leg}</span><span>${capLeft} / ${START_CAPACITY}</span></div>
    ${wagon(bot, capLeft)}
    <div class="statrow">
      <div class="stat"><b>${snap.spentThisLeg[bot.id]} / ${START_CAPACITY}</b><span>spent this leg</span></div>
      <div class="stat"><b>${eff}</b><span>profit / cap</span></div>
      <div class="stat"><b>${snap.won[bot.id]}</b><span>orders won</span></div>
    </div>
  </div>`;
}

function transport(final) {
  return `<div class="transport-row"><div class="transport">
    <button class="act ghost" id="toStart" ${state.step === 0 ? 'disabled' : ''}>⏮ Start</button>
    <button class="act ghost" id="stepBack" ${state.step === 0 ? 'disabled' : ''}>◀ Step back</button>
    <button class="act" id="playPause">${state.playing ? '⏸ Pause' : final ? '↺ Play again' : '▶ Play'}</button>
    <button class="act ghost" id="stepFwd" ${final ? 'disabled' : ''}>Step forward ▶</button>
    <button class="act ghost" id="toEnd" ${final ? 'disabled' : ''}>End ⏭</button>
  </div>
  <input type="range" id="scrub" min="0" max="60" value="${state.step}" aria-label="Scrub through all 60 orders"></div>`;
}

// 60-cell order map: leg 1 row, leg 2 row (seats swapped), click to jump.
function orderMap(log, step) {
  const rows = log.legs.map((leg, li) => `
    <div class="rowlab">LEG ${li + 1}${li ? ' ⇄' : ''}</div>` +
    leg.entries.map((e) => {
      const idx = li * 30 + e.index;
      const shown = idx < step;
      const winner = e.winnerSeat ? e.seats[e.winnerSeat - 1] : null;
      const bg = shown && winner ? botColor(winner.botId) : shown ? '#4a3a12' : '#16223f';
      const fg = shown && winner ? '#071224' : '#a9bce0';
      return `<div class="cell ${idx === step - 1 ? 'cur' : ''} ${shown ? '' : 'future'}"
        data-goto="${idx + 1}" title="Leg ${li + 1} order #${e.index + 1}: ${e.capacity}u, ceiling ${e.ceiling}"
        style="background:${bg};color:${fg}">#${e.index + 1}<small>${shown && winner ? '+' + e.profit : e.capacity + 'u'}</small></div>`;
    }).join('')).join('');
  return `<div class="strip">${rows}</div>
  <div class="legend">
    <span><span class="swatch" style="background:${botColor(log.bots[0].id)}"></span>${esc(log.bots[0].name)} wins</span>
    <span><span class="swatch" style="background:${botColor(log.bots[1].id)}"></span>${esc(log.bots[1].name)} wins</span>
    <span><span class="swatch" style="background:#4a3a12"></span>nobody</span>
    <span>click a cell to jump</span>
  </div>`;
}

// Cumulative-score race chart over all 60 steps, biggest swing marked.
function scoreChart(log, step, snap) {
  const [a, b] = log.bots;
  const series = { [a.id]: [0], [b.id]: [0] };
  const totals = { [a.id]: 0, [b.id]: 0 };
  duelTimeline(log).forEach((e) => {
    if (e.winnerSeat) totals[e.seats[e.winnerSeat - 1].botId] += e.profit;
    series[a.id].push(totals[a.id]); series[b.id].push(totals[b.id]);
  });
  const max = Math.max(10, ...series[a.id], ...series[b.id]);
  const X = (i) => 34 + i / 60 * 500, Y = (v) => 104 - v / max * 92;
  const pts = (id) => series[id].slice(0, step + 1)
    .map((v, i) => X(i).toFixed(1) + ',' + Y(v).toFixed(1)).join(' ');
  const big = snap.biggest;
  const bigMark = big ? `<circle cx="${X(big.step)}" cy="${Y(series[big.botId][big.step])}" r="6"
      fill="#facc15" stroke="#071224" stroke-width="2"/>
    <text x="${Math.max(38, Math.min(400, X(big.step) + 9))}" y="${Math.max(14, Y(series[big.botId][big.step]) - 8)}"
      fill="#facc15" font-size="13" font-weight="900">★ biggest swing +${big.profit} (step ${big.step})</text>` : '';
  return `<svg viewBox="0 0 580 118" width="100%" height="56" role="img" aria-label="Cumulative score race chart, 60 steps">
    <line x1="${X(30)}" y1="6" x2="${X(30)}" y2="106" stroke="#facc15" stroke-dasharray="4 4" opacity=".7"/>
    <text x="${X(30) + 5}" y="17" fill="#facc15" font-size="12" font-weight="800">seats swap</text>
    <text x="2" y="${Y(max) + 4}" fill="#8fa6d4" font-size="12" font-weight="700">${max}</text>
    <text x="2" y="108" fill="#8fa6d4" font-size="12" font-weight="700">0</text>
    <polyline points="${pts(a.id)}" fill="none" stroke="${botColor(a.id)}" stroke-width="3.5" stroke-linejoin="round"/>
    <polyline points="${pts(b.id)}" fill="none" stroke="${botColor(b.id)}" stroke-width="3.5" stroke-linejoin="round"/>
    ${bigMark}
    <text x="${X(step) - 4}" y="117" fill="#fff" font-size="12" font-weight="800" text-anchor="end">step ${step}/60</text>
  </svg>
  <div class="legend" style="margin-top:0">
    <span><span class="swatch" style="background:${botColor(a.id)}"></span>${esc(a.name)} <b style="color:#fff">${snap.totals[a.id]}</b></span>
    <span><span class="swatch" style="background:${botColor(b.id)}"></span>${esc(b.name)} <b style="color:#fff">${snap.totals[b.id]}</b></span>
    <span>${snap.ties} ties → Seat ${SEAT_PRIORITY}</span>
  </div>`;
}

// --- Arena: live duel ---------------------------------------------------------
function arenaScreen() {
  const log = state.log;
  const snap = snapshot(log, state.step);
  const entry = snap.entry;
  const botA = botById(log.bots[0].id), botB = botById(log.bots[1].id);
  const seatBot = entry ? entry.seats.map((s) => botById(s.botId)) : [botA, botB];
  const final = state.step >= 60;
  const winnerName = log.winnerId ? log.bots.find((b) => b.id === log.winnerId).name : null;
  // The duel stage: two big trucks face off over one big parcel, the
  // sealed bids reveal as huge chips — readable in a 3-second thumbnail.
  const chip = (s, side) => s.pass
    ? `<span class="bidchip ${side}" style="background:#475569;color:#fff">PASS</span>`
    : `<span class="bidchip ${side}" style="background:${botColor(s.botId)}">${entry.winnerSeat === s.seat ? '★ ' : ''}${s.bid}</span>`;
  // Stage sides match the bot cards (A left, B right) in both legs;
  // each chip is that bot's bid from whichever seat it sits in.
  const stageTruck = (bot, side) => {
    const seat = entry ? entry.seats.find((s) => s.botId === bot.id) : null;
    const won = !!(entry && entry.winnerSeat === seat.seat);
    return `
    <div class="stage-side ${side}">
      ${entry ? chip(seat, side) : '<span class="bidchip" style="background:#334155;color:#fff">? ? ?</span>'}
      <div class="truck ${side} ${won ? 'won' : ''}">
        ${truckSVG(bot, won, side === 'right', 168)}</div>
      <div class="stage-name" style="color:${bot.color}">${esc(bot.name)} · ${snap.totals[bot.id]} pts</div>
    </div>`;
  };
  const floor = `<div class="floor stage"><div class="lane"></div>
      ${stageTruck(botA, 'left')}
      <div class="parcel-big">
        <svg width="104" height="88" viewBox="0 0 58 50">
          <rect x="4" y="12" width="50" height="34" rx="5" fill="#d97706" stroke="#fbbf24" stroke-width="2"/>
          <path d="M4 24h50M29 12v34" stroke="#92400e" stroke-width="3"/>
          <text x="29" y="10" text-anchor="middle" font-size="11" font-weight="900" fill="#fde68a">${entry ? 'ORDER #' + (entry.index + 1) : 'ORDER #1'}</text>
        </svg>
        ${entry ? `<div class="parcel-facts">${entry.capacity}u · pays ≤ ${entry.ceiling}</div>
        <div class="parcel-units">${'▰'.repeat(entry.capacity)}${'▱'.repeat(5 - entry.capacity)}</div>` : ''}
      </div>
      ${stageTruck(botB, 'right')}
      <div class="vs">SEALED BIDS REVEALED · LOWEST WINS · TIES → SEAT ${SEAT_PRIORITY}</div>
    </div>`;
  const center = entry ? `
    <div class="leg">LEG ${entry.leg} OF 2 · ${entry.leg === 1 ? 'SEATS AS LISTED' : 'SEATS SWAPPED'} · STEP ${state.step}/60</div>
    <div class="ordno">Order #${entry.index + 1} of ${ORDERS_PER_DUEL} — who delivers it cheapest?</div>
    ${floor}
    <div class="order-line">size <b>${entry.capacity}u</b> · ceiling <b>${entry.ceiling}</b> ·
      cost <b>${entry.cost}</b> (${COST_PER_UNIT}×${entry.capacity}) ·
      winner profit <b>${entry.winnerSeat ? '+' + entry.profit : '0'}</b></div>
    ${bidLadder(entry, log)}
    <div class="why ${entry.winnerSeat ? '' : 'nobody'}">${esc(entry.why)}</div>`
    : `<div class="leg">LEG 1 OF 2 · SEATS AS LISTED</div>
       <div class="ordno">Ready — ${log.orders.reduce((s, o) => s + o.capacity, 0)} capacity demanded, only ${START_CAPACITY * 2} supplied</div>
       ${floor}
       <p class="muted">Both bots bid blind on every order. Press play or step forward:
       bids reveal together, the lowest valid bid wins, Seat ${SEAT_PRIORITY} takes ties.</p>`;
  return `<div class="controls">
      <div><label>Bot A</label><select id="botA">${botOptions(state.botAId)}</select></div>
      <div><label>Bot B</label><select id="botB">${botOptions(state.botBId)}</select></div>
      <div><label>Seed</label><input type="text" id="seedInput" value="${esc(state.seed)}" size="13"></div>
      <button class="act" id="newDuel">New duel</button>
      <button class="act ghost" id="randomSeed">🎲 Random seed</button>
      ${seedHashBlock(log)}
    </div>
  <div class="duel-grid">
    ${botCard(botA, snap, entry)}
    <div class="panel center-order">${center}
      ${transport(final)}
      ${final ? `<div class="versus">${winnerName ? '🏆 ' + esc(winnerName) + ' wins ' : '🤝 Draw '}
        ${log.totals[log.bots[0].id]} – ${log.totals[log.bots[1].id]}</div>` : ''}
    </div>
    ${botCard(botB, snap, entry)}
  </div>
  <div class="bottom-grid">
    <div class="panel"><h3>📈 Score race — cumulative, all 60 steps</h3>${scoreChart(log, state.step, snap)}</div>
    <div class="panel"><h3>🗺 Order map — both legs, who took what</h3>${orderMap(log, state.step)}</div>
  </div>`;
}

// Short reason tag for the replay log list.
function reasonTag(e) {
  if (!e.winnerSeat) return 'nobody — no valid bid (' +
    e.seats.map((s) => s.botName + ' ' + (s.pass ? 'passed' : 'invalid')).join(', ') + ')';
  const w = e.seats[e.winnerSeat - 1], l = e.seats[2 - e.winnerSeat];
  const how = l.pass ? l.botName + ' passed'
    : !l.valid ? l.botName + ' invalid (' + l.reason + ')'
    : l.bid === w.bid ? 'tie ' + w.bid + ' → Seat ' + SEAT_PRIORITY + ' priority'
    : 'lowest bid beats ' + l.bid;
  return `<b style="color:${botColor(w.botId)}">${esc(w.botName)}</b> +${e.profit} — ${esc(how)}`;
}

// --- Replay: timeline + reason log + hash verification -----------------------
function replayScreen() {
  const log = state.log;
  const snap = snapshot(log, state.step);
  const entry = snap.entry;
  const botA = botById(log.bots[0].id), botB = botById(log.bots[1].id);
  const final = state.step >= 60;
  // Real verification, computed on every render: re-run from the seed.
  const rerun = runDuel(log.seed, botById(log.bots[0].id), botById(log.bots[1].id));
  const verified = rerun.hash === log.hash && JSON.stringify(rerun.legs) === JSON.stringify(log.legs);
  const ticks = snap.timeline.map((e, i) => {
    const winner = e.winnerSeat ? e.seats[e.winnerSeat - 1] : null;
    const bg = winner ? botColor(winner.botId) : '#4a3a12';
    return (i === 30 ? '<div class="swapline" title="Seats swap here"></div>' : '') +
      `<button class="tick ${i === state.step - 1 ? 'cur' : ''} ${i < state.step ? '' : 'future'}"
        data-goto="${i + 1}" title="Step ${i + 1}: leg ${e.leg} order #${e.index + 1}"
        style="background:${bg}">${e.index + 1}</button>`;
  }).join('');
  const logRows = snap.timeline.map((e, i) => `
    <div class="logrow ${i === state.step - 1 ? 'cur' : ''} ${i < state.step ? '' : 'future'}"
      data-goto="${i + 1}" ${i === state.step - 1 ? 'id="logCur"' : ''}>
      <span class="ord">L${e.leg} #${e.index + 1} · ${e.capacity}u</span>
      <span class="bids">${e.seats.map((s) => s.pass ? 'pass' : s.bid).join(' vs ')}</span>
      <span class="reason">${reasonTag(e)}</span>
    </div>`).join('');
  const miniBid = (s) => {
    const bot = botById(s.botId);
    const won = entry.winnerSeat === s.seat;
    return `<div class="bidbox" style="margin:0;${won ? 'border-color:#facc15;border-style:solid' : ''}">
      <div class="caplabel" style="margin:0"><span style="color:${bot.color}">${esc(bot.name)} · SEAT ${s.seat}</span>
      <span>${won ? '★ +' + entry.profit : ''}</span></div>
      <div class="bid">${s.pass ? 'PASS' : s.bid}</div>
      <div class="bidstate">${s.pass ? 'no bid' : s.valid ? (won ? 'winning bid' : 'valid, beaten') : '✗ ' + esc(s.reason)}</div></div>`;
  };
  const detail = entry ? `
    <div class="leg" style="font-size:14px;font-weight:900;letter-spacing:.11em;color:#facc15">
      STEP ${state.step}/60 · LEG ${entry.leg} OF 2 · ${entry.leg === 1 ? 'SEATS AS LISTED' : 'SEATS SWAPPED'}</div>
    <div class="ordno" style="font-size:23px;font-weight:900">Order #${entry.index + 1} — ${entry.capacity}u · ceiling ${entry.ceiling} · cost ${entry.cost}</div>
    <div class="minibids">${entry.seats.map(miniBid).join('')}</div>
    ${bidLadder(entry, log)}
    <div class="why ${entry.winnerSeat ? '' : 'nobody'}">${esc(entry.why)}</div>
    <div class="legend wrap" style="margin-top:6px;font-size:14.5px">
      <span>Score <b style="color:#fff">${snap.totals[botA.id]} – ${snap.totals[botB.id]}</b></span>
      <span>cap left leg ${entry.leg} <b style="color:#fff">${snap.cap[botA.id]} / ${snap.cap[botB.id]}</b> of ${START_CAPACITY}</span>
      <span>★ swing <b style="color:#facc15">${snap.biggest ? '+' + snap.biggest.profit + ' @' + snap.biggest.step : '—'}</b></span>
      <span>${snap.ties} ties → Seat ${SEAT_PRIORITY}</span></div>`
    : `<div class="ordno" style="font-size:26px;font-weight:900">Step into the replay</div>
       <p class="muted">Scrub the 60-step timeline or click any log row. Every order states
       why it was won or lost — ties, passes and invalid bids included.</p>`;
  return `<div class="controls">
      <div><label>Replay seed</label><input type="text" id="seedInput" value="${esc(state.seed)}" size="13"></div>
      <div><label>Bot A</label><select id="botA">${botOptions(state.botAId)}</select></div>
      <div><label>Bot B</label><select id="botB">${botOptions(state.botBId)}</select></div>
      <button class="act" id="openReplay">Open replay from seed</button>
      <button class="act ghost" id="verifyReplay">Re-run &amp; verify hash</button>
      <span class="muted" id="verifyOut"></span>
    </div>
  <div class="replay-top">
    <div class="panel"><div class="cap" style="font-size:11px;letter-spacing:.14em;color:#8fa6d4;font-weight:800">REPLAYING FROM SEED · DUEL-LOG HASH</div>
      <div class="huge-seed">seed ${esc(log.seed)} <span class="hash">log #${log.hash}</span></div>
      <div class="swapdiag">
        <span class="box" style="border-color:${botA.color}">Leg 1: ${esc(botA.name)} = Seat 1</span> ⇄
        <span class="box" style="border-color:${botB.color}">Leg 2: ${esc(botB.name)} = Seat 1</span>
      </div></div>
    <div class="panel"><h3>🔒 Determinism check</h3>
      <div class="verify-ok">${verified ? '✓ Re-ran from seed: identical 60-order log, hash #' + rerun.hash : '✗ Hash mismatch #' + rerun.hash}</div>
      <p class="muted" style="margin:4px 0 0">Final: <b style="color:#fff">${esc(botA.name)} ${log.totals[botA.id]} – ${log.totals[botB.id]} ${esc(botB.name)}</b>
      ${log.winnerId ? '· 🏆 ' + esc(log.bots.find((b) => b.id === log.winnerId).name) : '· draw'}.
      Same seed + same bots = this exact log, every time. Export/import it as JSON on the Developer tab.</p>
    </div>
  </div>
  <div class="panel" style="margin-top:8px">
    <h3 style="display:flex;justify-content:space-between"><span>⏩ 60-step timeline — click any order</span>
      <span style="color:#facc15">step ${state.step}/60 · leg ${snap.leg} ${snap.leg === 2 ? '(seats swapped)' : ''}</span></h3>
    <div class="timeline">${ticks}</div>
    <div class="legend" style="margin-top:3px"><span>◀ leg 1 orders 1–30</span>
      <span style="color:#facc15">┆ seats swap</span><span>leg 2 same orders ▶</span>
      <span><span class="swatch" style="background:${botA.color}"></span>${esc(botA.name)}</span>
      <span><span class="swatch" style="background:${botB.color}"></span>${esc(botB.name)}</span>
      <span><span class="swatch" style="background:#4a3a12"></span>nobody</span></div>
    ${transport(final)}
  </div>
  <div class="replay-grid">
    <div class="panel">${detail}</div>
    <div class="panel"><h3>🧾 Order log — every result with its reason (click a row)</h3>
      <div class="loglist" id="logList">${logRows}</div></div>
  </div>`;
}

// --- Leaderboard: round-robin + head-to-head matrix ---------------------------
function leaderboardScreen() {
  if (!state.league) state.league = runRoundRobin(REFERENCE_BOTS, state.leagueSeed);
  const { rows, matches } = state.league;
  const maxPts = Math.max(...rows.map((r) => r.points), 1);
  // Head-to-head league points: each pair meets in 2 duels (listed both ways).
  const h2h = {};
  for (const m of matches) {
    const key = [m.aId, m.bId].sort().join('|');
    h2h[key] = h2h[key] || {};
    const pa = !m.winnerId ? 1 : m.winnerId === m.aId ? 3 : 0;
    const pb = !m.winnerId ? 1 : m.winnerId === m.bId ? 3 : 0;
    h2h[key][m.aId] = (h2h[key][m.aId] || 0) + pa;
    h2h[key][m.bId] = (h2h[key][m.bId] || 0) + pb;
  }
  const maxH2h = state.league.seedSets * 2 * 3; // 2 listings x seed sets x 3 pts
  const cell = (r, c) => {
    if (r.botId === c.botId) return '<td class="diag">—</td>';
    const pts = h2h[[r.botId, c.botId].sort().join('|')][r.botId];
    const frac = pts / maxH2h;
    const bg = frac >= 0.66 ? 'rgba(74,222,128,.35)' : frac >= 0.4 ? 'rgba(250,204,21,.22)' : frac > 0.15 ? 'rgba(251,146,60,.22)' : 'rgba(248,113,113,.25)';
    return `<td style="background:${bg}"><b>${pts}</b></td>`;
  };
  return `<div class="controls">
      <div><label>League seed</label><input type="text" id="leagueSeed" value="${esc(state.leagueSeed)}" size="13"></div>
      <button class="act" id="runLeague">Run round-robin</button>
      <span class="muted">${REFERENCE_BOTS.length} bots · every pair listed both ways · each duel plays
      both seat orders · averaged over <b>${state.league.seedSets} seed sets</b>
      (<code>${state.league.seedSetNames.join(', ')}</code>) · <b>${matches.length} duels</b> ·
      ${matches.length * 60} orders judged · same seed → same table</span>
    </div>
  <div class="grid2">
    <div class="panel"><h2>🏆 Leaderboard</h2>
      <table><tr><th># Bot</th><th>W</th><th>D</th><th>L</th><th>League pts (3/1)</th><th>Avg score</th><th>Profit/cap</th></tr>
      ${rows.map((r) => `<tr><td><span class="swatch" style="background:${botColor(r.botId)}"></span>
        <b>${r.rank}. ${esc(r.botName)}</b></td><td>${r.wins}</td><td>${r.draws}</td><td>${r.losses}</td>
        <td class="ptsbar"><span class="fill" style="width:${r.points / maxPts * 100}%;background:${botColor(r.botId)}"></span><b>${r.points} pts</b></td>
        <td>${r.avgScore.toFixed(1)}</td><td>${(r.scoreSum / Math.max(1, r.capacitySpent)).toFixed(2)}</td></tr>`).join('')}
      </table>
      <p class="muted" style="margin:6px 0 0">League points: <b>3 per win, 1 per draw</b>,
      ${rows[0].played} duels each over ${state.league.seedSets} seed sets — one lucky sequence cannot crown a bot.
      Avg score = mean two-leg total. Profit/cap = points earned per capacity unit spent —
      the efficiency title, separate from the league title.</p>
    </div>
    <div class="panel"><h2>⚔ Head-to-head matrix</h2>
      <table class="matrix"><tr><th>pts vs →</th>${rows.map((c) =>
        `<th style="color:${botColor(c.botId)}">${esc(c.botName.replace(/ v\d$/, ''))}</th>`).join('')}</tr>
      ${rows.map((r) => `<tr><td><span class="swatch" style="background:${botColor(r.botId)}"></span>${esc(r.botName.replace(/ v\d$/, ''))}</td>
        ${rows.map((c) => cell(r, c)).join('')}</tr>`).join('')}
      </table>
      <p class="muted" style="margin:6px 0 0">League points each bot took from that opponent across
      their ${state.league.seedSets * 2} duels (max ${maxH2h}). Green = dominated the pair, red = took almost nothing.</p>
    </div>
  </div>
  <div class="stylechips">
    ${BOT_FAMILIES.map((f) => {
      const r = rows.find((x) => x.botId === f.family + '-v1');
      return `<div class="stylechip">${avatarSVG(makeBotVersion(f, 1))}
        <div><b>${f.name}</b> · ${Math.round(r.winRate * 100)}% wins · avg bid ${r.avgBid.toFixed(1)}<br>${esc(f.blurb)}</div></div>`;
    }).join('')}
  </div>
  <details><summary>Every league duel — seed + log hash (open any in Replay)</summary>
    <div class="scrollbox"><table><tr><th>Match</th><th>Seed</th><th>Log hash</th><th>Total</th><th>Winner</th></tr>
    ${matches.map((m) => `<tr><td>${esc(botById(m.aId).name)} vs ${esc(botById(m.bId).name)}</td>
      <td><code>${esc(m.seed)}</code></td><td><code>#${m.hash}</code></td>
      <td>${m.totals[m.aId]} – ${m.totals[m.bId]}</td>
      <td>${m.winnerId ? esc(botById(m.winnerId).name) : 'draw'}</td></tr>`).join('')}
    </table></div></details>`;
}

// --- Version comparison: X vs Y, same three opponents, same seeds ------------
function compareScreen() {
  const family = BOT_FAMILIES.find((f) => f.family === state.compareFamily) || BOT_FAMILIES[0];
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
  const topChanged = c.changedOrders.slice(0, 7);
  return `<div class="controls">
      <div><label>Bot family</label><select id="compareFamily">
        ${BOT_FAMILIES.map((f) => `<option value="${f.family}" ${f.family === family.family ? 'selected' : ''}>${f.name}</option>`).join('')}
      </select></div>
      <div><label>Identical seeds for X and Y</label>
        <input type="text" id="compareSeeds" value="${esc(state.compareSeeds)}" size="32"></div>
      <button class="act" id="runCompare">Compare v1 (X) vs v2 (Y)</button>
      <span class="muted">Only the version changes.</span>
    </div>
  <div class="panel">
    <h2 style="display:flex;align-items:center;gap:12px">${avatarSVG(makeBotVersion(family, 2))}
      ${esc(family.name)} v1 (X) vs ${esc(family.name)} v2 (Y)
      <span class="muted" style="font-size:15px">${esc(family.v2note)}</span></h2>
    <div class="versus">${c.totalX} <span style="color:#8fa6d4">vs</span> ${c.totalY}
      <span class="${c.diff >= 0 ? 'delta-pos' : 'delta-neg'}">(${c.diff >= 0 ? '+' : ''}${c.diff})</span></div>
    <p style="text-align:center;font-size:20px;font-weight:900;margin:2px 0 8px">${verdict}
      <span class="muted">· duel wins X ${c.winsX} · Y ${c.winsY} · draws X ${c.drawsX} / Y ${c.drawsY}
      · opponents ${c.opponents.map(esc).join(', ')} · seeds <code>${c.seeds.map(esc).join(', ')}</code></span></p>
    <p class="muted" style="margin:0 0 4px">Total points vs each opponent over ${c.seeds.length} identical seeds
      (${c.seeds.length} duels per bar) · bar scale 0–${maxSum} pts · grey = v1 (X), colour = v2 (Y)</p>
    <div class="grid3">
    ${c.perOpponent.map((p) => `<div>
      <div class="opp-head">vs ${esc(p.opponent)}</div>
      <div class="bar-row"><span class="bar-lab">v1 (X)</span>
        <div class="bar-track"><div class="bar-fill" style="width:${p.sumX / maxSum * 100}%;background:#64748b"></div></div>
        <span class="bar-val">${p.sumX} pts</span></div>
      <div class="bar-row"><span class="bar-lab">v2 (Y)</span>
        <div class="bar-track"><div class="bar-fill" style="width:${p.sumY / maxSum * 100}%;background:${family.color}"></div></div>
        <span class="bar-val">${p.sumY} pts <span class="${p.diff >= 0 ? 'delta-pos' : 'delta-neg'}">${p.diff >= 0 ? '+' : ''}${p.diff}</span></span></div>
    </div>`).join('')}
    </div>
  </div>
  <div class="panel" style="margin-top:10px">
    <h3>🔀 Orders where the result changed — biggest ${topChanged.length} of ${c.changedOrders.length} changed
      (of ${c.perOpponent.length * c.seeds.length * 60} orders, identical seeds)</h3>
    <table>
      <tr><th>Opponent</th><th>Seed</th><th>Order</th><th>Size / ceiling</th><th>X (v1)</th><th>Y (v2)</th><th>Profit Δ</th></tr>
      ${topChanged.map((o) => `<tr>
        <td>${esc(o.opponent)}</td><td><code>${esc(o.seed)}</code></td><td>L${o.leg} #${o.index + 1}</td>
        <td>${o.capacity}u / ≤${o.ceiling}</td>
        <td>${o.x.bid === null ? 'pass' : 'bid ' + o.x.bid}${o.x.won ? ' ★ +' + o.x.profit : ''}</td>
        <td>${o.y.bid === null ? 'pass' : 'bid ' + o.y.bid}${o.y.won ? ' ★ +' + o.y.profit : ''}</td>
        <td class="${o.profitDiff >= 0 ? 'delta-pos' : 'delta-neg'}">${o.profitDiff >= 0 ? '+' : ''}${o.profitDiff}</td></tr>`).join('')}
    </table>
    <details><summary>All ${c.changedOrders.length} changed orders</summary>
      <div class="scrollbox"><table>
        <tr><th>Opponent</th><th>Seed</th><th>Order</th><th>Size / ceiling</th><th>X (v1)</th><th>Y (v2)</th><th>Profit Δ</th></tr>
        ${c.changedOrders.map((o) => `<tr>
          <td>${esc(o.opponent)}</td><td><code>${esc(o.seed)}</code></td><td>L${o.leg} #${o.index + 1}</td>
          <td>${o.capacity}u / ≤${o.ceiling}</td>
          <td>${o.x.bid === null ? 'pass' : 'bid ' + o.x.bid}${o.x.won ? ' ★ +' + o.x.profit : ''}</td>
          <td>${o.y.bid === null ? 'pass' : 'bid ' + o.y.bid}${o.y.won ? ' ★ +' + o.y.profit : ''}</td>
          <td class="${o.profitDiff >= 0 ? 'delta-pos' : 'delta-neg'}">${o.profitDiff >= 0 ? '+' : ''}${o.profitDiff}</td></tr>`).join('')}
      </table></div></details>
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
      <h3 style="margin-top:12px">Test bench — paste your bot, duel a reference bot</h3>
      <div class="controls" style="margin:0 0 8px">
        ${EXAMPLE_BOTS.map((e, i) => `<button class="act ghost" data-example="${i}">Load ${esc(e.name)}</button>`).join('')}
      </div>
      <div class="controls" style="margin:0 0 8px">
        <div><label>Bot name</label><input type="text" id="customName" value="${esc(state.devName)}" size="12"></div>
        <div><label>Opponent</label><select id="devOpponent">
          ${REFERENCE_BOTS.map((b) => `<option value="${b.id}" ${b.id === state.devOpponentId ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}
        </select></div>
        <div><label>Seed</label><input type="text" id="devSeed" value="${esc(state.devSeed)}" size="11"></div>
      </div>
      <textarea id="customSource" rows="7" spellcheck="false">${esc(state.devSource)}</textarea>
      <div class="controls" style="margin:8px 0 0">
        <button class="act" id="testBot">Validate &amp; run test duel</button>
        <button class="act ghost" id="addBot">Add bot to arena</button>
      </div>
      <div id="devResult">${state.devResult ? state.devResult : ''}</div>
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
      <textarea id="logJson" rows="11" placeholder="Export fills this box — or paste a duel log here and import it."></textarea>
      <p class="muted">Determinism contract: <code>runDuel(seed, botA, botB)</code> always
      returns the identical log and hash. The engine (<code>duel-engine.js</code>) and the
      six reference bots (<code>reference-bots.js</code>) ship as readable source — no build
      step, no network, static files only.</p>
    </div>
  </div>`;
}

function render() {
  const screens = {
    arena: arenaScreen,
    replay: replayScreen,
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
    if ($('seedInput')) state.seed = $('seedInput').value.trim() || 'arena-44';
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
  const readDev = () => {
    state.devName = $('customName').value.trim() || 'MyBot';
    state.devSource = $('customSource').value;
    state.devOpponentId = $('devOpponent').value;
    state.devSeed = $('devSeed').value.trim() || 'bench-1';
  };
  document.querySelectorAll('[data-example]').forEach((b) => b.onclick = () => {
    readDev();
    const ex = EXAMPLE_BOTS[Number(b.dataset.example)];
    state.devName = ex.name; state.devSource = ex.source; state.devResult = null;
    render();
  });
  if ($('testBot')) $('testBot').onclick = () => {
    readDev();
    const check = validateCustomBot(state.devName, state.devSource);
    const warn = check.warnings.map((w) => `<div class="dev-warn">⚠ ${esc(w)}</div>`).join('');
    if (!check.ok) {
      state.devResult = `<div class="dev-box dev-bad"><b>✗ Bot rejected — fix and re-run:</b>` +
        check.errors.map((e) => `<div>• ${esc(e)}</div>`).join('') + warn + '</div>';
      render(); return;
    }
    const opp = botById(state.devOpponentId);
    const log = runDuel(state.devSeed, check.bot, opp);
    let wins = 0, draws = 0, mine = 0, theirs = 0;
    for (let k = 1; k <= 5; k++) {
      const l = runDuel(state.devSeed + '-' + k, check.bot, opp);
      mine += l.totals[check.bot.id]; theirs += l.totals[opp.id];
      if (!l.winnerId) draws++; else if (l.winnerId === check.bot.id) wins++;
    }
    const verdict = log.winnerId === check.bot.id ? '🏆 your bot wins'
      : log.winnerId ? '🏆 ' + esc(opp.name) + ' wins' : '🤝 draw';
    state.devResult = `<div class="dev-box dev-good"><b>✓ Valid &amp; deterministic.</b>
      Seed <code>${esc(log.seed)}</code> vs ${esc(opp.name)}: <b>${log.totals[check.bot.id]} – ${log.totals[opp.id]}</b>,
      ${verdict} · log <code>#${log.hash}</code>.<br>
      5-seed series (${esc(state.devSeed)}-1…5): <b>${wins}W ${draws}D ${5 - wins - draws}L</b>,
      avg ${(mine / 5).toFixed(1)} vs ${(theirs / 5).toFixed(1)} pts.
      Add it to the arena to watch or replay this duel.</div>` + warn;
    state.customBots = state.customBots.filter((b) => b.id !== check.bot.id).concat(check.bot);
    state.botAId = check.bot.id; state.botBId = opp.id; state.seed = state.devSeed;
    newDuel(0);
    render();
  };
  if ($('addBot')) $('addBot').onclick = () => {
    readDev();
    const check = validateCustomBot(state.devName, state.devSource);
    if (!check.ok) {
      state.devResult = `<div class="dev-box dev-bad"><b>✗ Bot rejected:</b>` +
        check.errors.map((e) => `<div>• ${esc(e)}</div>`).join('') + '</div>';
      render(); return;
    }
    state.customBots = state.customBots.filter((b) => b.id !== check.bot.id).concat(check.bot);
    state.botBId = check.bot.id;
    state.devMessage = '✓ ' + check.bot.name + ' added and seated as Bot B — open the Arena to duel it.';
    newDuel(0);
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
  // Keep the current replay log row in view inside its own scroll box.
  const cur = $('logCur'), list = $('logList');
  if (cur && list) list.scrollTop = Math.max(0, cur.offsetTop - list.offsetTop - 64); // snap: 2 full rows above current
}

// Boot: curated defaults double as screenshot states
// (?shot=arena|replay|leaderboard|compare&seed=arena-44&step=40&a=marge-v1&b=sprint-v1).
newDuel(state.step);
render();
