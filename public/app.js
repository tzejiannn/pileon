"use strict";
const $ = id => document.getElementById(id), SIZE = 41, SHOW_POWERS = false;
const esc = s => String(s).replace(/[&<>"']/g, c => "&#" + c.charCodeAt(0) + ";");
const cleanLog = s => SHOW_POWERS ? s : s.replace(/, and earned a power$/, "");
const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch {} } };
const pid = store.get("pid") || (() => { const p = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, "0")).join(""); store.set("pid", p); return p; })();

let ws, code = "", S = null, D = null, ends = 0, sent = false, retry = 0, wantOpen = false, cell = innerWidth < 520 ? 44 : 42, centred = false;
// S: last state from the server. D: your draft of the table: {board, tray, hist, cur, sel, selBoard, bad}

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
    cancelDrag();
    sent = false; if ($("sheet").open && !$("sheet").dataset.keep) $("sheet").close();
    const plan = old?.board && D ? planned(old) : { puts: [], lifts: [] };
    D = { board: { ...m.board }, tray: [...m.rack], hist: [], cur: D?.cur && !m.board[D.cur.k] ? D.cur : null, sel: null, selBoard: null, bad: [] };
    const clash = replan(plan);
    const mine = myTurn(), was = old?.board && !old.over && old.turn === old.you;
    if (mine && !was) { toast(clash ? "Your turn. The table changed, so your plan was cleared" : "Your turn"); navigator.vibrate?.(80); }
    else if (clash) toast("The table changed, so your plan was cleared");
    else if (old?.board && m.log[0] && m.log[0] !== old.log[0]) toast(cleanLog(m.log[0]));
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
];
function lobby() {
  $("lcode").textContent = code;
  $("seats").innerHTML = S.players.map((p, i) => `<li><span class="t ${i === S.you ? "mine" : ""}">${esc(p.name[0].toUpperCase())}</span>${esc(p.name)} <small>${i === S.you ? "you" : p.on ? "" : "away"}</small></li>`).join("");
  $("opts").innerHTML = OPT.map(([k, t, c]) => `<div class="opt"><b>${t}</b><div class="row">${c.map(([v, n]) => `<button data-k="${k}" data-v="${v}" aria-pressed="${S.opts[k] === v}">${n}</button>`).join("")}</div></div>`).join("");
  $("start").disabled = S.you < 0 || S.players.filter(p => p.on).length < 2;
  $("lnote").textContent = S.you < 0 ? "This table is full." : $("start").disabled ? "Waiting for at least one more player." : "";
}
$("opts").onclick = e => { const b = e.target.closest("button"); if (b) send({ t: "opts", opts: { ...S.opts, [b.dataset.k]: +b.dataset.v } }); };
$("start").onclick = () => send({ t: "start" });
$("leave").onclick = () => { send({ t: "leave" }); wantOpen = false; ws.close(); S = null; history.replaceState(null, "", location.pathname); location.reload(); };
$("share").onclick = async () => {
  const url = location.origin + location.pathname + "#" + code;
  try { if (navigator.share) await navigator.share({ title: "Pile On", text: "Join my table: " + code, url }); else { await navigator.clipboard.writeText(url); toast("Link copied"); } }
  catch (e) { if (e.name !== "AbortError") toast("Share this code: " + code); }
};
const RULES = `<ul><li>Play tiles from your hand onto the shared pile. Every row and column must read as a word, and it must all join up.</li><li>Drag tiles straight onto the table, or tap a tile then tap a square. You can also tap an empty square first to spell across or down quickly.</li><li>You can take the table apart. Drag any tile on the table to move or swap it, or drag it to your tray to lift it. Tap a tile on the table to move or lift it, or hold it to lift a whole word. Lifted tiles turn blue and must all go back down before you finish.</li><li>Pinch with two fingers to zoom, and drag empty space to pan around the table.</li><li>After the first round you draw 1 at the start of each turn, so keep playing or your hand grows.</li><li>Nothing to play? Draw 1 more and pass. Let the clock run out on an unfinished board and none of it counts, and you draw 2.</li><li>Your hand has a limit of 5 more than you started with.</li>${SHOW_POWERS ? "<li>Play 4 or more tiles in one turn to earn a power.</li>" : ""}<li>First to clear their hand wins. If everyone gets stuck, fewest tiles wins.</li></ul>`;
document.querySelector(".rules").innerHTML = RULES;

