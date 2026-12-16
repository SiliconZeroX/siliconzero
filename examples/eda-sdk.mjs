import { bytesToHex, createPublicClient, http, keccak256, parseAbi, stringToHex } from "viem";
import { endpoint } from "./common.mjs";
import { routingMetrics, simplifyNetlist } from "../frontend/src/lib/netlistMetrics.ts";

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

export function parseTrack(name) {
  if (!Object.hasOwn(tracks, name)) throw new Error("Select PoD-Mul4x6 or PoD-AES-SBox.");
  return { ...tracks[name], id: keccak256(stringToHex(name)) };
}

export function checkNetlist(bytes, track) {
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

// Hash the ordered output signals, sorting each NAND's two operands locally.
// This commits to the circuit structure independently of keccak256(file bytes).
export function circuitHash(track, netlist) {
  const bytes = Buffer.from(netlist.slice(2), "hex");
  const count = checkNetlist(bytes, track);
  const word = n => n.toString(16).padStart(64, "0");
  const digest = value => keccak256("0x" + value).slice(2);
  const nodes = Array.from({ length: track.pins + 2 }, (_, i) => digest(word(0) + word(i)));
  for (let i = 0; i < count; i++) {
    const at = 16 + i * 7;
    const left = nodes[bytes.readUIntBE(at + 1, 3)];
    const right = nodes[bytes.readUIntBE(at + 4, 3)];
    nodes.push(digest(word(1) + (left < right ? left + right : right + left)));
  }
  return keccak256(track.id + nodes.slice(-track.pins).join(""));
}

export async function verifyOnMainnet(rpc, track, netlist) {
  const expected = circuitHash(track, netlist);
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
  if (structuralHash !== expected) throw Error("Verifier returned a different structural hash");
  return { blockNumber, structuralHash, gates, depth, area };
}

// FIPS 197 polynomial basis. The SDK calculates the forward S-box separately
// from the packed truth tables in the browser and Solidity verifier.
function mul(a, b) {
  let out = 0;
  while (b) {
    if (b & 1) out ^= a;
    b >>= 1;
    a = (a << 1) ^ (a & 128 ? 0x11b : 0);
  }
  return out;
}
function aes(x) {
  let inv = 1;
  for (let e = 254, p = x; e; e >>= 1, p = mul(p, p)) if (e & 1) inv = mul(inv, p);
  const rot = n => ((inv << n) | (inv >> (8 - n))) & 255;
  return 0x63 ^ inv ^ rot(1) ^ rot(2) ^ rot(3) ^ rot(4);
}
function planes(pins, f) {
  const words = Array(pins).fill(0n);
  for (let i = 0; i < (1 << pins); ++i) {
    const y = f(i);
    for (let j = 0; j < pins; ++j) if ((y >> j) & 1) words[j] |= 1n << BigInt(i);
  }
  return words;
}
const tables = new Map();
export function score(trackName, bytes) {
  if (!(bytes instanceof Uint8Array)) throw new TypeError("Expected tapnet/1 bytes");
  const track = parseTrack(trackName);
  const { pins } = track;
  const gates = checkNetlist(bytes, track);
  const inputs = 1 << pins;
  const mask = (1n << BigInt(inputs)) - 1n;
  if (!tables.has(pins)) tables.set(pins, {
    input: planes(pins, i => i),
    output: planes(pins, pins === 8 ? aes : i => (i & 15) * (i >> 4)),
  });
  const table = tables.get(pins);
  const wires = [0n, mask, ...table.input];
  const depth = Array(wires.length).fill(0);
  for (let o = 16; o < bytes.length; o += 7) {
    const a = bytes[o+2] * 256 + bytes[o+3], b = bytes[o+5] * 256 + bytes[o+6];
    wires.push(mask ^ (wires[a] & wires[b]));
    depth.push(1 + Math.max(depth[a], depth[b]));
  }
  if (!table.output.every((v, i) => v === wires.at(-pins + i))) throw new Error("Wrong truth table");
  const hex = bytesToHex(bytes);
  const outputDepths = depth.slice(-pins);
  const longest = Math.max(...outputDepths);
  return {
    track: trackName, hash: keccak256(hex), inputs, gates, depth: longest, area: gates * 4,
    outputDepths, layoutV2: routingMetrics(hex),
    challenge001: trackName === "PoD-Mul4x6" && gates < 194 && longest <= 27,
  };
}

/** Local deterministic reduction. Never persist a regressing or incorrect candidate. */
export function optimize(trackName, bytes) {
  const baseline = score(trackName, bytes);
  const candidate = Buffer.from(simplifyNetlist(bytesToHex(bytes)).slice(2), "hex");
  const result = score(trackName, candidate);
  if (result.gates > baseline.gates || result.depth > baseline.depth) throw Error("Rewrite regression");
  return { baseline, result, candidate };
}

// Only explicit calls to this function disclose the netlist to the RPC.
export async function verify(trackName, bytes, rpc) {
  const result = score(trackName, bytes);
  const proof = await verifyOnMainnet(rpc, parseTrack(trackName), bytesToHex(bytes));
  if (["gates", "depth", "area"].some(k => result[k] !== proof[k])) throw new Error("Verifier result differs from local score");
  return { ...result, mainnet: { ...proof, blockNumber: String(proof.blockNumber) } };
}
