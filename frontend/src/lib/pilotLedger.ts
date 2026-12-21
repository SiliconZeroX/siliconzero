import {
  encodeAbiParameters, isAddress, isAddressEqual, keccak256, parseAbi, parseAbiParameters,
  zeroAddress, zeroHash, type Address, type ContractFunctionArgs, type ContractFunctionReturnType,
  type Hex, type PublicClient,
} from "viem";

// Public reads only. The caller verifies the deployment and its launch gates separately.
export type PilotDeployment = { fab: Address; nft: Address; market: Address };
type Reader = Pick<PublicClient, "getChainId" | "getBlock" | "multicall" | "readContract">;
const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11";
const statuses = [null, "pending", "active", "annealing", "melted", "slashed", "failed", "cancelled"] as const;
export type PilotListing = {
  listingId: bigint; price: bigint; expiresAt: bigint; seller: Address;
  active: boolean; expired: boolean;
};
export type PilotChip = {
  tokenId: bigint; motherboard: bigint; orderedAt: bigint; readyAt: bigint; issuedAt: bigint;
  lockedSil: bigint; paidSil: bigint; owner: Address | null; manufacturer: Address;
  calibrated: boolean; needsEntropy: boolean; cancelAt: bigint; landlord: Address; rentBps: number;
  node: number; lanes: 1 | 2; generation: number; status: NonNullable<typeof statuses[number]>;
  state: Hex; transferable: boolean; deliveryReady: boolean; approved: boolean;
  listing: PilotListing | null;
};
export type PilotOrder = {
  orderId: bigint; openedAt: bigint; price: bigint; expiresAt: bigint; deliveredId: bigint;
  minimumLockedSil: bigint; firstEligibleId: bigint;
  buyer: Address; manufacturer: Address; status: "funded" | "expired" | "delivered" | "refunded";
  design: Hex; node: number | null; lanes: 1 | 2 | null;
};
export type PilotLedger = {
  blockNumber: bigint; now: bigint; page: number; hasMore: boolean;
  // All-time counters. totalChips includes failed/cancelled jobs, totalListings includes relists.
  totalChips: bigint; totalOrders: bigint; totalListings: bigint;
  pending: bigint; rigs: bigint; escrowed: bigint; ownedCount: bigint | null;
  // Page-local subsets. mine includes past production. listings contains only executable asks.
  chips: PilotChip[]; mine: PilotChip[]; listings: PilotChip[]; orders: PilotOrder[];
};
type Options = { account?: Address; blockNumber?: bigint; page?: number; size?: number };

const abi = parseAbi([
  "function nextChipId() view returns (uint256)",
  "function nextOrderId() view returns (uint256)",
  "function nextListingId() view returns (uint256)",
  "function pendingRigCount() view returns (uint256)",
  "function rigCount() view returns (uint256)",
  "function escrowed() view returns (uint256)",
  "function balanceOf(address) view returns (uint256)",
  "function getChip(uint256) view returns ((address owner,address landlord,address probeRecipient,uint64 startedAt,uint64 withdrawAt,uint64 auditLockUntil,uint64 probeStart,uint64 probeUntil,uint32 gates,uint32 motherboardVersion,uint16 rentBps,uint16 yieldBps,uint8 node,uint8 status,bool calibrated,bool mounted,bool blackbox,bool payBem,uint256 motherboard,uint256 externalFee,uint256 paidSil,uint256 creditUsed,uint256 lockedSil,bytes32 blueprint,bytes32 trojanSeed,uint64 shieldUntil))",
  "function batches(uint256) view returns (uint64,uint64,uint16,uint8)",
  "function orderTerms(uint256) view returns (uint64,uint32,uint32)",
  "function listings(uint256) view returns (uint256,address,uint64,uint256,bytes32)",
  "function orders(uint256) view returns (address,uint64,uint8,address,uint64,bytes32,uint256,uint256)",
  "function minimumLockedSil(uint256) view returns (uint256)",
  "function firstEligibleId(uint256) view returns (uint256)",
  "function manufacturerOf(uint256) view returns (address)",
  "function issuedAt(uint256) view returns (uint64)",
  "function ownerOf(uint256) view returns (address)",
  "function tradeState(uint256) view returns (bytes32)",
  "function deliveryReady(uint256) view returns (bool)",
  "function getApproved(uint256) view returns (address)",
  "function isApprovedForAll(address,address) view returns (bool)",
]);

type Name = typeof abi[number]["name"];
type Request = { [K in Name]: { address: Address; functionName: K; args: ContractFunctionArgs<typeof abi, "view", K> } }[Name];
type Results<T extends readonly Request[]> = {
  [I in keyof T]: ContractFunctionReturnType<typeof abi, "view", T[I]["functionName"]>;
};

function valid(address: Address) {
  return isAddress(address, { strict: false }) && !isAddressEqual(address, zeroAddress);
}

