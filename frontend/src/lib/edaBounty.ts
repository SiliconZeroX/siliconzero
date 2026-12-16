import { encodeAbiParameters, hexToBytes, keccak256, parseUnits, toHex, type Hex } from "viem";

export const EDA_ROUTER = "0x9AF92cc6253DE6FF6FdCd2a8b1050f5dC3E6c8f2";
export const EDA_TRACKS = [
  { id: "PoD-Mul4x6", label: "PoD-Mul4×6", address: "0xC176Dc2cf303AEb7F44e1dD694d48E6aF35355Df", pins: 10, maxGates: 384 },
  { id: "PoD-AES-SBox", label: "PoD-AES-SBox", address: "0xEbd5c1464a4ab6F48c44925112450C01a3fc4249", pins: 8, maxGates: 768 },
] as const;

export type EdaTrack = typeof EDA_TRACKS[number]["id"];
export type EdaAsset = "OKB" | "BEM";
type Gate = readonly [number, number];
type CircuitMetrics = { gates: number; depth: number; area: number };

function makeCircuit(pins: number) {
  const gates: Gate[] = [];
  function nand(a: number, b: number) {
    gates.push([a, b]);
    return pins + 1 + gates.length;
  }
  function and(a: number, b: number) {
    const inverse = nand(a, b);
    return nand(inverse, inverse);
  }
  function xor(a: number, b: number, both = nand(a, b)) {
    return nand(nand(a, both), nand(b, both));
  }
  function exportOutputs(inverses: number[]) {
    inverses.forEach((inverse) => nand(inverse, inverse));
    return gates;
  }
  return { nand, and, xor, exportOutputs };
}

// Reference multiplier shared with contracts/test/TapMul4x6Verifier.t.sol.
function multiplierGates() {
  const circuit = makeCircuit(10);
  const columns: number[][] = Array.from({ length: 11 }, () => []);
  for (let a = 0; a < 4; a++) {
    for (let b = 0; b < 6; b++) columns[a + b].push(circuit.and(2 + a, 6 + b));
  }
  const inverses = [];
  for (let i = 0; i < 10; i++) {
    const column = columns[i];
    while (column.length > 1) {
      const a = column.pop()!;
      const b = column.pop()!;
      const ab = circuit.nand(a, b);
      const abXor = circuit.xor(a, b, ab);
      if (column.length === 0) {
        column.push(abXor);
        columns[i + 1].push(circuit.nand(ab, ab));
      } else {
        const carry = column.pop()!;
        const incoming = circuit.nand(abXor, carry);
        column.push(circuit.xor(abXor, carry, incoming));
        columns[i + 1].push(circuit.nand(ab, incoming));
      }
    }
    const output = column[0] ?? 0;
    inverses.push(circuit.nand(output, output));
  }
  return circuit.exportOutputs(inverses);
}

/*
 * The reference fixture's operation data is derived from BearSSL's translation of
 * the Boyar–Peralta circuit, https://eprint.iacr.org/2009/191.
 * https://www.bearssl.org/gitweb/?p=BearSSL;a=blob;f=src/symcipher/aes_ct.c
 * Copyright (c) 2016 Thomas Pornin <pornin@bolet.org>
 *
 * Permission is hereby granted, free of charge, to any person obtaining
 * a copy of this software and associated documentation files (the
 * "Software"), to deal in the Software without restriction, including
 * without limitation the rights to use, copy, modify, merge, publish,
 * distribute, sublicense, and/or sell copies of the Software, and to
 * permit persons to whom the Software is furnished to do so, subject to
 * the following conditions:
 *
 * The above copyright notice and this permission notice shall be
 * included in all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
 * EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
 * MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
 * NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS
 * BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN
 * ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
 * CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.

 */
