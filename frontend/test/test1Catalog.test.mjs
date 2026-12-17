import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { TEST1_DIRECTORY_HASH, lookupTest1Profile, test1TokenIds } from "../src/data/test1Catalog.ts";

test("Test1 v2 catalog matches the pinned 7,000-card allocation and all 104 verified netlists", () => {
  assert.equal(TEST1_DIRECTORY_HASH, "1ac12328e579f247b66594163f0fcd833d08c3d15304f4ea4c7237c5390ad1a8");
  const ids = [];
  const counts = [0, 0, 0, 0, 0];
  const designs = new Set();
  let totalWeight = 0, totalSlots = 0;
  // Independently pinned from the token mapping joined to the manifest's IMAGE rarity.
  const digest = createHash("sha256");
  for (let id = 1; id <= 10_000; id++) {
    const profile = lookupTest1Profile(id);
    if (profile === null) continue;
    const { nand, latch, slots, sha256 } = profile;
    ids.push(id);
    assert.match(sha256, /^0x[0-9a-f]{64}$/);
    designs.add(sha256);
    counts[slots - 1]++;
    totalSlots += slots;
    totalWeight += nand + latch;
    digest.update(`${id},${nand},${latch},${slots},${sha256}\n`);
  }
  assert.deepEqual([...test1TokenIds()], ids);
  assert.equal(ids.length, 7000);
  assert.equal(designs.size, 104);
  assert.deepEqual(counts, [4380, 1400, 850, 288, 82]);
  assert.equal(totalWeight, 861_431);
  assert.equal(totalSlots, 11_292);
  assert.equal(digest.digest("hex"), "b56f7254fe7bebc047d4f345504322891583df8f8cf978afc8edf5c9bf5385d8");
});

test("Test1 v2 slots follow official image rarity, independent of netlist or Registry tier", () => {
  for (const [id, expectedNand, expectedSlots] of [
    [1, 100, 1], [5, 100, 2], [2, 100, 3], [43, 100, 4], [87, 131, 5],
    [421, 100, 1], [1817, 163, 1], [2089, 161, 1], [2104, 209, 1], [6182, 938, 1], [10_000, 256, 2],
  ]) {
    const { nand, latch, slots } = lookupTest1Profile(id);
    assert.deepEqual([nand, latch, slots], [expectedNand, 0, expectedSlots], `Test1 #${id}`);
  }
  assert.equal(lookupTest1Profile(2).sha256, lookupTest1Profile(5).sha256);
  assert.equal(lookupTest1Profile(421).sha256, "0xd65170e741545467fda3c15288f6000521f0ba9b4c15cf1136b2f9df3ba47bb6");
});

test("Test1 v2 excludes placeholders and invalid IDs without assigning a default tier", () => {
  for (const invalid of [7000, -1, 0, 1.5, 10_001, Infinity, NaN, "421", null, undefined]) {
    assert.equal(lookupTest1Profile(invalid), null);
  }
});
