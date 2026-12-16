export function quicknetWindow(now: bigint, current: bigint, deadline: bigint, target: bigint, anchoredAt: bigint) {
  if (anchoredAt > 0n && anchoredAt < deadline) return { state: "ready" } as const;
  if (now >= deadline) return { state: "expired" } as const;
  if (target === 0n) return { state: "waiting" } as const;
  if (current < target) return { state: "future" } as const;
  // A transaction submitted now can first land in the NEXT block.
  const remaining = target + 256n - current;
  if (remaining <= 0n) return { state: "missed" } as const;
  return { state: "pin", remaining } as const;
}