const AES_PROGRAM = `0x${[
  "000604000903000906000904000807000e02000f06000b0a000f09000f03",
  "00130d00051100150400150800160200160e00170c00021a00191a00190d",
  "000e1a000b1e00091e011116011418002221011002002421010b1e01130f",
  "00272601121b002926010c1a010a1c002c2b010d19002e2b00232d00252f",
  "00282d002a2f00301700311d00321f00332000343501343600373901383a",
  "003b35003637003539013e3d003f37003640003a40013742004341003a43",
  "013c45003846004744003c40003c47004044004948014b16014418014002",
  "014a1e01470f013c1b01491a014c1c014819014b11014414014010014a0b",
  "014713013c1201490c014c0a01480d005c5d00575800525a005657004f59",
  "004f52005455004d50005354005d5e00596100636600515f005067005f6a",
  "005b6a00656b00626b00516c006e6f004e70006c7002696f02616d007172",
  "006673006473006072027178026877",
].join("")}` as Hex;

function aesGates() {
  const circuit = makeCircuit(8);
  const wires = Array.from({ length: 10 }, (_, i) => i);
  const program = hexToBytes(AES_PROGRAM);
  for (let i = 0; i < program.length; i += 3) {
    const a = wires[program[i + 1]];
    const b = wires[program[i + 2]];
    if (program[i] === 1) {
      wires.push(circuit.and(a, b));
    } else {
      const output = circuit.xor(a, b);
      wires.push(program[i] === 2 ? circuit.nand(output, output) : output);
    }
  }
  const inverses = [118, 117, 122, 121, 120, 124, 123, 116].map((id) => circuit.nand(wires[id], wires[id]));
  return circuit.exportOutputs(inverses);
}

// FIPS 197 forward S-box. Bit x in each word holds one output bit for input byte x.
const AES_OUTPUTS = [
  0x4f1ead396f247a0410bdb210c006eab568ab4bfa8acb7a13b14ede67096c6eedn,
  0xc870974094ead8a96a450b2ef33486b4e61a4c5e97816f7a7bae007d4c53fc7dn,
  0xac39b6c0d6ce2efc577d64e03b0c3ffb23a869a2a428c424a16387fb3b48b4c6n,
  0x4e9ddb76c892fb1be9da849cf6ac6c1b2568ea2effa8527d109020a2193d586an,
  0xf210a3aece472e532624b286bc48ecb4f7f17a494ce30f58c2b0f97752b8b11en,
  0x54b248130b4f256f7d8dcc4706319e086bc2aa4e0d787aa4f8045f7b6d98dd7fn,
  0x21e0b833255917823f6bcb91b30db559e4851b3bf3ab2560980a3cc2c2fdb4ffn,
  0x52379de7b844e3e14cb3770196ca0329e7bac28f866aac825caa2ec7bf977090n,
];

export function buildReferenceNetlist(track: EdaTrack): Hex {
  const [pins, gates] = track === "PoD-AES-SBox" ? [8, aesGates()] as const : [10, multiplierGates()] as const;
  const netlist = new Uint8Array(16 + 7 * gates.length);
  netlist.set([0x54, 0x41, 0x50, 0x4e, 0x45, 0x54, 1, 0, 0, 0, 0, pins, 0, 0, 0, pins]);
  gates.forEach(([a, b], i) => {
    netlist.set([0, a >> 16, a >> 8, a & 255, b >> 16, b >> 8, b & 255], 16 + 7 * i);
  });
  return toHex(netlist);
}

function truthTable(pins: number, read: (input: number) => number) {
  const masks = Array<bigint>(pins).fill(0n);
  for (let input = 0; input < 1 << pins; input++) {
    const output = read(input);
    for (let bit = 0; bit < pins; bit++) {
      if ((output & (1 << bit)) !== 0) masks[bit] |= 1n << BigInt(input);
    }
  }
  return masks;
}

