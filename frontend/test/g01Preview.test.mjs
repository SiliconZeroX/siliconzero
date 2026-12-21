import assert from "node:assert/strict";
import test from "node:test";
import { g01Preview } from "../src/lib/g01Preview.ts";

test("G01 reference fees, lane capacities, masks, minimum hours and base weights match all six recipes", () => {
  for (const [node, [fee, cells, masks, hours, weight]] of [
    [40, 1, 1, 24, 100], [76, 2, 1, 24, 150], [128, 4, 2, 24, 220],
    [220, 7, 2, 24, 320], [380, 12, 4, 48, 600], [620, 20, 6, 72, 1000],
  ].entries()) {
    for (const size of ["S", "M"]) {
      const lanes = size === "S" ? 1 : 2;
      const quote = g01Preview(node, size, cells * 16);
      assert.equal(quote.fits, true);
      assert.equal(quote.feeSil, fee * lanes);
      assert.equal(quote.cells, cells * lanes);
      assert.equal(quote.maxGates, cells * 16);
      assert.equal(quote.masks, masks);
      assert.equal(quote.hours, hours);
      assert.equal(quote.baseHash, lanes === 1 ? weight : weight * 1955 / 1000);
      assert.equal(quote.open, node <= 3);
      assert.equal(quote.lockedSil, fee * lanes * (node <= 3 ? 60 : 50) / 100);
      assert.deepEqual(quote, g01Preview(node, size, 1));
      assert.equal(g01Preview(node, size, cells * 16 + 1).fits, false);
    }
  }
});

test("25nm M has two 112-gate lanes, one set of masks, and 625.6 H/s of reference weight", () => {
  const quote = g01Preview(3, "M", 100);
  assert.equal(quote.feeSil, 440);
  assert.equal(quote.lockedSil, 264);
  assert.equal(quote.baseHash, 625.6);
  assert.equal(quote.cells, 14);
  assert.equal(quote.masks, 2);
  for (const gates of [0, -1, 1.1, 113, 224, NaN]) assert.equal(g01Preview(3, "M", gates).fits, false);
  assert.throws(() => g01Preview(6, "S", 1), RangeError);
  assert.throws(() => g01Preview(3, "L", 1), RangeError);
});
