import assert from "node:assert/strict";
import test from "node:test";
import { readMpwCandidatePage } from "../src/lib/liveMpwHistory.ts";

const start = (nextBlock) => ({ nextBlock, seen: [], candidates: [] });
const log = (tokenId, open, blockNumber, logIndex = 0) => ({ tokenId, open, blockNumber, logIndex });

test("the newest MPW event per token controls candidacy across block ranges", async () => {
  const changes = [
    log(1n, true, 900n),
    log(2n, false, 8_888n, 3),
    log(3n, true, 4_000n),
    log(1n, false, 8_889n),
    log(2n, true, 8_888n, 4),
    log(3n, true, 3_999n),
  ];
  const readLogs = async (from, to) => changes.filter(({ blockNumber }) => from <= blockNumber && blockNumber <= to);
  const first = await readMpwCandidatePage(readLogs, 100n, start(9_000n));
  assert.deepEqual(first.tokenIds, [2n, 3n]);
  assert.equal(first.nextCursor.nextBlock, 1_000n);
  const last = await readMpwCandidatePage(readLogs, 100n, first.nextCursor);
  assert.deepEqual(last.tokenIds, []);
  assert.equal(last.nextCursor, null);
});

test("overflow listings resume without refetching logs from an exhausted range", async () => {
  const changes = Array.from({ length: 23 }, (_, index) => log(BigInt(index + 1), true, 3n, index));
  let calls = 0;
  const readLogs = async () => { calls++; return changes; };
  const first = await readMpwCandidatePage(readLogs, 3n, start(3n));
  assert.equal(first.tokenIds.length, 16);
  assert.equal(first.tokenIds[0], 23n);
  assert.equal(first.nextCursor.nextBlock, null);
  const last = await readMpwCandidatePage(readLogs, 3n, first.nextCursor);
  assert.deepEqual(last.tokenIds, [7n, 6n, 5n, 4n, 3n, 2n, 1n]);
  assert.equal(last.nextCursor, null);
  assert.equal(calls, 1);
});

test("a partial empty scan retains its next cursor", async () => {
  const empty = async () => [];
  const first = await readMpwCandidatePage(empty, 1n, start(9_000n));
  assert.deepEqual(first.tokenIds, []);
  assert.equal(first.nextCursor.nextBlock, 1_000n);
  const last = await readMpwCandidatePage(empty, 1n, first.nextCursor);
  assert.deepEqual(last, { tokenIds: [], nextCursor: null });
});

test("log range limits are split without gaps; RPC outages propagate", async () => {
  const readLogs = async (from, to) => {
    if (to - from >= 1_000n) throw new Error("requested block range is too large");
    return [log(from, true, from), log(to, true, to)];
  };
  const result = await readMpwCandidatePage(readLogs, 1n, start(2_000n));
  assert.deepEqual(result, { tokenIds: [2_000n, 1_001n, 1_000n, 1n], nextCursor: null });
  await assert.rejects(readMpwCandidatePage(async () => { throw new Error("HTTP 503"); }, 1n, start(2_000n)), /503/);
});
