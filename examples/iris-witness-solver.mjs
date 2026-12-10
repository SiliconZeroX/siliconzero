#!/usr/bin/env node
import assert from "node:assert/strict";
import {
  bytesToHex, createPublicClient, decodeFunctionData, encodeAbiParameters, encodeFunctionData, hexToBytes, http,
  keccak256, parseAbi, parseAbiParameters, zeroHash,
} from "viem";
import {
  address, argumentsFor, bytes32, endpoint, loadPrivate, newSalt, print, requireLaterBlock, run, savePrivate,
  transaction, uint,
} from "./common.mjs";

const format = "siliconzero-iris-preimage/1";
const arenaAbi = parseAbi([
  "function fab() view returns (address)",
  "function auditDifficulty(uint8 node) pure returns (uint256)",
  "function commitAudit(uint256 chipId, bytes32 commitment, bool useFreeTicket, uint256 motherboard)",
  "function revealAudit(uint256 chipId, bytes32 witness, bytes32 salt) returns (bool hit)",
]);
const fabAbi = parseAbi([
  "function getChip(uint256 chipId) view returns ((address owner, address landlord, address probeRecipient, uint64 startedAt, uint64 withdrawAt, uint64 auditLockUntil, uint64 probeStart, uint64 probeUntil, uint32 gates, uint32 motherboardVersion, uint16 rentBps, uint16 yieldBps, uint8 node, uint8 status, bool calibrated, bool mounted, bool blackbox, bool payBem, uint256 motherboard, uint256 externalFee, uint256 paidSil, uint256 creditUsed, uint256 lockedSil, bytes32 blueprint, bytes32 trojanSeed, uint64 shieldUntil))",
]);
const predicateTypes = parseAbiParameters("uint256, address, uint256, bytes32, address, bytes32");
const commitmentTypes = parseAbiParameters("uint256, address, uint256, address, bytes32, bytes32");

function difficulty(node) {
  if (node === 4) return 1n << 232n; // 7 nm
  if (node === 5) return 1n << 230n; // 2 nm
  throw new Error("IRIS only accepts 7 nm and 2 nm blackbox chips.");
}

function fields(values) {
  return {
    chainId: uint(values.chainId, "chain ID", 256, 1n),
    arena: address(values.arena, "arena"),
    chipId: uint(values.chipId, "chip ID", 256, 1n),
    hunter: address(values.hunter, "hunter"),
  };
}

function search({ chainId, arena, chipId, hunter }, seed, node, start, limit) {
  const threshold = difficulty(node);
  // ABI words 0-4 are constant. Vary only the low 64 bits of the final bytes32 witness.
  const encoded = hexToBytes(encodeAbiParameters(predicateTypes, [chainId, arena, chipId, seed, hunter, zeroHash]));
  const word = new DataView(encoded.buffer, encoded.byteOffset + 184, 8);
  for (let candidate = start; candidate < start + limit; candidate++) {
    word.setBigUint64(0, candidate);
    const hash = keccak256(encoded, "bytes");
    const prefix = hash[0] * 65_536 + hash[1] * 256 + hash[2];
    if (prefix !== 0 || (node === 5 && hash[3] >= 64)) continue;
    const digest = bytesToHex(hash);
    assert.ok(BigInt(digest) < threshold);
    return { witness: bytesToHex(encoded.subarray(160)), digest, candidate };
  }
  throw new Error(`No witness in the selected range. Continue with --start ${start + limit}.`);
}

function makeCommit({ chainId, arena, chipId, hunter }, witness, salt) {
  return keccak256(encodeAbiParameters(commitmentTypes, [chainId, arena, chipId, hunter, witness, salt]));
}

async function readChip(target, rpc) {
  const client = createPublicClient({ transport: http(endpoint(rpc, "--rpc").href, { timeout: 10_000 }) });
  if (BigInt(await client.getChainId()) !== target.chainId) throw new Error("RPC chain ID does not match the provided chain.");
  const blockNumber = await client.getBlockNumber();
  const fab = await client.readContract({ address: target.arena, abi: arenaAbi, functionName: "fab", blockNumber });
  const chip = await client.readContract({
    address: fab, abi: fabAbi, functionName: "getChip", args: [target.chipId], blockNumber,
  });
  if (!chip.blackbox || ![2, 3].includes(chip.status) || chip.owner.toLowerCase() === target.hunter.toLowerCase()) {
    throw new Error("Select an active or annealing blackbox owned by another wallet.");
  }
  const actualThreshold = await client.readContract({
    address: target.arena, abi: arenaAbi, functionName: "auditDifficulty", args: [chip.node], blockNumber,
  });
  if (actualThreshold !== difficulty(chip.node)) throw new Error("Arena threshold differs from the SiliconZero v1.2 rules.");
  return { seed: chip.trojanSeed, node: chip.node, blockNumber };
}

