"use client";

import { useCallback, useEffect, useReducer, useState } from "react";
import {
  ANNEAL_SECONDS, DAY, EPOCH_SECONDS, EXTERNAL_MPW_BOARDS, FLOW, MATERIALS, NODES, OWNED_MPW_BOARD_ID, PATCH_PRICE,
  SHIELD_CHARGE_SECONDS, SHIELD_MAX_SECONDS, STARTER_PRICES,
  TIERS, TRACKS, activeBoardWeight, chipBaseHashrate, chipHashrate, dominates, emissionThroughEpoch, epochAt,
  hypervolume, isBoardActive, occupiedMpwSlots, quoteFabCheckout, quoteFabMaterials, quoteIrisAudit, quoteMaterialBatch, split, units,
  type ExternalMpwBoardId, type FabCheckoutProblem, type MpwBoardId, type TrackId,
} from "./protocolMath";

export type Asset = "OKB" | "BEM";
export type Actor = "operator" | "rival";
export type MaterialKey = "StandardCell" | "PhotoMask" | "EDACalib" | "IRISPack" | "HighVoltageProbe" | "MetalShield" | "Scrap";
export type TierId = "standard" | "advanced" | "immersion" | "flagship";
type AssetLedger = Record<Asset, number>;
type MpwRentalCredits = AssetLedger & { SIL: number };
type MaterialLedger = Record<MaterialKey, number>;
type NoticeKind = "success" | "error" | "info";

export interface FabInput {
  node: number;
  gates: number;
  depth?: number;
  area?: number;
  calibrate: boolean;
  mpw: boolean;
  mpwBoardId?: number | string;
  asset?: Asset;
  blueprintId?: string;
}

export interface Chip {
  id: string;
  node: number;
  gates: number;
  depth: number;
  area: number;
  lockedSil: number;
  createdAt: number;
  status: "active" | "annealing" | "melted" | "slashed";
  blackbox: boolean;
  shieldUntil: number;
  unlockAt: number;
  mpw: boolean;
  mpwBoardId: MpwBoardId | null;
  mpwLandlord: Actor | null;
  mpwFeeBps: number;
  superseded: boolean;
  owner: Actor;
  pendingRewards: number;
  hijackUntil: number;
  hijackRecipient: Actor | null;
  title: string;
  auditClue: string;
  probeClue: string;
  puzzleIndex: number;
  baseHashrate: number;
  pointId: string | null;
}

export interface Point {
  id: string;
  track: TrackId;
  gates: number;
  depth: number;
  area: number;
  title: string;
  hash: string;
  superseded: boolean;
  owner: Actor;
  delta: number;
}

export interface Blueprint {
  id: string;
  pointId: string;
  title: string;
  track: TrackId;
  gates: number;
  depth: number;
  area: number;
  price: number;
  owned: boolean;
  author: Actor;
}

export interface Log {
  id: string;
  time: number;
  type: string;
  detail: string;
}

export interface Audit {
  id: string;
  chipId: string;
  commitment: string;
  readyAt: number;
  expiresAt: number;
  useTicket: boolean;
  bond: number;
  status: "committed" | "hit" | "miss";
}

export interface SandboxMilestones {
  test1Verified: boolean;
  test1Activated: boolean;
  fabricated: boolean;
  audited: boolean;
  pqcSubmitted: boolean;
  dividendClaimed: boolean;
}

export interface SandboxState {
  balance: number;
  okb: number;
  bem: number;
  burned: number;
  released: number;
  reforgeCredit: number;
  miningPool: number;
  tct1DividendPool: number;
  tct1DividendPending: number;
  aiPool: number;
  hashrate: number;
  boardPending: number;
  hijackPending: number;
  mpwPending: number;
  vaultBurned: number;
  liquiditySIL: number;
  treasury: AssetLedger;
  dividends: AssetLedger;
  unassignedDividends: AssetLedger;
  liquidity: AssetLedger;
  dexAssets: AssetLedger;
  dexSil: number;
  rivalBalance: number;
  securityReserve: number;
  rivalAssets: AssetLedger;
  mpwRentalCredits: Record<ExternalMpwBoardId, MpwRentalCredits>;
  materials: MaterialLedger;
  sold: MaterialLedger;
  materialReserve: MaterialLedger;
  motherboard: {
    tokenId: number;
    owner: Actor;
    holder: Actor | null;
    tier: TierId;
    netlistScore: number;
    feeBps: number;
    rentalOpen: boolean;
    freeIrisAt: number;
  };
  chips: Chip[];
  now: number;
  wallTime: number;
  startedAt: number;
  redline: number;
  bemStaked: boolean;
  crisis: boolean;
  blueprints: Blueprint[];
  points: Point[];
  logs: Log[];
  notice: { message: string; kind: NoticeKind } | null;
  audits: Audit[];
  vesting: { id: string; startsAt: number; total: number; claimed: number }[];
  wallet: Actor;
  milestones: SandboxMilestones;
  rentalCount: number;
  votes: { tokenId: number; node: number; time: number }[];
  bountyReceipts: { pointId: string; amount: number; reference: string }[];
  externalBEM: number;
  faucets: number;
  sequence: number;
}

export type SandboxAction =
  | { type: "FAUCET" | "TRANSFER_TCT1" | "REGISTER_RIVAL" | "CRAFT" | "CLAIM_MINING" | "CLAIM_DIVIDENDS" | "DISTRIBUTE_VAULT" | "CLAIM_VESTING" | "RESET" | "DISMISS_NOTICE" | "MARK_TEST1_VERIFIED" }
  | { type: "SOFT_STAKE"; active?: boolean }
  | { type: "BUY_MATERIAL"; material: MaterialKey; quantity?: number }
  | { type: "STAKE_BEM" | "CRISIS"; active: boolean }
  | { type: "STARTER_PACK"; asset: Asset }
  | ({ type: "FAB" | "CHECKOUT_FAB" } & FabInput)
  | ({ type: "AUTO_BUY_FAB_MATERIALS" } & FabInput)
  | { type: "MELT"; chipId: string; path: "reforge" | "anneal" | "instant" }
  | { type: "CLAIM_MELT" | "PATCH" | "DEMO_PATCH_DRILL" | "CHARGE_METAL_SHIELD"; chipId: string }
  | { type: "ADVANCE"; seconds: number }
  | { type: "COMMIT_IRIS"; chipId: string; vector: string | number; useTicket: boolean }
  | { type: "REVEAL_IRIS"; auditId: string; vector: string | number }
  | { type: "PROBE"; chipId: string; vector: string | number }
  | { type: "SUBMIT_PROOF"; track: TrackId; gates: number; depth: number; area: number; hash?: string; title?: string }
  | { type: "REPLAY_PROOF"; track: TrackId }
  | { type: "ROUTE_BOUNTY"; pointId: string }
  | { type: "SET_MPW"; open: boolean; feeBps: number }
  | { type: "BUY_BLUEPRINT"; blueprintId: string }
  | { type: "LIST_BLUEPRINT"; pointId: string; price: number }
  | { type: "VOTE_REDLINE"; node: number };

type InternalAction = SandboxAction | { type: "TICK"; time: number } | { type: "RESTORE"; state: SandboxState };

