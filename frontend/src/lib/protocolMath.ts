import type { Chip, FabInput, MaterialKey, Point, SandboxState, TierId } from "./sandboxStore";

export const BPS = 10_000;
export const DAY = 86_400;
export const EPOCH_SECONDS = 600;
export const HALVING_EPOCHS = 52_500;
export const HARD_CAP = 21_000_000;
export const ANNEAL_SECONDS = 72 * 3_600;
export const SHIELD_CHARGE_SECONDS = 48 * 3_600;
export const SHIELD_MAX_SECONDS = 144 * 3_600;
export const AUDIT_FEE = 10;
export const STARTER_PRICES = { OKB: 0.02, BEM: 2 } as const;
export const PATCH_PRICE = 5;

export const NODES = [
  { id: 0, nm: 180, multiplier: 1, title: "180nm", licenseOkb: 0, licenseBem: 0 },
  { id: 1, nm: 130, multiplier: 1.5, title: "130nm", licenseOkb: 0, licenseBem: 0 },
  { id: 2, nm: 55, multiplier: 2.2, title: "55nm", licenseOkb: 0, licenseBem: 0 },
  { id: 3, nm: 25, multiplier: 3.2, title: "25nm", licenseOkb: 0, licenseBem: 0 },
  { id: 4, nm: 7, multiplier: 6, title: "7nm", licenseOkb: 0.04, licenseBem: 4 },
  { id: 5, nm: 2, multiplier: 10, title: "2nm", licenseOkb: 0.08, licenseBem: 8 },
] as const;

const PHOTO_MASK_COSTS = [1, 1, 2, 2, 4, 6] as const;

export function photoMaskCost(node: number): number {
  return PHOTO_MASK_COSTS[node] ?? 0;
}

export const TIERS = {
  standard: { title: "Standard DUV", slots: 1, yieldBonus: 5, multiplier: 1 },
  advanced: { title: "Advanced DUV", slots: 2, yieldBonus: 10, multiplier: 1.25 },
  immersion: { title: "Immersion DUV", slots: 3, yieldBonus: 15, multiplier: 1.5 },
  flagship: { title: "Flagship EUV", slots: 5, yieldBonus: 20, multiplier: 1.8 },
} as const;

export const OWNED_MPW_BOARD_ID = "owned";
export const EXTERNAL_MPW_BOARDS = [
  { id: "mpw-421", tokenId: 421, tier: "flagship", feeBps: 1200 },
  { id: "mpw-1024", tokenId: 1024, tier: "immersion", feeBps: 1000 },
  { id: "mpw-2048", tokenId: 2048, tier: "advanced", feeBps: 1000 },
] as const;

export type ExternalMpwBoardId = typeof EXTERNAL_MPW_BOARDS[number]["id"];
export type MpwBoardId = typeof OWNED_MPW_BOARD_ID | ExternalMpwBoardId;

export interface MpwBoardOption {
  id: MpwBoardId;
  tokenId: number;
  tier: TierId;
  title: string;
  totalSlots: number;
  availableSlots: number;
  yieldBonus: number;
  feeBps: number;
  backingPct: number;
  isOwned: boolean;
  isExternal: boolean;
  rentable: boolean;
}

export const MATERIALS = [
  { id: 1, key: "StandardCell", name: "Standard Cell", basePrice: 2 },
  { id: 2, key: "PhotoMask", name: "Photo Mask", basePrice: 8 },
  { id: 3, key: "EDACalib", name: "EDA Calibration", basePrice: 17 },
  { id: 4, key: "IRISPack", name: "IRIS Pack", basePrice: 10 },
  { id: 5, key: "HighVoltageProbe", name: "High-Voltage Probe", basePrice: 8 },
  { id: 6, key: "MetalShield", name: "Metal Shield", basePrice: 14 },
  { id: 7, key: "Scrap", name: "Scrap", basePrice: 0 },
] as const;

