// Rules of Pile On. No network or storage in here, so it is easy to test and to tweak.
export const SIZE = 41;
export const RULES = {
  minPlayers: 2, maxPlayers: 6,
  baseTiles: 24,      // total tiles = min(144, baseTiles + tilesPerPlayer * players)
  tilesPerPlayer: 20,
  handRoom: 5,        // hand limit = starting hand + this
  turnDraw: 1,        // tiles drawn at the start of every turn after the first round
  passDraw: 1,        // tiles drawn when you play nothing
  timeoutDraw: 2,     // tiles drawn when the clock runs out on an unfinished board
  tokenAt: 4,         // play this many tiles in one turn to earn a power
  startTokens: 1, maxTokens: 3,
  extraMs: 20000,
};
export const CHOICES = { secs: [10, 20, 45, 90], hand: [9, 11, 14] };
export const DEFAULTS = { secs: 20, hand: 14 };

const COUNTS = { A:13,B:3,C:3,D:6,E:18,F:3,G:4,H:3,I:12,J:2,K:2,L:5,M:3,N:8,O:11,P:3,Q:2,R:9,S:6,T:9,U:6,V:3,W:3,X:2,Y:3,Z:2 };
const FULL_BAG = Object.values(COUNTS).reduce((a, b) => a + b, 0);
const OPENERS = ["TABLE","PLANT","STORE","RIVER","CRANE","HOUSE","TRAIN","LEMON","STONE","PIANO","TIGER","NOTES","RAISE","OCEAN","DANCE"];

const shuffle = (a, rnd) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
export const key = (r, c) => r + "," + c;
export const cap = G => G.opts.hand + RULES.handRoom;
export const totalTiles = players => Math.min(FULL_BAG, RULES.baseTiles + RULES.tilesPerPlayer * players);

function scaledCounts(total) {
  if (total >= FULL_BAG) return COUNTS;
  const rows = Object.entries(COUNTS).map(([l, c]) => {
    const exact = (c * total) / FULL_BAG, floor = Math.floor(exact);
    return { l, n: floor, rem: exact - floor };
  });
  const left = total - rows.reduce((s, r) => s + r.n, 0);
  rows.sort((a, b) => b.rem - a.rem || a.l.localeCompare(b.l));
  for (let i = 0; i < left; i++) rows[i].n++;
  return Object.fromEntries(rows.map(r => [r.l, r.n]));
}

export function cleanOpts(o = {}) {
  const out = {};
  for (const k in DEFAULTS) out[k] = CHOICES[k].includes(o?.[k]) ? o[k] : DEFAULTS[k];
  return out;
}

export function newGame(names, opts, rnd = Math.random) {
  opts = cleanOpts(opts);
  let id = 0;
  const counts = scaledCounts(totalTiles(names.length));
  const bag = shuffle(Object.entries(counts).flatMap(([l, n]) => Array.from({ length: n }, () => ({ id: id++, l }))), rnd);
  // The table opens with a word, so going first is not a handicap.
  const word = OPENERS[Math.floor(rnd() * OPENERS.length)], mid = SIZE >> 1, board = {};
  [...word].forEach((l, i) => { board[key(mid, mid - 2 + i)] = bag.splice(bag.findIndex(t => t.l === l), 1)[0]; });
  const players = names.map(name => ({ name, rack: bag.splice(-opts.hand), tokens: RULES.startTokens, words: 0, best: "" }));
  return { players, bag, board, opts, turn: Math.floor(rnd() * players.length), passes: 0, turns: 0, powerUsed: false, log: [], last: [], over: null };
}

/** Every run of 2+ letters on the board, plus whether it is all one connected pile. */
export function scan(board) {
  const cells = Object.keys(board).map(k => k.split(",").map(Number)), words = [];
  for (const [r, c] of cells) for (const [dr, dc] of [[0, 1], [1, 0]]) {
    if (board[key(r - dr, c - dc)]) continue;
    let w = "", at = [], y = r, x = c;
    while (board[key(y, x)]) { w += board[key(y, x)].l; at.push(key(y, x)); y += dr; x += dc; }
    if (w.length > 1) words.push({ w, at });
  }
  const seen = new Set(), stack = cells.length ? [cells[0]] : [];
  while (stack.length) {
    const [r, c] = stack.pop(), k = key(r, c);
    if (seen.has(k) || !board[k]) continue;
    seen.add(k); stack.push([r + 1, c], [r - 1, c], [r, c + 1], [r, c - 1]);
  }
  return { words, loose: cells.map(([r, c]) => key(r, c)).filter(k => !seen.has(k)) };
}

const draw = (G, p, n) => {
  const got = Math.max(0, Math.min(n, G.bag.length, cap(G) - p.rack.length));
  p.rack.push(...G.bag.splice(G.bag.length - got, got));
  return got;
};
const say = (G, text) => { G.log.unshift(text); G.log.length = Math.min(G.log.length, 30); };
const tiles = n => n + (n === 1 ? " tile" : " tiles");

