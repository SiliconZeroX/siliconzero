import { type Address, isAddressEqual, zeroAddress } from "viem";
import { TCT1_ADDRESS, xLayer, xLayerClient as client } from "@/config/chains";
import { liveDeployment } from "@/config/prelaunch";
import { genesisClockAbi, miningConnectionsAbi, tapeCodeTest1Abi, test1RegisteredEvent, test1RegistryAbi } from "./abis";

const LOG_CHUNK = 2_000n;
const CHUNKS_PER_PAGE = 5;
const UINT256_LIMIT = 1n << 256n;

export class LiveRegistryError extends Error {}

export type LiveSnapshot = {
  blockNumber: bigint;
  registeredCount: bigint;
  genesisState: "unconfigured" | "unscheduled" | "scheduled" | "live";
  genesisStartTime: bigint;
};

export type LiveToken = {
  tokenId: bigint;
  owner: Address;
  active: boolean;
  feeBps: number;
  marketOpen: boolean;
};

export function parseTest1TokenId(input: string) {
  const value = input.trim();
  if (!/^\d{1,78}$/.test(value)) throw new LiveRegistryError("Enter a valid nonnegative Test1 token ID.");
  const tokenId = BigInt(value);
  if (tokenId >= UINT256_LIMIT) throw new LiveRegistryError("Token ID exceeds the ERC-721 uint256 range.");
  return tokenId;
}

export function requireLiveDeployment() {
  if (!liveDeployment) throw new LiveRegistryError("The Test1 registry is not configured for this build.");
  return liveDeployment;
}

export async function readLiveSnapshot(): Promise<LiveSnapshot> {
  const deployment = requireLiveDeployment();
  if (deployment.invalidGenesis) throw new LiveRegistryError("The optional Genesis vault address is invalid for this build.");
  const [chainId, block] = await Promise.all([client.getChainId(), client.getBlock({ blockTag: "latest" })]);
  if (chainId !== xLayer.id || block.number === null) throw new LiveRegistryError("The configured RPC did not return an X Layer Mainnet block.");
  const blockNumber = block.number;
  const registryContract = { address: deployment.registry, abi: test1RegistryAbi, blockNumber } as const;
  const [registryCode, collection, registeredCount] = await Promise.all([
    client.getCode({ address: deployment.registry, blockNumber }),
    client.readContract({ ...registryContract, functionName: "collection" }),
    client.readContract({ ...registryContract, functionName: "registeredCount" }),
  ]);
  if (!registryCode || registryCode === "0x" || !isAddressEqual(collection, TCT1_ADDRESS)) {
    throw new LiveRegistryError("The configured registry does not match the official X Layer Test1 collection.");
  }
  if (!deployment.genesis) return { blockNumber, registeredCount, genesisStartTime: 0n, genesisState: "unconfigured" };

  const genesisContract = { address: deployment.genesis, abi: genesisClockAbi, blockNumber } as const;
  const [genesisCode, registryMining, genesisMining, start, locked, started] = await Promise.all([
    client.getCode({ address: deployment.genesis, blockNumber }),
    client.readContract({ ...registryContract, functionName: "miningPool" }),
    client.readContract({ ...genesisContract, functionName: "miners" }),
    client.readContract({ ...genesisContract, functionName: "genesisStartTime" }),
    client.readContract({ ...genesisContract, functionName: "genesisLocked" }),
    client.readContract({ ...genesisContract, functionName: "isGenesisLive" }),
  ]);
  if (!genesisCode || genesisCode === "0x" || isAddressEqual(registryMining, zeroAddress)
    || !isAddressEqual(registryMining, genesisMining)) {
    throw new LiveRegistryError("The registry and Genesis vault do not match the official Test1 collection and a linked mining pool.");
  }
  const miningContract = { address: registryMining, abi: miningConnectionsAbi, blockNumber } as const;
  const [miningGenesis, miningRegistry] = await Promise.all([
    client.readContract({ ...miningContract, functionName: "genesis" }),
    client.readContract({ ...miningContract, functionName: "registry" }),
  ]);
  if (!isAddressEqual(miningGenesis, deployment.genesis) || !isAddressEqual(miningRegistry, deployment.registry)
    || locked !== (start > 0n) || started !== (locked && block.timestamp >= start)) {
    throw new LiveRegistryError("The configured contract links or Genesis clock could not be verified.");
  }
  return { blockNumber, registeredCount, genesisStartTime: start, genesisState: started ? "live" : locked ? "scheduled" : "unscheduled" };
}

export async function readLiveToken(tokenId: bigint, blockNumber: bigint): Promise<LiveToken> {
  const { registry } = requireLiveDeployment();
  const registryContract = { address: registry, abi: test1RegistryAbi, args: [tokenId], blockNumber } as const;
  const [owner, activeHolder, registration] = await Promise.all([
    client.readContract({ address: TCT1_ADDRESS, abi: tapeCodeTest1Abi, functionName: "ownerOf", args: [tokenId], blockNumber }),
    client.readContract({ ...registryContract, functionName: "activeHolder" }),
    client.readContract({ ...registryContract, functionName: "registrations" }),
  ]);
  const [registeredHolder, , , , feeBps, , marketOpen] = registration;
  return { tokenId, owner, active: isAddressEqual(owner, activeHolder) && isAddressEqual(owner, registeredHolder), feeBps, marketOpen };
}

export async function readRegisteredPage(holder: Address, throughBlock: bigint, minimumBlock = 0n) {
  const { registry, registryDeploymentBlock } = requireLiveDeployment();
  const firstBlock = registryDeploymentBlock !== null && registryDeploymentBlock > minimumBlock ? registryDeploymentBlock : minimumBlock;
  if (throughBlock < firstBlock) return { tokenIds: [], fromBlock: throughBlock, nextBlock: null };
  const queries = [];
  let cursor = throughBlock + 1n;
  for (let i = 0; i < CHUNKS_PER_PAGE && cursor > firstBlock; i++) {
    const toBlock = cursor - 1n;
    const fromBlock = cursor - firstBlock > LOG_CHUNK ? cursor - LOG_CHUNK : firstBlock;
    queries.push(client.getLogs({ address: registry, event: test1RegisteredEvent, args: { holder }, fromBlock, toBlock, strict: true }));
    cursor = fromBlock;
  }
  const pages = await Promise.all(queries);
  const ids = new Set<bigint>();
  for (const page of pages) for (const event of page) ids.add(event.args.tokenId);
  return { tokenIds: [...ids], fromBlock: cursor, nextBlock: cursor > firstBlock ? cursor - 1n : null };
}

export async function verifyRegisteredTokens(account: Address, tokenIds: Iterable<bigint>, blockNumber: bigint) {
  const ids = [...new Set(tokenIds)];
  const active: LiveToken[] = [];
  let unavailable = 0;
  for (let i = 0; i < ids.length; i += 8) {
    const group = await Promise.allSettled(ids.slice(i, i + 8).map((id) => readLiveToken(id, blockNumber)));
    for (const entry of group) {
      if (entry.status === "rejected") unavailable++;
      else if (entry.value.active && isAddressEqual(entry.value.owner, account)) active.push(entry.value);
    }
  }
  active.sort((a, b) => a.tokenId < b.tokenId ? -1 : a.tokenId > b.tokenId ? 1 : 0);
  return { active, unavailable };
}
