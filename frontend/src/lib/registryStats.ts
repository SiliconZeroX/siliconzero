import { type Address, isAddressEqual, zeroAddress } from "viem";
import { registryCapacity, summarizeActiveBoards } from "./test1Rules";

export const LAST_BOARD_ID = 10_000;
const key = (registry: Address) => `siliconzero:registration-hints:196:${registry.toLowerCase()}`;

// Registration IDs are only hints. No holder, count, or validity is trusted from disk.
export function cachedBoardIds(registry: Address): bigint[] {
  try {
    const text = localStorage.getItem(key(registry));
    if (!text || text.length > 70_000) return [];
    const ids: unknown = JSON.parse(text);
    return Array.isArray(ids) && ids.length <= LAST_BOARD_ID && ids.every(n => Number.isInteger(n) && n >= 1 && n <= LAST_BOARD_ID)
      ? [...new Set(ids)].map(BigInt) : [];
  } catch { return []; }
}

export function saveBoardIds(registry: Address, ids: bigint[]) {
  try { localStorage.setItem(key(registry), JSON.stringify(ids.map(Number))); } catch { /* optional hints */ }
}

export type VerifiedBoard = {
  tokenId: bigint; owner: Address; registered: Address; tier: number; version: number;
  info: readonly [holder: Address, slots: number, yieldBps: number, feeBps: number, open: boolean];
};

export function registryStats(rows: VerifiedBoard[], registeredCount: bigint) {
  const stale: VerifiedBoard[] = [];
  const listings: VerifiedBoard[] = [];
  const activeIds: bigint[] = [];
  const tiers = [0, 0, 0, 0];
  const wallets = new Set<string>();
  const seen = new Set<bigint>();
  let slots = 0;
  for (const row of rows) {
    const { tokenId, owner, registered, tier, info: [active, capacity, , fee, open] } = row;
    if (tokenId < 1n || tokenId > BigInt(LAST_BOARD_ID) || seen.has(tokenId) ||
        registered === zeroAddress || owner === zeroAddress || tier < 0 || tier > 3) throw Error("Invalid registration");
    seen.add(tokenId);
    if (!isAddressEqual(registered, owner)) {
      if (active !== zeroAddress || open) throw Error("Inconsistent holder");
      stale.push(row);
      continue;
    }
    if (!isAddressEqual(active, owner) || capacity !== registryCapacity[tier]) throw Error("Invalid MPW status");
    activeIds.push(tokenId);
    tiers[tier]++;
    wallets.add(owner.toLowerCase());
    if (open) {
      if (fee < 1000 || fee > 1500) throw Error("Invalid MPW fee");
      slots += capacity;
      listings.push(row);
    }
  }
  const complete = BigInt(rows.length) === registeredCount;
  return {
    complete, rulesPreview: summarizeActiveBoards(activeIds, complete),
    active: rows.length - stale.length, wallets: wallets.size, slots, tiers, stale, listings,
  };
}

/** Find the first block of the current registration version without scanning all historic logs. */
export async function firstVersionBlock(from: bigint, to: bigint, version: number, read: (block: bigint) => Promise<number>) {
  if (version < 1 || from > to) throw Error("Invalid registration history range");
  while (from < to) {
    const mid = (from + to) / 2n;
    if (await read(mid) < version) from = mid + 1n;
    else to = mid;
  }
  return from;
}
