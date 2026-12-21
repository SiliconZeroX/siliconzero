import {
  createWalletClient, custom, getAddress, isAddressEqual, isAddress, parseAbi, parseEventLogs, zeroAddress, zeroHash,
  type Address, type Hex, type TransactionReceipt,
} from "viem";
import { TCT1_ADDRESS, xLayer, xLayerClient as client } from "@/config/chains";
import { fabOccupancyAbi, miningConnectionsAbi, test1RegistryAbi } from "./abis";
import { productionSlots } from "./test1Rules";
import { readVerifiedBoardRules } from "./liveBoardRules";
import { readLiveSnapshot, requireLiveDeployment } from "./prelaunchClient";
import { type WalletConnection, walletAccount, walletChainId } from "./prelaunchWallet";

import { chipExitTerms, creditSplit, exitMethods, type ExitKind } from "./exitTerms";

const fabSetting = process.env.NEXT_PUBLIC_FAB_ENGINE_ADDRESS?.trim();
const materialsSetting = process.env.NEXT_PUBLIC_MATERIALS_ADDRESS?.trim();
const silSetting = process.env.NEXT_PUBLIC_SIL_ADDRESS?.trim();
const bemSetting = process.env.NEXT_PUBLIC_BEM_ADDRESS?.trim();
const paretoSetting = process.env.NEXT_PUBLIC_PARETO_ADDRESS?.trim();

export const liveFabricationConfigured = Boolean(fabSetting && materialsSetting);
export const fabricationNodes = [180, 130, 55, 25, 7, 2] as const;

const appLinksAbi = parseAbi([
  "function sil() view returns (address)",
  "function genesis() view returns (address)",
  "function engine() view returns (address)",
  "function materials() view returns (address)",
  "function boards() view returns (address)",
  "function mining() view returns (address)",
  "function externalVault() view returns (address)",
  "function dividends() view returns (address)",
  "function bem() view returns (address)",
  "function pareto() view returns (address)",
  "function fab() view returns (address)",
]);

const tokenAbi = parseAbi([
  "function balanceOf(address owner) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function decimals() view returns (uint8)",
  "function approve(address spender, uint256 value) returns (bool)",
]);

const materialsAbi = parseAbi([
  "function balanceOfBatch(address[] accounts, uint256[] ids) view returns (uint256[])",
  "function balanceOf(address account, uint256 id) view returns (uint256)",
  "function quote(uint256 id, address account) view returns (uint256)",
  "function buy(uint256 id, uint256 maxPrice, bool useReforgeCredit)",
]);

const fabricationAbi = parseAbi([
  "function fabricationCost(uint32 gates, uint8 node) view returns (uint256)",
  "function photoMaskCost(uint8 node) view returns (uint256)",
  "function openRedlineNode() view returns (uint8)",
  "function quoteExternalFee(uint8 node, bool blackbox, bool rented, bool payBem) view returns (uint256)",
  "function requestFabrication((uint32 gates, uint8 node, bool calibrated, bool mounted, bool payBem, uint256 motherboard, uint256 credit, bytes32 blueprint) order, uint256 maxSil) payable returns (uint256 chipId)",
  "function getChip(uint256 chipId) view returns ((address owner, address landlord, address probeRecipient, uint64 startedAt, uint64 withdrawAt, uint64 auditLockUntil, uint64 probeStart, uint64 probeUntil, uint32 gates, uint32 motherboardVersion, uint16 rentBps, uint16 yieldBps, uint8 node, uint8 status, bool calibrated, bool mounted, bool blackbox, bool payBem, uint256 motherboard, uint256 externalFee, uint256 paidSil, uint256 creditUsed, uint256 lockedSil, bytes32 blueprint, bytes32 trojanSeed, uint64 shieldUntil))",
  "function reforgeCredit(address) view returns (uint256)",
  "function nativeFeeRefunds(address) view returns (uint256)",
  "function claimNativeFeeRefund(address recipient)",
  "function meltForReforge(uint256 chipId)",
  "function requestWithdrawMelt(uint256 chipId)",
  "function claimWithdrawMelt(uint256 chipId)",
  "function instantWithdrawMelt(uint256 chipId)",
  "event Melted(uint256 indexed chipId, uint8 exitType, uint256 returnedSil)",
  "function resolveFabrication(uint256 chipId) returns (bool)",
  "function cancelUnfulfilled(uint256 chipId)",
  "function chargeMetalShield(uint256 chipId)",
  "event FabricationRequested(uint256 indexed chipId, address indexed owner, uint8 node, uint256 cost)",
  "event FabricationResolved(uint256 indexed chipId, bool success, uint256 lockedSil)",
  "event MetalShieldCharged(uint256 indexed chipId, uint64 shieldUntil)",
]);

