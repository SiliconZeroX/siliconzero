#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import {
  bytesToHex, createPublicClient, decodeFunctionData, encodeAbiParameters, encodeFunctionData, hexToBytes, http,
  keccak256, parseAbi, parseAbiParameters, stringToHex,
} from "viem";
import {
  address, argumentsFor, bytes32, endpoint, loadPrivate, newSalt, print, requireLaterBlock, run, savePrivate,
  transaction, uint,
} from "./common.mjs";

const format = "siliconzero-eda-preimage/1";
const magic = "5441504e45540100";
const tracks = {
  "PoD-Mul4x6": { pins: 10, maxGates: 384, verifier: "0xC176Dc2cf303AEb7F44e1dD694d48E6aF35355Df" },
  "PoD-AES-SBox": { pins: 8, maxGates: 768, verifier: "0xEbd5c1464a4ab6F48c44925112450C01a3fc4249" },
};
const router = "0x9AF92cc6253DE6FF6FdCd2a8b1050f5dC3E6c8f2";
const routerAbi = parseAbi(["function verifiers(bytes32) view returns (address)"]);
const verifierAbi = parseAbi([
  "function verify(bytes32 track, bytes netlist) pure returns (bytes32 structuralHash, uint32 gates, uint32 depth, uint32 area)",
]);
const marketAbi = parseAbi([
  "function commitSolution(uint256 bountyId, bytes32 digest)",
  "function revealSolution(uint256 bountyId, bytes netlist, bytes32 salt, address payoutRecipient)",
]);
const commitmentTypes = parseAbiParameters("uint256, address, uint256, address, bytes32, bytes32");

function parseTrack(name) {
  if (!Object.hasOwn(tracks, name)) throw new Error("Select PoD-Mul4x6 or PoD-AES-SBox.");
  return { ...tracks[name], id: keccak256(stringToHex(name)) };
}

function checkNetlist(bytes, track) {
  const { pins, maxGates } = track;
  const gates = (bytes.length - 16) / 7;
  if (!Number.isInteger(gates) || gates < pins || gates > maxGates ||
      Buffer.from(bytes.subarray(0, 8)).toString("hex") !== magic) {
    throw new Error("Invalid tapnet/1 header or gate count for this track.");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(8) !== pins || view.getUint32(12) !== pins) throw new Error("Wrong input or output width for this track.");
  for (let gate = 0; gate < gates; gate++) {
    const o = 16 + 7 * gate;
    const a = (bytes[o + 1] << 16) | (bytes[o + 2] << 8) | bytes[o + 3];
    const b = (bytes[o + 4] << 16) | (bytes[o + 5] << 8) | bytes[o + 6];
    if (bytes[o] !== 0 || a >= pins + 2 + gate || b >= pins + 2 + gate) {
      throw new Error(`Invalid NAND record at gate ${gate}.`);
    }
  }
  return gates;
}

function fields(values) {
  const market = address(values.market, "market");
  const solver = address(values.solver, "solver");
  const recipient = address(values.recipient ?? solver, "payout recipient");
  if (recipient === market) throw new Error("Payout recipient must differ from the market.");
  return {
    chainId: uint(values.chainId, "chain ID", 256, 1n), market,
    bountyId: uint(values.bountyId, "bounty ID", 256, 1n), solver, recipient,
  };
}

function generateCommit({ chainId, market, bountyId, solver }, netlistHash, salt) {
  return keccak256(encodeAbiParameters(commitmentTypes, [chainId, market, bountyId, solver, netlistHash, salt]));
}

async function verifyOnMainnet(rpc, track, netlist) {
  const client = createPublicClient({ transport: http(endpoint(rpc, "--verify-rpc").href, { timeout: 10_000 }) });
  if (await client.getChainId() !== 196) throw new Error("The published verifier addresses are on X Layer mainnet (196).");
  const blockNumber = await client.getBlockNumber();
  const verifier = await client.readContract({
    address: router, abi: routerAbi, functionName: "verifiers", args: [track.id], blockNumber,
  });
  if (verifier.toLowerCase() !== track.verifier.toLowerCase()) throw new Error("The mainnet router is not using the expected verifier.");
  const [structuralHash, gates, depth, area] = await client.readContract({
    address: verifier, abi: verifierAbi, functionName: "verify", args: [track.id, netlist], blockNumber,
  });
  return { blockNumber, structuralHash, gates, depth, area };
}

