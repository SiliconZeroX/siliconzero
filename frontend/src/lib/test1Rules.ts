import { lookupTest1Profile, type Test1Profile } from "@/data/test1Catalog";
import { isAddressEqual, zeroAddress, type Address } from "viem";
import { TEST1_COLLECTION, type NetlistProof } from "./tapeNetlist";

// V2 never supplies ownership, activation status or the terms of an on-chain MPW listing.
export const registryCapacity = [1, 2, 3, 5] as const;
export const rarityNames = [
  ["普通", "Common"], ["稀有", "Rare"], ["史诗", "Epic"],
  ["传奇", "Legendary"], ["独立设计", "Independent design"],
] as const;

export function test1Rules(tokenId: bigint) {
  const profile = lookupTest1Profile(Number(tokenId));
  return profile && { ...profile, weight: profile.nand + profile.latch };
}

export type MpwTerms = readonly [holder: Address, slots: number, yieldBps: number, feeBps: number, open: boolean];

// The original Registry owns the terms, but its tier-based capacity never enters a V2 quote.
// Only an engine that agrees with the release catalog and the same-block terms can attest occupancy.
export function productionSlots(collection: Address, tokenId: bigint, registry: MpwTerms, fab?: MpwTerms, used?: bigint) {
  const slots = isAddressEqual(collection, TEST1_COLLECTION) ? test1Rules(tokenId)?.slots : undefined;
  const [holder, , bonus, fee, open] = registry;
  const verified = slots && fab && used !== undefined && used >= 0n && used <= BigInt(slots)
    && !isAddressEqual(holder, zeroAddress) && isAddressEqual(fab[0], holder)
    && fab[1] === slots && fab[2] === bonus && fab[3] === fee && fab[4] === open && fee >= 1_000 && fee <= 1_500;
  return { slots: slots ?? 0, usedSlots: verified ? used : null };
}

export function matchesProfile(tokenId: bigint, profile: Test1Profile, proof: NetlistProof) {
  return proof.tokenId === String(tokenId) && proof.sha256.toLowerCase() === profile.sha256 &&
    proof.netlist.nand === profile.nand && proof.netlist.latch === profile.latch;
}

export type BoardTotals = { weight: number; slots: number; byRarity: number[] };

// Only pass current, verified registrations from a single block. Never extrapolate a partial scan.
export function summarizeActiveBoards(ids: readonly bigint[], complete: boolean): BoardTotals | null {
  if (!complete || new Set(ids).size !== ids.length) return null;
  const totals = { weight: 0, slots: 0, byRarity: [0, 0, 0, 0, 0] };
  for (const id of ids) {
    const row = test1Rules(id);
    if (!row) return null;
    totals.weight += row.weight;
    totals.slots += row.slots;
    totals.byRarity[row.slots - 1]++;
  }
  return totals;
}