const blueprintAbi = parseAbi([
  "function usableBlueprint(bytes32 fingerprint, address consumer, uint32 gates) view returns (bool)",
  "function superseded(bytes32 fingerprint) view returns (bool)",
]);

const materialsIds = [1n, 2n, 3n] as const;
type MaterialId = (typeof materialsIds)[number];

export type FabricationDraft = { useCredit?: boolean; gates: number; node: number; calibrated: boolean; boardId?: bigint; payBem: boolean; blueprint?: Hex };
type WalletQuote = {
  creditBalance: bigint;
  silBalance: bigint;
  bemBalance: bigint;
  okbBalance: bigint;
  fabSilAllowance: bigint;
  fabBemAllowance: bigint;
  materialsAllowance: bigint;
};
type BoardQuote = { id: bigint; holder: Address; slots: number; used: bigint; open: boolean; yieldBps: number; feeBps: number };
export type LiveFabricationQuote = {
  blockNumber: bigint;
  genesisLive: boolean;
  fab: Address;
  materials: Address;
  sil: Address;
  bem: Address;
  bemDecimals: number;
  blackbox: boolean;
  payBem: boolean;
  totalSil: bigint;
  credit: bigint;
  due: bigint;
  externalFee: bigint;
  board?: BoardQuote;
  boardEligible: boolean;
  blueprint?: { fingerprint: Hex; usable: boolean; superseded: boolean };
  wallet?: WalletQuote;
  materialsRows: { id: MaterialId; required: bigint; owned: bigint | null; price: bigint }[];
};

export type LiveFabricationAction =
  | { kind: "approveFabSil" | "approveFabBem" | "request" }
  | { kind: "approveMaterial" | "buyMaterial"; id: MaterialId };

export type LiveChipAction = { kind: "resolve" | "cancel" | "shield" | ExitKind; chipId: bigint };
export type LiveFabricationChip = {
  id: bigint; engine: Address; blockNumber: bigint; status: number; owner: Address; own: boolean; node: number; gates: number;
  lockedSil: bigint; withdrawAt: bigint; auditLockUntil: bigint; exits: ReturnType<typeof chipExitTerms>;
  blackbox: boolean; cancelAt: bigint; shieldUntil: bigint; shieldStock?: bigint; canResolve: boolean; canCancel: boolean; canShield: boolean;
};

export type LiveFabricationErrorCode = "configuration" | "invalid" | "genesis" | "wallet" | "quoteChanged" | "terms";
export class LiveFabricationError extends Error {
  constructor(public readonly code: LiveFabricationErrorCode) { super(code); }
}

function optionalAddress(value: string | undefined): Address | undefined {
  return value && isAddress(value, { strict: false }) && !isAddressEqual(value, zeroAddress) ? getAddress(value) : undefined;
}

