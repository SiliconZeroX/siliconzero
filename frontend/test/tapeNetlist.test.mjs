import assert from "node:assert/strict";
import test from "node:test";
import { decodeTapeNetlist, evaluateTapeBeat, hexBytes } from "../src/lib/tapeNetlist.ts";

function tapnet(inputs, outputs, records) {
  const bytes = new Uint8Array(16 + records.length);
  bytes.set([84, 65, 80, 78, 69, 84, 1, 0]);
  const header = new DataView(bytes.buffer);
  header.setUint32(8, inputs);
  header.setUint32(12, outputs);
  bytes.set(records, 16);
  return bytes;
}

test("combinational NAND uses TAP-02 bit ordering and exact output packing", () => {
  const netlist = decodeTapeNetlist(tapnet(2, 1, [0, 0, 0, 2, 0, 0, 3]));
  assert.equal(netlist.depth, 1);
  assert.equal(netlist.nand, 1);
  const outputs = [0, 1, 2, 3, 255].map((input) =>
    hexBytes(evaluateTapeBeat(netlist, Uint8Array.of(input)).outputs));
  assert.deepEqual(outputs, ["0x01", "0x01", "0x01", "0x00", "0x00"]);
  assert.equal(hexBytes(evaluateTapeBeat(netlist, new Uint8Array()).outputs), "0x01");
});

test("latch feedback reads the old state and records the next state after all NANDs", () => {
  const netlist = decodeTapeNetlist(tapnet(1, 1, [1, 0, 0, 4, 0, 0, 0, 3, 0, 0, 2]));
  const first = evaluateTapeBeat(netlist, Uint8Array.of(1));
  assert.equal(hexBytes(first.outputs), "0x01");
  assert.equal(hexBytes(first.nextState), "0x01");
  const second = evaluateTapeBeat(netlist, Uint8Array.of(1), first.nextState);
  assert.equal(hexBytes(second.outputs), "0x00");
  assert.equal(hexBytes(second.nextState), "0x00");
});

test("malformed records, REF, missing outputs and out-of-range wiring are rejected", () => {
  assert.throws(() => decodeTapeNetlist(tapnet(1, 1, [0, 0, 0, 0])), /truncated/);
  assert.throws(() => decodeTapeNetlist(tapnet(1, 1, [2, 0, 0, 0])), /opcode/);
  assert.throws(() => decodeTapeNetlist(tapnet(1, 1, [0, 0, 0, 3, 0, 0, 0])), /future/);
  assert.throws(() => decodeTapeNetlist(tapnet(1, 1, [1, 0, 0, 4])), /latch/);
  assert.throws(() => decodeTapeNetlist(tapnet(1, 2, [1, 0, 0, 2])), /output/);
});
