import { type Address, isAddressEqual, zeroAddress } from "viem";
import { TCT1_ADDRESS, xLayer, xLayerClient as client } from "@/config/chains";
import { liveDeployment } from "@/config/prelaunch";
import { genesisClockAbi, miningConnectionsAbi, tapeCodeTest1Abi, test1RegistryAbi, test1TransferEvent } from "./abis";
import { TEST1_COLLECTION } from "./tapeNetlist";
import { cachedBoardIds } from "./registryStats";

const UINT256_LIMIT = 1n << 256n;
const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11";
// The canonical Test1 collection has a fixed MAX_SUPPLY and uses IDs 1 through 10,000.
const LAST_TEST1_ID = 10_000;
const BATCH_SIZE = 600;
const SMALL_BATCH_SIZE = 400;
const CONCURRENT_BATCHES = 4;
// The public endpoints allow at most 100 blocks in a single log query.
const TRANSFER_LOG_WINDOW = 100n;

export class LiveRegistryError extends Error {}

export type LiveSnapshot = {
  blockNumber: bigint;
  registeredCount: bigint;
  registeredWeight?: bigint;
  miningPool?: Address;
  dividendPool?: Address;
  externalDividendPool?: Address;
  arena?: Address;
  genesisState: "unconfigured" | "unscheduled" | "scheduled" | "live";
  awaitingBinding?: boolean;
  genesisStartTime: bigint;
};

export type LiveToken = {
  tokenId: bigint;
  owner: Address;
  active: boolean;
  registeredHolder: Address;
  stale: boolean;
  version: number;
  feeBps: number;
  marketOpen: boolean;
  tier: number | null;
  // Registry weights have four decimal places. An unregistered Test1 has weight 0.
  genesisHashrate: bigint | null;
};

export type WalletTest1 = {
  blockNumber: bigint;
  balance: bigint;
  tokens: LiveToken[];
  complete: boolean;
};

type Registration = readonly [
  holder: Address, lastFreeIrisAt: bigint, version: number, scoreBps: number, feeBps: number, tier: number, marketOpen: boolean,
];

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
  const [chainId, block] = await Promise.all([client.getChainId(), client.getBlock({ blockTag: "latest" })]);
  if (chainId !== xLayer.id || block.number === null) throw new LiveRegistryError("The configured RPC did not return an X Layer Mainnet block.");
  const blockNumber = block.number;
  const registryContract = { address: deployment.registry, abi: test1RegistryAbi, blockNumber } as const;
  const [registryCode, collection, registeredCount, registeredWeight, miningPool, dividendPool, externalDividendPool, arena] = await Promise.all([
    client.getCode({ address: deployment.registry, blockNumber }),
    client.readContract({ ...registryContract, functionName: "collection" }),
    client.readContract({ ...registryContract, functionName: "registeredCount" }),
    client.readContract({ ...registryContract, functionName: "totalRegisteredWeight" }).catch(() => undefined),
    client.readContract({ ...registryContract, functionName: "miningPool" }).catch(() => undefined),
    client.readContract({ ...registryContract, functionName: "dividendPool" }).catch(() => undefined),
    client.readContract({ ...registryContract, functionName: "externalDividendPool" }).catch(() => undefined),
    client.readContract({ ...registryContract, functionName: "arena" }).catch(() => undefined),
  ]);
  if (!registryCode || registryCode === "0x" || !isAddressEqual(collection, TCT1_ADDRESS)) {
    throw new LiveRegistryError("The configured registry does not match the official X Layer Test1 collection.");
  }
  const registryStatus = { blockNumber, registeredCount, registeredWeight, miningPool, dividendPool, externalDividendPool, arena };
  // Core Step 1 exports the proposed vault before the one-time pool binding.
  // Keep Registry operations available, never trust this vault as a launch signal.
  if (miningPool === zeroAddress) return {
    ...registryStatus, genesisStartTime: 0n, genesisState: "unconfigured",
    awaitingBinding: Boolean(deployment.genesis || deployment.invalidGenesis),
  };
  if (deployment.invalidGenesis) throw new LiveRegistryError("The optional Genesis vault address is invalid for this build.");
  if (!deployment.genesis) return { ...registryStatus, genesisStartTime: 0n, genesisState: "unconfigured" };

  const genesisContract = { address: deployment.genesis, abi: genesisClockAbi, blockNumber } as const;
  const [genesisCode, genesisMining, start, locked, started] = await Promise.all([
    client.getCode({ address: deployment.genesis, blockNumber }),
    client.readContract({ ...genesisContract, functionName: "miners" }),
    client.readContract({ ...genesisContract, functionName: "genesisStartTime" }),
    client.readContract({ ...genesisContract, functionName: "genesisLocked" }),
    client.readContract({ ...genesisContract, functionName: "isGenesisLive" }),
  ]);
  if (!genesisCode || genesisCode === "0x" || !miningPool || isAddressEqual(miningPool, zeroAddress)
    || !isAddressEqual(miningPool, genesisMining)) {
    throw new LiveRegistryError("The registry and Genesis vault do not match the official Test1 collection and a linked mining pool.");
  }
  const miningContract = { address: miningPool, abi: miningConnectionsAbi, blockNumber } as const;
  const [miningGenesis, miningRegistry] = await Promise.all([
    client.readContract({ ...miningContract, functionName: "genesis" }),
    client.readContract({ ...miningContract, functionName: "registry" }),
  ]);
  if (!isAddressEqual(miningGenesis, deployment.genesis) || !isAddressEqual(miningRegistry, deployment.registry)
    || locked !== (start > 0n) || started !== (locked && block.timestamp >= start)) {
    throw new LiveRegistryError("The configured contract links or Genesis clock could not be verified.");
  }
  return { ...registryStatus, genesisStartTime: start, genesisState: started ? "live" : locked ? "scheduled" : "unscheduled" };
}

