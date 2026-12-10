import { type Address, getAddress, isAddress, isAddressEqual, zeroAddress } from "viem";
import { TCT1_ADDRESS, xLayer, xLayerClient as client } from "@/config/chains";
import { liveDeployment } from "@/config/prelaunch";
import { fabOccupancyAbi, miningConnectionsAbi, tapeCodeTest1Abi, test1RegistryAbi } from "./abis";

const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11";
const LAST_TEST1_ID = 10_000;
const BATCH_SIZE = 600;
const SMALL_BATCH_SIZE = 400;
const CONCURRENT_BATCHES = 4;
const fabSetting = process.env.NEXT_PUBLIC_FAB_ENGINE_ADDRESS?.trim();

export class LiveMpwMarketError extends Error {}

export type LiveMpwListing = {
  tokenId: bigint;
  holder: Address;
  slots: number;
  yieldBps: number;
  feeBps: number;
  usedSlots: bigint | null;
  availableSlots: number | null;
  blockNumber: bigint;
};

type Occupancy = "verified" | "unconfigured" | "unavailable";

export type LiveMpwMarketSnapshot = {
  listings: LiveMpwListing[];
  blockNumber: bigint;
  registeredCount: bigint;
  complete: boolean;
  occupancy: Occupancy;
};

type MarketOccupancy = { occupancy: "verified"; fab: Address } | { occupancy: "unconfigured" | "unavailable"; fab: null };
type MarketContext = { registry: Address; blockNumber: bigint; registeredCount: bigint } & MarketOccupancy;
type MpwInfo = readonly [holder: Address, slots: number, yieldBps: number, feeBps: number, open: boolean];
type Candidate = { tokenId: bigint; info: MpwInfo };

async function resolveFab(registry: Address, blockNumber: bigint): Promise<MarketOccupancy> {
  if (fabSetting && (!isAddress(fabSetting) || isAddressEqual(fabSetting, zeroAddress))) {
    return { occupancy: "unavailable", fab: null };
  }
  const mining = await client.readContract({ address: registry, abi: test1RegistryAbi, functionName: "miningPool", blockNumber });
  if (isAddressEqual(mining, zeroAddress)) {
    return { occupancy: fabSetting ? "unavailable" : "unconfigured", fab: null };
  }
  const miningContract = { address: mining, abi: miningConnectionsAbi, blockNumber } as const;
  const [miningCode, miningRegistry, source] = await Promise.all([
    client.getCode({ address: mining, blockNumber }),
    client.readContract({ ...miningContract, functionName: "registry" }),
    client.readContract({ ...miningContract, functionName: "source" }),
  ]);
  if (!miningCode || miningCode === "0x" || !isAddressEqual(miningRegistry, registry) || isAddressEqual(source, zeroAddress)
    || isAddressEqual(source, registry) || isAddressEqual(source, mining)
    || (fabSetting && !isAddressEqual(source, getAddress(fabSetting)))) {
    return { occupancy: "unavailable", fab: null };
  }
  const fabContract = { address: source, abi: fabOccupancyAbi, blockNumber } as const;
  const [fabCode, fabRegistry, fabMining] = await Promise.all([
    client.getCode({ address: source, blockNumber }),
    client.readContract({ ...fabContract, functionName: "boards" }),
    client.readContract({ ...fabContract, functionName: "mining" }),
  ]);
  return fabCode && fabCode !== "0x" && isAddressEqual(fabRegistry, registry) && isAddressEqual(fabMining, mining)
    ? { occupancy: "verified", fab: source }
    : { occupancy: "unavailable", fab: null };
}