function selfTest() {
  // Public 1952 fork vectors in docs/SiliconZero-1952-IRIS-fork-events.txt.
  const common = { chainId: "1952", arena: "0x71831BCc21525a65fe3F4D947566A7a11771b323", hunter: "0x0000000000000000000000000000000000b01952" };
  const vectors = [
    ["1", 4, "0x795703374f108d4cc9c72944db9275358d9dcc8e45de662ecdf09791165ea172", 0x79ba25n],
    ["2", 5, "0x068326fe14027e3e20a62ef27938e74bb7680d0cbc74e13cd70ef22d5e171ca2", 0x40d15f8n],
  ];
  for (const [chipId, node, seed, expected] of vectors) {
    const target = fields({ ...common, chipId });
    const found = search(target, seed, node, expected, 1n);
    assert.equal(BigInt(found.witness), expected);
    const salt = zeroHash;
    const data = encodeFunctionData({ abi: arenaAbi, functionName: "commitAudit", args: [target.chipId, makeCommit(target, found.witness, salt), false, 0n] });
    assert.equal(decodeFunctionData({ abi: arenaAbi, data }).functionName, "commitAudit");
  }
  assert.throws(() => requireLaterBlock({ "commit-block": "9", "current-block": "9" }), /strictly after/);
  console.log("IRIS published-fork witness checks passed (7 nm and 2 nm)");
}

async function main() {
  const { values, positionals } = argumentsFor([
    "chain-id", "arena", "chip", "hunter", "rpc", "seed", "node", "start", "limit", "free-ticket-test1",
    "out", "in", "commit-block", "current-block",
  ]);
  if (values.help) {
    console.log([
      "node iris-witness-solver.mjs prepare --chain-id ID --arena ADDRESS --chip ID --hunter ADDRESS",
      "  (--rpc URL | --seed BYTES32 --node 7|2) --out NAME.private.json",
      "  [--start DECIMAL] [--limit ATTEMPTS] [--free-ticket-test1 ID]",
      "node iris-witness-solver.mjs reveal --in NAME.private.json --commit-block BLOCK --current-block BLOCK",
    ].join("\n"));
    return;
  }
  if (values["self-test"]) return selfTest();
  if (positionals.length !== 1) throw new Error("Specify prepare or reveal. Use --help for flags.");
  if (positionals[0] === "reveal") {
    requireLaterBlock(values);
    const saved = await loadPrivate(values.in, format);
    const target = fields(saved);
    const witness = bytes32(saved.witness, "witness");
    const salt = bytes32(saved.salt, "salt");
    if (makeCommit(target, witness, salt) !== saved.commitment) throw new Error("Preimage does not match its commitment.");
    print({ method: "revealAudit", chainId: target.chainId, transaction: transaction(
      target.arena, target.hunter, encodeFunctionData({ abi: arenaAbi, functionName: "revealAudit", args: [target.chipId, witness, salt] }),
    ) });
    return;
  }
  if (positionals[0] !== "prepare") throw new Error("Specify prepare or reveal. Use --help for flags.");
  const target = fields({ chainId: values["chain-id"], arena: values.arena, chipId: values.chip, hunter: values.hunter });
  if (values.rpc && (values.seed || values.node)) throw new Error("Choose either RPC or local seed and node inputs.");
  const chip = values.rpc ? await readChip(target, values.rpc) : {
    seed: bytes32(values.seed, "--seed"),
    node: { 7: 4, 2: 5 }[values.node],
  };
  if (chip.seed === zeroHash) throw new Error("The selected chip has no audit seed.");
  const start = uint(values.start ?? "0", "--start", 64);
  const limit = uint(values.limit ?? "20000000", "--limit", 64, 1n);
  if (start + limit > 1n << 64n) throw new Error("The witness search range exceeds uint64.");
  const freeTicket = values["free-ticket-test1"];
  const motherboard = freeTicket ? uint(freeTicket, "--free-ticket-test1") : 0n;
  const found = search(target, chip.seed, chip.node, start, limit);
  const salt = newSalt();
  const commitment = makeCommit(target, found.witness, salt);
  const file = await savePrivate(values.out, { format, ...target, witness: found.witness, salt, commitment });
  print({
    method: "commitAudit", chainId: target.chainId, chipId: target.chipId, readAtBlock: chip.blockNumber,
    threshold: difficulty(chip.node), commitment, privateFile: file,
    transaction: transaction(target.arena, target.hunter, encodeFunctionData({
      abi: arenaAbi, functionName: "commitAudit", args: [target.chipId, commitment, Boolean(freeTicket), motherboard],
    })),
  });
}

await run(main);