async function readFabricationContext() {
  const fab = optionalAddress(fabSetting);
  const materials = optionalAddress(materialsSetting);
  const { registry, genesis } = requireLiveDeployment();
  if (!fab || !materials || !genesis || isAddressEqual(fab, materials)) throw new LiveFabricationError("configuration");

  const snapshot = await readLiveSnapshot();
  const { blockNumber, miningPool, dividendPool, externalDividendPool } = snapshot;
  if (!miningPool || !dividendPool || !externalDividendPool
    || [miningPool, dividendPool, externalDividendPool].some((address) => isAddressEqual(address, zeroAddress))) {
    throw new LiveFabricationError("configuration");
  }
  const links = (address: Address) => ({ address, abi: appLinksAbi, blockNumber }) as const;
  const [source, fabCode, materialsCode, fabBoards, fabMining, fabMaterials, fabSil, fabBem, fabDividends,
    fabVault, engine, materialsGenesis, materialsSil, materialsBem, materialsMining, materialsVault, genesisSil, fabPareto, genesisPareto] = await Promise.all([
    client.readContract({ address: miningPool, abi: miningConnectionsAbi, blockNumber, functionName: "source" }),
    client.getCode({ address: fab, blockNumber }),
    client.getCode({ address: materials, blockNumber }),
    client.readContract({ ...links(fab), functionName: "boards" }),
    client.readContract({ ...links(fab), functionName: "mining" }),
    client.readContract({ ...links(fab), functionName: "materials" }),
    client.readContract({ ...links(fab), functionName: "sil" }),
    client.readContract({ ...links(fab), functionName: "bem" }),
    client.readContract({ ...links(fab), functionName: "dividends" }),
    client.readContract({ ...links(fab), functionName: "externalVault" }),
    client.readContract({ ...links(materials), functionName: "engine" }),
    client.readContract({ ...links(materials), functionName: "genesis" }),
    client.readContract({ ...links(materials), functionName: "sil" }),
    client.readContract({ ...links(materials), functionName: "bem" }),
    client.readContract({ ...links(materials), functionName: "mining" }),
    client.readContract({ ...links(materials), functionName: "externalVault" }),
    client.readContract({ ...links(genesis), functionName: "sil" }),
    client.readContract({ ...links(fab), functionName: "pareto" }),
    client.readContract({ ...links(genesis), functionName: "pareto" }),
  ]);
  const matchingLinks = [
    [source, fab], [fabBoards, registry], [fabMining, miningPool], [fabMaterials, materials], [engine, fab],
    [materialsGenesis, genesis], [materialsSil, fabSil], [genesisSil, fabSil], [materialsBem, fabBem],
    [materialsMining, miningPool], [fabDividends, dividendPool], [fabVault, externalDividendPool], [materialsVault, externalDividendPool],
    [genesisPareto, fabPareto],
  ] as const;
  if (!fabCode || fabCode === "0x" || !materialsCode || materialsCode === "0x"
    || matchingLinks.some(([value, expected]) => !isAddressEqual(value, expected))
    || isAddressEqual(fabSil, fabBem) || isAddressEqual(fabSil, zeroAddress) || isAddressEqual(fabBem, zeroAddress)
    || (silSetting && optionalAddress(silSetting) !== getAddress(fabSil))
    || (bemSetting && optionalAddress(bemSetting) !== getAddress(fabBem))
    || (paretoSetting && optionalAddress(paretoSetting) !== getAddress(fabPareto))) throw new LiveFabricationError("configuration");

  const [silGenesis, silDecimals, bemDecimals, paretoFab] = await Promise.all([
    client.readContract({ ...links(fabSil), functionName: "genesis" }),
    client.readContract({ address: fabSil, abi: tokenAbi, blockNumber, functionName: "decimals" }),
    client.readContract({ address: fabBem, abi: tokenAbi, blockNumber, functionName: "decimals" }),
    client.readContract({ ...links(fabPareto), functionName: "fab" }),
  ]);
  if (!isAddressEqual(silGenesis, genesis) || !isAddressEqual(paretoFab, fab) || silDecimals !== 18 || bemDecimals !== 8) {
    throw new LiveFabricationError("configuration");
  }
  return { blockNumber, registry, fab, materials, sil: fabSil, bem: fabBem, bemDecimals, pareto: fabPareto,
    consumers: [genesis, fab, miningPool, dividendPool, externalDividendPool], genesisLive: snapshot.genesisState === "live" };
}

