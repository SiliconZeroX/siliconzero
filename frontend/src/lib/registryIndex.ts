import { type Address, type Hash, isAddressEqual, zeroAddress } from "viem";
import { TCT1_ADDRESS, xLayerClient as client } from "@/config/chains";
import { test1RegisteredEvent, test1RegistryAbi, tapeCodeTest1Abi, test1TransferEvent, test1UnregisteredEvent, test1MarketConfiguredEvent } from "./abis";
import { cachedBoardIds, firstVersionBlock, LAST_BOARD_ID, registryStats, saveBoardIds, type VerifiedBoard } from "./registryStats";

const MULTICALL = "0xcA11bde05977b3631167028862bE2a173976CA11";
const BATCH = 600;
type Context = { registry: Address; blockNumber: bigint; registeredCount: bigint };
export type BoardReport = Awaited<ReturnType<typeof readBoardReport>>;

export type WalletEvent = {
  kind: "incoming" | "outgoing" | "self" | "registered" | "removed" | "opened" | "closed";
  tokenId: bigint; block: bigint; hash: Hash; index: number;
};

// X Layer public RPCs accept at most 100 blocks per request. Explicit pages
// avoid a full history scan. Missing RPC data must not appear as empty history.
export async function readWalletEvents(
  registry: Address, account: Address, ownedIds: bigint[], toBlock: bigint, signal: AbortSignal,
) {
  const fromBlock = toBlock >= 99n ? toBlock - 99n : 0n;
  const range = { fromBlock, toBlock, strict: true } as const;
  const nft = { ...range, address: TCT1_ADDRESS, event: test1TransferEvent } as const;
  signal.throwIfAborted();
  const [incoming, outgoing, changes] = await Promise.all([
    client.getLogs({ ...nft, args: { to: account } }),
    client.getLogs({ ...nft, args: { from: account } }),
    client.getLogs({ ...range, address: registry, events: [test1RegisteredEvent, test1UnregisteredEvent, test1MarketConfiguredEvent] }),
  ]);
  signal.throwIfAborted();
  const records = new Map<string, WalletEvent>();
  const owned = new Set(ownedIds);
  for (const log of [...incoming, ...outgoing, ...changes]) {
    const { transactionHash: hash, blockNumber: block, logIndex: index } = log;
    const { tokenId } = log.args;
    let kind: WalletEvent["kind"];
    if (log.eventName === "Transfer") {
      const sent = isAddressEqual(log.args.from, account);
      const received = isAddressEqual(log.args.to, account);
      if (!sent && !received) continue;
      kind = sent && received ? "self" : sent ? "outgoing" : "incoming";
    } else {
      if (!owned.has(tokenId) && !(log.eventName === "Registered" && isAddressEqual(log.args.holder, account))) continue;
      kind = log.eventName === "Registered" ? "registered" : log.eventName === "Unregistered" ? "removed" : log.args.open ? "opened" : "closed";
    }
    records.set(`${hash}:${index}`, { tokenId, block, hash, index, kind });
  }
  return { fromBlock, toBlock, events: [...records.values()].sort((a, b) => Number(b.block - a.block) || b.index - a.index) };
}

async function registeredIds({ registry, blockNumber, registeredCount }: Context, signal: AbortSignal) {
  const known = new Set<bigint>();
  const seen = new Set<bigint>();
  const check = async (ids: bigint[]): Promise<void> => {
    signal.throwIfAborted();
    const result = await client.multicall({
      multicallAddress: MULTICALL, batchSize: 0, blockNumber, contracts: ids.map((tokenId) => ({
        address: registry, abi: test1RegistryAbi, functionName: "isKnown", args: [tokenId],
      }) as const),
    }).catch(() => []);
    signal.throwIfAborted();
    if (ids.length > 300 && !result.some(r => r.status === "success")) {
      await check(ids.slice(0, 300));
      await check(ids.slice(300));
      return;
    }
    result.forEach((row, i) => {
      if (row.status !== "success") return;
      seen.add(ids[i]);
      if (row.result) known.add(ids[i]);
    });
  };
  async function scan(input: bigint[]) {
    const ids = input.filter(id => !seen.has(id));
    for (let pos = 0; pos < ids.length && BigInt(known.size) < registeredCount; pos += 4 * BATCH) {
      const pages = Array.from({ length: 4 }, (_, i) => ids.slice(pos + i * BATCH, pos + (i + 1) * BATCH));
      await Promise.all(pages.filter(page => page.length).map(check));
    }
  }
  await scan(cachedBoardIds(registry));
  if (BigInt(known.size) < registeredCount) {
    // Pull new IDs since the last refresh. Old purchases, missed logs or reorgs
    // still fall back to a bounded scan if the verified count doesn't add up.
    const recent = await client.getLogs({
      address: registry, event: test1RegisteredEvent, strict: true,
      fromBlock: blockNumber >= 99n ? blockNumber - 99n : 0n, toBlock: blockNumber,
    }).catch(() => []);
    await scan([...new Set(recent.map(log => log.args.tokenId))]);
  }
  if (BigInt(known.size) < registeredCount) await scan(Array.from({ length: LAST_BOARD_ID }, (_, i) => BigInt(i + 1)));
  signal.throwIfAborted();
  const ids = [...known].sort((a, b) => Number(a - b));
  if (BigInt(ids.length) === registeredCount) saveBoardIds(registry, ids);
  return ids;
}