async function selfTest() {
  const target = fields({ chainId: "1952", market: "0x0000000000000000000000000000000000000001",
    bountyId: "1", solver: "0x0000000000000000000000000000000000000002" });
  const fixtures = [
    ["PoD-Mul4x6", "mul4x6.tapnet", 214],
    ["PoD-AES-SBox", "aes-sbox.tapnet", 416],
  ];
  for (const [name, filename, gates] of fixtures) {
    const track = parseTrack(name);
    const bytes = await readFile(new URL(`./fixtures/${filename}`, import.meta.url));
    assert.equal(checkNetlist(bytes, track), gates);
    const netlist = bytesToHex(bytes);
    const salt = `0x${"11".repeat(32)}`;
    const hash = keccak256(netlist);
    const commitment = generateCommit(target, hash, salt);
    assert.notEqual(commitment, generateCommit({ ...target, solver: target.market }, hash, salt));
    assert.notEqual(commitment, generateCommit({ ...target, chainId: 196n }, hash, salt));
    const commitData = encodeFunctionData({ abi: marketAbi, functionName: "commitSolution", args: [target.bountyId, commitment] });
    assert.deepEqual(decodeFunctionData({ abi: marketAbi, data: commitData }).args, [target.bountyId, commitment]);
    const revealData = encodeFunctionData({
      abi: marketAbi, functionName: "revealSolution", args: [target.bountyId, netlist, salt, target.recipient],
    });
    assert.deepEqual(decodeFunctionData({ abi: marketAbi, data: revealData }).args, [target.bountyId, netlist, salt, target.recipient]);
    bytes[16] = 1;
    assert.throws(() => checkNetlist(bytes, track), /Invalid NAND record/);
  }
  assert.throws(() => requireLaterBlock({ "commit-block": "9", "current-block": "9" }), /strictly after/);
  console.log("EDA commitment, calldata, and tapnet/1 parser checks passed (both tracks)");
}

async function main() {
  const { values, positionals } = argumentsFor([
    "chain-id", "bounty", "market", "solver", "recipient", "track", "netlist", "out", "in",
    "verify-rpc", "commit-block", "current-block",
  ]);
  if (values.help) {
    console.log([
      "node eda-bounty-submitter.mjs prepare --chain-id ID --market ADDRESS --bounty ID --solver ADDRESS",
      "  --track PoD-Mul4x6|PoD-AES-SBox --netlist FILE.tapnet --out NAME.private.json",
      "  [--recipient ADDRESS] [--verify-rpc XLAYER_URL]",
      "node eda-bounty-submitter.mjs reveal --in NAME.private.json --commit-block BLOCK --current-block BLOCK",
    ].join("\n"));
    return;
  }
  if (values["self-test"]) return selfTest();
  if (positionals.length !== 1) throw new Error("Specify prepare or reveal. Use --help for flags.");
  if (positionals[0] === "reveal") {
    requireLaterBlock(values);
    const saved = await loadPrivate(values.in, format);
    const target = fields(saved);
    const track = parseTrack(saved.track);
    const netlist = saved.netlist;
    if (!/^0x(?:[0-9a-f]{2})+$/i.test(netlist ?? "")) throw new Error("The preimage contains invalid netlist bytes.");
    checkNetlist(hexToBytes(netlist), track);
    const salt = bytes32(saved.salt, "salt");
    if (generateCommit(target, keccak256(netlist), salt) !== saved.commitment) throw new Error("Preimage does not match its commitment.");
    print({
      method: "revealSolution", chainId: target.chainId, track: saved.track,
      transaction: transaction(target.market, target.solver, encodeFunctionData({
        abi: marketAbi, functionName: "revealSolution", args: [target.bountyId, netlist, salt, target.recipient],
      })),
    });
    return;
  }
  if (positionals[0] !== "prepare") throw new Error("Specify prepare or reveal. Use --help for flags.");
  const target = fields({ chainId: values["chain-id"], market: values.market,
    bountyId: values.bounty, solver: values.solver, recipient: values.recipient });
  const track = parseTrack(values.track);
  if (!values.netlist) throw new Error("Supply a binary tapnet/1 file via --netlist.");
  if ((await stat(values.netlist)).size > 16 + 7 * track.maxGates) throw new Error("Netlist file exceeds the track's byte limit.");
  const bytes = await readFile(values.netlist);
  const gates = checkNetlist(bytes, track);
  const netlist = bytesToHex(bytes);
  const verified = values["verify-rpc"] ? await verifyOnMainnet(values["verify-rpc"], track, netlist) : undefined;
  const salt = newSalt();
  const netlistHash = keccak256(netlist);
  const commitment = generateCommit(target, netlistHash, salt);
  const file = await savePrivate(values.out, { format, ...target, track: values.track, netlist, salt, commitment });
  print({
    method: "commitSolution", chainId: target.chainId, track: values.track, gateRecords: gates, verified,
    commitment, privateFile: file,
    transaction: transaction(target.market, target.solver, encodeFunctionData({
      abi: marketAbi, functionName: "commitSolution", args: [target.bountyId, commitment],
    })),
  });
}

await run(main);
