import assert from "node:assert/strict";
import test from "node:test";
import { TEST1_ACTIVATION_TARGET, describeActivationProgress, genesisCountdown, parseGenesisTimestamp } from "../src/lib/launchPreview.ts";

test("Test1 activation uses recorded counts and caps the visual meter at the milestone", () => {
  assert.equal(TEST1_ACTIVATION_TARGET, 1000);
  assert.deepEqual(describeActivationProgress(0n), { label: "0", value: 0, reached: false });
  assert.deepEqual(describeActivationProgress(999n), { label: "999", value: 999, reached: false });
  assert.deepEqual(describeActivationProgress(1000n), { label: "1,000", value: 1000, reached: true });
  assert.deepEqual(describeActivationProgress(1550n), { label: "1,550", value: 1000, reached: true });
  assert.deepEqual(describeActivationProgress(null), { label: "—", value: undefined, reached: false });
});

test("optional Genesis configuration accepts Unix seconds and rejects ambiguous inputs", () => {
  assert.equal(parseGenesisTimestamp(" 1796601600 "), 1796601600);
  for (const input of [undefined, "", "2026-12-07", "1796601600000", "1.25", "-4", "0"]) {
    assert.equal(parseGenesisTimestamp(input), null);
  }
});

test("Genesis preview countdown uses independent days and time and stops at zero", () => {
  assert.deepEqual(genesisCountdown(200_000, 106_216), {
    remaining: 93_784, days: 1, hours: 2, minutes: 3, seconds: 4,
  });
  assert.equal(genesisCountdown(200_000, 200_000).remaining, 0);
  assert.equal(genesisCountdown(200_000, 201_000).remaining, 0);
});
