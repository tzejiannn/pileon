"use strict";
const $ = id => document.getElementById(id), SIZE = 41, SHOW_POWERS = false;
const esc = s => String(s).replace(/[&<>"']/g, c => "&#" + c.charCodeAt(0) + ";");
const cleanLog = s => SHOW_POWERS ? s : s.replace(/, and earned a power$/, "");
const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch {} } };
const pid = store.get("pid") || (() => { const p = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, "0")).join(""); store.set("pid", p); return p; })();

let ws, code = "", S = null, D = null, rackOrder = [], ends = 0, sent = false, retry = 0, wantOpen = false, cell = innerWidth < 520 ? 44 : 42, centred = false;
// S: last state from the server. D: local draft: {board, tray, hist, cur, sel, selBoard, multi, bad}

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

function orderRack(rack) {
  const byId = new Map(rack.map(t => [t.id, t]));
  const kept = rackOrder.filter(id => byId.has(id));
  const seen = new Set(kept);
  for (const t of rack) if (!seen.has(t.id)) kept.push(t.id);
  rackOrder = kept;
  return kept.map(id => byId.get(id));
}
function onState(m) {
  const old = S; S = m; ends = Date.now() + (m.left || 0);
  show(m.board ? "game" : "lobby");
  if (!m.board) { D = null; rackOrder = []; centred = false; delete $("sheet").dataset.results; $("sheet").close(); return lobby(); }
  const restarted = !old?.board || (!m.over && !!old?.over);
  if (restarted) {
    rackOrder = []; centred = false;
    if ($("sheet").open && $("sheet").dataset.results) { delete $("sheet").dataset.results; $("sheet").close(); }
  }
  const fresh = restarted || old.v !== m.v || !D;
  if (fresh) {
    cancelDrag();
    sent = false; if ($("sheet").open && !$("sheet").dataset.keep) $("sheet").close();
    D = { board: { ...m.board }, tray: orderRack(m.rack), hist: [], cur: null, sel: null, selBoard: new Set(), multi: false, bad: [] };
    const mine = myTurn(), was = old?.board && !old.over && old.turn === old.you;
    if (mine && !was) { toast("Your turn"); navigator.vibrate?.(80); }
    else if (old?.board && m.log[0] && m.log[0] !== old.log[0]) toast(cleanLog(m.log[0]));
  }
  if (m.over) {
    const oldR = old?.over?.rematch || [], newR = m.over.rematch || [];
    const added = newR.filter(i => !oldR.includes(i) && i !== m.you);
    if (added.length) {
      const online = m.players.filter(p => p.on).length;
      const who = added.map(i => m.players[i]?.name).filter(Boolean).join(", ");
      if (who) toast(`${who} wants to play again (${newR.length}/${online})`);
    }
  }
  render();
  if (!centred) { centred = true; centre(); }
  if (m.over && !old?.over) results();
  else if (m.over && $("sheet").open && $("sheet").dataset.results) results();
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
const RULES = `<ul><li>Play tiles from your hand onto the shared pile on your turn. Every row and column must read as a word, and it must all join up.</li><li>Drag tiles inside your rack at any time (even while waiting) to arrange letters and form words. While waiting, you can also tap two tiles in your rack to swap them.</li><li>On your turn, drag tiles straight onto the table, or tap a tile then tap a square. You can also tap an empty square first to spell across or down quickly.</li><li>You can take the table apart on your turn. Drag any tile to move or swap it, or drag it to your tray to lift it. Tap a tile to nudge it, select a whole Word or +Multi cluster, or lift it.</li><li>Pinch with two fingers to zoom, and drag empty space to pan around the table.</li><li>After the first round you draw 1 at the start of each turn. Nothing to play? Draw 1 more and pass. Run out of time on an unfinished board and you draw 2.</li><li>Your hand has a limit of 5 more than you started with.</li>${SHOW_POWERS ? "<li>Play 4 or more tiles in one turn to earn a power.</li>" : ""}<li>The tile bag must be empty to win: if you clear your hand while tiles remain in the bag, you draw 1 and keep playing. First to clear their hand after the bag hits 0 wins (or fewest tiles if everyone gets stuck).</li></ul>`;
document.querySelector(".rules").innerHTML = RULES;

/* ---------- drafting & touch ---------- */
const TOUCH_OFFSET_Y = 58;
const at = k => k.split(",").map(Number), own = t => S.rack.some(x => x.id === t.id);
const played = () => Object.values(D.board).filter(own).length, lifted = () => D.tray.filter(t => !own(t)).length;
const dirty = () => D.hist.length > 0;
const canEditBoard = () => !!(D && myTurn());
const canArrange = () => !!(D && S && S.you >= 0 && !S.over);
function syncRackOrder() { if (D) rackOrder = D.tray.filter(own).map(t => t.id); }
function save() { D.hist.push(JSON.stringify([D.board, D.tray, D.cur])); D.bad = []; }
function clearPick() { if (!D) return; D.sel = null; D.selBoard.clear(); D.multi = false; D.cur = null; }
function toTray(t) { own(t) ? D.tray.push(t) : D.tray.unshift(t); }
function guessDir([r, c], keep) {
  const has = (y, x) => !!D.board[y + "," + x], v = has(r - 1, c) || has(r + 1, c), h = has(r, c - 1) || has(r, c + 1);
  return v && !h ? "d" : h && !v ? "a" : keep;
}
function wordKeys(r, c, forcedDir) {
  const d = forcedDir || guessDir([r, c], D.cur?.d || "a"), [y, x] = d === "a" ? [0, 1] : [1, 0], keys = [];
  while (D.board[(r - y) + "," + (c - x)]) { r -= y; c -= x; }
  for (let k; D.board[k = r + "," + c]; r += y, c += x) keys.push(k);
  return { d, keys };
}
function wordLen(r, c, d) { return wordKeys(r, c, d).keys.length; }
function canShiftGroup(keys, dr, dc) {
  if (!keys.size || (!dr && !dc)) return false;
  for (const k of keys) {
    const [r, c] = at(k), nr = r + dr, nc = c + dc;
    if (nr < 0 || nc < 0 || nr >= SIZE || nc >= SIZE) return false;
    const nk = nr + "," + nc;
    if (D.board[nk] && !keys.has(nk)) return false;
  }
  return true;
}
function shiftGroup(keys, dr, dc, keepSel = true) {
  if (!canEditBoard() || !canShiftGroup(keys, dr, dc)) return false;
  save();
  const moved = [...keys].map(k => [at(k), D.board[k]]);
  for (const k of keys) delete D.board[k];
  const next = new Set();
  for (const [[r, c], t] of moved) { const nk = (r + dr) + "," + (c + dc); D.board[nk] = t; next.add(nk); }
  D.selBoard = keepSel ? next : new Set();
  if (!keepSel) D.multi = false;
  navigator.vibrate?.(10); render();
  const first = [...next][0]; if (first) reveal(first);
  return true;
}
function liftGroup(keys) {
  if (!canEditBoard() || !keys.size) return;
  save();
  const sorted = [...keys].sort((a, b) => { const [ar, ac] = at(a), [br, bc] = at(b); return ar - br || ac - bc; });
  const got = sorted.map(k => { const t = D.board[k]; delete D.board[k]; return t; });
  const blue = got.filter(t => !own(t)), mine = got.filter(own);
  D.tray.unshift(...blue); D.tray.push(...mine);
  clearPick(); navigator.vibrate?.(12); render();
}
function groupOrigin(keys) {
  return [...keys].map(at).sort((a, b) => a[0] - b[0] || a[1] - b[1])[0];
}
function step(k, d, by = 1) {
  let [r, c] = at(k);
  do { d === "a" ? c += by : r += by; } while (D.board[r + "," + c]);
  return r >= 0 && c >= 0 && r < SIZE && c < SIZE ? r + "," + c : null;
}
function placeAtCursor(i) {
  if (!canEditBoard() || !D.cur || !D.tray[i]) return;
  save();
  const [t] = D.tray.splice(i, 1); D.board[D.cur.k] = t;
  const n = step(D.cur.k, D.cur.d); D.cur = n && { k: n, d: D.cur.d };
  D.sel = null; D.selBoard.clear(); D.multi = false;
  render(); if (D.cur) reveal(D.cur.k);
}
function tapTray(i) {
  if (!canArrange() || i < 0 || i >= D.tray.length) return;
  if (!canEditBoard()) {
    if (D.sel === null) D.sel = i;
    else if (D.sel === i) D.sel = null;
    else { [D.tray[D.sel], D.tray[i]] = [D.tray[i], D.tray[D.sel]]; D.sel = null; syncRackOrder(); navigator.vibrate?.(10); }
    return render();
  }
  if (D.cur) return placeAtCursor(i);
  if (D.selBoard.size === 1) {
    const k = [...D.selBoard][0];
    save();
    const old = D.board[k], [t] = D.tray.splice(i, 1);
    D.board[k] = t; toTray(old); D.selBoard.clear(); D.multi = false;
    navigator.vibrate?.(10); return render();
  }
  D.selBoard.clear(); D.multi = false;
  D.sel = D.sel === i ? null : i;
  render();
}
function tapBoardTile(k) {
  if (!canEditBoard() || !D.board[k]) return;
  if (D.sel !== null) {
    save();
    const old = D.board[k], [t] = D.tray.splice(D.sel, 1);
    D.board[k] = t; toTray(old); D.sel = null;
    navigator.vibrate?.(10); return render();
  }
  if (D.multi) {
    D.selBoard.has(k) ? D.selBoard.delete(k) : D.selBoard.add(k);
    if (!D.selBoard.size) D.multi = false;
    navigator.vibrate?.(8); return render();
  }
  if (D.selBoard.size === 1 && D.selBoard.has(k)) {
    save(); toTray(D.board[k]); delete D.board[k]; D.selBoard.clear();
    navigator.vibrate?.(10); return render();
  }
  if (D.selBoard.size > 1 && D.selBoard.has(k)) {
    D.selBoard.delete(k);
    navigator.vibrate?.(8); return render();
  }
  D.cur = null; D.sel = null;
  D.selBoard = new Set([k]);
  render();
}
function tapEmptyCell(r, c) {
  if (!canEditBoard() || r < 0 || c < 0 || r >= SIZE || c >= SIZE) return;
  const k = r + "," + c;
  if (D.board[k]) return tapBoardTile(k);
  if (D.sel !== null) {
    save();
    const [t] = D.tray.splice(D.sel, 1); D.board[k] = t; D.sel = null;
    navigator.vibrate?.(10); return render();
  }
  if (D.selBoard.size) {
    const [r0, c0] = groupOrigin(D.selBoard);
    if (!shiftGroup(D.selBoard, r - r0, c - c0, false)) toast("Doesn't fit there");
    return;
  }
  if (D.cur?.k === k) D.cur = { k, d: D.cur.d === "a" ? "d" : "a" };
  else D.cur = { k, d: guessDir([r, c], D.cur?.d || "a") };
  render();
}
// Lift a whole word in reading order, ready to lay down elsewhere.
function liftWord(r, c, forcedDir) {
  if (!canEditBoard() || !D.board[r + "," + c]) return false;
  const { d, keys } = wordKeys(r, c, forcedDir);
  save(); clearPick(); D.cur = { k: keys[0], d };
  const got = keys.map(k => { const t = D.board[k]; delete D.board[k]; return t; });
  const blue = got.filter(t => !own(t)), mine = got.filter(own);
  D.tray.unshift(...blue); D.tray.push(...mine);
  render(); return true;
}

const spotAt = (x, y) => { const b = $("board").getBoundingClientRect(); return [Math.floor((y - b.top) / cell), Math.floor((x - b.left) / cell)]; };
const spot = e => spotAt(e.clientX, e.clientY);

/* ---------- drag & drop + hold + pinch ---------- */
let drag = null, boardTap = null, pinch = null, edgeRaf = 0;
function stopEdge() { if (edgeRaf) { cancelAnimationFrame(edgeRaf); edgeRaf = 0; } }
function clearDrops() { for (const el of $("board").querySelectorAll(".drop")) el.remove(); }
function showDrop(drop) {
  clearDrops();
  if (!drop) return;
  const b = $("board");
  if (drag?.keys?.size > 1) {
    const dr = drop.r - drag.anchor[0], dc = drop.c - drag.anchor[1];
    const ok = (dr === 0 && dc === 0) || canShiftGroup(drag.keys, dr, dc);
    for (const k of drag.keys) {
      const [r, c] = at(k), nr = r + dr, nc = c + dc;
      if (nr < 0 || nc < 0 || nr >= SIZE || nc >= SIZE) continue;
      const el = document.createElement("div");
      el.className = "drop" + (ok ? "" : " blocked");
      el.style.setProperty("--x", nc); el.style.setProperty("--y", nr);
      b.appendChild(el);
    }
    return;
  }
  const el = document.createElement("div");
  const occ = !!D.board[drop.k] && !(drag?.src === "board" && drag.k === drop.k);
  el.className = "drop" + (occ ? " swap" : "");
  el.style.setProperty("--x", drop.c); el.style.setProperty("--y", drop.r);
  b.appendChild(el);
}
function trayDropIndex(x, y, isOwnTile) {
  let best = -1, bestD = Infinity;
  for (const b of $("tray").querySelectorAll("button.t[data-i]")) {
    const i = +b.dataset.i;
    if (own(D.tray[i]) !== isOwnTile) continue;
    const r = b.getBoundingClientRect();
    const d = Math.hypot(x - (r.left + r.width / 2), y - (r.top + r.height / 2));
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}
function markTrayOver(idx) {
  for (const b of $("tray").querySelectorAll("button.t.over")) b.classList.remove("over");
  if (idx >= 0) $("tray").querySelector(`button.t[data-i="${idx}"]`)?.classList.add("over");
}
function updateDragTarget() {
  if (!drag?.started) return;
  const vr = $("view").getBoundingClientRect(), tr = $("tray").getBoundingClientRect(), fr = document.querySelector("footer").getBoundingClientRect();
  const reordering = drag.src === "tray" && (!canEditBoard() || drag.y >= tr.top - 10);
  const gx = drag.x, gy = reordering ? drag.y : drag.y - (drag.isTouch ? TOUCH_OFFSET_Y : 0);
  const g = $("ghost"); g.style.left = gx + "px"; g.style.top = gy + "px";
  if (reordering) {
    const idx = trayDropIndex(drag.x, drag.y, own(drag.tile));
    drag.reorderIdx = idx !== drag.idx ? idx : -1;
    drag.toTray = false; drag.drop = null;
    markTrayOver(drag.reorderIdx);
    document.querySelector("footer").classList.remove("drop-tray");
    showDrop(null);
    return;
  }
  drag.reorderIdx = -1;
  markTrayOver(-1);
  const overTray = drag.src === "board" && gy >= fr.top - 8;
  drag.toTray = overTray;
  document.querySelector("footer").classList.toggle("drop-tray", overTray);
  if (canEditBoard() && !overTray && gx >= vr.left && gx <= vr.right && gy >= vr.top && gy <= vr.bottom) {
    const [r, c] = spotAt(gx, gy);
    if (r >= 0 && c >= 0 && r < SIZE && c < SIZE) drag.drop = { r, c, k: r + "," + c };
    else drag.drop = null;
  } else drag.drop = null;
  showDrop(drag.drop);
}
function edgeScroll() {
  edgeRaf = 0;
  if (!drag?.started || drag.toTray || drag.reorderIdx >= 0 || !canEditBoard()) return;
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
  for (const el of $("board").querySelectorAll(".t.dragging")) el.classList.remove("dragging");
  markTrayOver(-1);
  $("ghost").hidden = true;
  $("ghost").innerHTML = "";
  document.querySelector("footer").classList.remove("drop-tray");
  clearDrops();
  drag = null;
}
function startDrag(src, e, el, extra) {
  if ((src === "board" ? !canEditBoard() : !canArrange()) || e.button > 0 || pinch) return;
  cancelDrag();
  drag = { src, el, pointerId: e.pointerId, isTouch: e.pointerType === "touch", x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, started: false, held: false, drop: null, reorderIdx: -1, toTray: false, ...extra };
  if (src === "board" && !(drag.keys?.size > 1)) {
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
  if (e.detail !== 0) return;
  const b = e.target.closest("button.t"); if (b) tapTray(+b.dataset.i);
});
$("board").addEventListener("pointerdown", e => {
  if (pinch || !canEditBoard()) return;
  const tEl = e.target.closest(".t[data-k]");
  if (tEl) {
    const k = tEl.dataset.k;
    if (D.board[k]) {
      const keys = D.selBoard.size > 1 && D.selBoard.has(k) ? new Set(D.selBoard) : null;
      startDrag("board", e, tEl, { k, tile: D.board[k], keys, anchor: at(k) });
    }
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
    const g = $("ghost");
    if (drag.keys?.size > 1) {
      for (const k of drag.keys) $("board").querySelector(`.t[data-k="${k}"]`)?.classList.add("dragging");
      g.className = "group";
      const [ar, ac] = drag.anchor;
      g.innerHTML = [...drag.keys].map(k => {
        const [r, c] = at(k), t = D.board[k];
        return `<div class="t ${own(t) ? "mine" : ""}" style="left:${(c - ac) * cell}px;top:${(r - ar) * cell}px;width:${cell - 3}px;height:${cell - 5}px;font-size:${Math.round(cell * 0.66)}px">${t.l}</div>`;
      }).join("");
    } else {
      drag.el?.classList.add("dragging");
      const isOwn = own(drag.tile);
      g.textContent = drag.tile.l;
      g.className = "t " + (isOwn ? "mine" : "lift");
    }
    g.hidden = false;
    navigator.vibrate?.(10);
  }
  updateDragTarget();
  if (!edgeRaf) edgeRaf = requestAnimationFrame(edgeScroll);
});
addEventListener("pointerup", e => {
  if (boardTap && e.pointerId === boardTap.id) {
    const [r, c] = spot(e); boardTap = null;
    if (!pinch && canEditBoard()) tapEmptyCell(r, c);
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
  if (d.src === "tray" && d.reorderIdx >= 0 && d.reorderIdx !== d.idx) {
    const [t] = D.tray.splice(d.idx, 1);
    D.tray.splice(d.reorderIdx, 0, t);
    D.sel = null; syncRackOrder(); navigator.vibrate?.(10); render();
  } else if (d.toTray && d.src === "board" && canEditBoard()) {
    if (d.keys?.size > 1) liftGroup(d.keys);
    else { save(); toTray(D.board[d.k]); delete D.board[d.k]; clearPick(); navigator.vibrate?.(12); render(); }
  } else if (d.drop && canEditBoard()) {
    if (d.keys?.size > 1) {
      const dr = d.drop.r - d.anchor[0], dc = d.drop.c - d.anchor[1];
      if ((dr || dc) && !shiftGroup(d.keys, dr, dc, false)) toast("Blocked by another tile");
    } else if (d.src === "tray") {
      save(); const [t] = D.tray.splice(d.idx, 1), old = D.board[d.drop.k];
      D.board[d.drop.k] = t; if (old) toTray(old); clearPick();
      navigator.vibrate?.(12); render();
    } else if (d.src === "board" && d.drop.k !== d.k) {
      save(); const old = D.board[d.drop.k];
      D.board[d.drop.k] = D.board[d.k];
      if (old) D.board[d.k] = old; else delete D.board[d.k]; clearPick();
      navigator.vibrate?.(12); render();
    }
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
  else if (a === "multi" && D.selBoard.size) { D.multi = !D.multi; render(); }
  else if (a === "lift" && D.selBoard.size) liftGroup(D.selBoard);
  else if ((a === "word" || a === "word-a" || a === "word-d") && D.selBoard.size === 1) {
    const [r, c] = at([...D.selBoard][0]);
    const dir = a === "word-a" ? "a" : a === "word-d" ? "d" : undefined;
    D.selBoard = new Set(wordKeys(r, c, dir).keys);
    navigator.vibrate?.(10); render();
  }
};
$("nudge").onclick = e => {
  const b = e.target.closest("button"); if (!b || !D?.selBoard.size) return;
  shiftGroup(D.selBoard, +b.dataset.dr, +b.dataset.dc, true);
};
$("undo").onclick = () => { const h = D.hist.pop(); if (h) { [D.board, D.tray, D.cur] = JSON.parse(h); D.sel = null; D.selBoard.clear(); D.multi = false; D.bad = []; render(); } };
$("reset").onclick = () => { D.board = { ...S.board }; D.tray = orderRack(S.rack); D.hist = []; D.bad = []; clearPick(); render(); };
$("shuffle").onclick = () => {
  if (!D) return;
  const blue = D.tray.filter(t => !own(t)), mine = D.tray.filter(own);
  for (let i = mine.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [mine[i], mine[j]] = [mine[j], mine[i]]; }
  D.tray = [...blue, ...mine]; D.sel = null; syncRackOrder(); render();
};
const moves = () => Object.entries(D.board).map(([k, t]) => { const [r, c] = at(k); return { id: t.id, r, c }; });
$("done").onclick = () => {
  if (S.over) return results();
  if (!myTurn() || sent) return;
  if (!played()) { if (dirty() && lifted()) return toast("Reset the table, or finish your move"); sent = true; return send({ t: "pass" }); }
  sent = true; send({ t: "play", moves: moves() }); setTimeout(() => sent = false, 1500);
};
addEventListener("keydown", e => {
  if ($("game").hidden || $("sheet").open || !canEditBoard() || e.ctrlKey || e.metaKey || e.altKey) return;
  const go = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[e.key];
  if (go && D.selBoard.size) shiftGroup(D.selBoard, go[0], go[1], true);
  else if (go && D.cur) { let [r, c] = at(D.cur.k); do { r += go[0]; c += go[1]; } while (D.board[r + "," + c]); if (r >= 0 && c >= 0 && r < SIZE && c < SIZE) { D.cur.k = r + "," + c; render(); reveal(D.cur.k); } }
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
  if (!mine) { D.cur = null; D.selBoard.clear(); D.multi = false; }
  if (D.sel !== null && !D.tray[D.sel]) D.sel = null;
  for (const k of [...D.selBoard]) if (!D.board[k]) D.selBoard.delete(k);
  if (!D.selBoard.size) D.multi = false;
  $("players").innerHTML = S.players.map((p, i) => `<div class="pl ${i === S.turn && !S.over ? "now" : ""} ${p.on ? "" : "off"}"><span class="n">${p.n}</span>${i === S.you ? "You" : esc(p.name)}${SHOW_POWERS ? `<i>${"★".repeat(p.tokens)}</i>` : ""}</div>`).join("");
  $("bag").innerHTML = `Bag <b>${S.bag}</b>`;
  $("bag").className = S.bag ? "" : "empty";
  $("board").style.setProperty("--c", cell + "px");
  $("board").classList.toggle("locked", !mine);
  $("board").innerHTML = Object.entries(D.board).map(([k, t]) => {
    const [r, c] = at(k);
    return `<div class="t ${bad.has(k) ? "bad" : own(t) ? "mine" : S.last.includes(t.id) ? "last" : ""} ${D.selBoard.has(k) ? "sel" : ""}" data-k="${k}" style="--x:${c};--y:${r}">${t.l}</div>`;
  }).join("") + (D.cur && mine ? (([r, c]) => `<div id="cur" style="--x:${c};--y:${r}">${D.cur.d === "a" ? "→" : "↓"}</div>`)(at(D.cur.k)) : "");

  const cols = innerWidth < 520 ? (D.tray.length <= 14 ? 7 : innerWidth < 400 ? 8 : 9) : Math.min(12, Math.max(9, D.tray.length));
  $("tray").style.setProperty("--cols", cols);
  $("tray").className = cols >= 8 && innerWidth < 520 ? "dense" : "";
  $("tray").innerHTML = D.tray.map((t, i) => `<button type="button" class="t ${own(t) ? "" : "lift"} ${D.sel === i ? "sel" : ""}" data-i="${i}" aria-pressed="${D.sel === i}" aria-label="${t.l}${own(t) ? "" : ", from the table"}">${t.l}</button>`).join("");

  let msg = "", ctx = "";
  if (S.over) {
    const r = S.over.rematch || [], on = S.players.filter(p => p.on).length;
    msg = r.length ? `Play again: ${r.length}/${on} ready` : "Game over";
  } else if (S.you < 0) msg = "Watching. You can join the next game.";
  else if (D.sel !== null) {
    msg = mine ? `Tap a square to place ${D.tray[D.sel].l}` : `Tap another tile to swap with ${D.tray[D.sel].l}`;
    ctx = `<button type="button" class="x" data-ctx="clear" aria-label="Cancel">✕</button>`;
  } else if (D.selBoard.size) {
    const cnt = D.selBoard.size;
    if (cnt === 1) {
      const k = [...D.selBoard][0], [r, c] = at(k), h = wordLen(r, c, "a") > 1, v = wordLen(r, c, "d") > 1;
      msg = D.multi ? "Tap tiles to add" : `Move ${D.board[k].l}`;
      ctx = (h && v ? `<button type="button" data-ctx="word-a">Word →</button><button type="button" data-ctx="word-d">Word ↓</button>` : (h || v ? `<button type="button" data-ctx="word">Word</button>` : ""))
        + `<button type="button" data-ctx="multi" aria-pressed="${D.multi}">+Multi</button>`
        + `<button type="button" data-ctx="lift">Lift</button>`
        + `<button type="button" class="x" data-ctx="clear" aria-label="Cancel">✕</button>`;
    } else {
      msg = D.multi ? `${cnt} selected · tap to toggle` : `${cnt} selected · drag or nudge`;
      ctx = `<button type="button" data-ctx="multi" aria-pressed="${D.multi}">+Multi</button>`
        + `<button type="button" data-ctx="lift">Lift ${cnt}</button>`
        + `<button type="button" class="x" data-ctx="clear" aria-label="Cancel">✕</button>`;
    }
  } else if (D.cur) {
    msg = `Tap tiles to spell ${D.cur.d === "a" ? "across" : "down"}`;
    ctx = `<button type="button" data-ctx="dir">${D.cur.d === "d" ? "↓ Down" : "→ Across"}</button><button type="button" class="x" data-ctx="clear" aria-label="Clear cursor">✕</button>`;
  } else if (lift) msg = `${lift} blue ${lift > 1 ? "tiles" : "tile"} left to place`;
  else if (mine) msg = n ? `${n} played` : (S.bag ? "Your turn · drag or tap a tile" : "Bag empty · clear your hand to win!");
  else msg = `${S.players[S.turn].name}'s turn · drag or tap rack to arrange`;
  $("status").textContent = msg;
  $("ctx").innerHTML = ctx;

  $("nudge").hidden = !(mine && D.selBoard.size);
  if (!$("nudge").hidden) {
    const dirs = [[0, -1, "←", "Move left"], [-1, 0, "↑", "Move up"], [1, 0, "↓", "Move down"], [0, 1, "→", "Move right"]];
    $("nudge").innerHTML = dirs.map(([dr, dc, sym, lbl]) => `<button type="button" data-dr="${dr}" data-dc="${dc}" aria-label="${lbl}" ${canShiftGroup(D.selBoard, dr, dc) ? "" : "disabled"}>${sym}</button>`).join("");
  }

  $("undo").disabled = $("reset").disabled = !dirty() || !mine;
  $("shuffle").disabled = D.tray.filter(own).length < 2 || S.over;
  $("powers").hidden = !SHOW_POWERS;
  $("powers").disabled = !mine; $("powers").textContent = "Powers" + (S.you >= 0 ? " " + S.players[S.you].tokens : "");
  $("done").disabled = !S.over && (!mine || (n > 0 && lift > 0));
  const r = S.over?.rematch || [], on = S.players.filter(p => p.on).length;
  $("done").textContent = S.over ? (r.length ? `See results (${r.length}/${on} ready)` : "See results") : !mine ? "Wait for your turn" : n ? `Play ${n} ${n > 1 ? "tiles" : "tile"}` : S.rack.length >= S.cap || !S.bag ? "Pass" : "Draw 1 and pass";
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
function sheet(html, keep, isResults) {
  $("sheetbody").innerHTML = html;
  keep ? $("sheet").dataset.keep = 1 : delete $("sheet").dataset.keep;
  isResults ? $("sheet").dataset.results = 1 : delete $("sheet").dataset.results;
  if (!$("sheet").open) $("sheet").showModal();
}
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
  if (b.dataset.again) { send({ t: "again" }); return; }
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
  const ready = o.rematch || [], online = S.players.filter(p => p.on).length, iReady = ready.includes(S.you);
  const waiting = S.players.filter((p, i) => p.on && !ready.includes(i)).map(p => p.name);
  const readyNames = ready.filter(i => i !== S.you).map(i => S.players[i]?.name).filter(Boolean);
  const btnText = iReady
    ? `Waiting for ${waiting.length ? waiting.join(", ") : "others"}… (${ready.length}/${online})`
    : ready.length ? `Play again (${ready.length}/${online} ready)` : "Play again";
  const note = !iReady && readyNames.length ? `<p class="rnote">${esc(readyNames.join(", "))} ${readyNames.length > 1 ? "want" : "wants"} to play again!</p>` : "";
  sheet(`<h2>${o.winners.includes(S.you) && o.winners.length === 1 ? "You win" : esc(w) + (o.winners.length > 1 ? " tie" : " wins")}</h2><p>${o.why === "cleared" ? "Cleared every tile after the bag emptied." : "Everyone was stuck, so fewest tiles takes it."}</p>
  ${o.order.map(i => `<div class="rank"><b>${S.players[i].n}</b><span><strong>${esc(S.players[i].name)}</strong>${ready.includes(i) ? `<span class="rdy">Ready</span>` : ""}<br>${o.table[i].words} new ${o.table[i].words === 1 ? "word" : "words"}${o.table[i].best ? `, longest ${o.table[i].best}` : ""}${o.table[i].rack ? `<br>Left with ${o.table[i].rack}` : ""}</span></div>`).join("")}
  ${note}${S.you >= 0 ? `<button class="go" data-again="1" ${iReady ? "disabled" : ""}>${esc(btnText)}</button>` : ""}<button class="link" data-close>Look at the table</button>`, true, true);
}
