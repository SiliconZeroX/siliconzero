import {
  concatHex, hexToBytes, isAddressEqual, keccak256, numberToHex, parseAbi, stringToHex,
  type Hex, type PublicClient,
} from "viem";
import type { EDA_ROUTER, EDA_TRACKS, EdaDesign } from "./edaBounty";

type Verifier = typeof EDA_TRACKS[number];
type Reader = Pick<PublicClient, "getChainId" | "getBlockNumber" | "readContract">;
const routerAbi = parseAbi([
  "function verifiers(bytes32 track) view returns (address)",
  "function verify(bytes32 track, bytes netlist) view returns (bytes32 structuralHash, uint32 gates, uint32 depth, uint32 area)",
]);

// The Solidity verifiers hash each NAND with its operands in canonical order.
// This hash describes the circuit, whereas keccak256(netlist) identifies the exact file.
function structuralHash(spec: Verifier, netlist: Hex, trackId: Hex) {
  const word = (n: number) => numberToHex(n, { size: 32 });
  const bytes = hexToBytes(netlist);
  const hashes = Array.from({ length: spec.pins + 2 }, (_, i) => keccak256(concatHex([word(0), word(i)])));
  const operand = (i: number) => hashes[bytes[i] * 65536 + bytes[i + 1] * 256 + bytes[i + 2]];
  for (let i = 16; i < bytes.length; i += 7) {
    const left = operand(i + 1);
    const right = operand(i + 4);
    const operands = left < right ? [left, right] : [right, left];
    hashes.push(keccak256(concatHex([word(1), ...operands])));
  }
  return keccak256(concatHex([trackId, ...hashes.slice(-spec.pins)]));
}

export class EdaProofMismatch extends Error {}

// Only called after the user explicitly agrees to send the selected bytes to the RPC.
export async function verifyEdaMainnet(client: Reader, router: typeof EDA_ROUTER, spec: Verifier, design: EdaDesign) {
  if (spec.id !== design.track || keccak256(design.netlist) !== design.hash || await client.getChainId() !== 196) {
    throw new EdaProofMismatch();
  }
  const blockNumber = await client.getBlockNumber({ cacheTime: 0 });
  const contract = { address: router, abi: routerAbi, blockNumber } as const;
  const trackId = keccak256(stringToHex(spec.id));
  const verifier = await client.readContract({ ...contract, functionName: "verifiers", args: [trackId] });
  if (!isAddressEqual(verifier, spec.address)) throw new EdaProofMismatch();
  const [hash, gates, depth, area] = await client.readContract({
    ...contract, functionName: "verify", args: [trackId, design.netlist],
  });
  if (hash !== structuralHash(spec, design.netlist, trackId)
    || gates !== design.metrics.gates || depth !== design.metrics.depth || area !== design.metrics.area) {
    throw new EdaProofMismatch();
  }
  return { chainId: 196, blockNumber: blockNumber.toString(), router, verifier, structuralHash: hash };
}
