#!/usr/bin/env node
// Read-only. Follow the existing X Layer adapter's bindings, never a user-supplied factory.
import assert from "node:assert/strict";
import { createPublicClient, decodeFunctionData, encodeFunctionData, http, parseAbi, zeroAddress } from "viem";
import { argumentsFor, endpoint, print, run, uint } from "./common.mjs";
import { fetchRound, mainnetAdapter as adapter } from "./fetch-drand-quicknet.mjs";

const abi = parseAbi([
  "function fab() view returns (address)",
  "function arena() view returns (address)",
  "function entropy() view returns (address)",
  "function jobs(uint256) view returns (uint64 round, uint64 deadline, bool blackbox)",
  "function roundPublishTime(uint64) view returns (uint256)",
  "function anchorBlock(uint64) view returns (uint64)",
  "function anchoredAt(uint64) view returns (uint64)",
  "function result(uint256) view returns (bool ready, uint256 roll, bytes32 seed)",
  "function batches(uint256) view returns (uint64 orderedAt,uint64 readyAt,uint16 cells,uint8 lanes)",
  "function getChip(uint256) view returns ((address owner, address landlord, address probeRecipient, uint64 startedAt, uint64 withdrawAt, uint64 auditLockUntil, uint64 probeStart, uint64 probeUntil, uint32 gates, uint32 motherboardVersion, uint16 rentBps, uint16 yieldBps, uint8 node, uint8 status, bool calibrated, bool mounted, bool blackbox, bool payBem, uint256 motherboard, uint256 externalFee, uint256 paidSil, uint256 creditUsed, uint256 lockedSil, bytes32 blueprint, bytes32 trojanSeed, uint64 shieldUntil))",
  "function proveRound(bytes signature,uint64 roundNumber)",
  "function pinRoundAnchor(uint64 roundNumber) returns (bytes32)",
  "function resolveFabrication(uint256 chipId) returns (bool)",
  "function cancelUnfulfilled(uint256 chipId)",
]);

function nextStep({ now, height, readyAt, ready, publishAt, deadline, anchor }) {
  if (ready) return now < readyAt ? "wait-production" : "resolveFabrication";
  // At anchor + 256 the snapshot can still read the hash, but a future transaction cannot.
  if (now >= deadline || (anchor && height >= anchor + 256n)) {
    return now < readyAt ? "wait-refund" : "cancelUnfulfilled";
  }
  if (now < publishAt) return "wait-round";
  if (anchor === 0n) return "proveRound";
  return height <= anchor ? "wait-anchor" : "pinRoundAnchor";
}

async function inspect(client, id, relay) {
  if (await client.getChainId() !== 196) throw new Error("Expected X Layer 196.");
  const block = await client.getBlock({ blockTag: "latest" });
  const height = block.number;
  const read = (address, functionName, ...args) =>
    client.readContract({ abi, address, functionName, args, blockNumber: height });
  const [fab, arena] = await Promise.all([read(adapter, "fab"), read(adapter, "arena")]);
  const snapshot = { chainId: 196, height, blockHash: block.hash, now: block.timestamp, adapter, fab, arena, id };
  if (fab === zeroAddress || arena === zeroAddress) return { ...snapshot, step: "await-bindings" };
  const [source, hunt, issuer, chip, batch, job] = await Promise.all([
    read(fab, "entropy"), read(fab, "arena"), read(arena, "fab"), read(fab, "getChip", id),
    read(fab, "batches", id), read(adapter, "jobs", id),
  ]);
  if (source.toLowerCase() !== adapter.toLowerCase() || hunt !== arena || issuer !== fab) {
    throw new Error("Inconsistent adapter, factory and arena bindings.");
  }
  if (chip.status !== 1) return { ...snapshot, step: chip.status ? "already-closed" : "unknown-job" };
  const [orderedAt, readyAt] = batch;
  const [round, deadline, blackbox] = job;
  const random = chip.blackbox || chip.yieldBps !== 10_000;
  if (!chip.mounted || readyAt < orderedAt + 86_400n || random !== (round > 0n)) {
    throw new Error("Expected a pending V2 order with matching entropy requirements.");
  }
  Object.assign(snapshot, { orderedAt, readyAt, round, ready: !random });
  if (random) {
    const [publishAt, anchor, anchoredAt, [ready]] = await Promise.all([
      read(adapter, "roundPublishTime", round), read(adapter, "anchorBlock", round),
      read(adapter, "anchoredAt", round), read(adapter, "result", id),
    ]);
    if (blackbox !== chip.blackbox || deadline !== orderedAt + 86_400n ||
        publishAt < orderedAt + 60n || publishAt >= orderedAt + 63n ||
        ready !== (anchoredAt > 0n && anchoredAt < deadline)) throw new Error("Inconsistent Quicknet job.");
    Object.assign(snapshot, { deadline, publishAt, anchor, anchoredAt, ready });
    if (anchor) Object.assign(snapshot, { firstPinBlock: anchor + 1n, lastPinBlock: anchor + 256n });
  }
  const step = nextStep(snapshot);
  if (step.startsWith("wait-")) return { ...snapshot, step };
  const to = ["proveRound", "pinRoundAnchor"].includes(step) ? adapter : fab;
  const args = step === "proveRound" ? [(await fetchRound(round, relay)).signature, round]
    : step === "pinRoundAnchor" ? [round] : [id];
  // Prove the exact call with eth_call, including BLS verification or the real settlement path.
  await client.simulateContract({ address: to, abi, functionName: step, args, blockNumber: height });
  const check = await client.getBlock({ blockNumber: height });
  if (!block.hash || check.hash !== block.hash) throw new Error("Block changed. Refresh before proceeding.");
  return { ...snapshot, step, unsigned: { chainId: 196, to, value: "0", data: encodeFunctionData({ abi, functionName: step, args }) } };
}

