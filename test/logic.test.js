import test from "node:test";
import assert from "node:assert/strict";
import * as L from "../src/logic.js";
const T = (id, l) => ({ id, l });
// Table: CAT across at row 5. Hand: S, O, G, Z
function setup() {
  const G = L.newGame(["Ann", "Ben"], {});
  G.turn = 0; G.board = { "5,5": T(900, "C"), "5,6": T(901, "A"), "5,7": T(902, "T") };
  G.players[0].rack = [T(910, "S"), T(911, "O"), T(912, "G"), T(913, "Z")];
  return G;
}
const table = [[900, 5, 5], [901, 5, 6], [902, 5, 7]], mv = a => a.map(([id, r, c]) => ({ id, r, c }));
const D = new Set(["cat", "cats", "so", "to", "act", "acts", "go", "dog"]);

test("deal: tiles scale with player count, right hands, opening word", () => {
  for (const [n, expected] of [[2, 64], [3, 84], [4, 104], [5, 124], [6, 144]]) {
    const names = Array.from({ length: n }, (_, i) => "P" + i);
    const G = L.newGame(names, { hand: 14 });
    const ids = [...G.bag, ...Object.values(G.board), ...G.players.flatMap(p => p.rack)].map(t => t.id);
    assert.equal(new Set(ids).size, expected); assert.equal(ids.length, expected);
    assert.ok(G.players.every(p => p.rack.length === 14));
    assert.equal(L.scan(G.board).words.length, 1);
  }
});
test("extend a word", () => { const G = setup(); assert.deepEqual(L.play(G, mv([...table, [910, 5, 8]]), D), {}); assert.equal(G.players[0].rack.length, 3); assert.equal(G.turn, 1); });
test("rearrange the table: CAT becomes ACTS", () => { const G = setup(); assert.deepEqual(L.play(G, mv([[901, 5, 5], [900, 5, 6], [902, 5, 7], [910, 5, 8]]), D), {}); });
test("rejects bad words, loose tiles, missing and forged tiles", () => {
  const G = setup(), bad = m => L.play(G, mv(m), D).error;
  assert.match(bad([...table, [913, 5, 8]]), /CATZ/);
  assert.match(bad([...table, [912, 9, 9], [911, 9, 10]]), /one pile/);
  assert.match(bad([[900, 5, 5], [901, 5, 6], [910, 5, 7]]), /blue tile/);
  assert.match(bad(table), /at least one/);
  assert.match(bad([...table, [G.players[1].rack[0].id, 5, 8]]), /does not match/);
  assert.match(bad([...table, [910, 5, 8], [910, 6, 8]]), /does not match/);
  assert.match(bad([...table, [910, 5, 7]]), /does not match/);
  assert.match(bad([...table, [910, 5, 99]]), /does not match/);
  assert.equal(G.players[0].rack.length, 4); assert.equal(G.turn, 0);
});
test("clearing your hand only wins once the bag is empty", () => {
  const G = setup(), bagBefore = G.bag.length;
  G.players[0].rack = [T(910, "S")];
  assert.deepEqual(L.play(G, mv([...table, [910, 5, 8]]), D), {});
  assert.equal(G.over, null);
  assert.equal(G.players[0].rack.length, 1);
  assert.equal(G.bag.length, bagBefore - 1);

  const G2 = setup();
  G2.bag = [];
  G2.players[0].rack = [T(910, "S")];
  assert.deepEqual(L.play(G2, mv([...table, [910, 5, 8]]), D), {});
  assert.deepEqual(G2.over.winners, [0]);
});
test("draws respect the hand limit", () => { const G = setup(); L.pass(G); assert.equal(G.players[0].rack.length, 5); L.pass(G, true); assert.equal(G.players[1].rack.length, 16); assert.equal(G.players[0].rack.length, 6);
  G.players[0].rack = Array.from({ length: 18 }, (_, i) => T(500 + i, "E")); L.pass(G, true); assert.equal(G.players[0].rack.length, 19); });
test("toss swaps with bag, steal is removed, one power per turn", () => {
  const G = setup(), bagSize = G.bag.length;
  assert.match(L.power(G, { kind: "steal", target: 1, tile: 913 }).error, /Unknown power/);
  assert.equal(L.power(G, { kind: "toss", tile: 913 }).error, undefined);
  assert.equal(G.players[0].rack.length, 4); assert.equal(G.bag.length, bagSize);
  assert.ok(G.bag.some(t => t.id === 913)); assert.equal(G.players[0].tokens, 0);
  assert.match(L.power(G, { kind: "time" }).error, /One power/);
});
test("an abandoned game ends", () => { const G = setup(); for (let i = 0; i < 6; i++) L.pass(G, true); assert.equal(G.over.why, "stuck"); });