const STORAGE_KEY = "siliconzero-sandbox-v4";
const LEGACY_STORAGE_KEYS = ["siliconzero-sandbox-v3", "siliconzero-sandbox-v2"] as const;
const PERSONAL_TEST1_ID = 7;
const PREVIOUS_PERSONAL_TEST1_ID = 421;
const FIXTURE_TIME = 1_796_553_600;
const DAY0_EPOCHS = 12;
const INITIAL_OPEN_REDLINE = 3;
const STARTER_WINDOW = 7 * DAY;
const DEX_QUOTE: AssetLedger = { OKB: 900, BEM: 9 };
const EMPTY_ASSETS = { OKB: 0, BEM: 0 };
const EMPTY_MATERIALS: MaterialLedger = { StandardCell: 0, PhotoMask: 0, EDACalib: 0, IRISPack: 0, HighVoltageProbe: 0, MetalShield: 0, Scrap: 0 };
const INITIAL_MILESTONES: SandboxMilestones = {
  test1Verified: false, test1Activated: false, fabricated: false, audited: false, pqcSubmitted: false, dividendClaimed: false,
};
const FAB_CHECKOUT_ERRORS: Record<FabCheckoutProblem, string> = {
  "invalid-node": "Select a valid manufacturing node.",
  "invalid-blueprint": "Only licensed blueprints can be reused on an open-silicon node.",
  "invalid-metrics": "Circuit metrics must be whole numbers from 1 to 10,000.",
  "mpw-unavailable": "Select an active motherboard that offers MPW slots.",
  "mpw-full": "This motherboard has no available MPW slots.",
  "missing-calibration": "Insufficient fabrication materials. Obtain one EDA Calibration or disable calibration.",
  "missing-materials": "Insufficient fabrication materials.",
  "invalid-asset": "Choose OKB or BEM for license and MPW rental payments.",
  "insufficient-asset": "Insufficient sandbox OKB or BEM for license or MPW rental.",
  "insufficient-sil": "Insufficient SIL or re-forge credit.",
};

const PUZZLES = [
  { audit: "161", auditClue: "Audit the sample register [314, 271, 161]. Enter its lowest value.", probe: "7", probeClue: "The sample red LED blinks 3 then 4 times. Enter the total." },
  { audit: "249", auditClue: "Audit the sample register [249, 560, 491]. Enter its lowest value.", probe: "9", probeClue: "The sample red LED blinks 4 then 5 times. Enter the total." },
  { audit: "108", auditClue: "Audit the sample register [578, 108, 204]. Enter its lowest value.", probe: "8", probeClue: "The sample red LED blinks 2 then 6 times. Enter the total." },
] as const;

function demoDigest(value: string): string {
  let hash = 2_166_136_261;
  for (const character of value) hash = Math.imul(hash ^ character.charCodeAt(0), 16_777_619);
  return `0x${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

function structureFingerprint(track: TrackId, gates: number, depth: number, area: number): string {
  return demoDigest(`${track}/${gates}/${depth}/${area}`);
}

function emptyMpwRentalCredits(): SandboxState["mpwRentalCredits"] {
  return Object.fromEntries(EXTERNAL_MPW_BOARDS.map(({ id }) => [id, { ...EMPTY_ASSETS, SIL: 0 }])) as SandboxState["mpwRentalCredits"];
}

function makeChip(
  now: number, id: string, node: number, blackbox: boolean, gates: number, depth: number, area: number, lockedSil: number,
  owner: Actor, puzzleIndex: number, title: string, mpwLandlord: Actor | null = null, mpwFeeBps = 0,
  pointId: string | null = null, mpwBoardId: MpwBoardId | null = null,
): Chip {
  const puzzle = PUZZLES[puzzleIndex];
  return {
    id, node, blackbox, shieldUntil: 0, gates, depth, area, lockedSil, owner, createdAt: now, status: "active", unlockAt: 0,
    mpw: mpwBoardId !== null, mpwBoardId, mpwLandlord, mpwFeeBps, superseded: false, pendingRewards: 0,
    hijackUntil: 0, hijackRecipient: null, title, auditClue: puzzle.auditClue, probeClue: puzzle.probeClue,
    puzzleIndex, baseHashrate: chipBaseHashrate(node, gates, mpwLandlord !== null), pointId,
  };
}

export function createSandboxState(now = FIXTURE_TIME): SandboxState {
  const startedAt = now - DAY0_EPOCHS * EPOCH_SECONDS;
  const pointSeeds = [
    [144, 26, 172], [112, 24, 126], [120, 22, 142], [152, 28, 180],
  ];
  const points: Point[] = TRACKS.map(({ id: track, title }, index) => {
    const [gates, depth, area] = pointSeeds[index];
    return { id: `${track}-baseline`, track, gates, depth, area, title: `${title} baseline`,
      hash: structureFingerprint(track, gates, depth, area), superseded: false, owner: "rival", delta: 0 };
  });
  const chips = [
    makeChip(now, "bb-07", 4, true, 144, 26, 172, 150, "rival", 0, "Kestrel / 7nm", null, 0, "pqc-baseline"),
    { ...makeChip(now, "bb-02", 5, true, 152, 28, 180, 250, "rival", 1, "Obsidian / 2nm", null, 0, "evm-baseline"),
      shieldUntil: now + SHIELD_CHARGE_SECONDS },
  ];
  const state: SandboxState = {
    balance: 0, okb: 1, bem: 80, burned: 0, released: 2_400, reforgeCredit: 0, miningPool: 1_022, aiPool: 360,
    tct1DividendPool: 0, tct1DividendPending: 0,
    hashrate: 0, boardPending: 0, hijackPending: 0, mpwPending: 0, vaultBurned: 0, liquiditySIL: 0,
    treasury: { ...EMPTY_ASSETS }, dividends: { ...EMPTY_ASSETS }, unassignedDividends: { ...EMPTY_ASSETS }, liquidity: { ...EMPTY_ASSETS }, dexAssets: { ...EMPTY_ASSETS },
    dexSil: 600, rivalBalance: 0, rivalAssets: { ...EMPTY_ASSETS }, mpwRentalCredits: emptyMpwRentalCredits(), securityReserve: 0,
    materials: { ...EMPTY_MATERIALS, StandardCell: 12, PhotoMask: 4, EDACalib: 2, IRISPack: 1, HighVoltageProbe: 1, MetalShield: 1, Scrap: 3 },
    sold: { ...EMPTY_MATERIALS }, materialReserve: { ...EMPTY_MATERIALS, IRISPack: 10, HighVoltageProbe: 8 },
    motherboard: { tokenId: PERSONAL_TEST1_ID, owner: "operator", holder: "operator", tier: "flagship", netlistScore: 56, feeBps: 1_200, rentalOpen: true, freeIrisAt: startedAt },
    chips, now, wallTime: now, startedAt, redline: INITIAL_OPEN_REDLINE, bemStaked: false, crisis: false,
    blueprints: [
      { id: "ntt-mask", pointId: "pqc-baseline", title: "NTT reference mask", track: "pqc", gates: 144, depth: 26, area: 172, price: 72, owned: false, author: "rival" },
      { id: "mul-mask", pointId: "pod-baseline", title: "Mul4×6 reference mask", track: "pod", gates: 120, depth: 22, area: 142, price: 54, owned: false, author: "rival" },
    ],
    points,
    logs: [{ id: "genesis", time: now, type: "GENESIS", detail: `Sandbox initialized · synthetic Test1 motherboard #${String(PERSONAL_TEST1_ID).padStart(4, "0")} activated.` }],
    notice: null, audits: [], vesting: [], wallet: "operator", milestones: { ...INITIAL_MILESTONES }, rentalCount: 0, votes: [],
    bountyReceipts: [], externalBEM: 40, faucets: 0, sequence: 1,
  };
  state.hashrate = operatorHashrate(state);
  return state;
}

function operatorHashrate(state: SandboxState): number {
  const board = state.motherboard;
  const base = board.owner === state.wallet ? activeBoardWeight(state) : 0;
  return units(state.chips.reduce((total, chip) => chip.owner === state.wallet ? total + chipHashrate(state, chip) : total, base));
}

function nextId(state: SandboxState, prefix: string): string {
  return `${prefix}-${state.sequence++}`;
}

function result(state: SandboxState, message: string, kind: NoticeKind = "success"): SandboxState {
  state.notice = { message, kind };
  state.hashrate = operatorHashrate(state);
  state.rentalCount = occupiedMpwSlots(state, OWNED_MPW_BOARD_ID);
  return state;
}