async function readMarketContext(): Promise<MarketContext> {
  if (!liveDeployment) throw new LiveMpwMarketError("The X Layer MPW registry is not configured.");
  const { registry } = liveDeployment;
  try {
    const [chainId, blockNumber] = await Promise.all([client.getChainId(), client.getBlockNumber({ cacheTime: 0 })]);
    if (chainId !== xLayer.id) throw new LiveMpwMarketError("The MPW RPC did not identify itself as X Layer mainnet.");
    const contract = { address: registry, abi: test1RegistryAbi, blockNumber } as const;
    const [code, collection, firstBlock, registeredCount] = await Promise.all([
      client.getCode({ address: registry, blockNumber }),
      client.readContract({ ...contract, functionName: "collection" }),
      client.readContract({ ...contract, functionName: "deploymentBlock" }),
      client.readContract({ ...contract, functionName: "registeredCount" }),
    ]);
    if (!code || code === "0x" || !isAddressEqual(collection, TCT1_ADDRESS)) {
      throw new LiveMpwMarketError("The configured MPW registry is not linked to the official Test1 collection.");
    }
    if (firstBlock === 0n || firstBlock > blockNumber || registeredCount > BigInt(LAST_TEST1_ID)
      || (liveDeployment.registryDeploymentBlock !== null && liveDeployment.registryDeploymentBlock !== firstBlock)) {
      throw new LiveMpwMarketError("The MPW Registry creation block or registered count could not be verified.");
    }
    const occupancy = await resolveFab(registry, blockNumber).catch(() => ({ occupancy: "unavailable", fab: null } as const));
    return { registry, blockNumber, registeredCount, ...occupancy };
  } catch (error) {
    if (error instanceof LiveMpwMarketError) throw error;
    throw new LiveMpwMarketError("The X Layer MPW registry could not be verified. Try again.", { cause: error });
  }
}

function validListing([holder, slots, , feeBps]: MpwInfo) {
  return !isAddressEqual(holder, zeroAddress) && slots > 0 && slots <= 5 && feeBps >= 1_000 && feeBps <= 1_500;
}

function listingWithOccupancy(tokenId: bigint, info: MpwInfo, usedSlots: bigint | null, blockNumber: bigint): LiveMpwListing {
  const [holder, slots, yieldBps, feeBps] = info;
  const availableSlots = usedSlots === null ? null : usedSlots >= BigInt(slots) ? 0 : slots - Number(usedSlots);
  return { tokenId, holder, slots, yieldBps, feeBps, usedSlots, availableSlots, blockNumber };
}

async function readListing(tokenId: bigint, context: MarketContext): Promise<LiveMpwListing | null> {
  const { registry, blockNumber, fab } = context;
  const info = await client.readContract({
    address: registry, abi: test1RegistryAbi, functionName: "mpwInfo", args: [tokenId], blockNumber,
  });
  const [holder, , , , open] = info;
  if (!open) return null;
  if (!validListing(info)) throw new LiveMpwMarketError("The registry returned invalid listing details.");
  const [owner, usedSlots] = await Promise.all([
    client.readContract({ address: TCT1_ADDRESS, abi: tapeCodeTest1Abi, functionName: "ownerOf", args: [tokenId], blockNumber }),
    fab
      ? client.readContract({ address: fab, abi: fabOccupancyAbi, functionName: "usedSlots", args: [tokenId], blockNumber }).catch(() => null)
      : Promise.resolve(null),
  ]);
  if (!isAddressEqual(owner, holder)) throw new LiveMpwMarketError("Test1 ownership disagrees with the listing at this block.");
  return listingWithOccupancy(tokenId, info, usedSlots, blockNumber);
}

export async function readLiveMpwListing(tokenId: bigint): Promise<LiveMpwListing | null> {
  const context = await readMarketContext();
  try {
    return await readListing(tokenId, context);
  } catch (error) {
    if (error instanceof LiveMpwMarketError) throw error;
    throw new LiveMpwMarketError("The Test1 owner or current MPW configuration could not be read. Try again.", { cause: error });
  }
}

function batchOptions(blockNumber: bigint) {
  return { multicallAddress: MULTICALL3, batchSize: 0, blockNumber } as const;
}