async function main() {
  const { values, positionals } = argumentsFor(["job", "rpc", "relay"]);
  if (values.help) return console.log("node quicknet-job.mjs --job <chipId> [--rpc URL] [--relay URL]");
  if (values["self-test"]) {
    const check = (diff, expected) => assert.equal(nextStep({
      now: 101n, height: 1001n, readyAt: 800n, ready: false, publishAt: 100n, deadline: 500n, anchor: 0n, ...diff,
    }), expected);
    check({ now: 99n }, "wait-round");
    check({}, "proveRound");
    check({ anchor: 1001n }, "wait-anchor");
    check({ anchor: 1000n }, "pinRoundAnchor");
    check({ anchor: 746n }, "pinRoundAnchor");
    check({ anchor: 745n }, "wait-refund");
    check({ now: 500n }, "wait-refund");
    check({ now: 800n }, "cancelUnfulfilled");
    check({ now: 799n, ready: true }, "wait-production");
    check({ now: 800n, ready: true }, "resolveFabrication");
    const fab = "0x0000000000000000000000000000000000000001";
    const arena = "0x0000000000000000000000000000000000000002";
    const now = 200_000n;
    const block = { number: 999n, timestamp: now, hash: "0x" + "ab".repeat(32) };
    const data = {
      fab, arena, entropy: adapter, batches: [1n, 86_401n, 1, 1],
      getChip: { status: 1, mounted: true, blackbox: false, yieldBps: 10_000 },
      jobs: [0n, 0n, false], roundPublishTime: 61n, anchorBlock: 0n, anchoredAt: 0n, result: [false],
    };
    const mock = {
      getChainId: async () => 196,
      getBlock: async () => block,
      readContract: async ({ functionName }) => data[functionName],
      simulateContract: async ({ blockNumber }) => assert.equal(blockNumber, block.number),
    };
    for (const action of ["resolveFabrication", "cancelUnfulfilled", "pinRoundAnchor"]) {
      if (action === "cancelUnfulfilled") {
        data.getChip.yieldBps = 6500;
        data.jobs = [123n, 86_401n, false];
      }
      if (action === "pinRoundAnchor") {
        block.timestamp = 600n;
        data.anchorBlock = 990n;
      }
      const { unsigned } = await inspect(mock, 1n);
      assert.equal(unsigned.to, action === "pinRoundAnchor" ? adapter : fab);
      const decoded = decodeFunctionData({ abi, data: unsigned.data });
      assert.equal(decoded.functionName, action);
      assert.deepEqual(decoded.args, [action === "pinRoundAnchor" ? 123n : 1n]);
    }
    data.entropy = zeroAddress;
    await assert.rejects(inspect(mock, 1n), /bindings/);
    console.log("Quicknet job boundary and unsigned call tests passed");
    return;
  }
  if (positionals.length) throw new Error("Use --job <chipId>.");
  const id = uint(values.job, "--job", 256, 1n);
  const rpc = endpoint(values.rpc ?? "https://rpc.xlayer.tech", "--rpc");
  const relay = endpoint(values.relay ?? "https://api.drand.sh", "--relay");
  const client = createPublicClient({ transport: http(rpc.href, { timeout: 12_000, retryCount: 1 }) });
  print(await inspect(client, id, relay));
}

await run(main);