function invalid(state: SandboxState, message: string): SandboxState {
  return { ...state, notice: { message, kind: "error" } };
}

function journal(state: SandboxState, type: string, detail: string) {
  state.logs.unshift({ id: nextId(state, "event"), time: state.now, type, detail });
  state.logs.length = Math.min(80, state.logs.length);
}

function figure(amount: number): string {
  return amount.toLocaleString("en-US", { maximumFractionDigits: 4 });
}

function toAssetKey(asset: Asset): "okb" | "bem" {
  return asset === "OKB" ? "okb" : "bem";
}

function creditSil(state: SandboxState, actor: Actor, amount: number) {
  const key = actor === state.wallet ? "balance" : "rivalBalance";
  state[key] = units(state[key] + amount);
}

function spendSil(state: SandboxState, amount: number, useReforge = false): boolean {
  const credits = useReforge ? Math.min(state.reforgeCredit, amount) : 0;
  const cash = units(amount - credits);
  if (cash > state.balance) return false;
  state.balance = units(state.balance - cash);
  state.reforgeCredit = units(state.reforgeCredit - credits);
  return true;
}

function payAsset(state: SandboxState, asset: Asset, amount: number): boolean {
  const key = toAssetKey(asset);
  if (state[key] < amount) return false;
  state[key] = units(state[key] - amount);
  return true;
}

function consumeMaterial(state: SandboxState, key: MaterialKey, quantity = 1): number {
  const amount = state.materials[key];
  if (quantity > amount) throw new Error(`Missing ${key} in inventory`);
  const recovered = units(state.materialReserve[key] * quantity / amount);
  state.materials[key] -= quantity;
  state.materialReserve[key] = units(state.materialReserve[key] - recovered);
  return recovered;
}

function routeToPools(state: SandboxState, flow: { mining?: number; tct1Dividend?: number; ai?: number; burn?: number }) {
  state.miningPool = units(state.miningPool + (flow.mining ?? 0));
  state.tct1DividendPool = units(state.tct1DividendPool + (flow.tct1Dividend ?? 0));
  state.aiPool = units(state.aiPool + (flow.ai ?? 0));
  state.burned = units(state.burned + (flow.burn ?? 0));
}

function allocateTct1Dividends(state: SandboxState, boardWeight: number) {
  if (boardWeight <= 0 || state.tct1DividendPool === 0) return;
  // The sandbox roster has one board, so its genesis weight is the total eligible weight.
  const dividend = state.tct1DividendPool;
  const { owner } = state.motherboard;
  if (owner === state.wallet) state.tct1DividendPending = units(state.tct1DividendPending + dividend);
  else creditSil(state, owner, dividend);
  state.tct1DividendPool = 0;
}

function allocateMining(state: SandboxState, time: number) {
  const stakes: { chip: Chip | null; weight: number }[] = state.chips.map((chip) => ({ chip, weight: chipHashrate({ now: time }, chip) })).filter(({ weight }) => weight > 0);
  const board = state.motherboard;
  const boardWeight = activeBoardWeight(state);
  allocateTct1Dividends(state, boardWeight);
  if (boardWeight > 0) stakes.push({ chip: null, weight: boardWeight });
  const totalWeight = stakes.reduce((total, { weight }) => total + weight, 0);
  if (!totalWeight) return;

  const pool = state.miningPool;
  let remaining = pool;
  for (const [index, { chip, weight }] of stakes.entries()) {
    const share = index + 1 === stakes.length ? remaining : Math.min(remaining, units(pool * weight / totalWeight));
    remaining = units(remaining - share);
    if (chip === null) {
      if (board.owner === state.wallet) state.boardPending = units(state.boardPending + share);
      else creditSil(state, board.owner, share);
      continue;
    }
    const externalRental = chip.mpwBoardId && chip.mpwBoardId !== OWNED_MPW_BOARD_ID
      ? state.mpwRentalCredits[chip.mpwBoardId]
      : null;
    const localRental = chip.mpwBoardId === OWNED_MPW_BOARD_ID && chip.mpwLandlord === board.owner && boardWeight > 0;
    const rentalFee = chip.mpwLandlord !== chip.owner && (externalRental || localRental) ? chip.mpwFeeBps : 0;
    const hijackFee = chip.hijackRecipient && time <= chip.hijackUntil ? 2_500 : 0;
    const { landlord, hunter, miner } = split(share, { landlord: rentalFee, hunter: hijackFee, miner: 10_000 - rentalFee - hijackFee });
    chip.pendingRewards = units(chip.pendingRewards + miner);
    if (landlord > 0 && chip.mpwLandlord) {
      if (externalRental) externalRental.SIL = units(externalRental.SIL + landlord);
      else if (chip.mpwLandlord === state.wallet) state.mpwPending = units(state.mpwPending + landlord);
      else creditSil(state, chip.mpwLandlord, landlord);
    }
    if (hunter > 0 && chip.hijackRecipient) {
      if (chip.hijackRecipient === state.wallet) state.hijackPending = units(state.hijackPending + hunter);
      else creditSil(state, chip.hijackRecipient, hunter);
    }
  }
  state.miningPool = 0;
}

function settleTime(state: SandboxState, target: number) {
  let cursor = state.now;
  while (cursor < target) {
    const sample = cursor + 1;
    let last = target;
    for (const chip of state.chips) {
      if (chip.status !== "active") continue;
      const nextDecay = chip.createdAt + DAY * (Math.floor((sample - chip.createdAt) / DAY) + 1);
      last = Math.min(last, nextDecay - 1);
      if (chip.hijackUntil >= sample) last = Math.min(last, chip.hijackUntil);
    }
    const through = epochAt(state.startedAt, last);
    if (through > epochAt(state.startedAt, cursor)) {
      const released = emissionThroughEpoch(through);
      routeToPools(state, split(units(released - state.released), FLOW.emission));
      state.released = released;
      allocateMining(state, sample);
    }
    cursor = last;
  }
  state.now = target;
  state.hashrate = operatorHashrate(state);
}

function claimMining(state: SandboxState): SandboxState {
  const ownsLiveBoard = state.motherboard.owner === state.wallet && isBoardActive(state);
  const dividend = ownsLiveBoard ? state.tct1DividendPending : 0;
  let captured = state.hijackPending + (ownsLiveBoard ? state.boardPending + state.mpwPending + dividend : 0);
  state.hijackPending = 0;
  if (ownsLiveBoard) {
    state.boardPending = 0;
    state.mpwPending = 0;
    state.tct1DividendPending = 0;
  }
  for (const chip of state.chips) {
    if (chip.owner !== state.wallet) continue;
    captured += chip.pendingRewards;
    chip.pendingRewards = 0;
  }
  if (captured <= 0) return result(state, "No rewards settled yet. Advance 10 minutes to reach an emission epoch.", "info");
  creditSil(state, state.wallet, captured);
  if (dividend > 0) state.milestones.dividendClaimed = true;
  const detail = dividend > 0 ? `, including ${figure(dividend)} SIL in Test1 dividends` : "";
  journal(state, "CLAIM", `Settled ${figure(captured)} SIL in rewards${detail}.`);
  return result(state, `Claimed ${figure(captured)} SIL.`);
}

function recordMaterialPurchase(state: SandboxState, material: MaterialKey, quantity: number, cost: number) {
  state.sold[material] += quantity;
  state.materials[material] += quantity;
  state.materialReserve[material] = units(state.materialReserve[material] + cost);
}

function buyMissingFabMaterials(state: SandboxState, quote: ReturnType<typeof quoteFabMaterials>) {
  const purchases = quote.items.filter(({ missing }) => missing > 0);
  for (const { material, missing, cost } of purchases) recordMaterialPurchase(state, material, missing, cost);
  return purchases.map(({ material, missing }) => `${missing} × ${material}`).join(" + ");
}

