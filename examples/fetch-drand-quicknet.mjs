#!/usr/bin/env node
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { decodeFunctionData, encodeFunctionData, parseAbi } from "viem";
import { address, argumentsFor, endpoint, print, run, uint } from "./common.mjs";

const chainHash = "52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971";
export const mainnetAdapter = "0x192BD07159f7EaDf83B49dAae23285d50b67a6e0";
const abi = parseAbi([
  "function proveRound(bytes signature, uint64 roundNumber)",
  "function pinRoundAnchor(uint64 roundNumber) returns (bytes32)",
]);

function encodeRound(round, beacon) {
  if (!Number.isSafeInteger(beacon.round) || BigInt(beacon.round) !== round) throw new Error("Relay returned a different round.");
  if (!/^[0-9a-f]{96}$/i.test(beacon.signature ?? "")) throw new Error("Expected a 48-byte compressed Quicknet signature.");
  const signature = `0x${beacon.signature.toLowerCase()}`;
  const randomness = createHash("sha256").update(Buffer.from(beacon.signature, "hex")).digest("hex");
  if (randomness !== beacon.randomness?.toLowerCase()) throw new Error("Relay randomness does not match SHA-256(signature).");
  // The adapter verifies the actual BLS signature. The hash check above only checks relay data consistency.
  const proveRound = encodeFunctionData({ abi, functionName: "proveRound", args: [signature, round] });
  const pinRoundAnchor = encodeFunctionData({ abi, functionName: "pinRoundAnchor", args: [round] });
  return { signature, randomness: `0x${randomness}`, proveRound, pinRoundAnchor };
}

export async function fetchRound(round, relay) {
  const url = new URL(`/${chainHash}/public/${round}`, relay);
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`Quicknet round ${round} is unavailable (HTTP ${response.status}).`);
  const result = encodeRound(round, await response.json());
  return result;
}

async function main() {
  const { values, positionals } = argumentsFor(["round", "relay", "adapter"]);
  if (values.help) {
    console.log("Usage: node fetch-drand-quicknet.mjs --round <uint64> [--relay <base URL>] [--adapter <address>]");
    return;
  }
  if (positionals.length > 0) throw new Error("Pass the selected round through --round.");
  if (values["self-test"]) {
    // Public Quicknet data in docs/SiliconZero-1952-IRIS-fork-events.txt.
    const beacon = {
      round: 34_674_386,
      signature: "8b314551abcd1578f6f2823fe56d57fc6dba29e868fe126a862a0ce586d9648acbaf44309040481427070d35189827da",
      randomness: "c1373cd45b73e41b1fb3be662c1ec4bcf14cd16fdb04299e03255b2be3e96aca",
    };
    const result = encodeRound(34_674_386n, beacon);
    assert.deepEqual(decodeFunctionData({ abi, data: result.proveRound }).args, [result.signature, 34_674_386n]);
    assert.deepEqual(decodeFunctionData({ abi, data: result.pinRoundAnchor }).args, [34_674_386n]);
    assert.throws(() => encodeRound(34_674_387n, beacon), /different round/);
    console.log("Quicknet self-test passed");
    return;
  }
  const round = uint(values.round, "--round", 64, 1n);
  const to = address(values.adapter ?? mainnetAdapter, "--adapter");
  const relay = endpoint(values.relay ?? "https://api.drand.sh", "--relay");
  const result = await fetchRound(round, relay);
  print({
    round, chainHash, relay: relay.origin, signature: result.signature, randomness: result.randomness,
    proveRound: { to, data: result.proveRound },
    pinRoundAnchor: { to, data: result.pinRoundAnchor },
    anchorRule: "After a successful proof, read anchorBlock(round). Pin in one of the next 256 blocks after that height.",
  });
}

if (import.meta.main) await run(main);
