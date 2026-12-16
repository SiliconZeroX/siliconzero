import { type Address, parseAbi } from "viem";
import { xLayer } from "viem/chains";

export const TEST1_COLLECTION = "0x0e91460d6823c711643e650a9a4c0cc21de41614" as const;
const MAX_NETLIST_BYTES = 49_152;
const MAX_METADATA_BYTES = 64_000;
const NETLIST_CACHE_TTL_MS = 5 * 60 * 1_000;
const NETLIST_CACHE_PREFIX = `siliconzero-test1-netlist-v1:${xLayer.id}:${TEST1_COLLECTION}:`;
const nftAbi = parseAbi([
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function tokenURI(uint256 tokenId) view returns (string)",
]);

type Gate = { kind: "nand"; a: number; b: number } | { kind: "latch"; d: number };

export interface TapeNetlist {
  nIn: number;
  nOut: number;
  nand: number;
  latch: number;
  depth: number;
  gates: readonly Gate[];
}

export interface NetlistProof {
  tokenId: string;
  owner: Address;
  block: string;
  metadataUrl: string;
  netlistUrl: string;
  sha256: string;
  byteLength: number;
  netlist: TapeNetlist;
}

export function decodeTapeNetlist(bytes: Uint8Array): TapeNetlist {
  const header = [84, 65, 80, 78, 69, 84, 1, 0];
  if (bytes.length <= 16 || bytes.length > MAX_NETLIST_BYTES || header.some((byte, i) => byte !== bytes[i])) {
    throw new Error("Invalid or oversized tapnet/1 file.");
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const nIn = view.getUint32(8);
  const nOut = view.getUint32(12);
  if (nIn > 65_536 || nOut < 1 || nOut > 65_536) throw new Error("Invalid TAP-02 pin count.");

  const firstGate = 2 + nIn;
  const gates: Gate[] = [];
  const depths = new Uint32Array(firstGate + Math.floor((bytes.length - 16) / 4));
  let nand = 0;
  let latch = 0;
  let depth = 0;
  const signalAt = (offset: number) => (bytes[offset] << 16) | (bytes[offset + 1] << 8) | bytes[offset + 2];

  for (let offset = 16; offset < bytes.length;) {
    const index = firstGate + gates.length;
    const opcode = bytes[offset];
    if (opcode === 0 && offset + 7 <= bytes.length) {
      const a = signalAt(offset + 1);
      const b = signalAt(offset + 4);
      if (a >= index || b >= index) throw new Error("NAND references a future signal.");
      gates.push({ kind: "nand", a, b });
      depths[index] = Math.max(depths[a], depths[b]) + 1;
      depth = Math.max(depth, depths[index]);
      nand += 1;
      offset += 7;
    } else if (opcode === 1 && offset + 4 <= bytes.length) {
      gates.push({ kind: "latch", d: signalAt(offset + 1) });
      latch += 1;
      offset += 4;
    } else {
      throw new Error("Unsupported opcode or truncated TAP-02 record.");
    }
  }

  if (gates.length < nOut || gates.some((gate) => gate.kind === "latch" && gate.d >= firstGate + gates.length)) {
    throw new Error("Invalid output count or latch reference.");
  }
  return { nIn, nOut, nand, latch, depth, gates };
}

export function evaluateTapeBeat(netlist: TapeNetlist, input: Uint8Array, state = new Uint8Array(0)) {
  const readBit = (bytes: Uint8Array, index: number) => ((bytes[index >> 3] ?? 0) >> (index & 7)) & 1;
  const firstGate = 2 + netlist.nIn;
  const signal = new Uint8Array(firstGate + netlist.gates.length);
  signal[1] = 1;
  for (let i = 0; i < netlist.nIn; i += 1) signal[2 + i] = readBit(input, i);

  let latchIndex = 0;
  for (const [index, gate] of netlist.gates.entries()) {
    signal[firstGate + index] = gate.kind === "nand"
      ? 1 - (signal[gate.a] & signal[gate.b])
      : readBit(state, latchIndex++);
  }

  const outputs = new Uint8Array(Math.ceil(netlist.nOut / 8));
  const offset = signal.length - netlist.nOut;
  for (let i = 0; i < netlist.nOut; i += 1) outputs[i >> 3] |= signal[offset + i] << (i & 7);

  const nextState = new Uint8Array(Math.ceil(netlist.latch / 8));
  latchIndex = 0;
  for (const gate of netlist.gates) {
    if (gate.kind !== "latch") continue;
    nextState[latchIndex >> 3] |= signal[gate.d] << (latchIndex & 7);
    latchIndex += 1;
  }
  return { outputs, nextState };
}

export class NetlistProofError extends Error {
  code: "rpc" | "relay" | "commitment";
  constructor(code: NetlistProofError["code"], cause?: unknown) {
    super({ rpc: "X Layer read failed.", relay: "TapeRelay read failed.", commitment: "Netlist SHA-256 or size mismatch." }[code], { cause });
    this.code = code;
  }
}

export async function validateNetlistBytes(bytes: Uint8Array<ArrayBuffer>, size: number, sha256: string) {
  if (bytes.length !== size || await digestNetlist(bytes) !== sha256) throw new NetlistProofError("commitment");
}

function tapeRelayEndpoint(url: string) {
  const endpoint = new URL(url);
  const hosts = ["nft.taperelay.com", "relay1.taperelay.com", "relay2.taperelay.com", "relay3.taperelay.com"];
  if (endpoint.protocol !== "https:" || !hosts.includes(endpoint.hostname) || endpoint.port || endpoint.username || endpoint.password) {
    throw new Error("The token references an unsupported content host.");
  }
  return endpoint;
}

async function readTapeRelay(endpoint: URL, limit: number, signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(8_000);
  const response = await fetch(endpoint, {
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    redirect: "error",
    credentials: "omit",
  });
  if (!response.ok || !response.body) throw new Error(`TapeRelay returned HTTP ${response.status}.`);

  const reader = response.body.getReader();
  const bytes = new Uint8Array(limit);
  let length = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) return bytes.slice(0, length);
      if (length + chunk.value.length > limit) throw new Error("TapeRelay content exceeds the supported size.");
      bytes.set(chunk.value, length);
      length += chunk.value.length;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export function hexBytes(bytes: Uint8Array) {
  return `0x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

async function digestNetlist(bytes: Uint8Array<ArrayBuffer>) {
  return hexBytes(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
}

async function readCachedNetlist(key: string, expectedHash: string, byteLength: number) {
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw || raw.length > MAX_NETLIST_BYTES * 2 + 256) return;
    const record = JSON.parse(raw) as { storedAt?: number; sha256?: string; hex?: string } | null;
    const now = Date.now();
    if (record?.storedAt === undefined || !Number.isSafeInteger(record.storedAt) || record.storedAt > now ||
        now - record.storedAt >= NETLIST_CACHE_TTL_MS || record.sha256 !== expectedHash ||
        typeof record.hex !== "string" || record.hex.length !== byteLength * 2 || !/^[0-9a-f]+$/.test(record.hex)) return;
    const bytes = new Uint8Array(byteLength);
    for (let i = 0; i < bytes.length; i++) bytes[i] = Number.parseInt(record.hex.slice(i * 2, i * 2 + 2), 16);
    if (await digestNetlist(bytes) === expectedHash) return bytes;
  } catch {
    // Storage may be disabled, corrupted, or unavailable. Use the verified network path.
  }
}

function cacheVerifiedNetlist(key: string, bytes: Uint8Array, sha256: string) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify({ storedAt: Date.now(), sha256, hex: hexBytes(bytes).slice(2) }));
  } catch {
    // A quota or storage error does not affect the verified result.
  }
}

export async function readTest1Netlist(tokenId: bigint, signal?: AbortSignal): Promise<NetlistProof> {
  signal?.throwIfAborted();
  const { xLayerClient: client } = await import("@/config/chains");
  const rpcFailure = (error: unknown): never => { throw new NetlistProofError("rpc", error); };
  const relayFailure = (error: unknown): never => { throw new NetlistProofError("relay", error); };
  const [chainId, blockNumber] = await Promise.all([client.getChainId(), client.getBlockNumber({ cacheTime: 0 })]).catch(rpcFailure);
  if (chainId !== xLayer.id) throw new NetlistProofError("rpc");
  const params = { address: TEST1_COLLECTION, abi: nftAbi, args: [tokenId] as const, blockNumber };
  const [owner, metadataUrl] = await Promise.all([
    client.readContract({ ...params, functionName: "ownerOf" }),
    client.readContract({ ...params, functionName: "tokenURI" }),
  ]).catch(rpcFailure);
  const metadataBytes = await readTapeRelay(tapeRelayEndpoint(metadataUrl), MAX_METADATA_BYTES, signal).catch(relayFailure);
  const tap = (JSON.parse(new TextDecoder().decode(metadataBytes)) as { tap?: {
    id?: string;
    state?: string;
    netlist?: { format?: string; sha256?: string; bytes?: number; nIn?: number; nOut?: number; nand?: number; latch?: number; uris?: unknown[] };
  } }).tap;
  const entry = tap?.netlist;
  if (tap?.id !== `eip155:196/erc721:${TEST1_COLLECTION}/${tokenId}` || tap?.state !== "revealed" ||
      entry?.format !== "tapnet/1" || typeof entry.sha256 !== "string" ||
      !/^0x[\da-f]{64}$/.test(entry.sha256) || !Number.isSafeInteger(entry.bytes) ||
      entry.bytes! <= 16 || entry.bytes! > MAX_NETLIST_BYTES || typeof entry.uris?.[0] !== "string") {
    throw new Error("TapeCode metadata has no supported revealed netlist for this token.");
  }

  const netlistUrl = entry.uris[0];
  const netlistEndpoint = tapeRelayEndpoint(netlistUrl);
  const cacheKey = `${NETLIST_CACHE_PREFIX}${tokenId}`;
  // Refresh owner and metadata first, then recheck any cached bytes against the latest commitment.
  const cached = await readCachedNetlist(cacheKey, entry.sha256, entry.bytes!);
  signal?.throwIfAborted();
  const bytes = cached ?? await readTapeRelay(netlistEndpoint, MAX_NETLIST_BYTES, signal).catch(relayFailure);
  if (!cached) await validateNetlistBytes(bytes, entry.bytes!, entry.sha256);
  const netlist = decodeTapeNetlist(bytes);
  if (netlist.nIn !== entry.nIn || netlist.nOut !== entry.nOut || netlist.nand !== entry.nand || netlist.latch !== entry.latch) {
    throw new Error("Decoded netlist metrics disagree with TapeCode metadata.");
  }
  signal?.throwIfAborted();
  if (!cached) cacheVerifiedNetlist(cacheKey, bytes, entry.sha256);

  return { tokenId: tokenId.toString(), owner, block: blockNumber.toString(), metadataUrl, netlistUrl, sha256: entry.sha256, byteLength: bytes.length, netlist };
}
