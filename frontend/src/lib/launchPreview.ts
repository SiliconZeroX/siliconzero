const LAST_UNIX_SECOND_IN_9999 = 253_402_300_799;

export const TEST1_ACTIVATION_TARGET = 1_000;

export function describeActivationProgress(registered: bigint | null) {
  const target = BigInt(TEST1_ACTIVATION_TARGET);
  if (registered === null) return { label: "—", value: undefined, reached: false };
  const count = registered < 0n ? 0n : registered;
  return { label: count.toLocaleString("en-US"), value: Number(count < target ? count : target), reached: count >= target };
}

export function parseGenesisTimestamp(configured: string | undefined): number | null {
  const value = configured?.trim();
  if (!value || !/^\d+$/.test(value)) return null;
  const timestamp = Number(value);
  return Number.isSafeInteger(timestamp) && timestamp > 0 && timestamp <= LAST_UNIX_SECOND_IN_9999 ? timestamp : null;
}

export function genesisCountdown(timestamp: number, now: number) {
  const remaining = Math.max(0, timestamp - now);
  return {
    remaining,
    days: Math.floor(remaining / 86_400),
    hours: Math.floor(remaining % 86_400 / 3_600),
    minutes: Math.floor(remaining % 3_600 / 60),
    seconds: remaining % 60,
  };
}