export const TRACKS = [
  { id: "pqc", title: "PQC-Dilithium / NTT", description: "Optimize the transform datapath in a post-quantum signer.", reference: [256, 48, 320] },
  { id: "signer", title: "Vitalik Minimal Signer", description: "Reduce the synthetic minimal-signer circuit footprint.", reference: [256, 48, 320] },
  { id: "pod", title: "PoD Mul4×6", description: "Optimize a circuit for an unsigned 4-bit × 6-bit multiplier.", reference: [256, 48, 320] },
  { id: "evm", title: "EVM Gas", description: "Benchmark arithmetic circuit size and depth.", reference: [256, 48, 320] },
] as const;

export type TrackId = typeof TRACKS[number]["id"];

export const FLOW = {
  failure: { burn: 3_000, tct1Dividend: 4_500, ai: 2_500 },
  standalone: { locked: 5_000, burn: 2_000, tct1Dividend: 2_000, ai: 1_000 },
  mounted: { locked: 6_000, burn: 1_500, tct1Dividend: 1_500, ai: 1_000 },
  slash: { hunter: 5_000, tct1Dividend: 3_000, burn: 2_000 },
  auditMiss: { defender: 5_000, burn: 5_000 },
  probe: { burn: 3_500, mining: 3_500, third: 3_000 },
  blueprint: { author: 8_000, burn: 1_500, mining: 500 },
  external: { buyback: 5_000, liquidity: 3_000, dividends: 2_000 },
  emission: { mining: 8_500, ai: 1_500 },
} as const;