export function inspectEdaNetlist(track: EdaTrack, netlist: Hex) {
  const spec = EDA_TRACKS.find(({ id }) => id === track);
  if (!spec || netlist.length > 2 + 2 * (16 + 7 * spec.maxGates) || !/^0x(?:[\da-f]{2})+$/i.test(netlist)) return null;
  const { pins, maxGates } = spec;
  const data = hexToBytes(netlist);
  const gates = (data.length - 16) / 7;
  if (!Number.isInteger(gates) || gates < pins || gates > maxGates) return null;
  const header = [0x54, 0x41, 0x50, 0x4e, 0x45, 0x54, 1, 0, 0, 0, 0, pins, 0, 0, 0, pins];
  if (header.some((byte, i) => data[i] !== byte)) return null;

  const allBits = (1n << BigInt(1 << pins)) - 1n;
  const signals = [0n, allBits, ...truthTable(pins, (input) => input)];
  const depths = Array<number>(signals.length).fill(0);
  for (let offset = 16; offset < data.length; offset += 7) {
    const [, aHigh, aMiddle, aLow, bHigh, bMiddle, bLow] = data.subarray(offset, offset + 7);
    const a = aHigh * 65536 + aMiddle * 256 + aLow;
    const b = bHigh * 65536 + bMiddle * 256 + bLow;
    if (data[offset] !== 0 || a >= signals.length || b >= signals.length) return null;
    signals.push(allBits ^ (signals[a] & signals[b]));
    depths.push(1 + Math.max(depths[a], depths[b]));
  }
  const outputs = signals.slice(-pins);
  const expected = track === "PoD-AES-SBox" ? AES_OUTPUTS : truthTable(pins, (input) => (input & 15) * (input >> 4));
  if (outputs.some((value, i) => value !== expected[i])) return null;
  const outputDepths = depths.slice(-pins);
  return { metrics: { gates, depth: Math.max(...outputDepths), area: gates * 4 }, outputDepths, outputMasks: outputs };
}

export function verifyEdaNetlist(track: EdaTrack, netlist: Hex): CircuitMetrics | null {
  return inspectEdaNetlist(track, netlist)?.metrics ?? null;
}

export type EdaDesign = {
  track: EdaTrack;
  kind: "local" | "reference" | "example" | "submission";
  author: string;
  name: string;
  netlist: Hex;
  hash: Hex;
  metrics: CircuitMetrics;
  outputDepths: number[];
  outputMasks: bigint[];
};

// Recover one inspected result directly from the verified bit-sliced output words.
export function edaOutputAt({ outputMasks }: EdaDesign, vector: number) {
  if (!Number.isInteger(vector) || vector < 0 || vector >= (1 << outputMasks.length)) throw new RangeError("Invalid test vector");
  return outputMasks.reduce((value, word, bit) => value | (Number((word >> BigInt(vector)) & 1n) << bit), 0);
}

export function localEdaDesign(track: EdaTrack, name: string, netlist: Hex): EdaDesign | null {
  const result = inspectEdaNetlist(track, netlist);
  if (!result) return null;
  return { track, kind: "local", author: "", name, netlist, hash: keccak256(netlist), ...result };
}

// Audit every static entry locally. A supplied score, hash or label never overrides the circuit.
export function edaDesignsForTrack(track: EdaTrack, entries: readonly {
  track: string; kind: string; author: string; name: string; netlist: string; hash: string;
}[]) {
  const reference = localEdaDesign(track, "", buildReferenceNetlist(track))!;
  const designs: EdaDesign[] = [{ ...reference, kind: "reference" }];
  const seen = new Set<string>([reference.hash]);
  for (const { track: id, kind, author, name, netlist, hash } of entries) {
    if (id !== track || (kind !== "example" && kind !== "submission") || seen.has(hash)) continue;
    const design = localEdaDesign(track, name, netlist as Hex);
    if (!design || design.hash !== hash) continue;
    seen.add(hash);
    designs.push({ ...design, author, kind });
  }
  return designs.sort((a, b) => a.metrics.gates - b.metrics.gates || a.metrics.depth - b.metrics.depth || a.hash.localeCompare(b.hash));
}

export function passesEdaChallenge({ track, metrics }: EdaDesign) {
  return track === "PoD-Mul4x6" && metrics.gates < 194 && metrics.depth <= 27;
}

// Match challenges/build.mjs. Keep file names and private local metadata out of a public entry.
export function buildEdaEntry(design: EdaDesign, name: string, author: string) {
  if (design.kind !== "local" || !passesEdaChallenge(design)
    || ![name, author].every(value => /^[\p{L}\p{N}_.-][\p{L}\p{N} ._-]{0,39}$/u.test(value))) return null;
  return { filename: design.hash.slice(2) + ".json", json: JSON.stringify({ author, name, netlist: design.netlist }, null, 2) };
}