/* ---------- drafting & touch ---------- */
const TOUCH_OFFSET_Y = 58;
const at = k => k.split(",").map(Number), own = t => S.rack.some(x => x.id === t.id);
const played = () => Object.values(D.board).filter(own).length, lifted = () => D.tray.filter(t => !own(t)).length;
const dirty = () => D.hist.length > 0;
const canEdit = () => !!(D && S && S.you >= 0 && !S.over);
function save() { D.hist.push(JSON.stringify([D.board, D.tray, D.cur])); D.bad = []; }
function clearPick() { if (!D) return; D.sel = null; D.selBoard = null; D.cur = null; }
function toTray(t) { own(t) ? D.tray.push(t) : D.tray.unshift(t); }
function guessDir([r, c], keep) {
  const has = (y, x) => !!D.board[y + "," + x], v = has(r - 1, c) || has(r + 1, c), h = has(r, c - 1) || has(r, c + 1);
  return v && !h ? "d" : h && !v ? "a" : keep;
}
function wordLen(r, c, d) {
  const [y, x] = d === "a" ? [0, 1] : [1, 0];
  let n = 1, a = r - y, b = c - x;
  while (D.board[a + "," + b]) { n++; a -= y; b -= x; }
  a = r + y; b = c + x;
  while (D.board[a + "," + b]) { n++; a += y; b += x; }
  return n;
}
function step(k, d, by = 1) {
  let [r, c] = at(k);
  do { d === "a" ? c += by : r += by; } while (D.board[r + "," + c]);
  return r >= 0 && c >= 0 && r < SIZE && c < SIZE ? r + "," + c : null;
}
function placeAtCursor(i) {
  if (!canEdit() || !D.cur) return;
  save();
  const [t] = D.tray.splice(i, 1); D.board[D.cur.k] = t;
  const n = step(D.cur.k, D.cur.d); D.cur = n && { k: n, d: D.cur.d };
  D.sel = null; D.selBoard = null;
  render(); if (D.cur) reveal(D.cur.k);
}
function tapTray(i) {
  if (!canEdit() || i < 0 || i >= D.tray.length) return;
  if (D.cur) return placeAtCursor(i);
  if (D.selBoard) {
    save();
    const old = D.board[D.selBoard], [t] = D.tray.splice(i, 1);
    D.board[D.selBoard] = t; toTray(old); D.selBoard = null;
    navigator.vibrate?.(10); return render();
  }
  D.sel = D.sel === i ? null : i;
  render();
}
function tapBoardTile(k) {
  if (!canEdit() || !D.board[k]) return;
  if (D.sel !== null) {
    save();
    const old = D.board[k], [t] = D.tray.splice(D.sel, 1);
    D.board[k] = t; toTray(old); D.sel = null;
    navigator.vibrate?.(10); return render();
  }
  if (D.selBoard === k) {
    save(); toTray(D.board[k]); delete D.board[k]; D.selBoard = null;
    navigator.vibrate?.(10); return render();
  }
  D.cur = null; D.sel = null; D.selBoard = k;
  render();
}
function tapEmptyCell(r, c) {
  if (!canEdit() || r < 0 || c < 0 || r >= SIZE || c >= SIZE) return;
  const k = r + "," + c;
  if (D.board[k]) return tapBoardTile(k);
  if (D.sel !== null) {
    save();
    const [t] = D.tray.splice(D.sel, 1); D.board[k] = t; D.sel = null;
    navigator.vibrate?.(10); return render();
  }
  if (D.selBoard) {
    save();
    D.board[k] = D.board[D.selBoard]; delete D.board[D.selBoard]; D.selBoard = null;
    navigator.vibrate?.(10); return render();
  }
  if (D.cur?.k === k) D.cur = { k, d: D.cur.d === "a" ? "d" : "a" };
  else D.cur = { k, d: guessDir([r, c], D.cur?.d || "a") };
  render();
}
// Lift a whole word in reading order, ready to lay down elsewhere.
function liftWord(r, c, forcedDir) {
  if (!canEdit() || !D.board[r + "," + c]) return false;
  const d = forcedDir || guessDir([r, c], D.cur?.d || "a"), [y, x] = d === "a" ? [0, 1] : [1, 0], got = [];
  while (D.board[(r - y) + "," + (c - x)]) { r -= y; c -= x; }
  save(); clearPick(); D.cur = { k: r + "," + c, d };
  for (let k; D.board[k = r + "," + c]; r += y, c += x) { got.push(D.board[k]); delete D.board[k]; }
  const blue = got.filter(t => !own(t)), mine = got.filter(own);
  D.tray.unshift(...blue); D.tray.push(...mine);
  render(); return true;
}