/** Collection ownership and Registry terms must agree at one fixed block. */
export async function readBoardReport(context: Context, signal: AbortSignal) {
  const { registry, blockNumber, registeredCount } = context;
  if (registeredCount < 0n || registeredCount > BigInt(LAST_BOARD_ID)) throw Error("Unexpected registration count");
  const ids = await registeredIds(context, signal);
  const rows: VerifiedBoard[] = [];
  const options = { multicallAddress: MULTICALL, batchSize: 0, blockNumber } as const;
  for (let i = 0; i < ids.length; i += 300) {
    signal.throwIfAborted();
    const page = ids.slice(i, i + 300);
    const args = page.map(id => ({ address: registry, abi: test1RegistryAbi, args: [id] }) as const);
    const [registrations, terms, owners] = await Promise.all([
      client.multicall({ ...options, contracts: args.map(item => ({ ...item, functionName: "registrations" }) as const) }),
      client.multicall({ ...options, contracts: args.map(item => ({ ...item, functionName: "mpwInfo" }) as const) }),
      client.multicall({ ...options, contracts: page.map(id => ({
        address: TCT1_ADDRESS, abi: tapeCodeTest1Abi, functionName: "ownerOf", args: [id],
      }) as const) }),
    ]);
    signal.throwIfAborted();
    page.forEach((tokenId, n) => {
      const r = registrations[n], mpw = terms[n], owner = owners[n];
      if (r.status !== "success" || owner.status !== "success" || mpw.status !== "success") return;
      const [registered, , version, , , tier] = r.result;
      rows.push({ tokenId, owner: owner.result, registered, tier, version, info: mpw.result });
    });
  }
  return { blockNumber, registeredCount, ...registryStats(rows, registeredCount) };
}

export async function readBoardHistory(registry: Address, tokenId: bigint, toBlock: bigint, signal: AbortSignal) {
  const contract = { address: registry, abi: test1RegistryAbi } as const;
  const [first, version] = await Promise.all([
    client.readContract({ ...contract, functionName: "deploymentBlock", blockNumber: toBlock }),
    client.readContract({ ...contract, functionName: "registrationVersion", args: [tokenId], blockNumber: toBlock }),
  ]);
  const changes = [];
  for (let v = version; v > 0 && toBlock >= first && changes.length < 3;) {
    const found = await firstVersionBlock(first, toBlock, v, blockNumber => {
      signal.throwIfAborted();
      return client.readContract({ ...contract, functionName: "registrationVersion", args: [tokenId], blockNumber });
    });
    signal.throwIfAborted();
    const range = { address: registry, args: { tokenId }, fromBlock: found, toBlock: found, strict: true } as const;
    const [added, removed] = await Promise.all([
      client.getLogs({ ...range, event: test1RegisteredEvent }),
      client.getLogs({ ...range, event: test1UnregisteredEvent }),
    ]);
    const logs = [...added, ...removed].sort((a, b) => b.logIndex - a.logIndex);
    if (!logs.length || logs.length > v) throw Error("Incomplete registration history");
    for (const log of logs) {
      if (changes.length >= 3) break;
      changes.push({ blockNumber: found, hash: log.transactionHash, version: v--,
        holder: log.eventName === "Registered" ? log.args.holder : zeroAddress });
    }
    toBlock = found - 1n;
  }
  return changes;
}
