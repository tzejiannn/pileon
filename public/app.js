"use strict";
const $ = id => document.getElementById(id), SIZE = 41, SHOW_POWERS = false;
const esc = s => String(s).replace(/[&<>"']/g, c => "&#" + c.charCodeAt(0) + ";");
const cleanLog = s => SHOW_POWERS ? s : s.replace(/, and earned a power$/, "");
const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch {} } };
const pid = store.get("pid") || (() => { const p = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, "0")).join(""); store.set("pid", p); return p; })();

let ws, code = "", S = null, D = null, rackRows = [], ends = 0, sent = false, retry = 0, wantOpen = false, cell = innerWidth < 520 ? 44 : 42, centred = false;
// S: last state from the server. D: local draft: {board, blue, rows, hist, cur, sel, selBoard, multi, bad}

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

function packRows(tiles) {
  const per = innerWidth < 520 ? 7 : 10, out = [];
  for (let i = 0; i < tiles.length; i += per) out.push(tiles.slice(i, i + per));
  return out;
}
function buildRows(rack) {
  const byId = new Map(rack.map(t => [t.id, t]));
  const rows = rackRows.map(r => r.map(id => byId.get(id)).filter(Boolean)).filter(r => r.length);
  const seen = new Set(rows.flat().map(t => t.id));
  const extra = rack.filter(t => !seen.has(t.id));
  if (!rows.length) {
    const packed = packRows(extra);
    rackRows = packed.map(r => r.map(t => t.id));
    return packed;
  }
  const per = innerWidth < 520 ? 7 : 10;
  for (const t of extra) {
    const last = rows[rows.length - 1];
    if (last.length < per) last.push(t); else rows.push([t]);
  }
  rackRows = rows.map(r => r.map(t => t.id));
  return rows;
}
function onState(m) {
  const old = S; S = m; ends = Date.now() + (m.left || 0);
  show(m.board ? "game" : "lobby");
  if (!m.board) { D = null; rackRows = []; centred = false; delete $("sheet").dataset.results; $("sheet").close(); return lobby(); }
  const restarted = !old?.board || (!m.over && !!old?.over);
  if (restarted) {
    rackRows = []; centred = false;
    if ($("sheet").open && $("sheet").dataset.results) { delete $("sheet").dataset.results; $("sheet").close(); }
  }
  const fresh = restarted || old.v !== m.v || !D;
  if (fresh) {
    cancelDrag();
    sent = false; if ($("sheet").open && !$("sheet").dataset.keep) $("sheet").close();
    D = { board: { ...m.board }, blue: [], rows: buildRows(m.rack), hist: [], cur: null, sel: null, selBoard: new Set(), bad: [] };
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
  const host = S.host ?? 0, isHost = S.you >= 0 && S.you === host, hostName = S.players[host]?.name || "the host";
  $("lcode").textContent = code;
  $("seats").innerHTML = S.players.map((p, i) => {
    const tags = [i === host && `<span class="rdy">Host</span>`, i === S.you && "<small>you</small>", !p.on && "<small>away</small>"].filter(Boolean).join(" ");
    return `<li><span class="t ${i === S.you ? "mine" : ""}">${esc(p.name[0].toUpperCase())}</span>${esc(p.name)} ${tags}</li>`;
  }).join("");
  if (isHost) {
    $("opts").innerHTML = OPT.map(([k, t, c]) => `<div class="opt"><b>${t}</b><div class="row">${c.map(([v, n]) => `<button data-k="${k}" data-v="${v}" aria-pressed="${S.opts[k] === v}">${n}</button>`).join("")}</div></div>`).join("");
  } else {
    $("opts").innerHTML = `<div class="optview">${OPT.map(([k, t, c]) => {
      const label = c.find(([v]) => v === S.opts[k])?.[1] ?? S.opts[k];
      return `<div><small>${t}</small><b>${esc(label)}</b></div>`;
    }).join("")}</div>`;
  }
  const online = S.players.filter(p => p.on).length;
  $("start").hidden = !isHost;
  $("start").disabled = !isHost || online < 2;
  $("lnote").textContent = S.you < 0 ? "This table is full."
    : !isHost ? `Waiting for ${hostName} to start the game…`
    : online < 2 ? "Waiting for at least one more player." : "";
}
$("opts").onclick = e => {
  if (S?.you !== (S?.host ?? 0)) return;
  const b = e.target.closest("button"); if (b) send({ t: "opts", opts: { ...S.opts, [b.dataset.k]: +b.dataset.v } });
};
$("start").onclick = () => { if (S?.you === (S?.host ?? 0)) send({ t: "start" }); };
$("leave").onclick = () => { send({ t: "leave" }); wantOpen = false; ws.close(); S = null; history.replaceState(null, "", location.pathname); location.reload(); };
$("share").onclick = async () => {
  const url = location.origin + location.pathname + "#" + code;
  try { if (navigator.share) await navigator.share({ title: "Pile On", text: "Join my table: " + code, url }); else { await navigator.clipboard.writeText(url); toast("Link copied"); } }
  catch (e) { if (e.name !== "AbortError") toast("Share this code: " + code); }
};
const RULES = `<ul><li>Play tiles from your hand onto the shared pile on your turn. Every row and column must read as a word, and it must all join up.</li><li>Organize your rack into your own word rows at any time (even while waiting): drag tiles within or between rows, or drop onto "+ New row" to start a new word. While waiting, you can also tap tiles to swap or move them to another row.</li><li>On your turn, drag tiles straight onto the table, or tap a tile then tap a square. Tap an empty square first to spell quickly (or tap Place on a rack row to drop that whole word).</li><li>To move multiple letters on the table together: press, hold briefly, and drag across the letters to highlight them — then drag the highlighted group to any open space on the board (or nudge with ← ↑ ↓ →).</li><li>Pinch with two fingers to zoom, and drag empty space to pan around the table.</li><li>After the first round you draw 1 at the start of each turn. Nothing to play? Draw 1 more and pass. Run out of time on an unfinished board and you draw 2.</li><li>Your hand has a limit of 5 more than you started with.</li>${SHOW_POWERS ? "<li>Play 4 or more tiles in one turn to earn a power.</li>" : ""}<li>The tile bag must be empty to win: if you clear your hand while tiles remain in the bag, you draw 1 and keep playing. First to clear their hand after the bag hits 0 wins (or fewest tiles if everyone gets stuck).</li></ul>`;
document.querySelector(".rules").innerHTML = RULES;

/* ---------- drafting & touch ---------- */
const TOUCH_OFFSET_Y = 58;
const at = k => k.split(",").map(Number), own = t => S.rack.some(x => x.id === t.id);
const played = () => Object.values(D.board).filter(own).length, lifted = () => D.blue.length;
const dirty = () => D.hist.length > 0;
const canEditBoard = () => !!(D && myTurn());
const canArrange = () => !!(D && S && S.you >= 0 && !S.over);
function cleanRows() { D.rows = D.rows.filter(r => r.length); }
function syncRackRows() { if (D) { cleanRows(); rackRows = D.rows.map(r => r.map(t => t.id)); } }
function save() { D.hist.push(JSON.stringify([D.board, D.blue, D.rows, D.cur])); D.bad = []; }
function clearPick() { if (!D) return; D.sel = null; D.selBoard.clear(); D.cur = null; }
function toTray(t) {
  if (!own(t)) { D.blue.unshift(t); return; }
  if (!D.rows.length) D.rows.push([t]);
  else D.rows[D.rows.length - 1].push(t);
}
function getTrayTile(sel) {
  if (!sel) return null;
  return sel.blue !== undefined ? D.blue[sel.blue] : D.rows[sel.ri]?.[sel.ti] || null;
}
function takeTrayTile(sel) {
  if (!sel) return null;
  if (sel.blue !== undefined) return D.blue.splice(sel.blue, 1)[0];
  const t = D.rows[sel.ri].splice(sel.ti, 1)[0];
  cleanRows(); return t;
}
const sameSel = (a, b) => !!(a && b && (a.blue !== undefined ? a.blue === b.blue : a.ri === b.ri && a.ti === b.ti));
function guessDir([r, c], keep) {
  const has = (y, x) => !!D.board[y + "," + x], v = has(r - 1, c) || has(r + 1, c), h = has(r, c - 1) || has(r, c + 1);
  return v && !h ? "d" : h && !v ? "a" : keep;
}
function wordKeys(r, c, forcedDir) {
  const run = d => {
    const [y, x] = d === "a" ? [0, 1] : [1, 0], keys = [];
    let a = r, b = c;
    while (D.board[(a - y) + "," + (b - x)]) { a -= y; b -= x; }
    for (let k; D.board[k = a + "," + b]; a += y, b += x) keys.push(k);
    return keys;
  };
  if (forcedDir) return { d: forcedDir, keys: run(forcedDir) };
  const h = run("a"), v = run("d");
  return v.length > h.length ? { d: "d", keys: v } : { d: "a", keys: h };
}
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
  D.blue.unshift(...blue);
  if (mine.length) D.rows.push(mine);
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
function placeAtCursor(sel) {
  if (!canEditBoard() || !D.cur || !getTrayTile(sel)) return;
  save();
  const t = takeTrayTile(sel); D.board[D.cur.k] = t;
  const n = step(D.cur.k, D.cur.d); D.cur = n && { k: n, d: D.cur.d };
  D.sel = null; D.selBoard.clear();
  render(); if (D.cur) reveal(D.cur.k);
}
function placeRowAtCursor(ri) {
  if (!canEditBoard() || !D.cur || !D.rows[ri]?.length) return;
  save();
  const row = D.rows[ri];
  while (row.length && D.cur) {
    D.board[D.cur.k] = row.shift();
    const n = step(D.cur.k, D.cur.d);
    D.cur = n && { k: n, d: D.cur.d };
  }
  cleanRows(); D.sel = null; D.selBoard.clear();
  navigator.vibrate?.(15); render(); if (D.cur) reveal(D.cur.k);
}
function tapTray(sel) {
  if (!canArrange() || !getTrayTile(sel)) return;
  if (!canEditBoard()) {
    if (sel.blue !== undefined) return;
    if (!D.sel) D.sel = sel;
    else if (sameSel(D.sel, sel)) D.sel = null;
    else {
      const a = D.sel;
      [D.rows[a.ri][a.ti], D.rows[sel.ri][sel.ti]] = [D.rows[sel.ri][sel.ti], D.rows[a.ri][a.ti]];
      D.sel = null; syncRackRows(); navigator.vibrate?.(10);
    }
    return render();
  }
  if (D.cur) return placeAtCursor(sel);
  if (D.selBoard.size === 1) {
    const k = [...D.selBoard][0];
    save();
    const old = D.board[k], t = takeTrayTile(sel);
    D.board[k] = t; toTray(old); D.selBoard.clear();
    navigator.vibrate?.(10); return render();
  }
  D.selBoard.clear();
  D.sel = sameSel(D.sel, sel) ? null : sel;
  render();
}
function tapBoardTile(k) {
  if (!canEditBoard() || !D.board[k]) return;
  if (D.sel) {
    save();
    const old = D.board[k], t = takeTrayTile(D.sel);
    D.board[k] = t; toTray(old); D.sel = null;
    navigator.vibrate?.(10); return render();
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
  if (D.sel) {
    save();
    D.board[k] = takeTrayTile(D.sel); D.sel = null;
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
function clearRowMarks() {
  for (const el of $("tray").querySelectorAll(".over,.ins-l,.ins-r")) el.classList.remove("over", "ins-l", "ins-r");
  $("newrow").classList.remove("over");
}
function findRowDrop(x, y) {
  const rows = [...$("tray").querySelectorAll(".trow[data-ri]")];
  if (!rows.length) return null;
  let bestRow = rows[0], bestDy = Infinity;
  for (const row of rows) {
    const r = row.getBoundingClientRect(), cy = r.top + r.height / 2, dy = Math.abs(y - cy);
    if (dy < bestDy) { bestDy = dy; bestRow = row; }
  }
  const ri = +bestRow.dataset.ri;
  const btns = [...bestRow.querySelectorAll("button.t[data-ti]")];
  let ti = btns.length;
  for (let i = 0; i < btns.length; i++) {
    const r = btns[i].getBoundingClientRect();
    if (x < r.left + r.width / 2) { ti = i; break; }
  }
  return { ri, ti, rowEl: bestRow, btns };
}
function showRowMark(target) {
  clearRowMarks();
  if (!target) return;
  target.rowEl.classList.add("over");
  if (target.ti < target.btns.length) target.btns[target.ti].classList.add("ins-l");
  else if (target.btns.length) target.btns[target.btns.length - 1].classList.add("ins-r");
}
function updateNewRowVis() {
  const draggingOwn = drag?.started && drag.src === "tray" && drag.sel?.blue === undefined;
  const selectedOwn = D?.sel && D.sel.blue === undefined && (D.rows[D.sel.ri]?.length || 0) > 1;
  $("newrow").hidden = !(canArrange() && (draggingOwn || selectedOwn));
}
function updateDragTarget() {
  if (!drag?.started) return;
  const vr = $("view").getBoundingClientRect(), tr = $("tray").getBoundingClientRect(), fr = document.querySelector("footer").getBoundingClientRect();
  const isOwnTray = drag.src === "tray" && drag.sel?.blue === undefined;
  const nr = $("newrow").getBoundingClientRect();
  const inTrayZone = isOwnTray && (!canEditBoard() || drag.y >= tr.top - 10);
  const gx = drag.x, gy = inTrayZone ? drag.y : drag.y - (drag.isTouch ? TOUCH_OFFSET_Y : 0);
  const g = $("ghost"); g.style.left = gx + "px"; g.style.top = gy + "px";
  if (inTrayZone) {
    drag.toTray = false; drag.drop = null; showDrop(null);
    document.querySelector("footer").classList.remove("drop-tray");
    if (!$("newrow").hidden && drag.y >= nr.top - 6 && drag.y <= nr.bottom + 14) {
      drag.toNewRow = true; drag.rowDrop = null;
      clearRowMarks(); $("newrow").classList.add("over");
    } else {
      drag.toNewRow = false;
      const t = findRowDrop(drag.x, drag.y);
      drag.rowDrop = t ? { ri: t.ri, ti: t.ti } : null;
      showRowMark(t);
    }
    return;
  }
  drag.toNewRow = false; drag.rowDrop = null; clearRowMarks();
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
  if (!drag?.started || drag.toTray || drag.rowDrop || drag.toNewRow || !canEditBoard()) return;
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
  clearRowMarks();
  $("ghost").hidden = true;
  $("ghost").innerHTML = "";
  document.querySelector("footer").classList.remove("drop-tray");
  clearDrops();
  drag = null;
  updateNewRowVis();
}
function startDrag(src, e, el, extra) {
  if ((src === "board" ? !canEditBoard() : !canArrange()) || e.button > 0 || pinch) return;
  cancelDrag();
  drag = { src, el, pointerId: e.pointerId, isTouch: e.pointerType === "touch", x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, started: false, selecting: false, drop: null, rowDrop: null, toNewRow: false, toTray: false, ...extra };
  if (src === "board" && !(drag.keys?.size > 1)) {
    drag.holdVis = setTimeout(() => { if (drag && !drag.started && !drag.selecting) drag.el?.classList.add("holding"); }, 90);
    drag.hold = setTimeout(() => {
      if (!drag || drag.started) return;
      drag.selecting = true;
      drag.el?.classList.remove("holding");
      D.cur = null; D.sel = null;
      const [r, c] = at(drag.k), { keys } = wordKeys(r, c);
      D.selBoard = new Set(keys);
      for (const t of $("board").querySelectorAll(".t.sel")) t.classList.remove("sel");
      for (const k of D.selBoard) $("board").querySelector(`.t[data-k="${k}"]`)?.classList.add("sel");
      $("status").textContent = `${D.selBoard.size} highlighted · drag to add or release to move`;
      navigator.vibrate?.(22);
    }, 240);
  }
}
function selFromBtn(b) {
  if (b.dataset.bi !== undefined) return { blue: +b.dataset.bi };
  if (b.dataset.ri !== undefined && b.dataset.ti !== undefined) return { ri: +b.dataset.ri, ti: +b.dataset.ti };
  return null;
}
$("tray").addEventListener("pointerdown", e => {
  const b = e.target.closest("button.t"); if (!b) return;
  const sel = selFromBtn(b), tile = getTrayTile(sel);
  if (tile) startDrag("tray", e, b, { sel, tile });
});
$("tray").addEventListener("click", e => {
  const pl = e.target.closest("button[data-place-row]");
  if (pl) return placeRowAtCursor(+pl.dataset.placeRow);
  const b = e.target.closest("button.t");
  if (b) { if (e.detail === 0) tapTray(selFromBtn(b)); return; }
  const row = e.target.closest(".trow[data-ri]");
  if (row && D?.sel && D.sel.blue === undefined) {
    const ri = +row.dataset.ri, t = D.rows[D.sel.ri].splice(D.sel.ti, 1)[0];
    D.rows[ri].push(t); D.sel = null; syncRackRows(); navigator.vibrate?.(8); render();
  }
});
$("newrow").onclick = () => {
  if (!D?.sel || D.sel.blue !== undefined) return;
  const t = D.rows[D.sel.ri].splice(D.sel.ti, 1)[0];
  D.rows.push([t]); D.sel = null; syncRackRows(); navigator.vibrate?.(10); render();
};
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
  if (drag.selecting) {
    const [r, c] = spotAt(drag.x, drag.y), k = r + "," + c;
    if (D.board[k] && !D.selBoard.has(k)) {
      D.selBoard.add(k);
      $("board").querySelector(`.t[data-k="${k}"]`)?.classList.add("sel");
      $("status").textContent = `Drag across tiles to highlight (${D.selBoard.size})`;
      navigator.vibrate?.(8);
    }
    return;
  }
  if (!drag.started) {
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
    updateNewRowVis();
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
  if (d.selecting) { render(); return; }
  if (!d.started) {
    if (d.src === "tray") tapTray(d.sel);
    else if (d.src === "board") tapBoardTile(d.k);
    return;
  }
  if (d.src === "tray" && d.sel?.blue === undefined && d.toNewRow) {
    const t = D.rows[d.sel.ri].splice(d.sel.ti, 1)[0];
    D.rows.push([t]); D.sel = null; syncRackRows(); navigator.vibrate?.(10); render();
  } else if (d.src === "tray" && d.sel?.blue === undefined && d.rowDrop) {
    let { ri, ti } = d.rowDrop;
    const t = D.rows[d.sel.ri].splice(d.sel.ti, 1)[0];
    if (ri === d.sel.ri && ti > d.sel.ti) ti--;
    D.rows[ri].splice(ti, 0, t);
    D.sel = null; syncRackRows(); navigator.vibrate?.(10); render();
  } else if (d.toTray && d.src === "board" && canEditBoard()) {
    if (d.keys?.size > 1) liftGroup(d.keys);
    else { save(); toTray(D.board[d.k]); delete D.board[d.k]; clearPick(); navigator.vibrate?.(12); render(); }
  } else if (d.drop && canEditBoard()) {
    if (d.keys?.size > 1) {
      const dr = d.drop.r - d.anchor[0], dc = d.drop.c - d.anchor[1];
      if ((dr || dc) && !shiftGroup(d.keys, dr, dc, false)) toast("Blocked by another tile");
    } else if (d.src === "tray") {
      save(); const t = takeTrayTile(d.sel), old = D.board[d.drop.k];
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
  else if (a === "lift" && D.selBoard.size) liftGroup(D.selBoard);
};
$("nudge").onclick = e => {
  const b = e.target.closest("button"); if (!b || !D?.selBoard.size) return;
  shiftGroup(D.selBoard, +b.dataset.dr, +b.dataset.dc, true);
};
$("undo").onclick = () => { const h = D.hist.pop(); if (h) { [D.board, D.blue, D.rows, D.cur] = JSON.parse(h); D.sel = null; D.selBoard.clear(); D.bad = []; render(); } };
$("reset").onclick = () => { D.board = { ...S.board }; D.blue = []; D.rows = buildRows(S.rack); D.hist = []; D.bad = []; clearPick(); render(); };
$("shuffle").onclick = () => {
  if (!D) return;
  const mine = D.rows.flat();
  for (let i = mine.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [mine[i], mine[j]] = [mine[j], mine[i]]; }
  D.rows = packRows(mine); D.sel = null; syncRackRows(); render();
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
  else if (/^[a-z]$/i.test(e.key) && D.cur) {
    const L = e.key.toUpperCase();
    const bi = D.blue.findIndex(t => t.l === L);
    if (bi >= 0) placeAtCursor({ blue: bi });
    else {
      for (let ri = 0; ri < D.rows.length; ri++) {
        const ti = D.rows[ri].findIndex(t => t.l === L);
        if (ti >= 0) { placeAtCursor({ ri, ti }); break; }
      }
    }
  }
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
  if (!mine) { D.cur = null; D.selBoard.clear(); }
  if (D.sel && !getTrayTile(D.sel)) D.sel = null;
  for (const k of [...D.selBoard]) if (!D.board[k]) D.selBoard.delete(k);
  $("players").innerHTML = S.players.map((p, i) => `<div class="pl ${i === S.turn && !S.over ? "now" : ""} ${p.on ? "" : "off"}"><span class="n">${p.n}</span>${i === S.you ? "You" : esc(p.name)}${SHOW_POWERS ? `<i>${"★".repeat(p.tokens)}</i>` : ""}</div>`).join("");
  $("bag").innerHTML = `Bag <b>${S.bag}</b>`;
  $("bag").className = S.bag ? "" : "empty";
  $("board").style.setProperty("--c", cell + "px");
  $("board").classList.toggle("locked", !mine);
  $("board").innerHTML = Object.entries(D.board).map(([k, t]) => {
    const [r, c] = at(k);
    return `<div class="t ${bad.has(k) ? "bad" : own(t) ? "mine" : S.last.includes(t.id) ? "last" : ""} ${D.selBoard.has(k) ? "sel" : ""}" data-k="${k}" style="--x:${c};--y:${r}">${t.l}</div>`;
  }).join("") + (D.cur && mine ? (([r, c]) => `<div id="cur" style="--x:${c};--y:${r}">${D.cur.d === "a" ? "→" : "↓"}</div>`)(at(D.cur.k)) : "");

  const blueHtml = D.blue.length
    ? `<div class="trow bluerow ${D.blue.length >= 8 ? "long" : ""}">${D.blue.map((t, bi) => {
      const sel = D.sel?.blue === bi;
      return `<button type="button" class="t lift ${sel ? "sel" : ""}" data-bi="${bi}" aria-pressed="${sel}" aria-label="${t.l}, from the table">${t.l}</button>`;
    }).join("")}</div>`
    : "";
  const rowsHtml = D.rows.map((row, ri) => {
    const placeBtn = mine && D.cur && row.length >= 2 ? `<button type="button" class="rplace" data-place-row="${ri}">Place</button>` : "";
    return `<div class="trow ${row.length >= 8 ? "long" : ""}" data-ri="${ri}">${row.map((t, ti) => {
      const sel = D.sel?.ri === ri && D.sel?.ti === ti;
      return `<button type="button" class="t ${sel ? "sel" : ""}" data-ri="${ri}" data-ti="${ti}" aria-pressed="${sel}" aria-label="${t.l}">${t.l}</button>`;
    }).join("")}${placeBtn}</div>`;
  }).join("");
  $("tray").innerHTML = blueHtml + rowsHtml;
  updateNewRowVis();

  let msg = "", ctx = "";
  if (S.over) {
    const r = S.over.rematch || [], on = S.players.filter(p => p.on).length;
    msg = r.length ? `Play again: ${r.length}/${on} ready` : "Game over";
  } else if (S.you < 0) msg = "Watching. You can join the next game.";
  else if (D.sel) {
    const tl = getTrayTile(D.sel).l;
    msg = mine ? `Tap a square to place ${tl}` : `Swap ${tl}, tap a row, or + New row`;
    ctx = `<button type="button" class="x" data-ctx="clear" aria-label="Cancel">✕</button>`;
  } else if (D.selBoard.size) {
    const cnt = D.selBoard.size;
    msg = cnt === 1 ? `Move ${D.board[[...D.selBoard][0]].l} · drag or nudge` : `${cnt} highlighted · drag to move`;
    ctx = `<button type="button" data-ctx="lift">${cnt > 1 ? `Lift ${cnt}` : "Lift"}</button>`
      + `<button type="button" class="x" data-ctx="clear" aria-label="Cancel">✕</button>`;
  } else if (D.cur) {
    msg = `Tap tiles to spell ${D.cur.d === "a" ? "across" : "down"}`;
    ctx = `<button type="button" data-ctx="dir">${D.cur.d === "d" ? "↓ Down" : "→ Across"}</button><button type="button" class="x" data-ctx="clear" aria-label="Clear cursor">✕</button>`;
  } else if (lift) msg = `${lift} blue ${lift > 1 ? "tiles" : "tile"} left to place`;
  else if (mine) msg = n ? `${n} played` : (S.bag ? "Your turn · drag or tap a tile" : "Bag empty · clear your hand to win!");
  else msg = `${S.players[S.turn].name}'s turn · organize words below`;
  $("status").textContent = msg;
  $("ctx").innerHTML = ctx;

  $("nudge").hidden = !(mine && D.selBoard.size);
  if (!$("nudge").hidden) {
    const dirs = [[0, -1, "←", "Move left"], [-1, 0, "↑", "Move up"], [1, 0, "↓", "Move down"], [0, 1, "→", "Move right"]];
    $("nudge").innerHTML = dirs.map(([dr, dc, sym, lbl]) => `<button type="button" data-dr="${dr}" data-dc="${dc}" aria-label="${lbl}" ${canShiftGroup(D.selBoard, dr, dc) ? "" : "disabled"}>${sym}</button>`).join("");
  }

  $("undo").disabled = $("reset").disabled = !dirty() || !mine;
  $("shuffle").disabled = D.rows.flat().length < 2 || S.over;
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
