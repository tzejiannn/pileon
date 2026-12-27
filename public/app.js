"use strict";
const $ = id => document.getElementById(id), SIZE = 41;
const esc = s => String(s).replace(/[&<>"']/g, c => "&#" + c.charCodeAt(0) + ";");
const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch {} } };
const pid = store.get("pid") || (() => { const p = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, "0")).join(""); store.set("pid", p); return p; })();

let ws, code = "", S = null, D = null, ends = 0, sent = false, retry = 0, wantOpen = false, cell = 40, centred = false;
// S: last state from the server. D: your draft of the table: {board, tray, hist, cur}

/* ---------- connection ---------- */
function connect() {
  clearTimeout(retry); wantOpen = true;
  const w = ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws/${code}`);
  w.onopen = () => w.send(JSON.stringify({ t: "join", pid, name: store.get("name") }));
  w.onmessage = e => { if (w !== ws || e.data === "pong") return; const m = JSON.parse(e.data); m.t === "state" ? onState(m) : onError(m); };
  w.onclose = () => { if (w === ws && wantOpen) { toast("Reconnecting…"); retry = setTimeout(connect, 1500); } };
}
const send = m => { if (ws?.readyState === 1) ws.send(JSON.stringify({ ...m, v: S?.v })); else toast("Reconnecting…"); };
setInterval(() => { if (ws?.readyState === 1) ws.send("ping"); }, 25000);
document.addEventListener("visibilitychange", () => { if (!document.hidden && wantOpen && ws.readyState > 1) connect(); });

function onState(m) {
  const old = S; S = m; ends = Date.now() + (m.left || 0);
  show(m.board ? "game" : "lobby");
  if (!m.board) { D = null; centred = false; $("sheet").close(); return lobby(); }
  const fresh = !old?.board || old.v !== m.v || !D;
  if (fresh) {
    sent = false; if ($("sheet").open && !$("sheet").dataset.keep) $("sheet").close();
    const plan = old?.board && D ? planned(old) : { puts: [], lifts: [] };
    D = { board: { ...m.board }, tray: [...m.rack], hist: [], cur: D?.cur && !m.board[D.cur.k] ? D.cur : null, bad: [] };
    const clash = replan(plan);
    const mine = myTurn(), was = old?.board && !old.over && old.turn === old.you;
    if (mine && !was) { toast(clash ? "Your turn. The table changed, so your plan was cleared" : "Your turn"); navigator.vibrate?.(80); }
    else if (clash) toast("The table changed, so your plan was cleared");
    else if (old?.board && m.log[0] && m.log[0] !== old.log[0]) toast(m.log[0]);
  }
  render();
  if (!centred) { centred = true; centre(); }
  if (m.over && !old?.over) results();
}
// Keep what you planned, rearranging included, when someone else changes the table.
// It survives if every tile you moved is still where you found it and every square you used is still free.
function planned(old) {
  const from = new Map(Object.entries(old.board).map(([k, t]) => [t.id, k]));
  const puts = Object.entries(D.board).filter(([k, t]) => old.board[k]?.id !== t.id);
  const lifts = [...puts.map(([, t]) => t), ...D.tray].filter(t => from.has(t.id)).map(t => [from.get(t.id), t]);
  return { puts, lifts };
}
function replan({ puts, lifts }) {
  if (!puts.length && !lifts.length) return;
  const gone = new Set(lifts.map(([k]) => k)), table = new Set(lifts.map(([, t]) => t.id)), hand = new Set(S.rack.map(t => t.id));
  const ok = lifts.every(([k, t]) => S.board[k]?.id === t.id) && puts.every(([k, t]) => (!S.board[k] || gone.has(k)) && (table.has(t.id) || hand.has(t.id)));
  if (!ok) return !puts.some(([k, t]) => S.board[k]?.id === t.id);   // true: a real clash, not just your own move landing
  save();
  for (const [k, t] of lifts) { delete D.board[k]; D.tray.unshift(t); }
  for (const [k, t] of puts) { D.board[k] = t; D.tray.splice(D.tray.findIndex(x => x.id === t.id), 1); }
}
function onError(m) { sent = false; if (D) { D.bad = m.bad || []; render(); } toast(m.msg); }

const myTurn = () => S.board && !S.over && S.turn === S.you;
function show(id) { for (const x of ["home", "lobby", "game"]) $(x).hidden = x !== id; }
let tt; function toast(s) { $("toast").textContent = s; $("toast").className = "on"; clearTimeout(tt); tt = setTimeout(() => $("toast").className = "", 2600); }

/* ---------- home ---------- */
const TILES = [["P",8,8,74,-9],["I",27,26,66,6],["L",42,2,78,-4],["E",62,20,70,9],["O",30,58,74,8],["N",50,52,82,-7],["W",2,54,54,14],["Q",78,56,58,-12],["Y",82,4,50,16]];
document.querySelector(".scatter").innerHTML = TILES.map(([l, x, y, s, r]) => `<div class="t ${"PILEON".includes(l) ? "mine" : ""}" style="left:${x}%;top:${y}%;--s:${s}px;rotate:${r}deg">${l}</div>`).join("");
$("name").value = store.get("name") || "";
const hash = () => (location.hash.match(/^#([A-Za-z]{4})$/)?.[1] || "").toUpperCase();
if (hash()) { $("code").value = hash(); $("create").textContent = "Join table " + hash(); $("joinrow").hidden = true; }
$("enter").onsubmit = e => {
  e.preventDefault();
  const typed = $("code").value.trim().toUpperCase(), joining = e.submitter === $("join") || hash() || (document.activeElement === $("code") && typed);
  if (joining && !/^[A-Z]{4}$/.test(typed)) return toast("Codes are four letters");
  code = joining ? typed : [...crypto.getRandomValues(new Uint8Array(4))].map(b => "BCDFGHJKLMNPQRSTVWXZ"[b % 20]).join("");
  store.set("name", $("name").value.trim()); history.replaceState(null, "", "#" + code); connect();
};
addEventListener("hashchange", () => location.reload());

/* ---------- lobby ---------- */
const OPT = [
  ["secs", "Time per turn", [[10, "10s"], [20, "20s"], [45, "45s"], [90, "90s"]]],
  ["hand", "Starting tiles", [[9, "9"], [11, "11"], [14, "14"]]],
  ["steal", "Steal power", [["tile", "One tile"], ["hand", "Whole hand"], ["off", "Off"]]],
];
const STEAL = { tile: "Give one tile, take a random one back.", hand: "Swap entire hands. Chaotic: the leader is never safe.", off: "No stealing." };
function lobby() {
  $("lcode").textContent = code;
  $("seats").innerHTML = S.players.map((p, i) => `<li><span class="t ${i === S.you ? "mine" : ""}">${esc(p.name[0].toUpperCase())}</span>${esc(p.name)} <small>${i === S.you ? "you" : p.on ? "" : "away"}</small></li>`).join("");
  $("opts").innerHTML = OPT.map(([k, t, c]) => `<div class="opt"><b>${t}</b><div class="row">${c.map(([v, n]) => `<button data-k="${k}" data-v="${v}" aria-pressed="${S.opts[k] === v}">${n}</button>`).join("")}</div>${k === "steal" ? `<small>${STEAL[S.opts.steal]}</small>` : ""}</div>`).join("");
  $("start").disabled = S.you < 0 || S.players.filter(p => p.on).length < 2;
  $("lnote").textContent = S.you < 0 ? "This table is full." : $("start").disabled ? "Waiting for at least one more player." : "";
}
$("opts").onclick = e => { const b = e.target.closest("button"); if (b) send({ t: "opts", opts: { ...S.opts, [b.dataset.k]: b.dataset.k === "steal" ? b.dataset.v : +b.dataset.v } }); };
$("start").onclick = () => send({ t: "start" });
$("leave").onclick = () => { send({ t: "leave" }); wantOpen = false; ws.close(); S = null; history.replaceState(null, "", location.pathname); location.reload(); };
$("share").onclick = async () => {
  const url = location.origin + location.pathname + "#" + code;
  try { if (navigator.share) await navigator.share({ title: "Pile On", text: "Join my table: " + code, url }); else { await navigator.clipboard.writeText(url); toast("Link copied"); } }
  catch (e) { if (e.name !== "AbortError") toast("Share this code: " + code); }
};
const RULES = `<ul><li>Play tiles from your hand onto the shared pile. Every row and column must read as a word, and it must all join up.</li><li>You can take the table apart. Tap a tile to lift it, or hold it to lift the whole word. Lifted tiles turn blue and can go anywhere. All blue tiles must be back down before you finish.</li><li>Tap an empty square, then tap tiles to spell from there. Tap the square again to switch between across and down.</li><li>After the first round you draw 1 at the start of each turn, so keep playing or your hand grows.</li><li>Nothing to play? Draw 1 more and pass. Let the clock run out on an unfinished board and none of it counts, and you draw 2.</li><li>Your hand has a limit of 5 more than you started with.</li><li>Play 4 or more tiles in one turn to earn a power.</li><li>First to clear their hand wins. If everyone gets stuck, fewest tiles wins.</li></ul>`;
document.querySelector(".rules").innerHTML = RULES;

/* ---------- drafting ---------- */
const at = k => k.split(",").map(Number), own = t => S.rack.some(x => x.id === t.id);
const played = () => Object.values(D.board).filter(own).length, lifted = () => D.tray.filter(t => !own(t)).length;
const dirty = () => D.hist.length > 0;
function save() { D.hist.push(JSON.stringify([D.board, D.tray, D.cur])); D.bad = []; }
function guessDir([r, c], keep) {
  const has = (y, x) => !!D.board[y + "," + x], v = has(r - 1, c) || has(r + 1, c), h = has(r, c - 1) || has(r, c + 1);
  return v && !h ? "d" : h && !v ? "a" : keep;
}
function step(k, d, by = 1) {
  let [r, c] = at(k);
  do { d === "a" ? c += by : r += by; } while (D.board[r + "," + c]);
  return r >= 0 && c >= 0 && r < SIZE && c < SIZE ? r + "," + c : null;
}
function tapCell(r, c) {
  if (S.you < 0 || S.over) return;
  const k = r + "," + c, t = D.board[k];
  if (t) { save(); delete D.board[k]; D.tray.push(t); D.cur = { k, d: D.cur?.d || "a" }; }
  else if (D.cur?.k === k) D.cur = { k, d: D.cur.d === "a" ? "d" : "a" };
  else D.cur = { k, d: guessDir([r, c], D.cur?.d || "a") };
  render();
}
function place(i) {
  if (S.over) return;
  if (!D.cur) return toast("Tap a square on the table first");
  save();
  const [t] = D.tray.splice(i, 1); D.board[D.cur.k] = t;
  const n = step(D.cur.k, D.cur.d); D.cur = n && { k: n, d: D.cur.d };
  render(); if (D.cur) reveal(D.cur.k);
}
$("tray").onclick = e => { const b = e.target.closest("button"); if (b) place(+b.dataset.i); };
const spot = e => { const b = $("board").getBoundingClientRect(); return [Math.floor((e.clientY - b.top) / cell), Math.floor((e.clientX - b.left) / cell)]; };
// Hold a tile to lift its whole word, in reading order, ready to lay down elsewhere.
function liftWord(r, c) {
  if (S.you < 0 || S.over || !D.board[r + "," + c]) return false;
  const d = guessDir([r, c], D.cur?.d || "a"), [y, x] = d === "a" ? [0, 1] : [1, 0], got = [];
  while (D.board[(r - y) + "," + (c - x)]) { r -= y; c -= x; }
  save(); D.cur = { k: r + "," + c, d };
  for (let k; D.board[k = r + "," + c]; r += y, c += x) { got.push(D.board[k]); delete D.board[k]; }
  D.tray.unshift(...got); render(); return true;
}
let hold = 0, held = false, down = null;
$("board").onpointerdown = e => { held = false; down = [e.clientX, e.clientY]; const p = spot(e); clearTimeout(hold); hold = setTimeout(() => { if (liftWord(...p)) { held = true; navigator.vibrate?.(30); } }, 400); };
$("board").onpointermove = e => { if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 8) clearTimeout(hold); };
$("board").onpointerup = $("board").onpointercancel = $("board").onpointerleave = () => clearTimeout(hold);
$("board").oncontextmenu = e => e.preventDefault();
$("board").onclick = e => { if (held) held = false; else tapCell(...spot(e)); };
$("undo").onclick = () => { const h = D.hist.pop(); if (h) { [D.board, D.tray, D.cur] = JSON.parse(h); D.bad = []; render(); } };
$("reset").onclick = () => { D.board = { ...S.board }; D.tray = [...S.rack]; D.hist = []; D.bad = []; if (D.cur && D.board[D.cur.k]) D.cur = null; render(); };
$("dir").onclick = () => { if (D.cur) { D.cur.d = D.cur.d === "a" ? "d" : "a"; render(); } else toast("Tap a square on the table first"); };
const moves = () => Object.entries(D.board).map(([k, t]) => { const [r, c] = at(k); return { id: t.id, r, c }; });
$("done").onclick = () => {
  if (S.over) return results();
  if (!myTurn() || sent) return;
  if (!played()) { if (dirty() && lifted()) return toast("Reset the table, or finish your move"); sent = true; return send({ t: "pass" }); }
  sent = true; send({ t: "play", moves: moves() }); setTimeout(() => sent = false, 1500);
};
addEventListener("keydown", e => {
  if ($("game").hidden || $("sheet").open || !D || S.over || e.ctrlKey || e.metaKey || e.altKey) return;
  const go = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[e.key];
  if (go && D.cur) { let [r, c] = at(D.cur.k); do { r += go[0]; c += go[1]; } while (D.board[r + "," + c]); if (r >= 0 && c >= 0 && r < SIZE && c < SIZE) { D.cur.k = r + "," + c; render(); reveal(D.cur.k); } }
  else if (/^[a-z]$/i.test(e.key)) { const i = D.tray.findIndex(t => t.l === e.key.toUpperCase()); if (i >= 0) place(i); }
  else if (e.key === "Backspace") $("undo").click();
  else if (e.key === " " && !e.target.closest("button")) $("dir").click();
  else return;
  e.preventDefault();
});

/* ---------- drawing ---------- */
function render() {
  if (!D) return;
  const mine = myTurn(), n = played(), lift = lifted(), bad = new Set(D.bad);
  $("players").innerHTML = S.players.map((p, i) => `<div class="pl ${i === S.turn && !S.over ? "now" : ""} ${p.on ? "" : "off"}"><span class="n">${p.n}</span>${i === S.you ? "You" : esc(p.name)}<i>${"★".repeat(p.tokens)}</i></div>`).join("");
  $("board").style.setProperty("--c", cell + "px");
  $("board").innerHTML = Object.entries(D.board).map(([k, t]) => { const [r, c] = at(k); return `<div class="t ${bad.has(k) ? "bad" : own(t) ? "mine" : S.last.includes(t.id) ? "last" : ""}" style="--x:${c};--y:${r}">${t.l}</div>`; }).join("")
    + (D.cur && S.you >= 0 && !S.over ? (([r, c]) => `<div id="cur" style="--x:${c};--y:${r}">${D.cur.d === "a" ? "→" : "↓"}</div>`)(at(D.cur.k)) : "");
  $("tray").innerHTML = D.tray.map((t, i) => `<button class="t ${own(t) ? "" : "lift"}" data-i="${i}" aria-label="${t.l}${own(t) ? "" : ", from the table"}">${t.l}</button>`).join("");
  $("status").textContent = S.over ? "Game over" : S.you < 0 ? "Watching. You can join the next game." : lift ? `${lift} blue ${lift > 1 ? "tiles" : "tile"} to put back` : mine ? (n ? `${n} played` : "Your turn") + ` · ${S.bag} in the bag` : `${S.players[S.turn].name} is playing. Plan your move here.`;
  $("undo").disabled = $("reset").disabled = !dirty() || S.over;
  $("dir").textContent = D.cur?.d === "d" ? "Down ↓" : "Across →";
  $("powers").disabled = !mine; $("powers").textContent = "Powers" + (S.you >= 0 ? " " + S.players[S.you].tokens : "");
  $("done").disabled = !S.over && (!mine || (n > 0 && lift > 0));
  $("done").textContent = S.over ? "See results" : !mine ? "Wait for your turn" : n ? `Play ${n} ${n > 1 ? "tiles" : "tile"}` : S.rack.length >= S.cap || !S.bag ? "Pass" : "Draw 1 and pass";
  tick();
}
function tick() {
  if (!S?.board) return;
  const left = S.over ? 0 : Math.max(0, ends - Date.now()), c = $("clock");
  c.firstChild.style.transform = `scaleX(${Math.min(1, left / (S.opts.secs * 1000))})`; c.lastChild.textContent = S.over ? "" : Math.ceil(left / 1000) + "s"; c.className = left < Math.min(10000, S.opts.secs * 300) ? "hot" : "";
  if (left <= 0 && myTurn() && !sent) { sent = true; if ($("sheet").open) $("sheet").close(); played() ? send({ t: "play", moves: moves(), auto: true }) : send({ t: "pass", auto: dirty() }); }
}
setInterval(tick, 250);
function centre() {
  const ks = Object.keys(D.board).map(at), mid = i => (Math.min(...ks.map(k => k[i])) + Math.max(...ks.map(k => k[i])) + 1) / 2, v = $("view");
  v.scrollTo((mid(1)) * cell - v.clientWidth / 2, (mid(0)) * cell - v.clientHeight / 2);
}
function reveal(k) {
  const [r, c] = at(k), v = $("view"), m = cell * 1.5, x = c * cell, y = r * cell;
  if (x < v.scrollLeft + m) v.scrollLeft = x - m; else if (x + cell > v.scrollLeft + v.clientWidth - m) v.scrollLeft = x + cell + m - v.clientWidth;
  if (y < v.scrollTop + m) v.scrollTop = y - m; else if (y + cell > v.scrollTop + v.clientHeight - m) v.scrollTop = y + cell + m - v.clientHeight;
}
$("zoom").onclick = e => {
  const z = e.target.dataset.z; if (z === undefined) return; if (z === "0") return centre();
  const v = $("view"), old = cell, cx = (v.scrollLeft + v.clientWidth / 2) / old, cy = (v.scrollTop + v.clientHeight / 2) / old;
  cell = Math.max(24, Math.min(56, cell + z * 8)); render(); v.scrollTo(cx * cell - v.clientWidth / 2, cy * cell - v.clientHeight / 2);
};

/* ---------- sheets ---------- */
function sheet(html, keep) { $("sheetbody").innerHTML = html; keep ? $("sheet").dataset.keep = 1 : delete $("sheet").dataset.keep; if (!$("sheet").open) $("sheet").showModal(); }
$("sheet").onclick = e => { if (e.target === $("sheet") || e.target.closest("[data-close]")) $("sheet").close(); };
$("more").onclick = () => sheet(`<h2>How to play</h2><div class="rules">${RULES}</div><h2>So far</h2><ul class="log">${S.log.map(l => `<li>${esc(l)}</li>`).join("") || "<li>No turns yet</li>"}</ul><button class="go" data-close>Back to the table</button>`, true);
$("powers").onclick = () => {
  const p = S.players[S.you], no = !p.tokens || S.powerUsed;
  sheet(`<h2>Powers</h2><p>${S.powerUsed ? "You have used a power this turn." : p.tokens ? `You have ${p.tokens}. One per turn.` : "Play 4 or more tiles in one turn to earn one."}</p>
  ${S.opts.steal === "off" ? "" : `<button class="pw" data-p="steal" ${no ? "disabled" : ""}>Steal<small>${STEAL[S.opts.steal]}</small></button>`}
  <button class="pw" data-p="toss" ${no || !S.bag ? "disabled" : ""}>Toss<small>Put one tile back in the bag for a new one.</small></button>
  <button class="pw" data-p="time" ${no ? "disabled" : ""}>More time<small>Add 20 seconds to this turn.</small></button><button class="go" data-close>Close</button>`);
};
$("sheetbody").addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.again) { send({ t: "start" }); return; }
  const kind = b.dataset.p;
  if (kind === "time") { send({ t: "power", kind }); return $("sheet").close(); }
  if (kind) {
    if (dirty()) { $("sheet").close(); return toast("Reset your move before using this power"); }
    const whole = kind === "steal" && S.opts.steal === "hand";
    sheet(`<h2>${kind === "steal" ? "Steal" : "Toss"}</h2>${kind === "steal" ? `<b>From</b><div class="pick" data-g="target">${S.players.map((p, i) => i === S.you ? "" : `<button data-val="${i}" aria-pressed="false">${esc(p.name)} (${p.n})</button>`).join("")}</div>` : ""}
    ${whole ? "" : `<b>${kind === "steal" ? "Give away" : "Put back"}</b><div class="pick" data-g="tile">${S.rack.map(t => `<button class="t" data-val="${t.id}" aria-pressed="false">${t.l}</button>`).join("")}</div>`}<button class="go" data-use="${kind}">${kind === "steal" ? "Swap" : "Toss it"}</button>`);
    const only = $("sheetbody").querySelectorAll("[data-g=target] button"); if (only.length === 1) only[0].click();
  } else if (b.dataset.val) { for (const x of b.parentNode.children) x.setAttribute("aria-pressed", x === b); }
  else if (b.dataset.use) {
    const get = g => { const x = $("sheetbody").querySelector(`[data-g=${g}] [aria-pressed=true]`); return x ? +x.dataset.val : undefined; };
    if ([...$("sheetbody").querySelectorAll("[data-g]")].some(g => get(g.dataset.g) === undefined)) return toast("Make your pick first");
    send({ t: "power", kind: b.dataset.use, target: get("target"), tile: get("tile") });
  }
});
function results() {
  const o = S.over, w = o.winners.map(i => S.players[i].name).join(" and ");
  sheet(`<h2>${o.winners.includes(S.you) && o.winners.length === 1 ? "You win" : esc(w) + (o.winners.length > 1 ? " tie" : " wins")}</h2><p>${o.why === "cleared" ? "Cleared every tile." : "Everyone was stuck, so fewest tiles takes it."}</p>
  ${o.order.map(i => `<div class="rank"><b>${S.players[i].n}</b><span><strong>${esc(S.players[i].name)}</strong><br>${o.table[i].words} new ${o.table[i].words === 1 ? "word" : "words"}${o.table[i].best ? `, longest ${o.table[i].best}` : ""}${o.table[i].rack ? `<br>Left with ${o.table[i].rack}` : ""}</span></div>`).join("")}
  ${S.you >= 0 ? `<button class="go" data-again="1">Play again</button>` : ""}<button class="link" data-close>Look at the table</button>`, true);
}