async function snapshot<T>(
  client: Reader, { fab, nft, market }: PilotDeployment, height: bigint | undefined,
  read: (s: Snapshot) => Promise<T>,
): Promise<T> {
  const targets = [fab, nft, market];
  if (!targets.every(valid) || new Set(targets.map(a => a.toLowerCase())).size !== 3) {
    throw new Error("Invalid pilot deployment");
  }
  if (await client.getChainId() !== 196) throw new Error("Expected X Layer mainnet");
  const block = await client.getBlock(height === undefined ? { blockTag: "latest" } : { blockNumber: height });
  const { number: blockNumber, timestamp: now } = block;
  if (!block.hash || (height !== undefined && height !== blockNumber)) throw new Error("Missing pilot block");

  // A failed batch never becomes an empty market. Some X Layer RPCs do not support Multicall3.
  let direct = false;
  async function batch<const R extends readonly Request[]>(requests: R): Promise<Results<R>> {
    const results: unknown[] = [];
    for (let i = 0; i < requests.length; i += 24) {
      const contracts = requests.slice(i, i + 24).map(request => ({ abi, ...request }));
      if (!direct) {
        try {
          const part = await client.multicall({
            contracts, blockNumber, multicallAddress: MULTICALL3, allowFailure: false,
            batchSize: 4096,
          });
          if (part.length !== contracts.length) throw new Error("Incomplete Multicall3 result");
          results.push(...part);
          continue;
        } catch {
          direct = true;
        }
      }
      for (let j = 0; j < contracts.length; j += 4) {
        results.push(...await Promise.all(contracts.slice(j, j + 4).map(
          call => client.readContract({ ...call, blockNumber }),
        )));
      }
    }
    // Flat RPC results preserve the typed request order across both transports.
    return results as Results<R>;
  }
  const data = await read({ fab, nft, market, blockNumber, now, batch });
  if ((await client.getBlock({ blockNumber })).hash !== block.hash) throw new Error("Pilot block changed");
  return data;
}

type Snapshot = PilotDeployment & {
  blockNumber: bigint; now: bigint;
  batch: <const R extends readonly Request[]>(requests: R) => Promise<Results<R>>;
};

// Resolve only supported open-node G01 designs. An unsolicited hash must stay unknown.
const designs = new Map<Hex, { node: number; lanes: 1 | 2 }>();
for (let node = 0; node <= 3; node++) {
  for (const lanes of [1, 2] as const) {
    designs.set(keccak256(encodeAbiParameters(
      parseAbiParameters("string, uint8, uint8, uint32"), ["SiliconZero.Chip.v1", node, lanes, 1],
    )), { node, lanes });
  }
}

// Flatten heterogeneous per-ID calls into bounded batches instead of one round trip per column.
async function perId<const R extends readonly Request[]>(
  batch: Snapshot["batch"], ids: bigint[], make: (id: bigint) => R,
): Promise<Results<R>[]> {
  const groups = ids.map(make);
  const flat = await batch(groups.flat());
  let offset = 0;
  return groups.map(group => {
    const start = offset;
    offset += group.length;
    return flat.slice(start, offset) as unknown as Results<R>;
  });
}

async function ordersFor({ batch, market, now }: Snapshot, ids: bigint[]): Promise<PilotOrder[]> {
  const rows = await perId(batch, ids, id => [
    { address: market, functionName: "orders", args: [id] },
    { address: market, functionName: "minimumLockedSil", args: [id] },
    { address: market, functionName: "firstEligibleId", args: [id] },
  ]);
  return rows.map(([data, minimumLockedSil, firstEligibleId], i) => {
    const [buyer, openedAt, code, manufacturer, expiresAt, design, price, deliveredId] = data;
    if (code < 1 || code > 3 || !valid(buyer) || !valid(manufacturer)) throw new Error("Invalid pilot order");
    const status = code === 3 ? "refunded" : code === 2 ? "delivered" : now >= expiresAt ? "expired" : "funded";
    const spec = designs.get(design);
    return {
      orderId: ids[i], buyer, openedAt, status, manufacturer, expiresAt, design, price, deliveredId,
      minimumLockedSil, firstEligibleId, node: spec?.node ?? null, lanes: spec?.lanes ?? null,
    };
  });
}