export function parseFabricationBlueprint(value: string): Hex | undefined {
  const input = value.trim().toLowerCase();
  if (!input) return undefined;
  if (!/^0x[0-9a-f]{64}$/.test(input) || input === zeroHash) throw new LiveFabricationError("invalid");
  return input as Hex;
}

export async function readLiveFabricationQuote(draft: FabricationDraft, account?: Address): Promise<LiveFabricationQuote> {
  if (!Number.isSafeInteger(draft.gates) || draft.gates < 1 || draft.gates > 10_000
    || !Number.isSafeInteger(draft.node) || draft.node < 0 || draft.node >= fabricationNodes.length
    || (draft.boardId !== undefined && (draft.boardId < 1n || draft.boardId > 10_000n))
    || (draft.blueprint !== undefined && parseFabricationBlueprint(draft.blueprint) !== draft.blueprint)) throw new LiveFabricationError("invalid");

  const { consumers, ...context } = await readFabricationContext();
  const { blockNumber, registry, fab, materials, sil, bem } = context;
  const fabContract = { address: fab, abi: fabricationAbi, blockNumber } as const;
  const materialsContract = { address: materials, abi: materialsAbi, blockNumber } as const;
  const boardId = draft.boardId;
  const boardRead = boardId === undefined ? undefined : Promise.all([
    client.readContract({ address: registry, abi: test1RegistryAbi, blockNumber, functionName: "mpwInfo", args: [boardId] }),
    client.readContract({ address: fab, abi: fabOccupancyAbi, blockNumber, functionName: "mpwInfo", args: [boardId] }),
    client.readContract({ address: fab, abi: fabOccupancyAbi, blockNumber, functionName: "usedSlots", args: [boardId] }),
  ]).then(([terms, engineTerms, used]) => {
    const [holder, , yieldBps, feeBps, open] = terms;
    const { slots, usedSlots } = productionSlots(TCT1_ADDRESS, boardId, terms, engineTerms, used);
    if (usedSlots === null) throw new LiveFabricationError("configuration");
    return { id: boardId, holder, slots, used: usedSlots, open, yieldBps, feeBps };
  });

  const [totalSil, masks, redline, board, materialPrices, inventory] = await Promise.all([
    client.readContract({ ...fabContract, functionName: "fabricationCost", args: [draft.gates, draft.node] }),
    client.readContract({ ...fabContract, functionName: "photoMaskCost", args: [draft.node] }),
    client.readContract({ ...fabContract, functionName: "openRedlineNode" }),
    boardRead,
    Promise.all(materialsIds.map((id) => client.readContract({ ...materialsContract, functionName: "quote", args: [id, account ?? zeroAddress] }))),
    account ? client.readContract({ ...materialsContract, functionName: "balanceOfBatch", args: [materialsIds.map(() => account), materialsIds] }) : undefined,
    readVerifiedBoardRules(registry, consumers, blockNumber),
  ]);

  const blackbox = draft.node > redline;
  const ownBoard = Boolean(board && account && isAddressEqual(board.holder, account));
  const boardEligible = !board || (!isAddressEqual(board.holder, zeroAddress) && board.slots > 0
    && board.used < BigInt(board.slots) && (ownBoard || board.open));
  const rented = Boolean(board && !ownBoard && !isAddressEqual(board.holder, zeroAddress));
  const hasExternalFee = blackbox || rented;
  const payBem = hasExternalFee && draft.payBem;
  const token = (address: Address) => ({ address, abi: tokenAbi, blockNumber }) as const;
  const fingerprint = draft.blueprint;
  const pareto = { address: context.pareto, abi: blueprintAbi, blockNumber } as const;
  const [externalFee, wallet, blueprint] = await Promise.all([
    hasExternalFee ? client.readContract({ ...fabContract, functionName: "quoteExternalFee", args: [draft.node, blackbox, rented, payBem] }) : 0n,
    account && Promise.all([
      client.readContract({ ...fabContract, functionName: "reforgeCredit", args: [account] }),
      client.readContract({ ...token(sil), functionName: "balanceOf", args: [account] }),
      payBem ? client.readContract({ ...token(bem), functionName: "balanceOf", args: [account] }) : 0n,
      client.getBalance({ address: account, blockNumber }),
      client.readContract({ ...token(sil), functionName: "allowance", args: [account, fab] }),
      payBem ? client.readContract({ ...token(bem), functionName: "allowance", args: [account, fab] }) : 0n,
      client.readContract({ ...token(sil), functionName: "allowance", args: [account, materials] }),
    ]).then(([creditBalance, silBalance, bemBalance, okbBalance, fabSilAllowance, fabBemAllowance, materialsAllowance]) =>
      ({ creditBalance, silBalance, bemBalance, okbBalance, fabSilAllowance, fabBemAllowance, materialsAllowance })),
    fingerprint && Promise.all([
      client.readContract({ ...pareto, functionName: "usableBlueprint", args: [fingerprint, account ?? zeroAddress, draft.gates] }),
      client.readContract({ ...pareto, functionName: "superseded", args: [fingerprint] }),
    ]).then(([usable, superseded]) => ({ fingerprint, usable: Boolean(account) && usable, superseded })),
  ]);

  const requirements = [BigInt(Math.ceil(draft.gates / 16)), masks, draft.calibrated ? 1n : 0n];
  return {
    ...context, totalSil, ...creditSplit(totalSil, wallet?.creditBalance ?? 0n, Boolean(draft.useCredit)), blackbox, payBem, externalFee,
    board, boardEligible, wallet, blueprint,
    materialsRows: materialsIds.map((id, i) => ({ id, required: requirements[i], owned: inventory?.[i] ?? null, price: materialPrices[i] })),
  };
}