const spotAt = (x, y) => { const b = $("board").getBoundingClientRect(); return [Math.floor((y - b.top) / cell), Math.floor((x - b.left) / cell)]; };
const spot = e => spotAt(e.clientX, e.clientY);

/* ---------- drag & drop + hold + pinch ---------- */
let drag = null, boardTap = null, pinch = null, edgeRaf = 0;
function stopEdge() { if (edgeRaf) { cancelAnimationFrame(edgeRaf); edgeRaf = 0; } }
function showDrop(drop) {
  let el = $("drop");
  if (!drop) { el?.remove(); return; }
  if (!el) { el = document.createElement("div"); el.id = "drop"; $("board").appendChild(el); }
  el.style.setProperty("--x", drop.c); el.style.setProperty("--y", drop.r);
  const occ = !!D.board[drop.k] && !(drag?.src === "board" && drag.k === drop.k);
  el.className = occ ? "swap" : "";
}
function updateDragTarget() {
  if (!drag?.started) return;
  const gx = drag.x, gy = drag.y - (drag.isTouch ? TOUCH_OFFSET_Y : 0);
  const g = $("ghost"); g.style.left = gx + "px"; g.style.top = gy + "px";
  const vr = $("view").getBoundingClientRect(), fr = document.querySelector("footer").getBoundingClientRect();
  const overFooter = drag.src === "board" && gy >= fr.top - 8;
  drag.toTray = overFooter;
  document.querySelector("footer").classList.toggle("drop-tray", overFooter);
  if (!overFooter && gx >= vr.left && gx <= vr.right && gy >= vr.top && gy <= vr.bottom) {
    const [r, c] = spotAt(gx, gy);
    if (r >= 0 && c >= 0 && r < SIZE && c < SIZE) drag.drop = { r, c, k: r + "," + c };
    else drag.drop = null;
  } else drag.drop = null;
  showDrop(drag.drop);
}
function edgeScroll() {
  edgeRaf = 0;
  if (!drag?.started || drag.toTray) return;
  const v = $("view"), vr = v.getBoundingClientRect(), m = 42, gx = drag.x, gy = drag.y - (drag.isTouch ? TOUCH_OFFSET_Y : 0);
  let dx = 0, dy = 0;
  if (gx >= vr.left && gx <= vr.right && gy >= vr.top && gy <= vr.bottom) {
    if (gx < vr.left + m) dx = -Math.ceil(((vr.left + m - gx) / m) * 10);
    else if (gx > vr.right - m) dx = Math.ceil(((gx - (vr.right - m)) / m) * 10);
    if (gy < vr.top + m) dy = -Math.ceil(((vr.top + m - gy) / m) * 10);
    else if (gy > vr.bottom - m) dy = Math.ceil(((gy - (vr.bottom - m)) / m) * 10);
  }
  if (dx || dy) {
    v.scrollLeft += dx; v.scrollTop += dy;
    updateDragTarget();
    edgeRaf = requestAnimationFrame(edgeScroll);
  }
}
function cancelDrag() {
  stopEdge();
  if (!drag) return;
  clearTimeout(drag.hold); clearTimeout(drag.holdVis);
  drag.el?.classList.remove("dragging", "holding");
  $("ghost").hidden = true;
  document.querySelector("footer").classList.remove("drop-tray");
  $("drop")?.remove();
  drag = null;
}
function startDrag(src, e, el, extra) {
  if (!canEdit() || e.button > 0 || pinch) return;
  cancelDrag();
  drag = { src, el, pointerId: e.pointerId, isTouch: e.pointerType === "touch", x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, started: false, held: false, drop: null, toTray: false, ...extra };
  if (src === "board") {
    drag.holdVis = setTimeout(() => { if (drag && !drag.started) drag.el?.classList.add("holding"); }, 110);
    drag.hold = setTimeout(() => {
      if (!drag || drag.started) return;
      const [r, c] = at(drag.k);
      if (liftWord(r, c)) { drag.held = true; navigator.vibrate?.(30); }
      drag.el?.classList.remove("holding");
    }, 380);
  }
}
$("tray").addEventListener("pointerdown", e => {
  const b = e.target.closest("button.t"); if (!b) return;
  const idx = +b.dataset.i;
  if (D.tray[idx]) startDrag("tray", e, b, { idx, tile: D.tray[idx] });
});
$("tray").addEventListener("click", e => {
  if (e.detail !== 0) return; // keyboard activation only; pointer taps handled on pointerup
  const b = e.target.closest("button.t"); if (b) tapTray(+b.dataset.i);
});
$("board").addEventListener("pointerdown", e => {
  if (pinch) return;
  const tEl = e.target.closest(".t[data-k]");
  if (tEl && canEdit()) {
    const k = tEl.dataset.k;
    if (D.board[k]) startDrag("board", e, tEl, { k, tile: D.board[k] });
    return;
  }
  if (e.button === 0) boardTap = { id: e.pointerId, x: e.clientX, y: e.clientY };
});
$("board").oncontextmenu = e => e.preventDefault();
addEventListener("pointermove", e => {
  if (boardTap && e.pointerId === boardTap.id && Math.hypot(e.clientX - boardTap.x, e.clientY - boardTap.y) > 9) boardTap = null;
  if (!drag || e.pointerId !== drag.pointerId) return;
  drag.x = e.clientX; drag.y = e.clientY;
  if (!drag.started) {
    if (drag.held) return;
    if (Math.hypot(drag.x - drag.x0, drag.y - drag.y0) < 7) return;
    clearTimeout(drag.hold); clearTimeout(drag.holdVis);
    drag.el?.classList.remove("holding");
    drag.started = true;
    drag.el?.classList.add("dragging");
    const g = $("ghost"), isOwn = own(drag.tile);
    g.textContent = drag.tile.l;
    g.className = "t " + (isOwn ? "mine" : "lift");
    g.hidden = false;
    navigator.vibrate?.(10);
  }
  updateDragTarget();
  if (!edgeRaf) edgeRaf = requestAnimationFrame(edgeScroll);
});
addEventListener("pointerup", e => {
  if (boardTap && e.pointerId === boardTap.id) {
    const [r, c] = spot(e); boardTap = null;
    if (!pinch) tapEmptyCell(r, c);
  }
  if (!drag || e.pointerId !== drag.pointerId) return;
  const d = drag;
  cancelDrag();
  if (d.held) return;
  if (!d.started) {
    if (d.src === "tray") tapTray(d.idx);
    else if (d.src === "board") tapBoardTile(d.k);
    return;
  }
  if (d.src === "tray" && d.drop) {
    save();
    const [t] = D.tray.splice(d.idx, 1), old = D.board[d.drop.k];
    D.board[d.drop.k] = t; if (old) toTray(old);
    clearPick(); navigator.vibrate?.(12); render();
  } else if (d.src === "board" && d.toTray) {
    save(); toTray(D.board[d.k]); delete D.board[d.k];
    clearPick(); navigator.vibrate?.(12); render();
  } else if (d.src === "board" && d.drop && d.drop.k !== d.k) {
    save();
    const old = D.board[d.drop.k];
    D.board[d.drop.k] = D.board[d.k];
    if (old) D.board[d.k] = old; else delete D.board[d.k];
    clearPick(); navigator.vibrate?.(12); render();
  }
});
addEventListener("pointercancel", e => {
  if (boardTap && e.pointerId === boardTap.id) boardTap = null;
  if (drag && e.pointerId === drag.pointerId) cancelDrag();
});

