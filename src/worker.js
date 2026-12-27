import { DurableObject } from "cloudflare:workers";
import words from "./words.txt";
import * as L from "./logic.js";

let dict;                                   // built once, on the first play
const getDict = () => (dict ||= new Set(words.split("\n")));
const GRACE = 1500, AWAY_MS = 20000, DAY = 864e5;

export default {
  async fetch(req, env) {
    const m = new URL(req.url).pathname.match(/^\/ws\/([A-Z]{4})$/);
    if (!m) return env.ASSETS.fetch(req);
    if (req.headers.get("Upgrade") !== "websocket") return new Response("Expected a websocket", { status: 426 });
    return env.ROOM.get(env.ROOM.idFromName(m[1])).fetch(req);
  },
};

/** One Room per game code. It holds the only full copy of the game: browsers never see other hands. */
export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.s = (await ctx.storage.get("s")) || { seats: [], opts: L.DEFAULTS, game: null, v: 0, deadline: 0, rematch: [] };
      if (!Array.isArray(this.s.rematch)) this.s.rematch = [];
    });
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  async fetch() {
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  pid(ws) { return ws.deserializeAttachment()?.pid; }
  online(pid, except) { return this.ctx.getWebSockets().some(w => w !== except && w.readyState === 1 && this.pid(w) === pid); }
  playing() { return this.s.game && !this.s.game.over; }

  async webSocketMessage(ws, raw) {
    let m; try { if (typeof raw !== "string" || raw.length > 2e4) return; m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== "object") return;
    const s = this.s, G = s.game;

    if (m.t === "join") {
      if (typeof m.pid !== "string" || !/^[\w-]{16,64}$/.test(m.pid)) return;
      ws.serializeAttachment({ pid: m.pid });
      const name = String(m.name || "").replace(/\s+/g, " ").trim().slice(0, 14) || "Player";
      const seat = s.seats.find(x => x.pid === m.pid);
      if (seat) { if (!this.playing()) seat.name = name; }
      else if (!this.playing() && s.seats.length < L.RULES.maxPlayers) {
        let n = name, i = 2; while (s.seats.some(x => x.name === n)) n = name.slice(0, 12) + " " + i++;
        s.seats.push({ pid: m.pid, name: n });
      }
      return this.commit();
    }

    const me = s.seats.findIndex(x => x.pid === this.pid(ws));
    if (me < 0) return;
    const fail = r => ws.send(JSON.stringify({ t: "err", msg: r.error, bad: r.bad }));

    if (!this.playing()) {
      if (m.t === "opts") {
        if (me !== 0) return fail({ error: "Only the host can change settings." });
        s.opts = L.cleanOpts(m.opts);
      } else if (m.t === "leave") { s.seats.splice(me, 1); s.game = null; s.rematch = []; ws.serializeAttachment({}); }
      else if (m.t === "again" && s.game?.over) {
        const myPid = this.pid(ws);
        const onlineSeats = s.seats.filter(x => this.online(x.pid));
        if (onlineSeats.length < L.RULES.minPlayers) { await this.commit(); return fail({ error: "You need at least two players." }); }
        s.rematch = s.rematch.filter(p => onlineSeats.some(x => x.pid === p));
        if (!s.rematch.includes(myPid)) s.rematch.push(myPid);
        if (onlineSeats.every(x => s.rematch.includes(x.pid))) {
          s.seats = onlineSeats;
          s.rematch = [];
          s.game = L.newGame(s.seats.map(x => x.name), s.opts);
          this.beginTurn();
        }
      } else if (m.t === "start" && !s.game?.over) {
        if (me !== 0) return fail({ error: "Only the host can start the game." });
        s.seats = s.seats.filter(x => this.online(x.pid));
        if (s.seats.length < L.RULES.minPlayers) { await this.commit(); return fail({ error: "You need at least two players." }); }
        s.rematch = [];
        s.game = L.newGame(s.seats.map(x => x.name), s.opts);
        this.beginTurn();
      } else return;
      return this.commit();
    }

    if (G.turn !== me) return;
    if (m.v !== s.v) return;                // a late message from an earlier turn
    if (m.t === "play") {
      const r = L.play(G, m.moves, getDict());
      if (r.error && !m.auto) return fail(r);
      if (r.error) L.pass(G, true);         // the clock ran out on an unfinished board
    } else if (m.t === "pass") L.pass(G, !!m.auto);
    else if (m.t === "power") {
      const r = L.power(G, m);
      if (r.error) return fail(r);
      if (r.extraMs) s.deadline += r.extraMs; else s.v++;
      return this.commit();
    } else return;
    this.beginTurn();
    return this.commit();
  }

  beginTurn() {
    const s = this.s; s.v++;
    if (s.game.over) return;
    const here = this.online(s.seats[s.game.turn].pid);
    s.deadline = Date.now() + (here ? s.opts.secs * 1000 : Math.min(AWAY_MS, s.opts.secs * 1000));
  }

  async commit(gone) {
    await this.ctx.storage.put("s", this.s);
    await this.ctx.storage.setAlarm(this.playing() ? this.s.deadline + GRACE : Date.now() + DAY);
    for (const ws of this.ctx.getWebSockets()) if (ws !== gone && this.pid(ws)) try { ws.send(JSON.stringify(this.view(this.pid(ws), gone))); } catch {}
  }

  view(pid, gone) {
    const { seats, opts, game: G, v, deadline, rematch = [] } = this.s, you = seats.findIndex(x => x.pid === pid);
    const out = { t: "state", v, you, host: seats.length ? 0 : -1, opts, players: seats.map((x, i) => ({ name: x.name, on: this.online(x.pid, gone), ...(G && { n: G.players[i].rack.length, tokens: G.players[i].tokens }) })) };
    if (G) Object.assign(out, {
      board: G.board, rack: G.players[you]?.rack || [], turn: G.turn, bag: G.bag.length, cap: L.cap(G), left: Math.max(0, deadline - Date.now()),
      powerUsed: G.powerUsed, log: G.log, last: G.last,
      over: G.over && {
        ...G.over,
        rematch: seats.map((x, i) => this.online(x.pid, gone) && rematch.includes(x.pid) ? i : -1).filter(i => i >= 0),
        table: G.players.map(p => ({ words: p.words, best: p.best, rack: p.rack.map(t => t.l).join("") })),
      },
    });
    return out;
  }

  async alarm() {
    if (this.playing()) {
      if (Date.now() < this.s.deadline) return this.commit();
      L.pass(this.s.game, true); this.beginTurn(); return this.commit();
    }
    if (this.ctx.getWebSockets().length) return this.ctx.storage.setAlarm(Date.now() + DAY);
    await this.ctx.storage.deleteAll();
    this.s = { seats: [], opts: L.DEFAULTS, game: null, v: 0, deadline: 0, rematch: [] };
  }

  async webSocketClose(ws) { try { ws.close(); } catch {} await this.commit(ws); }
  async webSocketError(ws) { await this.commit(ws); }
}