async function readMpwRange(start: number, size: number, context: MarketContext, signal: AbortSignal): Promise<(MpwInfo | null)[]> {
  const { registry, blockNumber } = context;
  signal.throwIfAborted();
  const result = await client.multicall({
    ...batchOptions(blockNumber),
    contracts: Array.from({ length: size }, (_, offset) => ({
      address: registry, abi: test1RegistryAbi, functionName: "mpwInfo", args: [BigInt(start + offset)],
    }) as const),
  }).catch(() => []);
  signal.throwIfAborted();
  if (size > SMALL_BATCH_SIZE && !result.some((row) => row.status === "success")) {
    const first = await readMpwRange(start, SMALL_BATCH_SIZE, context, signal);
    const second = await readMpwRange(start + SMALL_BATCH_SIZE, size - SMALL_BATCH_SIZE, context, signal);
    return [...first, ...second];
  }
  return Array.from({ length: size }, (_, i) => {
    const row = result[i];
    return row?.status === "success" ? row.result : null;
  });
}

async function discoverListings(context: MarketContext, signal: AbortSignal) {
  const candidates: Candidate[] = [];
  let checked = 0;
  let active = 0n;
  let invalid = false;
  // A stale registration can count toward registeredCount. Exhaust the range unless all registered boards are active.
  for (let start = 1; start <= LAST_TEST1_ID && active < context.registeredCount; start += BATCH_SIZE * CONCURRENT_BATCHES) {
    const starts = Array.from({ length: CONCURRENT_BATCHES }, (_, i) => start + i * BATCH_SIZE).filter((id) => id <= LAST_TEST1_ID);
    const pages = await Promise.all(starts.map((id) => readMpwRange(id, Math.min(BATCH_SIZE, LAST_TEST1_ID - id + 1), context, signal)));
    pages.forEach((page, pageIndex) => page.forEach((info, offset) => {
      if (info === null) return;
      checked++;
      if (!isAddressEqual(info[0], zeroAddress)) active++;
      if (info[4]) {
        if (!validListing(info)) invalid = true;
        else candidates.push({ tokenId: BigInt(starts[pageIndex] + offset), info });
      }
    }));
  }
  return { candidates, complete: !invalid && active <= context.registeredCount && (active === context.registeredCount || checked === LAST_TEST1_ID) };
}

async function verifyListings(candidates: Candidate[], context: MarketContext, signal: AbortSignal) {
  const { blockNumber, fab } = context;
  const listings: LiveMpwListing[] = [];
  const options = batchOptions(blockNumber);
  for (let i = 0; i < candidates.length; i += SMALL_BATCH_SIZE) {
    signal.throwIfAborted();
    const batch = candidates.slice(i, i + SMALL_BATCH_SIZE);
    const [owners, used] = await Promise.all([
      client.multicall({ ...options, contracts: batch.map(({ tokenId }) => ({
        address: TCT1_ADDRESS, abi: tapeCodeTest1Abi, functionName: "ownerOf", args: [tokenId],
      }) as const) }).catch(() => []),
      fab ? client.multicall({ ...options, contracts: batch.map(({ tokenId }) => ({
        address: fab, abi: fabOccupancyAbi, functionName: "usedSlots", args: [tokenId],
      }) as const) }).catch(() => []) : Promise.resolve([]),
    ]);
    batch.forEach(({ tokenId, info }, index) => {
      const owner = owners[index];
      const slots = used[index];
      if (owner?.status === "success" && isAddressEqual(owner.result, info[0])) {
        listings.push(listingWithOccupancy(tokenId, info, slots?.status === "success" ? slots.result : null, blockNumber));
      }
    });
  }
  return listings;
}

export async function readLiveMpwMarket(signal: AbortSignal): Promise<LiveMpwMarketSnapshot> {
  signal.throwIfAborted();
  const context = await readMarketContext();
  const { blockNumber, registeredCount } = context;
  signal.throwIfAborted();
  if (registeredCount === 0n) return { listings: [], blockNumber, registeredCount, occupancy: context.occupancy, complete: true };
  const { candidates, complete } = await discoverListings(context, signal);
  const listings = await verifyListings(candidates, context, signal);
  signal.throwIfAborted();
  const occupancy = context.occupancy === "verified" && listings.some(({ usedSlots }) => usedSlots === null)
    ? "unavailable"
    : context.occupancy;
  return { listings, blockNumber, registeredCount, occupancy, complete: complete && listings.length === candidates.length };
}