// Two-finger pinch-to-zoom on the board
$("view").addEventListener("touchstart", e => {
  if (e.touches.length === 2) {
    cancelDrag(); boardTap = null;
    const [a, b] = e.touches, v = $("view"), r = v.getBoundingClientRect();
    const mx = (a.clientX + b.clientX) / 2, my = (a.clientY + b.clientY) / 2;
    pinch = { d0: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), c0: cell, bx: (v.scrollLeft + mx - r.left) / cell, by: (v.scrollTop + my - r.top) / cell };
  }
}, { passive: true });
$("view").addEventListener("touchmove", e => {
  if (e.touches.length !== 2 || !pinch) return;
  e.preventDefault();
  const [a, b] = e.touches, v = $("view"), r = v.getBoundingClientRect();
  const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  const mx = (a.clientX + b.clientX) / 2, my = (a.clientY + b.clientY) / 2;
  cell = Math.max(24, Math.min(64, Math.round(pinch.c0 * (d / pinch.d0))));
  $("board").style.setProperty("--c", cell + "px");
  v.scrollLeft = pinch.bx * cell - (mx - r.left);
  v.scrollTop = pinch.by * cell - (my - r.top);
}, { passive: false });
const endPinch = e => { if (e.touches.length < 2) pinch = null; };
$("view").addEventListener("touchend", endPinch, { passive: true });
$("view").addEventListener("touchcancel", endPinch, { passive: true });

