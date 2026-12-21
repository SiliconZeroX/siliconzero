import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { review } from "./review.mjs";

const fixture = name => JSON.parse(readFileSync(new URL("./fixtures/" + name, import.meta.url), "utf8"));
const brief = fixture("xor-brief.json");
const net = fixture("xor-netlist.json");

test("XOR uses four NANDs at depth three and meets both limits exactly", () => {
  const r = review(brief, net);
  assert.equal(r.verdict, "pass");
  assert.equal(r.simulation.actual, "0110");
  assert.equal(r.depth.used, 3);
  assert.equal(r.gates.used, 4);
  assert.equal(r.binding, false);
  assert.ok(!JSON.stringify(r).includes(brief.acceptanceContact));
});

test("Six inputs exercise all 64 combinations in the documented bit order", () => {
  const b = { ...brief, inputs: ["a", "b", "c", "d", "e", "f"], truthTable: "1".repeat(32) + "10".repeat(16) };
  const candidate = { ...net, gates: [[0, 5]], output: 6 };
  assert.equal(review(b, candidate).verdict, "pass");
  const r = review({ ...b, truthTable: b.truthTable.slice(0, 63) + "1" }, candidate);
  assert.equal(r.verdict, "reject");
  assert.deepEqual(r.simulation.mismatches, [{ inputs: "111111", expected: 1, observed: 0 }]);
});

test("A direct input has zero depth, tied input pins are a valid inverter", () => {
  const b = { ...brief, truthTable: "0101", maxDepth: 0, maxGates: 0 };
  assert.equal(review(b, { ...net, gates: [], output: 1 }).verdict, "pass");
  assert.equal(review({ ...brief, truthTable: "1100" }, { ...net, gates: [[0, 0]], output: 2 }).verdict, "pass");
});

test("Gate and depth ceilings are checked independently of equivalence", () => {
  for (const [key, check] of [["maxDepth", "depthLimit"], ["maxGates", "gateLimit"]]) {
    const r = review({ ...brief, [key]: brief[key] - 1 }, net);
    assert.equal(r.verdict, "reject");
    assert.equal(r.checks.equivalent, true);
    assert.equal(r.checks[check], false);
  }
});

test("Dangling, duplicate and masked gates fail even with a matching output", () => {
  const cases = [
    ["dangling", "0110", [...net.gates, [1, 5]], 5, 6],
    ["duplicate", "0110", [[0, 1], [1, 0], [0, 2], [1, 3], [4, 5]], 6, 3],
    ["bypassable", "1010", [[0, 1], [0, 2], [1, 3]], 4, 3],
  ];
  for (const [kind, truthTable, gates, output, wire] of cases) {
    const r = review({ ...brief, truthTable, maxGates: 6 }, { ...net, gates, output });
    assert.equal(r.verdict, "reject");
    assert.equal(r.checks.equivalent, true);
    assert.ok(r.padding[kind].includes(wire));
  }
});

test("Reject invalid references, cycles, excess gates and malformed files", () => {
  for (const gates of [[[0, 2]], [[0, 3], [0, 2]], [[-1, 0]], [[0.5, 1]], [[1]], Array(257).fill([0, 1])]) {
    assert.throws(() => review(brief, { ...net, gates, output: 2 }));
  }
  assert.throws(() => review(brief, { ...net, output: 6 }));
  for (const change of [
    { inputs: ["a"] }, { inputs: ["a", "a"] }, { inputs: Array(7).fill("a") },
    { truthTable: "001" }, { truthTable: "0012" }, { maxDepth: 3.5 }, { maxGates: -1 },
    { acceptanceContact: "" }, { quotedBudget: null }, { paymentUrl: "unused" },
  ]) assert.throws(() => review({ ...brief, ...change }, net));
});

test("The digest binds the brief and candidate without depending on JSON key order", () => {
  const r = review(brief, net);
  assert.equal(r.sha256.pair, "62f708fb86cfaf1cca4790323755ec48fa0ea1aae28d29e240487a253b767c2e");
  assert.deepEqual(review(brief, { output: 5, ...net }).sha256, r.sha256);
  const changed = review({ ...brief, acceptanceContact: "Review desk" }, net);
  assert.notEqual(changed.sha256.pair, r.sha256.pair);
  assert.equal(changed.sha256.candidate, r.sha256.candidate);
  const swapped = review(brief, { ...net, gates: [[1, 0], ...net.gates.slice(1)] });
  assert.equal(swapped.verdict, "pass");
  assert.notEqual(swapped.sha256.pair, r.sha256.pair);
});

test("CLI emits structured JSON and rejects missing arguments", () => {
  const run = (...args) => spawnSync(process.execPath, ["check.mjs", ...args],
    { cwd: new URL(".", import.meta.url), encoding: "utf8" });
  const success = run("--brief", "fixtures/xor-brief.json", "--candidate", "fixtures/xor-netlist.json");
  assert.equal(success.status, 0, success.stderr);
  assert.deepEqual(JSON.parse(success.stdout), review(brief, net));
  const missing = run("--brief", "fixtures/xor-brief.json");
  assert.equal(missing.status, 2);
  assert.equal(JSON.parse(missing.stderr).verdict, "invalid");
});