function buyMaterial(original: SandboxState, state: SandboxState, action: Extract<SandboxAction, { type: "BUY_MATERIAL" }>) {
  const { material } = action;
  const quantity = action.quantity ?? 1;
  if (!MATERIALS.some(({ key, basePrice }) => key === material && basePrice > 0) || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100) {
    return invalid(original, "Select a shop material and a quantity between 1 and 100.");
  }
  const cost = quoteMaterialBatch(state, material, quantity);
  if (!spendSil(state, cost, true)) return invalid(original, "Insufficient SIL or re-forge credit.");
  recordMaterialPurchase(state, material, quantity, cost);
  journal(state, "MATERIALS", `${quantity} × ${material} for ${figure(cost)} SIL.`);
  return result(state, `Purchased ${quantity} × ${material}.`);
}

function buyFabMaterials(original: SandboxState, state: SandboxState, input: FabInput) {
  const quote = quoteFabMaterials(state, input);
  if (!quote.validDesign) return invalid(original, "Choose a valid node and circuit design before buying fabrication materials.");
  if (!quote.hasMissing) return result(state, "You already have enough Standard Cells and Photo Masks.", "info");
  if (!spendSil(state, quote.totalSil, true)) return invalid(original, "Insufficient SIL or re-forge credit for all missing materials.");

  const detail = buyMissingFabMaterials(state, quote);
  journal(state, "MATERIALS", `Auto-bought ${detail} for ${figure(quote.totalSil)} SIL.`);
  return result(state, `Purchased ${detail}. The materials are ready for fabrication.`);
}

function purchaseStarterPack(original: SandboxState, state: SandboxState, asset: Asset) {
  if (state.now >= state.startedAt + STARTER_WINDOW) return invalid(original, "The seven-day starter window has closed.");
  const price = STARTER_PRICES[asset];
  if (!payAsset(state, asset, price)) return invalid(original, `Insufficient sandbox ${asset}.`);
  state.treasury[asset] = units(state.treasury[asset] + price);
  state.materials.StandardCell += 4;
  state.materials.PhotoMask += 1;
  journal(state, "GENESIS PACK", `${price} ${asset} forwarded to the vault · 4 Standard Cells and 1 Photo Mask received.`);
  return result(state, "Starter pack minted. The vault received the full payment.");
}

function stageFabrication(original: SandboxState, state: SandboxState, action: FabInput, autoBuy: boolean) {
  const checkout = quoteFabCheckout(state, action, autoBuy);
  const { problem, asset, assetCost, licenseFee, rentalFee, materials, totalSil, fabrication: quote } = checkout;
  if (problem === "insufficient-asset") return invalid(original, `Insufficient sandbox ${asset} for license or MPW rental.`);
  if (problem) return invalid(original, FAB_CHECKOUT_ERRORS[problem]);

  if (!payAsset(state, asset, assetCost)) return invalid(original, FAB_CHECKOUT_ERRORS["insufficient-asset"]);
  if (!spendSil(state, totalSil, true)) return invalid(original, FAB_CHECKOUT_ERRORS["insufficient-sil"]);
  const chipId = nextId(state, "chip");
  if (autoBuy && materials.hasMissing) {
    const detail = buyMissingFabMaterials(state, materials);
    journal(state, "MATERIALS", `Auto-bought ${detail} for ${figure(materials.totalSil)} SIL for ${chipId}.`);
  }

  const { node, blueprint, gates, depth, area } = checkout.design;
  const point = state.points.find(({ id }) => id === blueprint?.pointId);
  const { mpwBoard } = quote;
  const rentShares = split(rentalFee, { fee: 200, landlord: 9_800 });
  state.treasury[asset] = units(state.treasury[asset] + licenseFee + rentShares.fee);
  const landlordAssets = mpwBoard && mpwBoard.id !== OWNED_MPW_BOARD_ID ? state.mpwRentalCredits[mpwBoard.id] : state.rivalAssets;
  landlordAssets[asset] = units(landlordAssets[asset] + rentShares.landlord);
  let shopProceeds = consumeMaterial(state, "StandardCell", quote.cells) + consumeMaterial(state, "PhotoMask", quote.masks);
  if (action.calibrate) shopProceeds += consumeMaterial(state, "EDACalib");
  routeToPools(state, { mining: shopProceeds });

  const yieldRoll = Number(demoDigest(`${chipId}:${node.id}:${gates}:yield`)) % 100;
  if (yieldRoll >= quote.yieldPct) {
    state.materials.Scrap++;
    routeToPools(state, split(quote.silCost, FLOW.failure));
    journal(state, "YIELD MISS", `${node.title} sample returned Scrap · 30% burn / 45% active TCT1 dividend pool / 25% Pareto.`);
    return result(state, `Yield missed (${yieldRoll + 1}/${quote.yieldPct}). Recovered one Scrap.`, "info");
  }

  const shares = split(quote.silCost, quote.lockedPct === 60 ? FLOW.mounted : FLOW.standalone);
  routeToPools(state, shares);
  const landlord = mpwBoard ? (mpwBoard.isOwned ? state.wallet : "rival") : null;
  const chip = makeChip(state.now, chipId, node.id, !quote.isOpen, gates, depth, area, shares.locked, state.wallet,
    Number(demoDigest(chipId)) % PUZZLES.length, `${blueprint ? blueprint.title : "Silicon core"} / ${node.title}`,
    landlord, quote.mpwRoyaltyBps, point?.id, mpwBoard?.id ?? null);
  chip.superseded = point?.superseded ?? false;
  state.chips.unshift(chip);
  state.milestones.fabricated = true;
  const boardLabel = mpwBoard ? ` · MPW #${String(mpwBoard.tokenId).padStart(4, "0")}` : "";
  journal(state, "FAB COMPLETE", `${node.title} · ${gates} gates${boardLabel} · ${quote.lockedPct}% backing (${figure(shares.locked)} SIL) · ${figure(shares.tct1Dividend)} SIL to the active TCT1 dividend pool.`);
  return result(state, `Fabricated ${chipId} with ${figure(shares.locked)} SIL backing.`);
}

function chargeMetalShield(original: SandboxState, state: SandboxState, chipId: string) {
  const chip = state.chips.find(({ id }) => id === chipId);
  if (!chip || chip.owner !== state.wallet || !chip.blackbox || chip.status !== "active") {
    return invalid(original, "Select an active blackbox chip you own.");
  }
  if (!state.materials.MetalShield) return invalid(original, "A Metal Shield is required to charge this chip.");

  const previousUntil = chip.shieldUntil;
  chip.shieldUntil = Math.min(Math.max(previousUntil, state.now) + SHIELD_CHARGE_SECONDS, state.now + SHIELD_MAX_SECONDS);
  routeToPools(state, { mining: consumeMaterial(state, "MetalShield") });
  journal(state, "METAL SHIELD", `${chip.title} used 1 Metal Shield · ${figure((chip.shieldUntil - state.now) / 3_600)} hours of protection remaining.`);
  return result(state, chip.shieldUntil > previousUntil ? "Metal Shield charged." : "Metal Shield used at the 144-hour protection cap.");
}