$("ctx").onclick = e => {
  const b = e.target.closest("button"); if (!b || !D) return;
  const a = b.dataset.ctx;
  if (a === "clear") { clearPick(); render(); }
  else if (a === "dir" && D.cur) { D.cur.d = D.cur.d === "a" ? "d" : "a"; render(); }
  else if (a === "lift" && D.selBoard && D.board[D.selBoard]) { save(); toTray(D.board[D.selBoard]); delete D.board[D.selBoard]; D.selBoard = null; render(); }
  else if (a === "word" && D.selBoard) liftWord(...at(D.selBoard));
  else if (a === "word-a" && D.selBoard) liftWord(...at(D.selBoard), "a");
  else if (a === "word-d" && D.selBoard) liftWord(...at(D.selBoard), "d");
};
$("undo").onclick = () => { const h = D.hist.pop(); if (h) { [D.board, D.tray, D.cur] = JSON.parse(h); D.sel = null; D.selBoard = null; D.bad = []; render(); } };
$("reset").onclick = () => { D.board = { ...S.board }; D.tray = [...S.rack]; D.hist = []; D.bad = []; clearPick(); render(); };
$("shuffle").onclick = () => {
  if (!D) return;
  const blue = D.tray.filter(t => !own(t)), mine = D.tray.filter(own);
  for (let i = mine.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [mine[i], mine[j]] = [mine[j], mine[i]]; }
  D.tray = [...blue, ...mine]; D.sel = null; render();
};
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
  else if (/^[a-z]$/i.test(e.key) && D.cur) { const i = D.tray.findIndex(t => t.l === e.key.toUpperCase()); if (i >= 0) placeAtCursor(i); }
  else if (e.key === "Backspace") $("undo").click();
  else if (e.key === "Escape") { clearPick(); render(); }
  else if (e.key === " " && D.cur && !e.target.closest("button")) { D.cur.d = D.cur.d === "a" ? "d" : "a"; render(); }
  else return;
  e.preventDefault();
});

