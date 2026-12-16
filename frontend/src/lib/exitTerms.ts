export const exitMethods = {
  reforge: "meltForReforge", anneal: "requestWithdrawMelt",
  withdraw: "claimWithdrawMelt", instant: "instantWithdrawMelt",
} as const;
export type ExitKind = keyof typeof exitMethods;

export function chipExitTerms(
  row: { status: number; lockedSil: bigint; withdrawAt: bigint; auditLockUntil: bigint },
  now: bigint, own: boolean, live: boolean,
) {
  const available = own && live && now >= row.auditLockUntil && row.lockedSil > 0n;
  const active = available && row.status === 2;
  const tax = row.lockedSil * 15n / 100n;
  return {
    allowed: { reforge: active, anneal: active, instant: active,
      withdraw: available && row.status === 3 && row.withdrawAt > 0n && row.withdrawAt <= now },
    tax, immediate: row.lockedSil - tax,
  };
}

export function creditSplit(cost: bigint, available: bigint, enabled: boolean) {
  const credit = enabled ? (available < cost ? available : cost) : 0n;
  return { credit, due: cost - credit };
}