function meltChip(original: SandboxState, state: SandboxState, action: Extract<SandboxAction, { type: "MELT" }>) {
  const chip = state.chips.find(({ id }) => id === action.chipId);
  if (!chip || chip.owner !== state.wallet || chip.status !== "active") return invalid(original, "Select an active chip you own.");
  if (state.audits.some((audit) => audit.chipId === chip.id && audit.status === "committed" && audit.expiresAt > state.now)) {
    return invalid(original, "Resolve the pending audit before melting this chip.");
  }
  if (action.path === "anneal") {
    chip.status = "annealing";
    chip.unlockAt = state.now + ANNEAL_SECONDS;
    journal(state, "ANNEALING", `${chip.id} stopped mining · ${figure(chip.lockedSil)} SIL unlocks after 72 hours.`);
    return result(state, "Annealing started. Claim the backing after 72 hours.");
  }

  const backing = chip.lockedSil;
  chip.lockedSil = 0;
  chip.status = "melted";
  if (action.path === "reforge") {
    state.reforgeCredit = units(state.reforgeCredit + backing);
    journal(state, "RE-FORGE", `${chip.id} · ${figure(backing)} SIL returned as internal credit.`);
    return result(state, `Reclaimed ${figure(backing)} SIL as fabrication credit.`);
  }

  const { payout, burn } = split(backing, { payout: 8_500, burn: 1_500 });
  creditSil(state, state.wallet, payout);
  routeToPools(state, { burn });
  journal(state, "INSTANT MELT", `${chip.id} · ${figure(payout)} SIL withdrawn · ${figure(burn)} SIL burned.`);
  return result(state, `Withdrew ${figure(payout)} SIL after the 15% burn.`);
}

function redeemAnnealing(original: SandboxState, state: SandboxState, chipId: string) {
  const chip = state.chips.find(({ id }) => id === chipId);
  if (!chip || chip.owner !== state.wallet || chip.status !== "annealing") return invalid(original, "Select your annealing chip.");
  if (state.now < chip.unlockAt) return invalid(original, "The 72-hour annealing cooldown is still active.");
  const amount = chip.lockedSil;
  chip.lockedSil = 0;
  chip.status = "melted";
  creditSil(state, state.wallet, amount);
  journal(state, "BACKING CLAIM", `Returned ${figure(amount)} SIL from ${chip.id}.`);
  return result(state, `Withdrew ${figure(amount)} SIL with zero burn.`);
}

function proofOfCommitment(chipId: string, auditId: string, vector: string) {
  return demoDigest(`${chipId}/${auditId}/${vector}`);
}

function readVector(vector: number | string): string {
  return String(vector).trim().slice(0, 32);
}

function commitIris(original: SandboxState, state: SandboxState, action: Extract<SandboxAction, { type: "COMMIT_IRIS" }>) {
  const chip = state.chips.find(({ id }) => id === action.chipId);
  if (!chip || chip.owner === state.wallet || !chip.blackbox || chip.node <= state.redline || chip.status !== "active") return invalid(original, "IRIS audits require an active rival blackbox chip.");
  if (state.audits.some(({ chipId, status, expiresAt }) => chipId === chip.id && status === "committed" && expiresAt > state.now)) {
    return invalid(original, "Reveal the existing commitment for this chip first.");
  }
  const vector = readVector(action.vector);
  if (!vector) return invalid(original, "Enter the sample vector before committing.");
  const quote = quoteIrisAudit(state, chip, action.useTicket);
  if (action.useTicket) {
    if (!quote.ticketAvailable) return invalid(original, "An active eligible motherboard ticket is required. Used tickets refresh after 24 hours.");
    state.motherboard.freeIrisAt = state.now + DAY;
  } else {
    if (state.materials.IRISPack < quote.packs) return invalid(original, `${quote.packs} × IRIS Pack required for this audit.`);
    if (!spendSil(state, quote.feeSil)) return invalid(original, `This audit requires ${quote.feeSil} SIL from your wallet.`);
    routeToPools(state, { mining: consumeMaterial(state, "IRISPack", quote.packs) });
  }
  const id = nextId(state, "iris");
  const commitment = proofOfCommitment(chip.id, id, vector);
  state.audits.unshift({ id, chipId: chip.id, commitment, readyAt: state.now + 1, expiresAt: state.now + 3_600, useTicket: action.useTicket, bond: quote.feeSil, status: "committed" });
  const payment = action.useTicket ? "free Test1 ticket" : `${quote.packs} × IRIS Pack and ${quote.feeSil} SIL`;
  journal(state, "IRIS COMMIT", `${id} committed ${commitment} against the ${chip.title} sample · ${payment}.`);
  return result(state, "Commitment recorded. Reveal the same vector after one second.");
}

function revealIris(original: SandboxState, state: SandboxState, action: Extract<SandboxAction, { type: "REVEAL_IRIS" }>) {
  const audit = state.audits.find(({ id, status }) => id === action.auditId && status === "committed");
  const chip = state.chips.find(({ id }) => id === audit?.chipId);
  if (!audit || !chip) return invalid(original, "Select a pending IRIS commitment.");
  if (state.now < audit.readyAt) return invalid(original, "Wait one sandbox second before revealing.");
  const vector = readVector(action.vector);
  const expired = state.now >= audit.expiresAt;
  if (!expired && proofOfCommitment(chip.id, audit.id, vector) !== audit.commitment) return invalid(original, "Reveal a vector that matches the recorded commitment.");
  const eligibleReveal = !expired && chip.status === "active" && chip.blackbox && chip.node > state.redline;
  if (eligibleReveal) state.milestones.audited = true;
  if (!eligibleReveal || vector !== PUZZLES[chip.puzzleIndex].audit) {
    const shares = split(audit.bond, FLOW.auditMiss);
    audit.bond = 0;
    audit.status = "miss";
    creditSil(state, chip.owner, shares.defender);
    routeToPools(state, shares);
    journal(state, "IRIS MISS", `${chip.title} sample did not match · ${figure(shares.defender)} SIL to defender / ${figure(shares.burn)} SIL burned.`);
    return result(state, expired ? "The one-hour release window expired." : "IRIS audit missed the sample signature.", "info");
  }

  const backing = units(chip.lockedSil + chip.pendingRewards);
  const shares = split(backing, FLOW.slash);
  chip.status = "slashed";
  chip.lockedSil = 0;
  chip.pendingRewards = 0;
  chip.hijackUntil = 0;
  chip.hijackRecipient = null;
  audit.status = "hit";
  state.vesting.push({ id: audit.id, startsAt: state.now, total: shares.hunter, claimed: 0 });
  routeToPools(state, { tct1Dividend: shares.tct1Dividend, burn: units(shares.burn + audit.bond) });
  audit.bond = 0;
  journal(state, "IRIS VERIFIED", `${chip.title} isolated · ${figure(shares.hunter)} SIL starts 72-hour linear vesting · ${figure(shares.tct1Dividend)} SIL to the active TCT1 dividend pool.`);
  return result(state, `Sample isolated. ${figure(shares.hunter)} SIL vests linearly over 72 hours.`);
}

function claimVesting(state: SandboxState) {
  let claimed = 0;
  for (const vest of state.vesting) {
    const elapsed = Math.min(ANNEAL_SECONDS, Math.max(0, state.now - vest.startsAt));
    const unlocked = units(vest.total * elapsed / ANNEAL_SECONDS);
    claimed += unlocked - vest.claimed;
    vest.claimed = unlocked;
  }
  if (claimed <= 0) return result(state, "No audit credit has vested yet.", "info");
  creditSil(state, state.wallet, claimed);
  journal(state, "AUDIT CLAIM", `Claimed ${figure(claimed)} SIL in vested audit credit.`);
  return result(state, `Claimed ${figure(claimed)} SIL in vested audit credit.`);
}

function probeSample(original: SandboxState, state: SandboxState, action: Extract<SandboxAction, { type: "PROBE" }>) {
  const chip = state.chips.find(({ id }) => id === action.chipId);
  if (!chip || chip.owner === state.wallet || chip.status !== "active") return invalid(original, "Select a running rival sandbox chip.");
  if (chip.hijackUntil > state.now) return invalid(original, "This sample already has a live 24-hour allocation override.");
  if (!state.materials.HighVoltageProbe) return invalid(original, "Purchase or equip a High-Voltage Probe first.");
  const testVector = readVector(action.vector);
  if (!testVector) return invalid(original, "Enter the sample probe response.");
  const shares = split(consumeMaterial(state, "HighVoltageProbe"), FLOW.probe);
  routeToPools(state, shares);
  state.milestones.audited = true;

  if (testVector !== PUZZLES[chip.puzzleIndex].probe) {
    creditSil(state, chip.owner, shares.third);
    journal(state, "PROBE MISS", `${chip.title} sample response did not match. Defender received ${figure(shares.third)} SIL.`);
    return result(state, "Probe missed. The sample allocation was unchanged.", "info");
  }

  state.securityReserve = units(state.securityReserve + shares.third);
  chip.hijackRecipient = state.wallet;
  chip.hijackUntil = state.now + DAY;
  journal(state, "PROBE VERIFIED", `${chip.title} sample allocates 25% of future credits for 24 hours.`);
  return result(state, "25% of the sample's next 24 hours of mining credits are assigned to you.");
}

