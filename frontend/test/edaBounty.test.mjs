import assert from "node:assert/strict";
import test from "node:test";
import { hexToBytes, toHex } from "viem";
import {
  buildReferenceNetlist, edaDemoReducer, initialEdaDemoState, parseEdaAmount, verifyEdaNetlist,
} from "../src/lib/edaBounty.ts";

const salt = `0x${"12".repeat(32)}`;
const mainForm = {
  track: "PoD-AES-SBox", asset: "OKB", amount: parseEdaAmount("2"),
  maxGates: 416, maxDepth: 81, maxArea: 1664,
};

test("both reference netlists pass exhaustive truth tables, and a corrupted output fails", () => {
  assert.deepEqual(verifyEdaNetlist("PoD-Mul4x6", buildReferenceNetlist("PoD-Mul4x6")), { gates: 214, depth: 93, area: 856 });
  assert.deepEqual(verifyEdaNetlist("PoD-AES-SBox", buildReferenceNetlist("PoD-AES-SBox")), { gates: 416, depth: 81, area: 1664 });
  const changed = hexToBytes(buildReferenceNetlist("PoD-AES-SBox"));
  changed.fill(0, changed.length - 6);
  assert.equal(verifyEdaNetlist("PoD-AES-SBox", toHex(changed)), null);
});

test("a bounty only settles after a later-block reveal and pays exactly 85/15 once", () => {
  const created = edaDemoReducer(initialEdaDemoState, { type: "publish", form: mainForm });
  const committed = edaDemoReducer(created, { type: "commit", salt });
  assert.match(committed.commit?.digest, /^0x[\da-f]{64}$/);
  assert.equal(edaDemoReducer(committed, { type: "reveal" }), committed);
  const later = edaDemoReducer(committed, { type: "advance" });
  const settled = edaDemoReducer(later, { type: "reveal" });
  assert.equal(settled.outcome?.kind, "solved");
  assert.equal(settled.outcome.reward, parseEdaAmount("1.7"));
  assert.equal(settled.outcome.fee, parseEdaAmount("0.3"));
  assert.equal(edaDemoReducer(settled, { type: "reveal" }), settled);
  assert.equal(edaDemoReducer(settled, { type: "refund" }), settled);
});

test("limits reject an oversized circuit and the sponsor receives full BEM refund at expiry", () => {
  const form = { ...mainForm, asset: "BEM", amount: parseEdaAmount("7.25"), maxGates: 415 };
  const created = edaDemoReducer(initialEdaDemoState, { type: "publish", form });
  assert.equal(edaDemoReducer(created, { type: "refund" }), created);
  const committed = edaDemoReducer(created, { type: "commit", salt });
  const later = edaDemoReducer(committed, { type: "advance" });
  const invalid = edaDemoReducer(later, { type: "reveal" });
  assert.equal(invalid.invalidSolution, true);
  assert.equal(invalid.outcome, undefined);
  const expired = edaDemoReducer(invalid, { type: "expire" });
  assert.equal(edaDemoReducer(expired, { type: "reveal" }), expired);
  const refunded = edaDemoReducer(expired, { type: "refund" });
  assert.deepEqual(refunded.outcome, { kind: "refunded", amount: form.amount });
  assert.equal(edaDemoReducer(refunded, { type: "refund" }), refunded);
});