export function edaDecimals(asset: EdaAsset) {
  return asset === "BEM" ? 8 : 18;
}

export function parseEdaAmount(value: string, asset: EdaAsset = "OKB") {
  const decimals = edaDecimals(asset);
  if (!/^\d{1,12}(\.\d{1,18})?$/.test(value) || (value.split(".")[1]?.length ?? 0) > decimals) return 0n;
  return parseUnits(value, decimals);
}

const simulatedMarket = "0x0000000000000000000000000000000000000001";
const simulatedSolver = "0x0000000000000000000000000000000000000002";
const saltParameters = [
  { type: "uint256" }, { type: "address" }, { type: "uint256" },
  { type: "address" }, { type: "bytes32" }, { type: "bytes32" },
] as const;

function commitment(id: number, netlist: Hex, salt: Hex) {
  return keccak256(encodeAbiParameters(saltParameters, [
    196n, simulatedMarket, BigInt(id), simulatedSolver, keccak256(netlist), salt,
  ]));
}

export type BountyForm = { track: EdaTrack; asset: EdaAsset; amount: bigint; maxGates: number; maxDepth: number; maxArea: number };
type Bounty = BountyForm & { id: number; deadline: number };
type Commit = { block: number; digest: Hex; salt: Hex; netlist: Hex; fromLab: boolean };
export type EdaDemoState = {
  block: number;
  bounty?: Bounty;
  commit?: Commit;
  outcome?: { kind: "solved"; reward: bigint; fee: bigint; hash: Hex; netlist: Hex; metrics: CircuitMetrics }
    | { kind: "refunded"; amount: bigint };
  invalidSolution: boolean;
};
export const initialEdaDemoState: EdaDemoState = { block: 1, invalidSolution: false };
export type EdaDemoAction = { type: "publish"; form: BountyForm } | { type: "commit"; salt: Hex; netlist?: Hex }
  | { type: "advance" | "expire" | "reveal" | "refund" };

export function edaDemoReducer(state: EdaDemoState, action: EdaDemoAction): EdaDemoState {
  const { bounty, block, commit, outcome } = state;
  if (action.type === "publish") {
    const { form } = action;
    if ((bounty && !outcome) || form.amount <= 0n || ![form.maxGates, form.maxDepth, form.maxArea].every(
      (value) => Number.isInteger(value) && value > 0 && value <= 0xffffffff,
    )) return state;
    return { block, bounty: { ...form, id: (bounty?.id ?? 0) + 1, deadline: block + 12 }, invalidSolution: false };
  }
  if (!bounty || outcome) return state;
  if (action.type === "advance") return { ...state, block: block + 1 };
  if (action.type === "expire") return { ...state, block: Math.max(block, bounty.deadline) };
  if (action.type === "refund" && block >= bounty.deadline) {
    return { ...state, invalidSolution: false, outcome: { kind: "refunded", amount: bounty.amount } };
  }
  if (block >= bounty.deadline) return state;

  if (action.type === "commit" && (!commit || state.invalidSolution)) {
    const { salt } = action;
    // Snapshot the exact bytes so changing the Lab selection cannot change a pending reveal.
    const netlist = action.netlist ?? buildReferenceNetlist(bounty.track);
    if (!verifyEdaNetlist(bounty.track, netlist) || !/^0x[\da-f]{64}$/i.test(salt)) return state;
    const digest = commitment(bounty.id, netlist, salt);
    return { ...state, invalidSolution: false, commit: { block, digest, salt, netlist, fromLab: !!action.netlist } };
  }
  if (action.type === "reveal" && commit && block > commit.block) {
    const { netlist } = commit;
    const metrics = verifyEdaNetlist(bounty.track, netlist);
    if (commit.digest !== commitment(bounty.id, netlist, commit.salt) || !metrics ||
      metrics.gates > bounty.maxGates || metrics.depth > bounty.maxDepth || metrics.area > bounty.maxArea) {
      return { ...state, invalidSolution: true };
    }
    const fee = (bounty.amount * 1_500n) / 10_000n;
    return { ...state, outcome: { kind: "solved", reward: bounty.amount - fee, fee, hash: keccak256(netlist), netlist, metrics } };
  }
  return state;
}