function patchChip(original: SandboxState, state: SandboxState, chipId: string) {
  const chip = state.chips.find(({ id }) => id === chipId);
  if (!chip || chip.owner !== state.wallet || chip.hijackUntil <= state.now) return invalid(original, "Select your chip with an active allocation override.");
  if (!spendSil(state, PATCH_PRICE)) return invalid(original, `Patching requires ${PATCH_PRICE} SIL.`);
  chip.hijackUntil = 0;
  chip.hijackRecipient = null;
  routeToPools(state, { burn: PATCH_PRICE });
  journal(state, "PATCH APPLIED", `${chip.title} allocation restored immediately.`);
  return result(state, "Allocation restored. The patch fee was burned.");
}

function submitProof(original: SandboxState, state: SandboxState, action: Extract<SandboxAction, { type: "SUBMIT_PROOF" }>) {
  const { track, gates, depth, area } = action;
  const specification = TRACKS.find(({ id }) => id === track);
  const metrics = [gates, depth, area];
  if (!specification || !metrics.every((value, index) => Number.isSafeInteger(value) && value > 0 && value < specification.reference[index])) {
    return invalid(original, "All three sample metrics must fall inside the track reference box.");
  }
  const fingerprint = structureFingerprint(track, gates, depth, area);
  const hash = action.hash?.trim().slice(0, 96) || fingerprint;
  const allPoints = state.points.filter(({ track: id }) => id === track);
  if (allPoints.some((point) => point.hash === hash || structureFingerprint(track, point.gates, point.depth, point.area) === fingerprint)) {
    return invalid(original, "This sample fingerprint or metric tuple was already recorded.");
  }
  const frontier = allPoints.filter(({ superseded }) => !superseded);
  const candidate = { gates, depth, area };
  const superseded = frontier.filter((point) => dominates(candidate, point));
  if (superseded.length === 0 || frontier.some((point) => dominates(point, candidate))) {
    return invalid(original, "The candidate must improve at least one frontier point without increasing any of its metrics.");
  }
  const delta = hypervolume([...frontier, candidate], specification.reference) - hypervolume(frontier, specification.reference);
  if (delta <= 0) return invalid(original, "The candidate must add positive three-dimensional hypervolume.");
  for (const point of superseded) point.superseded = true;
  const supersededIds = new Set(superseded.map(({ id }) => id));
  for (const chip of state.chips) {
    if (chip.pointId && supersededIds.has(chip.pointId)) chip.superseded = true;
  }
  const outcome: Point = {
    ...candidate, id: nextId(state, "proof"), track, owner: state.wallet, hash, delta,
    title: action.title?.trim().slice(0, 80) || `${specification.title} submission`, superseded: false,
  };
  state.points.push(outcome);
  state.milestones.pqcSubmitted = true;
  const weight = state.crisis && (track === "pqc" || track === "signer") ? 2 : 1;
  const reward = Math.min(state.aiPool, units(Math.max(1, Math.min(36, delta / 1_000)) * weight));
  state.aiPool = units(state.aiPool - reward);
  creditSil(state, state.wallet, reward);
  journal(state, "PARETO VERIFIED", `${outcome.title} · ${gates} gates / ${depth} depth / ${area} area · ΔHV +${figure(delta)} · ${figure(reward)} SIL (${weight}×).`);
  return result(state, `Frontier hypervolume increased by ${figure(delta)}. ${figure(reward)} SIL credited.`);
}

const REPLAY_VECTORS: Record<TrackId, [number, number, number]> = {
  pqc: [112, 21, 128], signer: [88, 18, 107], pod: [96, 19, 119], evm: [129, 21, 137],
};

function replayProof(original: SandboxState, state: SandboxState, track: TrackId) {
  const specification = TRACKS.find(({ id }) => id === track);
  if (!specification) return invalid(original, "Select a known verification track.");
  const [gates, depth, area] = REPLAY_VECTORS[track];
  return submitProof(original, state, { type: "SUBMIT_PROOF", track, gates, depth, area, title: `${specification.title} fixture replay` });
}

function buyBlueprint(original: SandboxState, state: SandboxState, blueprintId: string) {
  const entry = state.blueprints.find(({ id }) => id === blueprintId);
  if (!entry || entry.owned || !entry.price) return invalid(original, "Select an unlicensed blueprint.");
  if (!spendSil(state, entry.price)) return invalid(original, "Insufficient SIL for a blueprint license.");
  const shares = split(entry.price, FLOW.blueprint);
  creditSil(state, entry.author, shares.author);
  routeToPools(state, shares);
  entry.owned = true;
  journal(state, "IP LICENSE", `${entry.title} · ${figure(shares.author)} SIL royalty / ${figure(shares.burn)} SIL burn / ${figure(shares.mining)} SIL pool.`);
  return result(state, "Blueprint licensed. Select it when fabricating an open-silicon chip.");
}

function listBlueprint(original: SandboxState, state: SandboxState, pointId: string, price: number) {
  const point = state.points.find(({ id, owner, superseded }) => id === pointId && owner === state.wallet && !superseded);
  if (!point || !Number.isFinite(price) || price < 1 || price > 1_000_000) return invalid(original, "Select a verified frontier design and set a price of at least 1 SIL.");
  if (state.blueprints.some((entry) => entry.pointId === pointId)) return invalid(original, "This design already has an IP listing.");
  const { title, track, gates, depth, area } = point;
  state.blueprints.unshift({ id: nextId(state, "blueprint"), pointId, title, track, gates, depth, area, price: units(price), owned: true, author: state.wallet });
  journal(state, "IP LISTED", `${point.title} entered the catalog at ${figure(price)} SIL.`);
  return result(state, "Blueprint published in the sandbox IP catalog.");
}

function distributeVault(original: SandboxState, state: SandboxState) {
  const assets = ["OKB", "BEM"] as const;
  if (!assets.some((asset) => state.treasury[asset] > 0)) return result(state, "The vault has no undistributed receipts.", "info");
  const settled = [];
  for (const asset of assets) {
    const received = state.treasury[asset];
    if (!received) continue;
    const { buyback, liquidity, dividends } = split(received, FLOW.external);
    const { swap, paired } = split(liquidity, { swap: 5_000, paired: 5_000 });
    const buybackSil = units(buyback * DEX_QUOTE[asset]);
    const pairSil = units(swap * DEX_QUOTE[asset]);
    const cost = units(buybackSil + pairSil);
    if (cost > state.dexSil) return invalid(original, "Sandbox swap liquidity is too low to settle both assets.");
    state.dexSil = units(state.dexSil - cost);
    state.dexAssets[asset] = units(state.dexAssets[asset] + buyback + swap);
    state.vaultBurned = units(state.vaultBurned + buybackSil);
    routeToPools(state, { burn: buybackSil });
    state.liquidity[asset] = units(state.liquidity[asset] + paired);
    state.liquiditySIL = units(state.liquiditySIL + pairSil);
    const claimable = units(state.unassignedDividends[asset] + dividends);
    if (!isBoardActive(state)) {
      state.unassignedDividends[asset] = claimable;
    } else {
      state.unassignedDividends[asset] = 0;
      if (state.motherboard.owner === state.wallet) state.dividends[asset] = units(state.dividends[asset] + claimable);
      else state.rivalAssets[asset] = units(state.rivalAssets[asset] + claimable);
    }
    state.treasury[asset] = 0;
    settled.push(`${figure(received)} ${asset}`);
  }
  journal(state, "VAULT SETTLED", `${settled.join(" + ")} · 50% buyback / 30% POL / 20% live board dividend.`);
  return result(state, "Vault receipts settled against the sandbox pools.");
}

