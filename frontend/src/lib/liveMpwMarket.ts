import { type Address, getAddress, isAddress, isAddressEqual, zeroAddress } from "viem";
import { TCT1_ADDRESS, xLayer, xLayerClient as client } from "@/config/chains";
import { liveDeployment } from "@/config/prelaunch";
import { fabOccupancyAbi, miningConnectionsAbi, tapeCodeTest1Abi, test1RegistryAbi } from "./abis";
import { readBoardReport } from "./registryIndex";
import { productionSlots, type MpwTerms } from "./test1Rules";
import { readVerifiedBoardRules } from "./liveBoardRules";

const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11";
const LAST_TEST1_ID = 10_000;
const SMALL_BATCH_SIZE = 96;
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
type Candidate = { tokenId: bigint; info: MpwTerms };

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
    readVerifiedBoardRules(registry, [mining, source], blockNumber),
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

function validListing([holder, , , feeBps]: MpwTerms) {
  return !isAddressEqual(holder, zeroAddress) && feeBps >= 1_000 && feeBps <= 1_500;
}

function listingWithOccupancy(tokenId: bigint, info: MpwTerms, blockNumber: bigint, fabInfo?: MpwTerms, used?: bigint): LiveMpwListing {
  const [holder, , yieldBps, feeBps] = info;
  const { slots, usedSlots } = productionSlots(TCT1_ADDRESS, tokenId, info, fabInfo, used);
  const availableSlots = usedSlots === null ? null : slots - Number(usedSlots);
  return { tokenId, holder, slots, yieldBps, feeBps, usedSlots, availableSlots, blockNumber };
}

async function readListing(tokenId: bigint, context: MarketContext, account?: Address): Promise<LiveMpwListing | null> {
  const { registry, blockNumber, fab } = context;
  const info = await client.readContract({
    address: registry, abi: test1RegistryAbi, functionName: "mpwInfo", args: [tokenId], blockNumber,
  });
  const [holder, , , , open] = info;
  if (!open && (!account || !isAddressEqual(holder, account))) return null;
  if (!validListing(info)) throw new LiveMpwMarketError("The registry returned invalid listing details.");
  const [owner, fabInfo, usedSlots] = await Promise.all([
    client.readContract({ address: TCT1_ADDRESS, abi: tapeCodeTest1Abi, functionName: "ownerOf", args: [tokenId], blockNumber }),
    fab ? client.readContract({ address: fab, abi: fabOccupancyAbi, functionName: "mpwInfo", args: [tokenId], blockNumber }).catch(() => undefined) : undefined,
    fab ? client.readContract({ address: fab, abi: fabOccupancyAbi, functionName: "usedSlots", args: [tokenId], blockNumber }).catch(() => undefined) : undefined,
  ]);
  if (!isAddressEqual(owner, holder)) throw new LiveMpwMarketError("Test1 ownership disagrees with the listing at this block.");
  return listingWithOccupancy(tokenId, info, blockNumber, fabInfo, usedSlots);
}

export async function readLiveMpwListing(tokenId: bigint, account?: Address): Promise<LiveMpwListing | null> {
  const context = await readMarketContext();
  try {
    return await readListing(tokenId, context, account);
  } catch (error) {
    if (error instanceof LiveMpwMarketError) throw error;
    throw new LiveMpwMarketError("The Test1 owner or current MPW configuration could not be read. Try again.", { cause: error });
  }
}

function batchOptions(blockNumber: bigint) {
  return { multicallAddress: MULTICALL3, batchSize: 0, blockNumber } as const;
}

async function discoverListings(context: MarketContext, signal: AbortSignal) {
  const report = await readBoardReport(context, signal);
  return { candidates: report.listings, complete: report.complete };
}

async function verifyListings(candidates: Candidate[], context: MarketContext, signal: AbortSignal) {
  const { blockNumber, fab } = context;
  const listings: LiveMpwListing[] = [];
  const options = batchOptions(blockNumber);
  for (let i = 0; i < candidates.length; i += SMALL_BATCH_SIZE) {
    signal.throwIfAborted();
    const batch = candidates.slice(i, i + SMALL_BATCH_SIZE);
    const [owners, terms, used] = await Promise.all([
      client.multicall({ ...options, contracts: batch.map(({ tokenId }) => ({
        address: TCT1_ADDRESS, abi: tapeCodeTest1Abi, functionName: "ownerOf", args: [tokenId],
      }) as const) }).catch(() => []),
      fab ? client.multicall({ ...options, contracts: batch.map(({ tokenId }) => ({
        address: fab, abi: fabOccupancyAbi, functionName: "mpwInfo", args: [tokenId],
      }) as const) }).catch(() => []) : Promise.resolve([]),
      fab ? client.multicall({ ...options, contracts: batch.map(({ tokenId }) => ({
        address: fab, abi: fabOccupancyAbi, functionName: "usedSlots", args: [tokenId],
      }) as const) }).catch(() => []) : Promise.resolve([]),
    ]);
    batch.forEach(({ tokenId, info }, index) => {
      const owner = owners[index];
      const fabInfo = terms[index];
      const slots = used[index];
      if (owner?.status === "success" && isAddressEqual(owner.result, info[0])) {
        listings.push(listingWithOccupancy(tokenId, info, blockNumber,
          fabInfo?.status === "success" ? fabInfo.result : undefined, slots?.status === "success" ? slots.result : undefined));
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
