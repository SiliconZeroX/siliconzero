import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { score, optimize, circuitHash, parseTrack } from "./eda-sdk.mjs";
import { synthesizeMul } from "./mul4x6.mjs";

const mul = "PoD-Mul4x6", aes = "PoD-AES-SBox";
const fixture = n => readFileSync(new URL("./fixtures/" + n + ".tapnet", import.meta.url));
test("canonical structural hashes match both published X Layer verifiers", () => {
  for (const [track, file, expected] of [
    [mul, "mul4x6", "0x5b64854da6cc495012def16c5bd1913c8ac7db1c79d3276e14f9d22f3f6b709e"],
    [aes, "aes-sbox", "0xa64968cd04d7b6389d48e7ebd5e28cfdb506d28cd0097eac786cd57408eacdd9"],
  ]) {
    const b = fixture(file);
    assert.equal(circuitHash(parseTrack(track), "0x" + b.toString("hex")), expected);
    // Flipping the two NAND operands preserves the structure, even when the file bytes change.
    const swapped = Buffer.from(b);
    b.copy(swapped, 20, 17, 20);
    b.copy(swapped, 17, 20, 23);
    assert.equal(circuitHash(parseTrack(track), "0x" + swapped.toString("hex")), expected);
  }
});
for (const [track, bytes, gates, depth] of [
  [mul, fixture("mul4x6"), 214, 93], [mul, synthesizeMul(false), 194, 91],
  [mul, synthesizeMul(), 194, 27], [aes, fixture("aes-sbox"), 416, 81],
]) {
  test(track + " " + gates + "/" + depth + " full truth table and reject corrupted outputs", () => {
    const a = score(track, bytes);
    assert.deepEqual([a.gates, a.depth, a.area, a.inputs], [gates, depth, gates * 4, track === mul ? 1024 : 256]);
    assert.equal(a.challenge001, false);
    assert.ok(a.layoutV2.maxFanout > 1 && a.layoutV2.wireSpan > gates);
    const wrong = Uint8Array.from(bytes);
    wrong.fill(0, wrong.length - 6);
    assert.throws(() => score(track, wrong), /truth table/);
    wrong[17] = 1;
    assert.throws(() => score(track, wrong), /NAND/);
    assert.throws(() => score(track === mul ? aes : mul, bytes));
  });
}
test("standalone optimizer rechecks both tracks and rejects a wrong original", () => {
  for (const [track, file, gates, depth] of [[mul, "mul4x6", 194, 91], [aes, "aes-sbox", 386, 71]]) {
    const bytes = fixture(file);
    const { baseline, result, candidate } = optimize(track, bytes);
    assert.deepEqual([result.gates, result.depth], [gates, depth]);
    assert.equal(score(track, candidate).hash, result.hash);
    assert.equal(score(track, bytes).hash, baseline.hash);
    assert.equal(optimize(track, candidate).result.hash, result.hash);
    bytes.fill(0, bytes.length - 6);
    assert.throws(() => optimize(track, bytes), /truth table/);
  }
});
test("routing proxy varies independently at identical gate count", () => {
  assert.notEqual(score(mul, synthesizeMul(false)).layoutV2.wireSpan, score(mul, synthesizeMul()).layoutV2.wireSpan);
});
