// Display only. Mirrors LithoFabEngine.quoteSpec for generation 1 at the default 10,000 bps.
// Do not use as a transaction quote or as an estimate of current earnings.
export const G01_NODES = [
  { nm: 180, laneSil: 40,  laneCells: 1,  laneHash: 100,  masks: 1, hours: 24 },
  { nm: 130, laneSil: 76,  laneCells: 2,  laneHash: 150,  masks: 1, hours: 24 },
  { nm: 55,  laneSil: 128, laneCells: 4,  laneHash: 220,  masks: 2, hours: 24 },
  { nm: 25,  laneSil: 220, laneCells: 7,  laneHash: 320,  masks: 2, hours: 24 },
  { nm: 7,   laneSil: 380, laneCells: 12, laneHash: 600,  masks: 4, hours: 48 },
  { nm: 2,   laneSil: 620, laneCells: 20, laneHash: 1000, masks: 6, hours: 72 },
] as const;

export type G01Size = "S" | "M";

export function g01Preview(node: number, size: G01Size, gates: number) {
  const spec = G01_NODES[node];
  if (!Number.isInteger(node) || !spec || (size !== "S" && size !== "M")) {
    throw new RangeError("Unsupported G01 recipe");
  }
  const lanes = size === "M" ? 2 : 1;
  const feeSil = spec.laneSil * lanes;
  const open = spec.nm >= 25;
  const lockedPct = open ? 60 : 50;
  // Each lane runs the same circuit. M doubles the cells, never the gate ceiling.
  const maxGates = spec.laneCells * 16;
  return {
    ...spec, open, lanes, maxGates, feeSil, lockedPct,
    fits: Number.isSafeInteger(gates) && gates >= 1 && gates <= maxGates,
    lockedSil: feeSil * lockedPct / 100,
    cells: spec.laneCells * lanes,
    baseHash: spec.laneHash * (lanes === 2 ? 19_550 : 10_000) / 10_000,
  };
}