export function fabricationAvailable(quote: LiveFabricationQuote) {
  const wallet = quote.wallet;
  if (!quote.genesisLive || !wallet || !quote.boardEligible
    || (quote.blueprint && (!quote.blueprint.usable || quote.blueprint.superseded))
    || wallet.silBalance < quote.due || quote.materialsRows.some((row) => (row.owned ?? 0n) < row.required)) return false;
  return (quote.payBem ? wallet.bemBalance : wallet.okbBalance) >= quote.externalFee;
}

async function verifyWallet(connection: WalletConnection, current: () => WalletConnection | null) {
  const [accounts, chain] = await Promise.all([
    connection.provider.request({ method: "eth_accounts" }),
    connection.provider.request({ method: "eth_chainId" }),
  ]);
  const authorized = walletAccount(accounts);
  const session = current();
  if (!authorized || !session || session.provider !== connection.provider || !isAddressEqual(session.account, connection.account)
    || !isAddressEqual(authorized, connection.account) || walletChainId(chain) !== xLayer.id) throw new LiveFabricationError("wallet");
}

function matchingTerms(before: LiveFabricationQuote, after: LiveFabricationQuote) {
  return before.fab === after.fab && before.materials === after.materials && before.sil === after.sil && before.bem === after.bem
    && before.totalSil === after.totalSil && before.credit === after.credit && before.externalFee === after.externalFee && before.payBem === after.payBem
    && before.blackbox === after.blackbox && before.board?.id === after.board?.id && before.board?.holder === after.board?.holder
    && before.board?.slots === after.board?.slots && before.board?.open === after.board?.open
    && before.board?.yieldBps === after.board?.yieldBps && before.board?.feeBps === after.board?.feeBps
    && before.blueprint?.fingerprint === after.blueprint?.fingerprint && before.blueprint?.usable === after.blueprint?.usable
    && before.blueprint?.superseded === after.blueprint?.superseded
    && before.materialsRows.every((row, i) => row.required === after.materialsRows[i].required);
}

