#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import {
  bytesToHex, decodeFunctionData, encodeAbiParameters, encodeFunctionData, hexToBytes,
  keccak256, parseAbi, parseAbiParameters,
} from "viem";
import {
  address, argumentsFor, bytes32, loadPrivate, newSalt, print, requireLaterBlock, run, savePrivate,
  transaction, uint,
} from "./common.mjs";

import { parseTrack, checkNetlist, verifyOnMainnet, score } from "./eda-sdk.mjs";

const format = "siliconzero-eda-preimage/1";
const marketAbi = parseAbi([
  "function commitSolution(uint256 bountyId, bytes32 digest)",
  "function revealSolution(uint256 bountyId, bytes netlist, bytes32 salt, address payoutRecipient)",
]);
const commitmentTypes = parseAbiParameters("uint256, address, uint256, address, bytes32, bytes32");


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
    const netlist = saved.netlist;
    if (!/^0x(?:[0-9a-f]{2})+$/i.test(netlist ?? "")) throw new Error("The preimage contains invalid netlist bytes.");
    score(saved.track, hexToBytes(netlist));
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
  const { gates } = score(values.track, bytes);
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