export async function readLiveToken(tokenId: bigint, blockNumber: bigint): Promise<LiveToken> {
  const { registry } = requireLiveDeployment();
  const registryContract = { address: registry, abi: test1RegistryAbi, args: [tokenId], blockNumber } as const;
  const [owner, activeHolder, registration, tier, genesisHashrate] = await Promise.all([
    client.readContract({ address: TCT1_ADDRESS, abi: tapeCodeTest1Abi, functionName: "ownerOf", args: [tokenId], blockNumber }),
    client.readContract({ ...registryContract, functionName: "activeHolder" }),
    client.readContract({ ...registryContract, functionName: "registrations" }),
    client.readContract({ ...registryContract, functionName: "tierOf" }).catch(() => null),
    client.readContract({ ...registryContract, functionName: "genesisHashrate" }).catch(() => null),
  ]);
  const token = liveToken(tokenId, owner, activeHolder, registration, tier, genesisHashrate);
  if (!token) throw new LiveRegistryError("Inconsistent Test1 registration. Refresh and try again.");
  return token;
}

function liveToken(tokenId: bigint, owner: Address, activeHolder: Address, registration: Registration, tier: number | null, genesisHashrate: bigint | null): LiveToken | null {
  const [registeredHolder, , version, , feeBps, , marketOpen] = registration;
  // All three reads refer to the same block. Contradictory data must never
  // turn an existing registration into a new softStake prompt.
  const active = isAddressEqual(owner, registeredHolder);
  if (owner === zeroAddress || !isAddressEqual(activeHolder, active ? owner : zeroAddress)
    || (genesisHashrate !== null && (genesisHashrate > 0n) !== active)) return null;
  return {
    tokenId, owner, registeredHolder, version, active,
    stale: registeredHolder !== zeroAddress && !active,
    feeBps, marketOpen, tier: tier !== null && tier >= 0 && tier <= 3 ? tier : null, genesisHashrate,
  };
}