async function chipsFor({ batch, fab, market, nft, now }: Snapshot, ids: bigint[]): Promise<PilotChip[]> {
  const rows = await perId(batch, ids, id => [
    { address: fab, functionName: "getChip", args: [id] },
    { address: fab, functionName: "batches", args: [id] },
    { address: fab, functionName: "orderTerms", args: [id] },
    { address: market, functionName: "listings", args: [id] },
    { address: nft, functionName: "manufacturerOf", args: [id] },
    { address: nft, functionName: "issuedAt", args: [id] },
  ]);

  // Only active/annealing jobs have a live ERC-721. ownerOf/getApproved revert otherwise.
  const live = ids.filter((_, i) => rows[i][0].status === 2 || rows[i][0].status === 3);
  const tokens = await perId(batch, live, id => [
    { address: nft, functionName: "ownerOf", args: [id] },
    { address: nft, functionName: "tradeState", args: [id] },
    { address: nft, functionName: "deliveryReady", args: [id] },
    { address: nft, functionName: "getApproved", args: [id] },
  ]);
  const unique = [...new Set(tokens.map(([owner]) => owner))];
  const operators = await batch(unique.map(owner => ({
    address: nft, functionName: "isApprovedForAll", args: [owner, market],
  } as const)));

  return rows.map(([row, times, terms, ask, maker, issuedAt], i) => {
    const tokenId = ids[i];
    const status = statuses[row.status];
    const [orderedAt, readyAt, , lanes] = times;
    const [, generation] = terms;
    const [owner, state, ready, approval] = tokens[live.indexOf(tokenId)] ?? [null, zeroHash, false, zeroAddress];
    const manufacturer = isAddressEqual(maker, zeroAddress) ? row.owner : maker;
    const needsEntropy = status === "pending" && (row.yieldBps !== 10_000 || row.blackbox);
    const timeout = orderedAt + 86_400n;
    const cancelAt = needsEntropy ? (timeout > readyAt ? timeout : readyAt) : 0n;
    if (!status || !valid(row.owner) || (lanes !== 1 && lanes !== 2) || generation === 0
        || (owner && (!isAddressEqual(owner, row.owner) || !valid(maker)))) {
      throw new Error("Inconsistent pilot chip");
    }
    const transferable = status === "active" && state !== zeroHash;
    const approved = !!owner && (isAddressEqual(approval, market) || operators[unique.indexOf(owner)]);
    const [listingId, seller, expiresAt, price, quoted] = ask;
    const expired = now >= expiresAt;
    const active = !!owner && isAddressEqual(owner, seller) && !expired && approved && transferable && state === quoted;
    return {
      tokenId, status, orderedAt, readyAt, issuedAt, generation, lanes, owner, manufacturer,
      calibrated: row.calibrated, needsEntropy, cancelAt, landlord: row.landlord, rentBps: row.rentBps,
      motherboard: row.motherboard, node: row.node, lockedSil: row.lockedSil, paidSil: row.paidSil,
      state, transferable, approved, deliveryReady: transferable && ready,
      listing: !listingId ? null : { listingId, seller, expiresAt, price, expired, active },
    };
  });
}

function pageIds(total: bigint, offset: bigint, size: number) {
  if (offset >= total) return [];
  const last = total - offset;
  return Array.from({ length: last < BigInt(size) ? Number(last) : size }, (_, i) => last - BigInt(i));
}

/** Newest production and order IDs first. Carry blockNumber forward when changing pages. */
export function readPilotLedger(client: Reader, deployment: PilotDeployment, options: Options = {}): Promise<PilotLedger> {
  const { account, page = 0, size = 12, blockNumber } = options;
  return snapshot(client, deployment, blockNumber, async s => {
    if (!Number.isSafeInteger(size) || size < 1 || size > 24 || !Number.isSafeInteger(page) || page < 0) {
      throw new RangeError("Invalid pilot page");
    }
    if (account !== undefined && !valid(account)) throw new Error("Invalid pilot account");
    const offset = BigInt(page) * BigInt(size);
    const [nextChip, nextOrder, nextListing, pending, rigs, escrowed] = await s.batch([
      { address: s.fab, functionName: "nextChipId", args: [] },
      { address: s.market, functionName: "nextOrderId", args: [] },
      { address: s.market, functionName: "nextListingId", args: [] },
      { address: s.fab, functionName: "pendingRigCount", args: [] },
      { address: s.fab, functionName: "rigCount", args: [] },
      { address: s.market, functionName: "escrowed", args: [] },
    ]);
    if (!nextChip || !nextOrder || !nextListing) throw new Error("Invalid pilot counters");
    const totalChips = nextChip - 1n, totalOrders = nextOrder - 1n, totalListings = nextListing - 1n;
    const ownedCount = account
      ? (await s.batch([{ address: s.nft, functionName: "balanceOf", args: [account] }]))[0]
      : null;
    const chips = await chipsFor(s, pageIds(totalChips, offset, size));
    const orders = await ordersFor(s, pageIds(totalOrders, offset, size));
    const mine = account ? chips.filter(c =>
      (c.owner && isAddressEqual(c.owner, account)) || isAddressEqual(c.manufacturer, account),
    ) : [];
    const end = offset + BigInt(size);
    return {
      blockNumber: s.blockNumber, now: s.now, page, hasMore: totalChips > end || totalOrders > end,
      totalChips, totalOrders, totalListings, pending, rigs, escrowed, ownedCount, chips, orders,
      mine, listings: chips.filter(c => c.listing?.active),
    };
  });
}

export function readPilotChip(client: Reader, deployment: PilotDeployment, tokenId: bigint, blockNumber?: bigint) {
  return snapshot(client, deployment, blockNumber, async s => (await chipsFor(s, [tokenId]))[0]);
}

export function readPilotOrder(client: Reader, deployment: PilotDeployment, orderId: bigint, blockNumber?: bigint) {
  return snapshot(client, deployment, blockNumber, async s => (await ordersFor(s, [orderId]))[0]);
}