/* ---------- drawing ---------- */
function render() {
  if (!D) return;
  const mine = myTurn(), n = played(), lift = lifted(), bad = new Set(D.bad);
  if (D.sel !== null && !D.tray[D.sel]) D.sel = null;
  if (D.selBoard && !D.board[D.selBoard]) D.selBoard = null;
  $("players").innerHTML = S.players.map((p, i) => `<div class="pl ${i === S.turn && !S.over ? "now" : ""} ${p.on ? "" : "off"}"><span class="n">${p.n}</span>${i === S.you ? "You" : esc(p.name)}${SHOW_POWERS ? `<i>${"★".repeat(p.tokens)}</i>` : ""}</div>`).join("");
  $("board").style.setProperty("--c", cell + "px");
  $("board").innerHTML = Object.entries(D.board).map(([k, t]) => {
    const [r, c] = at(k);
    return `<div class="t ${bad.has(k) ? "bad" : own(t) ? "mine" : S.last.includes(t.id) ? "last" : ""} ${D.selBoard === k ? "sel" : ""}" data-k="${k}" style="--x:${c};--y:${r}">${t.l}</div>`;
  }).join("") + (D.cur && S.you >= 0 && !S.over ? (([r, c]) => `<div id="cur" style="--x:${c};--y:${r}">${D.cur.d === "a" ? "→" : "↓"}</div>`)(at(D.cur.k)) : "");
  const cols = innerWidth < 520 ? (D.tray.length <= 14 ? 7 : innerWidth < 400 ? 8 : 9) : Math.min(12, Math.max(9, D.tray.length));
  $("tray").style.setProperty("--cols", cols);
  $("tray").className = cols >= 8 && innerWidth < 520 ? "dense" : "";
  $("tray").innerHTML = D.tray.map((t, i) => `<button type="button" class="t ${own(t) ? "" : "lift"} ${D.sel === i ? "sel" : ""}" data-i="${i}" aria-pressed="${D.sel === i}" aria-label="${t.l}${own(t) ? "" : ", from the table"}">${t.l}</button>`).join("");

  let msg = "", ctx = "";
  if (S.over) msg = "Game over";
  else if (S.you < 0) msg = "Watching. You can join the next game.";
  else if (D.sel !== null) {
    msg = `Tap a square to place ${D.tray[D.sel].l}`;
    ctx = `<button type="button" class="x" data-ctx="clear" aria-label="Cancel">✕</button>`;
  } else if (D.selBoard) {
    const [r, c] = at(D.selBoard), h = wordLen(r, c, "a") > 1, v = wordLen(r, c, "d") > 1;
    msg = `Tap square to move ${D.board[D.selBoard].l}`;
    ctx = `<button type="button" data-ctx="lift">Lift</button>`
      + (h && v ? `<button type="button" data-ctx="word-a">Word →</button><button type="button" data-ctx="word-d">Word ↓</button>` : (h || v ? `<button type="button" data-ctx="word">Lift word</button>` : ""))
      + `<button type="button" class="x" data-ctx="clear" aria-label="Cancel">✕</button>`;
  } else if (D.cur) {
    msg = `Tap tiles to spell ${D.cur.d === "a" ? "across" : "down"}`;
    ctx = `<button type="button" data-ctx="dir">${D.cur.d === "d" ? "↓ Down" : "→ Across"}</button><button type="button" class="x" data-ctx="clear" aria-label="Clear cursor">✕</button>`;
  } else if (lift) msg = `${lift} blue ${lift > 1 ? "tiles" : "tile"} left to place`;
  else if (mine) msg = (n ? `${n} played` : "Your turn · drag or tap a tile") + ` · ${S.bag} left`;
  else msg = `${S.players[S.turn].name}'s turn · plan your move`;
  $("status").textContent = msg;
  $("ctx").innerHTML = ctx;

  $("undo").disabled = $("reset").disabled = !dirty() || S.over;
  $("shuffle").disabled = D.tray.filter(own).length < 2 || S.over;
  $("powers").hidden = !SHOW_POWERS;
  $("powers").disabled = !mine; $("powers").textContent = "Powers" + (S.you >= 0 ? " " + S.players[S.you].tokens : "");
  $("done").disabled = !S.over && (!mine || (n > 0 && lift > 0));
  $("done").textContent = S.over ? "See results" : !mine ? "Wait for your turn" : n ? `Play ${n} ${n > 1 ? "tiles" : "tile"}` : S.rack.length >= S.cap || !S.bag ? "Pass" : "Draw 1 and pass";
  tick();
}
function tick() {
  if (!S?.board) return;
  const left = S.over ? 0 : Math.max(0, ends - Date.now()), secs = Math.ceil(left / 1000), mine = myTurn(), c = $("clock");
  c.firstChild.style.transform = `scaleX(${Math.min(1, left / (S.opts.secs * 1000))})`;
  c.lastChild.textContent = S.over ? "" : `${S.players[S.turn].name} · ${secs}s`;
  c.className = S.over ? "" : !mine ? "wait" : left < Math.min(10000, S.opts.secs * 300) ? "hot" : "";
  if (left <= 0 && mine && !sent) { sent = true; if ($("sheet").open) $("sheet").close(); played() ? send({ t: "play", moves: moves(), auto: true }) : send({ t: "pass", auto: dirty() }); }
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
  cell = Math.max(24, Math.min(64, cell + z * 8)); render(); v.scrollTo(cx * cell - v.clientWidth / 2, cy * cell - v.clientHeight / 2);
};
addEventListener("resize", () => { if (D) render(); });

