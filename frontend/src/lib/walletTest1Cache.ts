import type { Address } from "viem";
import { TEST1_COLLECTION } from "./tapeNetlist";

const TTL_MS = 5 * 60_000;

function storageKey(account: Address) {
  return `siliconzero:test1-owned:196:${TEST1_COLLECTION}:${account.toLowerCase()}`;
}

export function readCachedWalletIds(account: Address): bigint[] {
  try {
    const cached = JSON.parse(localStorage.getItem(storageKey(account)) ?? "null");
    if (
      !cached || !Number.isSafeInteger(cached.savedAt) || cached.savedAt > Date.now()
      || Date.now() - cached.savedAt >= TTL_MS || !Array.isArray(cached.ids) || cached.ids.length > 10_000
    ) return [];
    return cached.ids.filter((id: unknown) => typeof id === "string" && /^(?:[1-9]\d{0,3}|10000)$/.test(id)).map(BigInt);
  } catch {
    return [];
  }
}

export function saveWalletIds(account: Address, ids: readonly bigint[]) {
  try {
    localStorage.setItem(storageKey(account), JSON.stringify({ savedAt: Date.now(), ids: ids.map(String) }));
  } catch {
    // Reading X Layer still works when browser storage is unavailable.
  }
}