function multicallAtBlock(blockNumber: bigint) {
  return { multicallAddress: MULTICALL3, batchSize: 0, blockNumber } as const;
}

async function readEnumerableIds(account: Address, balance: bigint, blockNumber: bigint, signal: AbortSignal) {
  const limit = Number(balance > BigInt(LAST_TEST1_ID) ? BigInt(LAST_TEST1_ID) : balance);
  const page = async (start: number) => {
    const result = await client.multicall({
      ...multicallAtBlock(blockNumber),
      contracts: Array.from({ length: Math.min(BATCH_SIZE, limit - start) }, (_, offset) => ({
        address: TCT1_ADDRESS, abi: tapeCodeTest1Abi, functionName: "tokenOfOwnerByIndex", args: [account, BigInt(start + offset)],
      }) as const),
    }).catch(() => []);
    return result.flatMap((item) => item.status === "success" ? [item.result] : []);
  };
  const ids = await page(0);
  signal.throwIfAborted();
  // The canonical collection does not implement Enumerable. Stop after its first failed page.
  if (ids.length === 0) return ids;
  for (let start = BATCH_SIZE; start < limit; start += BATCH_SIZE * CONCURRENT_BATCHES) {
    signal.throwIfAborted();
    const starts = Array.from({ length: CONCURRENT_BATCHES }, (_, offset) => start + offset * BATCH_SIZE).filter((offset) => offset < limit);
    const pages = await Promise.all(starts.map(page));
    for (const found of pages) ids.push(...found);
  }
  return ids;
}

async function readRecentTransferIds(account: Address, blockNumber: bigint) {
  const queries = [];
  for (let i = 0n; i < BigInt(CONCURRENT_BATCHES) && i * TRANSFER_LOG_WINDOW <= blockNumber; i++) {
    const toBlock = blockNumber - i * TRANSFER_LOG_WINDOW;
    const fromBlock = toBlock >= TRANSFER_LOG_WINDOW ? toBlock - TRANSFER_LOG_WINDOW + 1n : 0n;
    queries.push(client.getLogs({ address: TCT1_ADDRESS, event: test1TransferEvent, args: { to: account }, fromBlock, toBlock, strict: true }));
  }
  const pages = await Promise.allSettled(queries);
  return pages.flatMap((page) => page.status === "fulfilled" ? page.value.map((event) => event.args.tokenId) : []);
}

async function collectOwnedTest1(account: Address, candidateIds: readonly bigint[], owned: Set<bigint>, balance: bigint, blockNumber: bigint, signal: AbortSignal) {
  const ids = [...new Set(candidateIds.filter((id) => id >= 0n && id < UINT256_LIMIT && !owned.has(id)))];
  async function readPage(page: bigint[]): Promise<void> {
    const result = await client.multicall({
      ...multicallAtBlock(blockNumber),
      contracts: page.map((tokenId) => ({
        address: TCT1_ADDRESS, abi: tapeCodeTest1Abi, functionName: "ownerOf", args: [tokenId],
      }) as const),
    }).catch(() => []);
    signal.throwIfAborted();
    if (page.length > SMALL_BATCH_SIZE && !result.some((item) => item.status === "success")) {
      // Keep the retry sequential within its slot so the RPC concurrency remains bounded.
      await readPage(page.slice(0, SMALL_BATCH_SIZE));
      if (BigInt(owned.size) < balance) await readPage(page.slice(SMALL_BATCH_SIZE));
      return;
    }
    result.forEach((item, index) => {
      if (item.status === "success" && isAddressEqual(item.result, account)) owned.add(page[index]);
    });
  }

  for (let i = 0; i < ids.length && BigInt(owned.size) < balance; i += BATCH_SIZE * CONCURRENT_BATCHES) {
    signal.throwIfAborted();
    const pages = Array.from({ length: CONCURRENT_BATCHES }, (_, j) => ids.slice(i + j * BATCH_SIZE, i + (j + 1) * BATCH_SIZE));
    await Promise.all(pages.filter((page) => page.length > 0).map(readPage));
  }
}