/* ---------- sheets ---------- */
function sheet(html, keep) { $("sheetbody").innerHTML = html; keep ? $("sheet").dataset.keep = 1 : delete $("sheet").dataset.keep; if (!$("sheet").open) $("sheet").showModal(); }
$("sheet").onclick = e => { if (e.target === $("sheet") || e.target.closest("[data-close]")) $("sheet").close(); };
$("more").onclick = () => sheet(`<h2>How to play</h2><div class="rules">${RULES}</div><h2>So far</h2><ul class="log">${S.log.map(l => `<li>${esc(cleanLog(l))}</li>`).join("") || "<li>No turns yet</li>"}</ul><button class="go" data-close>Back to the table</button>`, true);
$("powers").onclick = () => {
  const p = S.players[S.you], no = !p.tokens || S.powerUsed;
  sheet(`<h2>Powers</h2><p>${S.powerUsed ? "You have used a power this turn." : p.tokens ? `You have ${p.tokens}. One per turn.` : "Play 4 or more tiles in one turn to earn one."}</p>
  <button class="pw" data-p="toss" ${no || !S.bag ? "disabled" : ""}>Toss<small>Put one tile back in the bag for a new one.</small></button>
  <button class="pw" data-p="time" ${no ? "disabled" : ""}>More time<small>Add 20 seconds to this turn.</small></button><button class="go" data-close>Close</button>`);
};
$("sheetbody").addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.again) { send({ t: "start" }); return; }
  const kind = b.dataset.p;
  if (kind === "time") { send({ t: "power", kind }); return $("sheet").close(); }
  if (kind === "toss") {
    if (dirty()) { $("sheet").close(); return toast("Reset your move before using this power"); }
    sheet(`<h2>Toss</h2><b>Put back</b><div class="pick" data-g="tile">${S.rack.map(t => `<button class="t" data-val="${t.id}" aria-pressed="false">${t.l}</button>`).join("")}</div><button class="go" data-use="toss">Toss it</button>`);
  } else if (b.dataset.val) { for (const x of b.parentNode.children) x.setAttribute("aria-pressed", x === b); }
  else if (b.dataset.use) {
    const x = $("sheetbody").querySelector("[data-g=tile] [aria-pressed=true]");
    if (!x) return toast("Make your pick first");
    send({ t: "power", kind: b.dataset.use, tile: +x.dataset.val });
  }
});
function results() {
  const o = S.over, w = o.winners.map(i => S.players[i].name).join(" and ");
  sheet(`<h2>${o.winners.includes(S.you) && o.winners.length === 1 ? "You win" : esc(w) + (o.winners.length > 1 ? " tie" : " wins")}</h2><p>${o.why === "cleared" ? "Cleared every tile." : "Everyone was stuck, so fewest tiles takes it."}</p>
  ${o.order.map(i => `<div class="rank"><b>${S.players[i].n}</b><span><strong>${esc(S.players[i].name)}</strong><br>${o.table[i].words} new ${o.table[i].words === 1 ? "word" : "words"}${o.table[i].best ? `, longest ${o.table[i].best}` : ""}${o.table[i].rack ? `<br>Left with ${o.table[i].rack}` : ""}</span></div>`).join("")}
  ${S.you >= 0 ? `<button class="go" data-again="1">Play again</button>` : ""}<button class="link" data-close>Look at the table</button>`, true);
}