function finish(G, why) {
  const order = G.players.map((p, i) => ({ i, n: p.rack.length })).sort((a, b) => a.n - b.n);
  G.over = { why, order: order.map(o => o.i), winners: order.filter(o => o.n === order[0].n).map(o => o.i) };
}
function next(G) {
  G.powerUsed = false;
  // Stuck: nobody can draw or play, or everyone has stopped playing.
  if ((!G.bag.length && G.passes >= G.players.length) || G.passes >= 3 * G.players.length) return finish(G, "stuck");
  G.turn = (G.turn + 1) % G.players.length;
  if (++G.turns >= G.players.length) draw(G, G.players[G.turn], RULES.turnDraw);
}

/** moves: the whole table as [{id, r, c}]. Returns {error, bad} or {}. */
export function play(G, moves, dict) {
  if (G.over) return { error: "The game is over." };
  const p = G.players[G.turn];
  if (!Array.isArray(moves) || moves.length > 200) return { error: "That move could not be read." };
  const table = new Map(Object.values(G.board).map(t => [t.id, t])), hand = new Map(p.rack.map(t => [t.id, t]));
  const board = {}, used = new Set(), added = [];
  for (const m of moves) {
    const t = table.get(m?.id) || hand.get(m?.id), ok = n => Number.isInteger(n) && n >= 0 && n < SIZE;
    if (!t || used.has(t.id) || !ok(m.r) || !ok(m.c) || board[key(m.r, m.c)]) return { error: "That move does not match the table." };
    used.add(t.id); board[key(m.r, m.c)] = t;
    if (hand.has(t.id)) added.push(t.id);
  }
  const missing = [...table.keys()].filter(id => !used.has(id)).length;
  if (missing) return { error: `Put ${missing === 1 ? "the blue tile" : `all ${missing} blue tiles`} back on the table first.` };
  if (!added.length) return { error: "Play at least one tile of your own, or draw." };
  const { words, loose } = scan(board), wrong = words.filter(w => !dict.has(w.w.toLowerCase()));
  if (wrong.length) return { error: `Not in the dictionary: ${[...new Set(wrong.map(w => w.w))].slice(0, 4).join(", ")}`, bad: wrong.flatMap(w => w.at) };
  if (loose.length) return { error: "Everything has to join up into one pile.", bad: loose };

  const before = scan(G.board).words.map(w => w.w), fresh = [];
  for (const { w } of words) { const i = before.indexOf(w); i < 0 ? fresh.push(w) : before.splice(i, 1); }
  fresh.sort((a, b) => b.length - a.length);
  G.board = board; G.last = added; G.passes = 0;
  p.rack = p.rack.filter(t => !used.has(t.id));
  p.words += fresh.length;
  if ((fresh[0]?.length || 0) > p.best.length) p.best = fresh[0];
  let note = `${p.name} played ${tiles(added.length)}: ${fresh.slice(0, 4).join(", ")}`;
  if (added.length >= RULES.tokenAt && p.tokens < RULES.maxTokens && p.rack.length) { p.tokens++; note += ", and earned a power"; }
  if (!p.rack.length && !G.bag.length) {
    say(G, note);
    finish(G, "cleared");
  } else {
    if (!p.rack.length) { const got = draw(G, p, 1); note += ` — cleared hand and drew ${got}`; }
    say(G, note);
    next(G);
  }
  return {};
}

export function pass(G, timedOut = false) {
  if (G.over) return;
  const p = G.players[G.turn], got = draw(G, p, timedOut ? RULES.timeoutDraw : RULES.passDraw);
  G.last = []; G.passes++;
  say(G, `${p.name} ${timedOut ? "ran out of time" : "passed"}${got ? ` and drew ${tiles(got)}` : ""}`);
  next(G);
}

/** kind: "toss" | "time". One power per turn. */
export function power(G, { kind, tile } = {}, rnd = Math.random) {
  const p = G.players[G.turn];
  if (G.over) return { error: "The game is over." };
  if (G.powerUsed) return { error: "One power per turn." };
  if (!p.tokens) return { error: `Play ${RULES.tokenAt} tiles in one turn to earn a power.` };
  const mine = p.rack.findIndex(t => t.id === tile);
  if (kind === "toss") {
    if (mine < 0) return { error: "Pick a tile to toss." };
    if (!G.bag.length) return { error: "The bag is empty." };
    const j = Math.floor(rnd() * G.bag.length);
    [p.rack[mine], G.bag[j]] = [G.bag[j], p.rack[mine]];
    say(G, `${p.name} tossed a tile back for a new one`);
  } else if (kind === "time") say(G, `${p.name} bought 20 more seconds`);
  else return { error: "Unknown power." };
  p.tokens--; G.powerUsed = true;
  return { extraMs: kind === "time" ? RULES.extraMs : 0 };
}