export async function sendLiveFabricationAction(
  action: LiveFabricationAction, draft: FabricationDraft, reviewed: LiveFabricationQuote, connection: WalletConnection,
  current: () => WalletConnection | null, readyToSign: () => void,
) {
  await verifyWallet(connection, current);
  const account = connection.account;
  const fresh = await readLiveFabricationQuote(draft, account);
  const balances = fresh.wallet;
  if (!fresh.genesisLive) throw new LiveFabricationError("genesis");
  if (!balances || !fresh.boardEligible || !matchingTerms(reviewed, fresh)) throw new LiveFabricationError("quoteChanged");
  const signer = createWalletClient({ account, chain: xLayer, transport: custom(connection.provider, { retryCount: 0 }) });
  const authorize = async () => {
    await verifyWallet(connection, current);
    readyToSign();
  };

  if (action.kind === "approveMaterial" || action.kind === "buyMaterial") {
    const row = fresh.materialsRows.find(({ id }) => id === action.id);
    const previousPrice = reviewed.materialsRows.find(({ id }) => id === action.id)?.price;
    if (!row || previousPrice === undefined || row.price > previousPrice) throw new LiveFabricationError("quoteChanged");
    if (balances.silBalance < row.price || (row.owned ?? 0n) >= row.required) throw new LiveFabricationError("terms");
    if (action.kind === "buyMaterial") {
      if (balances.materialsAllowance < row.price) throw new LiveFabricationError("terms");
      const { request } = await client.simulateContract({
        address: fresh.materials, abi: materialsAbi, account, functionName: "buy",
        args: [row.id, previousPrice < balances.materialsAllowance ? previousPrice : balances.materialsAllowance, false],
      });
      await authorize();
      return signer.writeContract({ ...request, chain: xLayer });
    }
    if (balances.materialsAllowance >= row.price || balances.silBalance < previousPrice) throw new LiveFabricationError("terms");
    const { request, result } = await client.simulateContract({
      address: fresh.sil, abi: tokenAbi, account, functionName: "approve", args: [fresh.materials, previousPrice],
    });
    if (!result) throw new LiveFabricationError("terms");
    await authorize();
    return signer.writeContract({ ...request, chain: xLayer });
  }

  if (!fabricationAvailable(fresh)) throw new LiveFabricationError("terms");
  if (action.kind === "request") {
    if (balances.fabSilAllowance < fresh.due || (fresh.payBem && balances.fabBemAllowance < fresh.externalFee)) {
      throw new LiveFabricationError("terms");
    }
    const order = {
      gates: draft.gates, node: draft.node, calibrated: draft.calibrated, mounted: draft.boardId !== undefined,
      payBem: fresh.payBem, motherboard: draft.boardId ?? 0n, credit: fresh.credit, blueprint: fresh.blueprint?.fingerprint ?? zeroHash,
    };
    const { request } = await client.simulateContract({
      address: fresh.fab, abi: fabricationAbi, account, functionName: "requestFabrication",
      args: [order, fresh.totalSil], value: fresh.payBem ? 0n : fresh.externalFee,
    });
    await authorize();
    return signer.writeContract({ ...request, chain: xLayer });
  }

  const payBem = action.kind === "approveFabBem";
  const amount = payBem ? fresh.externalFee : fresh.due;
  if (payBem ? !fresh.payBem || amount <= balances.fabBemAllowance : amount <= balances.fabSilAllowance) {
    throw new LiveFabricationError("terms");
  }
  const { request, result } = await client.simulateContract({
    address: payBem ? fresh.bem : fresh.sil, abi: tokenAbi, account, functionName: "approve", args: [fresh.fab, amount],
  });
  if (!result) throw new LiveFabricationError("terms");
  await authorize();
  return signer.writeContract({ ...request, chain: xLayer });
}