function claimDividends(original: SandboxState, state: SandboxState) {
  if (!isBoardActive(state) || state.motherboard.owner !== state.wallet) return invalid(original, "An active registered motherboard is required to claim dividends.");
  const { OKB, BEM } = state.dividends;
  if (!OKB && !BEM) return result(state, "No settled external dividends to claim.", "info");
  state.okb = units(state.okb + OKB);
  state.bem = units(state.bem + BEM);
  state.dividends = { ...EMPTY_ASSETS };
  state.milestones.dividendClaimed = true;
  journal(state, "DIVIDEND CLAIM", `${figure(OKB)} OKB + ${figure(BEM)} BEM claimed by the live motherboard owner.`);
  return result(state, "Vault dividends credited to the sandbox wallet.");
}

function routeBounty(original: SandboxState, state: SandboxState, pointId: string) {
  const point = state.points.find(({ id, owner }) => id === pointId && owner === state.wallet);
  if (!point) return invalid(original, "Replay a solver fixture or submit a verified frontier improvement first.");
  if (state.bountyReceipts.some((receipt) => receipt.pointId === pointId)) return invalid(original, "This sample bounty was already routed.");
  const amount = 2;
  if (state.externalBEM < amount) return invalid(original, "The simulated external bounty reserve is empty.");
  const reference = `utxo:demo:${demoDigest(`${point.id}/${point.hash}`)}`;
  state.externalBEM -= amount;
  state.bountyReceipts.unshift({ pointId, amount, reference });
  state.treasury.BEM = units(state.treasury.BEM + amount);
  journal(state, "SWARM RECEIPT", `${reference} · ${amount} demo BEM routed to the vault.`);
  return result(state, `Sandbox receipt ${reference} settled.`);
}

export function sandboxReducer(previous: SandboxState, action: InternalAction): SandboxState {
  if (action.type === "RESTORE") return action.state;
  if (action.type === "RESET") return createSandboxState(previous.wallTime);
  if (action.type === "TICK" && action.time <= previous.wallTime) return previous;
  const state = structuredClone(previous);
  const board = state.motherboard;

  switch (action.type) {
    case "TICK": {
      const elapsed = Math.min(366 * DAY, action.time - state.wallTime);
      settleTime(state, state.now + elapsed);
      state.wallTime = action.time;
      return state;
    }
    case "ADVANCE":
      if (!Number.isSafeInteger(action.seconds) || action.seconds < 1 || action.seconds > 366 * DAY) return invalid(previous, "Advance by 1 second to 366 days.");
      settleTime(state, state.now + action.seconds);
      return result(state, `Sandbox clock advanced by ${figure(action.seconds)} seconds.`, "info");
    case "DISMISS_NOTICE":
      state.notice = null;
      return state;
    case "MARK_TEST1_VERIFIED":
      state.milestones.test1Verified = true;
      return state;
    case "FAUCET":
      creditSil(state, state.wallet, 1_000);
      state.faucets++;
      journal(state, "FAUCET", "1,000 demonstration SIL credited to the sandbox wallet.");
      return result(state, "1,000 demo SIL added to your wallet.");
    case "SOFT_STAKE": {
      if (board.owner !== state.wallet) return invalid(previous, "Only the current simulated NFT owner can register this motherboard.");
      const activate = action.active ?? (board.holder !== state.wallet);
      if (!activate) {
        board.holder = null;
        board.rentalOpen = false;
        return result(state, "Motherboard deactivated. The simulated NFT remains in your wallet.");
      }
      if (board.holder === state.wallet && state.milestones.test1Activated) {
        return result(state, "Motherboard already active in the sandbox.", "info");
      }
      board.holder = state.wallet;
      state.milestones.test1Activated = true;
      journal(state, "TCT1 ACTIVE", `Motherboard #${board.tokenId} registered using a simulated ownerOf check.`);
      return result(state, "Motherboard active. No NFT transfer or lockup occurred.");
    }
    case "TRANSFER_TCT1": {
      const owner = board.owner === state.wallet ? "rival" : state.wallet;
      board.owner = owner;
      board.holder = null;
      board.rentalOpen = false;
      routeToPools(state, { mining: units(state.boardPending + state.mpwPending), tct1Dividend: state.tct1DividendPending });
      state.boardPending = 0;
      state.mpwPending = 0;
      state.tct1DividendPending = 0;
      for (const asset of ["OKB", "BEM"] as const) {
        state.unassignedDividends[asset] = units(state.unassignedDividends[asset] + state.dividends[asset]);
        state.dividends[asset] = 0;
      }
      journal(state, "TCT1 TRANSFER", `Simulated owner changed to ${owner}; the old registration was cleared and unclaimed rewards returned to their pools.`);
      return result(state, `Sample ownership changed to ${owner}. Fresh registration is required.`);
    }
    case "REGISTER_RIVAL":
      if (board.owner !== "rival" || board.holder === "rival") return invalid(previous, "Transfer the sample to the rival before activating their listing.");
      board.holder = "rival";
      board.rentalOpen = true;
      journal(state, "MPW LISTED", "The demo landlord registered their newly acquired motherboard and opened rental slots.");
      return result(state, "Simulated landlord listing is active. A tenant can now mount a chip.");
    case "BUY_MATERIAL":
      return buyMaterial(previous, state, action);
    case "AUTO_BUY_FAB_MATERIALS":
      return buyFabMaterials(previous, state, action);
    case "STAKE_BEM":
      if (action.active === state.bemStaked) return previous;
      if (action.active && !payAsset(state, "BEM", 10)) return invalid(previous, "Staking requires 10 demo BEM.");
      if (!action.active) state.bem = units(state.bem + 10);
      state.bemStaked = action.active;
      journal(state, "BEM STAKING", action.active ? "Locked 10 sandbox BEM for the demo discount." : "Returned 10 sandbox BEM to the wallet.");
      return result(state, action.active ? "20% IRIS and Probe discount enabled." : "Sandbox BEM unlocked.");
    case "STARTER_PACK":
      return purchaseStarterPack(previous, state, action.asset);
    case "CRAFT":
      if (state.materials.Scrap < 3) return invalid(previous, "Crafting requires three Scrap.");
      state.materialReserve.EDACalib = units(state.materialReserve.EDACalib + consumeMaterial(state, "Scrap", 3));
      state.materials.EDACalib++;
      journal(state, "CRAFT", "3 Scrap recycled into 1 EDA Calibration.");
      return result(state, "1 EDA Calibration crafted from 3 Scrap.");
    case "FAB":
    case "CHECKOUT_FAB":
      return stageFabrication(previous, state, action, action.type === "CHECKOUT_FAB");
    case "CHARGE_METAL_SHIELD":
      return chargeMetalShield(previous, state, action.chipId);
    case "MELT":
      return meltChip(previous, state, action);
    case "CLAIM_MELT":
      return redeemAnnealing(previous, state, action.chipId);
    case "CLAIM_MINING":
      return claimMining(state);
    case "COMMIT_IRIS":
      return commitIris(previous, state, action);
    case "REVEAL_IRIS":
      return revealIris(previous, state, action);
    case "CLAIM_VESTING":
      return claimVesting(state);
    case "PROBE":
      return probeSample(previous, state, action);
    case "PATCH":
      return patchChip(previous, state, action.chipId);
    case "DEMO_PATCH_DRILL": {
      const chip = state.chips.find(({ id, status, owner }) => id === action.chipId && status === "active" && owner === state.wallet);
      if (!chip || chip.hijackUntil > state.now) return invalid(previous, "Select an active chip without a pending defender drill.");
      chip.hijackUntil = state.now + DAY;
      chip.hijackRecipient = "rival";
      journal(state, "DEFENDER DRILL", `Loaded a sample allocation override for ${chip.title}.`);
      return result(state, "Defender drill loaded. Patch the chip or wait for the sample override to expire.");
    }
    case "CRISIS":
      state.crisis = action.active;
      journal(state, "TRACK WEIGHT", action.active ? "2× emergency weight enabled for PQC and signer tracks." : "Standard verification weights restored.");
      return result(state, action.active ? "Quantum crisis simulation active." : "Standard track weights resumed.");
    case "SUBMIT_PROOF":
      return submitProof(previous, state, action);
    case "REPLAY_PROOF":
      return replayProof(previous, state, action.track);
    case "ROUTE_BOUNTY":
      return routeBounty(previous, state, action.pointId);
    case "SET_MPW":
      if (board.owner !== state.wallet || !isBoardActive(state)) return invalid(previous, "Register the live motherboard owner before changing its slots.");
      if (!Number.isInteger(action.feeBps) || action.feeBps < 1_000 || action.feeBps > 1_500) return invalid(previous, "Set the rental royalty between 10% and 15%.");
      board.rentalOpen = action.open;
      board.feeBps = action.feeBps;
      journal(state, "MPW CONFIG", `Rental slots ${action.open ? "opened" : "closed"} at ${action.feeBps / 100}% mining royalty.`);
      return result(state, "Motherboard rental settings saved.");
    case "BUY_BLUEPRINT":
      return buyBlueprint(previous, state, action.blueprintId);
    case "LIST_BLUEPRINT":
      return listBlueprint(previous, state, action.pointId, action.price);
    case "VOTE_REDLINE":
      if (!isBoardActive(state) || board.owner !== state.wallet) return invalid(previous, "Activate your motherboard to vote in the one-board sandbox council.");
      if (!NODES[action.node] || action.node !== state.redline + 1) return invalid(previous, "Vote for the next adjacent node on the manufacturing ladder.");
      state.redline = action.node;
      state.votes.push({ node: action.node, tokenId: board.tokenId, time: state.now });
      journal(state, "REDLINE VOTE", `The one-board sandbox council migrated the Open-Silicon redline to ${NODES[action.node].title}.`);
      return result(state, `Open-Silicon redline migrated to ${NODES[action.node].title}.`);
    case "DISTRIBUTE_VAULT":
      return distributeVault(previous, state);
    case "CLAIM_DIVIDENDS":
      return claimDividends(previous, state);
  }
}