export function units(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

export function split<const K extends string>(total: number, flow: Record<K, number>): Record<K, number> {
  const keys = Object.keys(flow) as K[];
  const micro = BigInt(Math.round(total * 1_000_000));
  let remaining = micro;
  return Object.fromEntries(keys.map((key, index) => {
    const share = index + 1 === keys.length ? remaining : micro * BigInt(flow[key]) / BigInt(BPS);
    remaining -= share;
    return [key, Number(share) / 1_000_000];
  })) as Record<K, number>;
}

export function epochAt(startedAt: number, time: number): number {
  return Math.max(0, Math.floor((time - startedAt) / EPOCH_SECONDS));
}

export function emissionThroughEpoch(exclusiveEpoch: number): number {
  let remaining = Math.max(0, Math.floor(exclusiveEpoch));
  let released = 0n;
  let reward = 200n * 10n ** 18n;
  while (remaining > 0 && reward > 0n) {
    const epochs = Math.min(remaining, HALVING_EPOCHS);
    released += BigInt(epochs) * reward;
    remaining -= epochs;
    reward /= 2n;
  }
  return Math.min(HARD_CAP, Number(released) / 1e18);
}

export function epochReward(state: Pick<SandboxState, "startedAt" | "now">): number {
  const halvings = Math.floor(epochAt(state.startedAt, state.now) / HALVING_EPOCHS);
  return Number(200n * 10n ** 18n >> BigInt(Math.min(halvings, 256))) / 1e18;
}

export function nextHalvingSeconds(state: Pick<SandboxState, "startedAt" | "now">): number {
  const period = HALVING_EPOCHS * EPOCH_SECONDS;
  return period - Math.max(0, state.now - state.startedAt) % period;
}

export function isBoardActive(state: Pick<SandboxState, "motherboard">): boolean {
  return state.motherboard.holder !== null && state.motherboard.holder === state.motherboard.owner;
}

export function occupiedMpwSlots(state: Pick<SandboxState, "chips">, id: MpwBoardId): number {
  return state.chips.filter((chip) => chip.status === "active" && chip.mpwBoardId === id).length;
}

export function getMpwBoardOptions(state: Pick<SandboxState, "motherboard" | "chips" | "wallet">): MpwBoardOption[] {
  const { motherboard, wallet } = state;
  const isOwned = motherboard.owner === wallet;
  const options = [
    {
      id: OWNED_MPW_BOARD_ID, tokenId: motherboard.tokenId, tier: motherboard.tier, feeBps: motherboard.feeBps,
      isOwned, isExternal: false, rentable: isBoardActive(state) && (isOwned || motherboard.rentalOpen),
    },
    ...EXTERNAL_MPW_BOARDS.map((board) => ({ ...board, isOwned: false, isExternal: true, rentable: true })),
  ] as const;

  return options.map((board) => {
    const tier = TIERS[board.tier];
    return {
      ...board, title: tier.title, totalSlots: tier.slots, yieldBonus: tier.yieldBonus, backingPct: 60,
      availableSlots: Math.max(0, tier.slots - occupiedMpwSlots(state, board.id)),
    };
  });
}

export function freeTicketAvailable(state: Pick<SandboxState, "motherboard" | "now" | "wallet">): boolean {
  const board = state.motherboard;
  return isBoardActive(state) && board.owner === state.wallet &&
    (board.tier === "immersion" || board.tier === "flagship") && state.now >= board.freeIrisAt;
}

export function quoteIrisAudit(state: Parameters<typeof freeTicketAvailable>[0], chip: Pick<Chip, "shieldUntil">, useTicket: boolean) {
  const shielded = chip.shieldUntil > state.now;
  const packs = useTicket ? 0 : shielded ? 2 : 1;
  return { shielded, packs, feeSil: AUDIT_FEE * packs, ticketAvailable: freeTicketAvailable(state) };
}

export function genesisHashrate(netlistScore: number, tier: TierId): number {
  const multiplier = 1 + Math.max(0, Math.min(100, netlistScore)) / 200;
  return units(100 * multiplier * TIERS[tier].multiplier);
}

export function activeBoardWeight(state: Pick<SandboxState, "motherboard">): number {
  const board = state.motherboard;
  return isBoardActive(state) ? genesisHashrate(board.netlistScore, board.tier) : 0;
}

export function chipBaseHashrate(node: number, gates: number, mounted: boolean): number {
  return units(NODES[node].multiplier * (35 + gates / 4) * (mounted ? 1.1 : 1));
}

export function chipHashrate(state: Pick<SandboxState, "now">, chip: Pick<Chip, "status" | "createdAt" | "baseHashrate" | "superseded">): number {
  if (chip.status !== "active") return 0;
  const days = Math.floor(Math.max(0, state.now - chip.createdAt) / DAY);
  return units(chip.baseHashrate * 0.97 ** days * (chip.superseded ? 0.2 : 1));
}

export function materialQuote(state: Pick<SandboxState, "sold" | "startedAt" | "now" | "bemStaked">, key: MaterialKey, extraSold = 0): number {
  const material = MATERIALS.find(({ key: current }) => current === key);
  if (!material?.basePrice) return 0;
  const hours = Math.floor(Math.max(0, state.now - state.startedAt) / 3_600);
  const distance = state.sold[key] + extraSold - hours;
  const priceFactor = 1.02 ** Math.min(64, Math.max(-64, distance));
  const discount = state.bemStaked && (key === "IRISPack" || key === "HighVoltageProbe") ? 0.8 : 1;
  return units(material.basePrice * priceFactor * discount);
}

export function quoteMaterialBatch(state: Parameters<typeof materialQuote>[0], key: MaterialKey, quantity: number): number {
  let cost = 0;
  for (let sold = 0; sold < quantity; sold++) {
    cost += materialQuote(state, key, sold);
  }
  return units(cost);
}

export function standardCellsForGates(gates: number): number {
  return Math.ceil(Math.max(1, gates) / 16);
}

export function fabQuote(state: SandboxState, input: FabInput) {
  const node = NODES[input.node] ?? NODES[0];
  const blueprint = state.blueprints.find(({ id }) => id === input.blueprintId);
  const gates = blueprint?.owned ? blueprint.gates : input.gates;
  const cells = standardCellsForGates(gates);
  const isOpen = node.id <= state.redline;
  const requestedBoard = input.mpwBoardId ?? OWNED_MPW_BOARD_ID;
  const mpwBoard = input.mpw
    ? getMpwBoardOptions(state).find((board) => board.id === requestedBoard || board.tokenId === requestedBoard) ?? null
    : null;
  const mpwAvailable = Boolean(mpwBoard?.rentable && mpwBoard.availableSlots > 0);
  const mpwYieldBonus = mpwBoard?.rentable ? mpwBoard.yieldBonus : 0;
  const rentalFee = Boolean(mpwBoard?.rentable && !mpwBoard.isOwned);
  const silCost = units((8 + Math.max(1, gates)) * node.multiplier);
  return {
    cells, masks: photoMaskCost(node.id), calibration: Number(input.calibrate), silCost, sil: silCost,
    licenseOkb: isOpen ? 0 : node.licenseOkb, licenseBem: isOpen ? 0 : node.licenseBem,
    yieldPct: input.calibrate ? 100 : 65 + mpwYieldBonus,
    lockedPct: mpwBoard?.rentable && isOpen ? mpwBoard.backingPct : 50,
    isOpen, mpwFeeOkb: rentalFee ? 0.01 : 0, mpwFeeBem: rentalFee ? 1 : 0,
    mpwBoard, mpwAvailable, mpwYieldBonus, mpwRoyaltyBps: mpwBoard && rentalFee ? mpwBoard.feeBps : 0,
  };
}

export function quoteFabMaterials(state: SandboxState, input: FabInput) {
  const blueprint = state.blueprints.find(({ id }) => id === input.blueprintId);
  const gates = blueprint?.owned ? blueprint.gates : input.gates;
  const validDesign = Number.isInteger(input.node) && Boolean(NODES[input.node]) &&
    (!input.blueprintId || (Boolean(blueprint?.owned) && input.node <= state.redline)) &&
    Number.isSafeInteger(gates) && gates >= 1 && gates <= 10_000;
  const requiredMaterials = {
    StandardCell: validDesign ? standardCellsForGates(gates) : 0,
    PhotoMask: validDesign ? photoMaskCost(input.node) : 0,
  };
  const items = (["StandardCell", "PhotoMask"] as const).map((material) => {
    const required = requiredMaterials[material];
    const available = state.materials[material];
    const missing = Math.max(0, required - available);
    return { material, required, available, missing, cost: quoteMaterialBatch(state, material, missing) };
  });
  const totalSil = units(items.reduce((total, item) => total + item.cost, 0));
  const creditUsed = Math.min(totalSil, state.reforgeCredit);
  const walletCost = units(totalSil - creditUsed);
  const hasMissing = items.some(({ missing }) => missing > 0);
  return { items, totalSil, creditUsed, walletCost, affordable: walletCost <= state.balance, hasMissing, validDesign };
}

export type FabCheckoutProblem = "invalid-node" | "invalid-blueprint" | "invalid-metrics" | "mpw-unavailable" | "mpw-full" |
  "missing-calibration" | "missing-materials" | "invalid-asset" | "insufficient-asset" | "insufficient-sil";

export function quoteFabCheckout(state: SandboxState, input: FabInput, autoBuy = true) {
  const node = NODES[input.node];
  const blueprint = state.blueprints.find(({ id }) => id === input.blueprintId);
  const gates = blueprint?.gates ?? input.gates;
  const depth = blueprint?.depth ?? input.depth ?? Math.max(1, Math.ceil(Math.log2(gates)) * 2);
  const area = blueprint?.area ?? input.area ?? Math.ceil(gates * 1.2);
  const fabrication = fabQuote(state, input);
  const materials = quoteFabMaterials(state, input);
  const totalSil = units(fabrication.silCost + (autoBuy ? materials.totalSil : 0));
  const creditUsed = Math.min(totalSil, state.reforgeCredit);
  const walletCost = units(totalSil - creditUsed);
  const asset = input.asset ?? "OKB";
  const licenseFee = asset === "OKB" ? fabrication.licenseOkb : fabrication.licenseBem;
  const rentalFee = asset === "OKB" ? fabrication.mpwFeeOkb : fabrication.mpwFeeBem;
  const assetCost = units(licenseFee + rentalFee);

  let problem: FabCheckoutProblem | null = null;
  if (!Number.isInteger(input.node) || !node) problem = "invalid-node";
  else if (input.blueprintId && (!blueprint?.owned || node.id > state.redline)) problem = "invalid-blueprint";
  else if (![gates, depth, area].every((metric) => Number.isSafeInteger(metric) && metric > 0 && metric <= 10_000)) problem = "invalid-metrics";
  else if (input.mpw && !fabrication.mpwBoard?.rentable) problem = "mpw-unavailable";
  else if (input.mpw && !fabrication.mpwAvailable) problem = "mpw-full";
  else if (state.materials.EDACalib < fabrication.calibration) problem = "missing-calibration";
  else if (!autoBuy && materials.hasMissing) problem = "missing-materials";
  else if (asset !== "OKB" && asset !== "BEM") problem = "invalid-asset";
  else if ((asset === "OKB" ? state.okb : state.bem) < assetCost) problem = "insufficient-asset";
  else if (walletCost > state.balance) problem = "insufficient-sil";

  return {
    design: { node, blueprint, gates, depth, area }, fabrication, materials, totalSil, creditUsed, walletCost,
    licenseFee, rentalFee, asset, assetCost, ready: problem === null, problem,
  };
}

export function estimateFabMining(state: SandboxState, input: FabInput, checkout = quoteFabCheckout(state, input)) {
  if (checkout.problem === "invalid-node" || checkout.problem === "invalid-blueprint" || checkout.problem === "invalid-metrics" ||
      (input.mpw && !checkout.fabrication.mpwAvailable)) return { silPerDay: 0, paybackDays: null };

  const { node, blueprint, gates } = checkout.design;
  const superseded = state.points.find(({ id }) => id === blueprint?.pointId)?.superseded ?? false;
  const weight = chipHashrate(state, {
    status: "active", createdAt: state.now, baseHashrate: chipBaseHashrate(node.id, gates, input.mpw), superseded,
  });
  const otherWeight = state.chips.reduce((total, chip) => total + chipHashrate(state, chip), activeBoardWeight(state));
  const currentEpoch = epochAt(state.startedAt, state.now);
  const emissions = units(emissionThroughEpoch(currentEpoch + DAY / EPOCH_SECONDS) - emissionThroughEpoch(currentEpoch));
  const mining = split(emissions, FLOW.emission).mining;
  const gross = units(mining * weight / (weight + otherWeight));
  const royalty = checkout.fabrication.mpwRoyaltyBps;
  const silPerDay = split(gross, { landlord: royalty, miner: BPS - royalty }).miner;
  return { silPerDay, paybackDays: silPerDay > 0 ? checkout.totalSil / silPerDay : null };
}

type Box = Pick<Point, "gates" | "depth" | "area">;

export function dominates(candidate: Box, baseline: Box): boolean {
  return candidate.gates <= baseline.gates && candidate.depth <= baseline.depth && candidate.area <= baseline.area &&
    (candidate.gates < baseline.gates || candidate.depth < baseline.depth || candidate.area < baseline.area);
}

export function hypervolume(points: readonly Box[], reference: readonly [number, number, number]): number {
  const [right, top, back] = reference;
  const boxes = points.filter(({ gates, depth, area }) => gates < right && depth < top && area < back);
  const xEdges = [...new Set([...boxes.map(({ gates }) => gates), right])].sort((a, b) => a - b);
  let volume = 0;
  for (let i = 0; i + 1 < xEdges.length; i++) {
    const x = xEdges[i];
    const active = boxes.filter(({ gates }) => gates <= x);
    const yEdges = [...new Set([...active.map(({ depth }) => depth), top])].sort((a, b) => a - b);
    for (let j = 0; j + 1 < yEdges.length; j++) {
      const y = yEdges[j];
      const z = active.reduce((edge, box) => box.depth <= y ? Math.min(edge, box.area) : edge, back);
      volume += (xEdges[i + 1] - x) * (yEdges[j + 1] - y) * (back - z);
    }
  }
  return volume;
}
