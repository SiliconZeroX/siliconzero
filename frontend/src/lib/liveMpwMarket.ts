import { type Address, getAddress, isAddress, isAddressEqual, zeroAddress } from "viem";
import { TCT1_ADDRESS, xLayer, xLayerClient as client } from "@/config/chains";
import { liveDeployment } from "@/config/prelaunch";
import { fabOccupancyAbi, miningConnectionsAbi, tapeCodeTest1Abi, test1MarketConfiguredEvent, test1RegistryAbi } from "./abis";
import { type MpwHistoryCursor, readMpwCandidatePage } from "./liveMpwHistory";

const READ_BATCH_SIZE = 4;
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

export type LiveMpwMarketCursor = {
  registry: Address;
  firstBlock: bigint;
  snapshotBlock: bigint;
  history: MpwHistoryCursor;
};

export type LiveMpwMarketPage = {
  listings: LiveMpwListing[];
  nextCursor: LiveMpwMarketCursor | null;
  blockNumber: bigint;
  occupancy: Occupancy;
};

type MarketOccupancy = { occupancy: "verified"; fab: Address } | { occupancy: "unconfigured" | "unavailable"; fab: null };
type MarketContext = { registry: Address; blockNumber: bigint } & MarketOccupancy;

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
    const [code, collection] = await Promise.all([
      client.getCode({ address: registry, blockNumber }),
      client.readContract({ address: registry, abi: test1RegistryAbi, functionName: "collection", blockNumber }),
    ]);
    if (!code || code === "0x" || !isAddressEqual(collection, TCT1_ADDRESS)) {
      throw new LiveMpwMarketError("The configured MPW registry is not linked to the official Test1 collection.");
    }
    const occupancy = await resolveFab(registry, blockNumber).catch(() => ({ occupancy: "unavailable", fab: null } as const));
    return { registry, blockNumber, ...occupancy };
  } catch (error) {
    if (error instanceof LiveMpwMarketError) throw error;
    throw new LiveMpwMarketError("The X Layer MPW registry could not be verified. Try again.", { cause: error });
  }
}

async function firstRegistryBlock(registry: Address, blockNumber: bigint) {
  const configured = liveDeployment?.registryDeploymentBlock;
  const onChain = await client.readContract({ address: registry, abi: test1RegistryAbi, functionName: "deploymentBlock", blockNumber })
    .catch(() => null);
  if (configured && onChain && configured !== onChain) {
    throw new LiveMpwMarketError("The configured MPW Registry creation block disagrees with the contract.");
  }
  const firstBlock = onChain ?? configured;
  if (!firstBlock || firstBlock > blockNumber) {
    throw new LiveMpwMarketError("The MPW Registry creation block could not be verified. Listing history is unavailable.");
  }
  return firstBlock;
}

async function readListing(tokenId: bigint, context: MarketContext): Promise<LiveMpwListing | null> {
  const { registry, blockNumber, fab } = context;
  const [holder, slots, yieldBps, feeBps, open] = await client.readContract({
    address: registry, abi: test1RegistryAbi, functionName: "mpwInfo", args: [tokenId], blockNumber,
  });
  if (!open) return null;
  if (isAddressEqual(holder, zeroAddress) || slots === 0 || feeBps < 1_000 || feeBps > 1_500) {
    throw new LiveMpwMarketError("The registry returned invalid listing details.");
  }
  const [owner, usedSlots] = await Promise.all([
    client.readContract({ address: TCT1_ADDRESS, abi: tapeCodeTest1Abi, functionName: "ownerOf", args: [tokenId], blockNumber }),
    fab
      ? client.readContract({ address: fab, abi: fabOccupancyAbi, functionName: "usedSlots", args: [tokenId], blockNumber }).catch(() => null)
      : Promise.resolve(null),
  ]);
  if (!isAddressEqual(owner, holder)) return null;
  const availableSlots = usedSlots === null ? null : usedSlots >= BigInt(slots) ? 0 : slots - Number(usedSlots);
  return { tokenId, holder, slots, yieldBps, feeBps, usedSlots, availableSlots, blockNumber };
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

export async function readLiveMpwMarketPage(cursor?: LiveMpwMarketCursor): Promise<LiveMpwMarketPage> {
  const context = await readMarketContext();
  const { registry, blockNumber } = context;
  if (cursor && (!isAddressEqual(cursor.registry, registry) || cursor.snapshotBlock > blockNumber)) {
    throw new LiveMpwMarketError("The MPW history cursor no longer matches X Layer. Refresh the market.");
  }
  const snapshotBlock = cursor?.snapshotBlock ?? blockNumber;
  const firstBlock = cursor?.firstBlock ?? await firstRegistryBlock(registry, blockNumber);
  const history = cursor?.history ?? { nextBlock: snapshotBlock, seen: [], candidates: [] };
  const readLogs = async (fromBlock: bigint, toBlock: bigint) => {
    const logs = await client.getLogs({ address: registry, event: test1MarketConfiguredEvent, fromBlock, toBlock, strict: true });
    return logs.map(({ args, blockNumber: logBlock, logIndex }) => {
      if (logBlock === null || logIndex === null) throw new LiveMpwMarketError("X Layer returned an unconfirmed MPW event.");
      return { tokenId: args.tokenId, open: args.open, blockNumber: logBlock, logIndex };
    });
  };
  const candidates = await readMpwCandidatePage(readLogs, firstBlock, history).catch((error: unknown) => {
    throw new LiveMpwMarketError("MPW listing history could not be loaded. Retry this page.", { cause: error });
  });
  const listings: LiveMpwListing[] = [];
  try {
    for (let index = 0; index < candidates.tokenIds.length; index += READ_BATCH_SIZE) {
      const ids = candidates.tokenIds.slice(index, index + READ_BATCH_SIZE);
      for (const listing of await Promise.all(ids.map((tokenId) => readListing(tokenId, context)))) {
        if (listing) listings.push(listing);
      }
    }
  } catch (error) {
    if (error instanceof LiveMpwMarketError) throw error;
    throw new LiveMpwMarketError("Some Test1 owners or MPW configurations could not be read. Retry this page.", { cause: error });
  }
  const nextCursor = candidates.nextCursor && { registry, firstBlock, snapshotBlock, history: candidates.nextCursor };
  const occupancy = context.occupancy === "verified" && listings.some(({ usedSlots }) => usedSlots === null)
    ? "unavailable"
    : context.occupancy;
  return { listings, nextCursor, blockNumber, occupancy };
}