export function makeDewebManifest(state: SandboxState) {
  return {
    schema: "siliconzero/deweb-motherboard-demo/v1",
    protocol: "SiliconZero",
    environment: "sandbox",
    source: {
      chainId: 196,
      collection: "0x0e91460d6823c711643e650a9a4c0cc21de41614",
      tokenId: String(state.motherboard.tokenId),
      ownershipMethod: "ownerOf(uint256)",
    },
    simulation: {
      registered: isBoardActive(state),
      owner: state.motherboard.owner,
      tier: TIERS[state.motherboard.tier].title,
      rentalOpen: state.motherboard.rentalOpen,
      rentBps: state.motherboard.feeBps,
      slots: TIERS[state.motherboard.tier].slots,
      openRedlineNm: NODES[state.redline].nm,
    },
  };
}

export function parseSandboxSnapshot(raw: string): SandboxState | null {
  const cached = JSON.parse(raw) as SandboxState | null;
  if (!cached || !Array.isArray(cached.chips) || !Array.isArray(cached.points) || !Array.isArray(cached.bountyReceipts) ||
    !Number.isSafeInteger(cached.now) || !Number.isSafeInteger(cached.wallTime) ||
    !Number.isSafeInteger(cached.startedAt) || cached.startedAt > cached.now ||
    !Number.isFinite(cached.balance) || !cached.motherboard || !cached.materialReserve) return null;

  // Version 2 kept these fees in its general ledger. Preserve historical balances and segregate new activity.
  const { tct1DividendPool = 0, tct1DividendPending = 0 } = cached;
  if (!Number.isFinite(tct1DividendPool) || tct1DividendPool < 0 ||
    !Number.isFinite(tct1DividendPending) || tct1DividendPending < 0) return null;

  const mpwRentalCredits = emptyMpwRentalCredits();
  for (const { id } of EXTERNAL_MPW_BOARDS) {
    const credits = cached.mpwRentalCredits?.[id];
    if (!credits) continue;
    if (![credits.SIL, credits.OKB, credits.BEM].every((amount) => Number.isFinite(amount) && amount >= 0)) return null;
    mpwRentalCredits[id] = credits;
  }
  const chips = cached.chips.map((chip) => ({
    ...chip,
    mpwBoardId: chip.mpwBoardId ?? (chip.mpw ? OWNED_MPW_BOARD_ID : null),
    // Older snapshots stored the node and vote history but no fabrication-time flag.
    blackbox: chip.blackbox ?? (chip.id === "bb-07" || chip.id === "bb-02" || chip.node > cached.redline ||
      (cached.votes ?? []).some(({ node, time }) => node === chip.node && time > chip.createdAt)),
    shieldUntil: Number.isSafeInteger(chip.shieldUntil) && chip.shieldUntil > 0 ? chip.shieldUntil : 0,
  }));
  // The earlier personal sample used #0421. Keep its mounts and credit under the personal fixture.
  const movePersonalId = cached.motherboard.tokenId === PREVIOUS_PERSONAL_TEST1_ID;
  const motherboard = movePersonalId ? { ...cached.motherboard, tokenId: PERSONAL_TEST1_ID } : cached.motherboard;
  const votes = movePersonalId ? cached.votes.map((vote) => ({
    ...vote, tokenId: vote.tokenId === PREVIOUS_PERSONAL_TEST1_ID ? PERSONAL_TEST1_ID : vote.tokenId,
  })) : cached.votes;
  const milestones = { ...INITIAL_MILESTONES };
  for (const key of Object.keys(milestones) as (keyof SandboxMilestones)[]) {
    milestones[key] = cached.milestones?.[key] === true;
  }
  return {
    ...cached, motherboard, votes, chips, mpwRentalCredits, tct1DividendPool, tct1DividendPending, milestones,
    rentalCount: occupiedMpwSlots({ chips }, OWNED_MPW_BOARD_ID),
  };
}

function restoreSandbox(now: number): SandboxState {
  try {
    for (const key of [STORAGE_KEY, ...LEGACY_STORAGE_KEYS]) {
      const raw = window.localStorage.getItem(key);
      if (!raw) continue;
      let cached: SandboxState | null;
      try {
        cached = parseSandboxSnapshot(raw);
      } catch {
        continue;
      }
      if (cached) return sandboxReducer(cached, { type: "TICK", time: now });
    }
  } catch {
    // Private browsing and malformed state both start a clean standalone session.
  }
  return createSandboxState(now);
}

export function useSandboxStore() {
  const [state, dispatchInternal] = useReducer(sandboxReducer, undefined, () => createSandboxState());
  const [ready, setReady] = useState(false);
  const dispatch = useCallback((action: SandboxAction) => dispatchInternal(action), []);

  useEffect(() => {
    const time = () => Math.floor(Date.now() / 1_000);
    dispatchInternal({ type: "RESTORE", state: restoreSandbox(time()) });
    setReady(true);
    const timer = window.setInterval(() => dispatchInternal({ type: "TICK", time: time() }), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!ready) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // The in-memory session still works if the browser blocks persistence.
    }
  }, [state, ready]);

  return { state, dispatch, ready };
}