export function confirmedFabricationId(receipt: TransactionReceipt, engine: Address, account: Address) {
  return parseEventLogs({ abi: fabricationAbi, logs: receipt.logs, eventName: "FabricationRequested" })
    .find((event) => isAddressEqual(event.address, engine) && isAddressEqual(event.args.owner, account))?.args.chipId;
}

const chipActions = { ...exitMethods, resolve: "resolveFabrication", cancel: "cancelUnfulfilled", shield: "chargeMetalShield" } as const;
const uint256Limit = 1n << 256n;

export function parseFabricationChipId(value: string) {
  const input = value.trim().replace(/^#/, "");
  if (!/^\d{1,78}$/.test(input)) throw new LiveFabricationError("invalid");
  const id = BigInt(input);
  if (id <= 0n || id >= uint256Limit) throw new LiveFabricationError("invalid");
  return id;
}

export async function readLiveFabricationChip(id: bigint, account?: Address): Promise<LiveFabricationChip | null> {
  if (id <= 0n || id >= uint256Limit) throw new LiveFabricationError("invalid");
  const { fab: engine, materials, blockNumber, genesisLive } = await readFabricationContext();
  const fab = { address: engine, abi: fabricationAbi, blockNumber, args: [id] } as const;
  const [row, block] = await Promise.all([
    client.readContract({ ...fab, functionName: "getChip" }), client.getBlock({ blockNumber }),
  ]);
  if (row.status === 0 || isAddressEqual(row.owner, zeroAddress)) return null;
  const own = Boolean(account && isAddressEqual(account, row.owner));
  const cancelAt = row.status === 1 && (row.blackbox || row.yieldBps !== 10_000) ? row.startedAt + 86_400n : 0n;
  const shieldEligible = genesisLive && row.status === 2 && row.blackbox && own;
  const simulate = async (kind: LiveChipAction["kind"]) => {
    try {
      await client.simulateContract({ ...fab, functionName: chipActions[kind], account });
      return true;
    } catch {
      return false;
    }
  };
  const [canResolve, canCancel, shieldStock] = await Promise.all([
    genesisLive && own && row.status === 1 && simulate("resolve"),
    genesisLive && own && cancelAt > 0n && simulate("cancel"),
    shieldEligible && account ? client.readContract({
      address: materials, abi: materialsAbi, blockNumber, functionName: "balanceOf", args: [account, 6n],
    }) : undefined,
  ]);
  const canShield = shieldStock !== undefined && shieldStock > 0n && await simulate("shield");
  return {
    id, engine, blockNumber, status: row.status, owner: row.owner, own, node: row.node, gates: row.gates,
    exits: chipExitTerms(row, block.timestamp, own, genesisLive),
    lockedSil: row.lockedSil, withdrawAt: row.withdrawAt, auditLockUntil: row.auditLockUntil,
    blackbox: row.blackbox, cancelAt, shieldUntil: row.shieldUntil, shieldStock, canResolve, canCancel, canShield,
  };
}

export async function sendLiveChipAction(
  action: LiveChipAction, reviewed: LiveFabricationChip, connection: WalletConnection,
  current: () => WalletConnection | null, readyToSign: () => void,
) {
  await verifyWallet(connection, current);
  const account = connection.account;
  const fresh = await readLiveFabricationChip(action.chipId, account);
  const eligible = fresh && { ...fresh.exits.allowed, resolve: fresh.canResolve, cancel: fresh.canCancel, shield: fresh.canShield }[action.kind];
  if (!fresh || !eligible || !fresh.own || !isAddressEqual(fresh.engine, reviewed.engine) || fresh.id !== reviewed.id
    || fresh.lockedSil !== reviewed.lockedSil || fresh.withdrawAt !== reviewed.withdrawAt
    || fresh.status !== reviewed.status || !isAddressEqual(fresh.owner, reviewed.owner)) {
    throw new LiveFabricationError("terms");
  }
  const { request } = await client.simulateContract({
    address: fresh.engine, abi: fabricationAbi, account, functionName: chipActions[action.kind], args: [fresh.id],
  });
  await verifyWallet(connection, current);
  readyToSign();
  const signer = createWalletClient({ account, chain: xLayer, transport: custom(connection.provider, { retryCount: 0 }) });
  return signer.writeContract({ ...request, chain: xLayer });
}

export async function confirmedChipAction(receipt: TransactionReceipt, engine: Address, account: Address, action: LiveChipAction) {
  if (!receipt.to || !isAddressEqual(receipt.to, engine) || !isAddressEqual(receipt.from, account)) return undefined;
  const logs = receipt.logs.filter((log) => isAddressEqual(log.address, engine));
  if (action.kind === "resolve") {
    const resolved = parseEventLogs({ abi: fabricationAbi, logs, eventName: "FabricationResolved" })
      .find(({ args }) => args.chipId === action.chipId);
    if (resolved) return resolved.args.success ? "fabricated" : "yieldFailure";
  } else if (action.kind === "shield") {
    const charged = parseEventLogs({ abi: fabricationAbi, logs, eventName: "MetalShieldCharged" })
      .some(({ args }) => args.chipId === action.chipId);
    if (charged) return "shielded";
  } else {
    const row = await client.readContract({
      address: engine, abi: fabricationAbi, functionName: "getChip", args: [action.chipId], blockNumber: receipt.blockNumber,
    });
    if (!isAddressEqual(row.owner, account)) return undefined;
    if (action.kind === "cancel" && row.status === 7) return "cancelled";
    if (action.kind === "anneal") return row.status === 3 && row.withdrawAt > 0n ? "annealed" : undefined;
    if (row.status === 4 && row.lockedSil === 0n && action.kind !== "cancel") {
      const exitType = { reforge: 0, withdraw: 1, instant: 2 }[action.kind];
      const matched = parseEventLogs({ abi: fabricationAbi, logs, eventName: "Melted" })
        .some(({ args }) => args.chipId === action.chipId && args.exitType === exitType);
      if (matched) return action.kind === "reforge" ? "reforged" : "withdrawn";
    }
  }
}

export async function readRefund(account: Address) {
  const { fab, blockNumber, genesisLive } = await readFabricationContext();
  if (!genesisLive) throw new LiveFabricationError("genesis");
  const amount = await client.readContract({ address: fab, abi: fabricationAbi, blockNumber,
    functionName: "nativeFeeRefunds", args: [account] });
  return { fab, amount, account };
}

export async function claimRefund(review: Awaited<ReturnType<typeof readRefund>>, to: string,
  connection: WalletConnection, current: () => WalletConnection | null) {
  if (!isAddress(to) || isAddressEqual(to, zeroAddress) || !isAddressEqual(connection.account, review.account)) {
    throw new LiveFabricationError("invalid");
  }
  await verifyWallet(connection, current);
  const fresh = await readRefund(connection.account);
  if (fresh.fab !== review.fab || fresh.amount <= 0n || fresh.amount !== review.amount) throw new LiveFabricationError("terms");
  const { request } = await client.simulateContract({ address: fresh.fab, abi: fabricationAbi, account: connection.account,
    functionName: "claimNativeFeeRefund", args: [to] });
  await verifyWallet(connection, current);
  return createWalletClient({ account: connection.account, chain: xLayer,
    transport: custom(connection.provider, { retryCount: 0 }) }).writeContract({ ...request, chain: xLayer });
}