async function readOwnedRegistrations(owner: Address, registry: Address, ids: bigint[], blockNumber: bigint, signal: AbortSignal) {
  const tokens: LiveToken[] = [];
  const options = multicallAtBlock(blockNumber);
  for (let i = 0; i < ids.length; i += BATCH_SIZE) {
    signal.throwIfAborted();
    const contracts = ids.slice(i, i + BATCH_SIZE).map((tokenId) => ({ address: registry, abi: test1RegistryAbi, args: [tokenId] }) as const);
    const [holders, registrations, tiers, hashrates] = await Promise.all([
      client.multicall({ ...options, contracts: contracts.map((contract) => ({ ...contract, functionName: "activeHolder" }) as const) }).catch(() => []),
      client.multicall({ ...options, contracts: contracts.map((contract) => ({ ...contract, functionName: "registrations" }) as const) }).catch(() => []),
      client.multicall({ ...options, contracts: contracts.map((contract) => ({ ...contract, functionName: "tierOf" }) as const) }).catch(() => []),
      client.multicall({ ...options, contracts: contracts.map((contract) => ({ ...contract, functionName: "genesisHashrate" }) as const) }).catch(() => []),
    ]);
    contracts.forEach(({ args: [tokenId] }, index) => {
      const holder = holders[index];
      const registration = registrations[index];
      const tier = tiers[index];
      const hashrate = hashrates[index];
      if (holder?.status === "success" && registration?.status === "success") {
        const token = liveToken(tokenId, owner, holder.result, registration.result,
          tier?.status === "success" ? tier.result : null, hashrate?.status === "success" ? hashrate.result : null);
        if (token) tokens.push(token);
      }
    });
  }
  return tokens;
}

export async function readWalletTest1(account: Address, signal: AbortSignal, cachedTokenIds: readonly bigint[] = []): Promise<WalletTest1> {
  const { registry } = requireLiveDeployment();
  if (!isAddressEqual(TCT1_ADDRESS, TEST1_COLLECTION)) throw new LiveRegistryError("Wallet lookup requires the canonical Test1 collection.");
  signal.throwIfAborted();
  const [chainId, blockNumber] = await Promise.all([client.getChainId(), client.getBlockNumber({ cacheTime: 0 })]);
  if (chainId !== xLayer.id) throw new LiveRegistryError("Incorrect wallet discovery network.");
  signal.throwIfAborted();
  const balance = await client.readContract({
    address: TCT1_ADDRESS, abi: tapeCodeTest1Abi, functionName: "balanceOf", args: [account], blockNumber,
  });
  signal.throwIfAborted();
  if (balance === 0n) return { blockNumber, balance, tokens: [], complete: true };

  const owned = new Set<bigint>();
  const collect = (ids: readonly bigint[]) => collectOwnedTest1(account, ids, owned, balance, blockNumber, signal);
  const needsDiscovery = () => BigInt(owned.size) < balance;
  await collect(cachedTokenIds.slice(0, LAST_TEST1_ID));
  if (needsDiscovery()) await collect(cachedBoardIds(registry));
  if (needsDiscovery()) await collect(await readEnumerableIds(account, balance, blockNumber, signal));
  if (needsDiscovery()) {
    signal.throwIfAborted();
    await collect(await readRecentTransferIds(account, blockNumber));
  }
  if (needsDiscovery()) {
    // An old purchase may have no recent log. Reconcile against live custody across the known ID range.
    await collect(Array.from({ length: LAST_TEST1_ID }, (_, offset) => BigInt(offset + 1)));
  }
  const ids = [...owned].sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
  const tokens = await readOwnedRegistrations(account, registry, ids, blockNumber, signal);
  signal.throwIfAborted();
  // Only report a complete inventory when verified IDs account for the on-chain balance.
  return { blockNumber, balance, tokens, complete: BigInt(tokens.length) === balance };
}
