import {
  type Address, type Hex, type Log, createWalletClient, custom, encodeAbiParameters, isAddress,
  isAddressEqual, keccak256, parseAbi, parseEventLogs, stringToHex, zeroAddress, zeroHash,
} from "viem";
import { xLayer, xLayerClient as client } from "@/config/chains";
import { miningConnectionsAbi, test1RegistryAbi } from "./abis";
import { readLiveSnapshot, requireLiveDeployment } from "./prelaunchClient";
import { walletAccount, walletChainId, type WalletConnection } from "./prelaunchWallet";

const arenaSetting = process.env.NEXT_PUBLIC_IRIS_ARENA_ADDRESS?.trim();
const fabSetting = process.env.NEXT_PUBLIC_FAB_ENGINE_ADDRESS?.trim();
const materialsSetting = process.env.NEXT_PUBLIC_MATERIALS_ADDRESS?.trim();
const silSetting = process.env.NEXT_PUBLIC_SIL_ADDRESS?.trim();
export const liveIrisConfigured = Boolean(arenaSetting);

const irisAbi = parseAbi([
  "function fab() view returns (address)", "function genesis() view returns (address)",
  "function materials() view returns (address)", "function boards() view returns (address)",
  "function dividends() view returns (address)", "function mining() view returns (address)",
  "function sil() view returns (address)", "function AUDIT_FEE() view returns (uint256)",
  "function PROBE_FEE() view returns (uint256)", "function REVEAL_WINDOW() view returns (uint256)",
  "function VESTING() view returns (uint256)",
  "function auditDifficulty(uint8 node) pure returns (uint256)",
  "function pending(uint256 chipId) view returns (address hunter, bytes32 commitment, uint64 revealAfterBlock, uint64 expires, uint256 cost)",
  "function grants(uint256 chipId) view returns (address winner, uint64 startAt, uint256 amount, uint256 paid)",
  "function probeEntropy() view returns (address)",
  "function pendingProbes(uint256 chipId) view returns (address hunter,address target,bytes32 commitment,bytes32 jobId,uint256 nonce,uint64 entropyDeadline,uint64 revealDeadline)",
  "function nextProbeAt(uint256 chipId) view returns (uint256)",
  "function probeResult(uint256 chipId) view returns (bool ready,uint8 winningGuess)",
  "function probeNonces(address hunter) view returns (uint256)",
  "function probeMaterialCredits(address hunter) view returns (uint256)",
  "function commitProbe(uint256 chipId,uint256 nonce,bytes32 commitment)",
  "function revealProbe(uint256 chipId,uint8 guess,bytes32 salt) returns (bool)",
  "function closeExpiredProbe(uint256 chipId)",
  "function claimProbeMaterials()",
  "function commitAudit(uint256 chipId, bytes32 commitment, bool useFreeTicket, uint256 motherboard)",
  "function revealAudit(uint256 chipId, bytes32 witness, bytes32 salt) returns (bool)",
  "function closeExpiredAudit(uint256 chipId)", "function claimVested(uint256 chipId) returns (uint256)",
  "event ProbeResolved(uint256 indexed chipId, address indexed hunter, bool hit)",
  "event ProbeExpired(uint256 indexed chipId, address indexed hunter, bool refunded)",
  "event AuditResolved(uint256 indexed chipId, address indexed hunter, bool hit, uint256 recovery)",
]);
const fabAbi = parseAbi([
  "function arena() view returns (address)", "function boards() view returns (address)",
  "function mining() view returns (address)", "function materials() view returns (address)",
  "function sil() view returns (address)", "function dividends() view returns (address)",
  "function entropy() view returns (address)",
  "function openRedlineNode() view returns (uint8)",
  "function getChip(uint256 chipId) view returns ((address owner, address landlord, address probeRecipient, uint64 startedAt, uint64 withdrawAt, uint64 auditLockUntil, uint64 probeStart, uint64 probeUntil, uint32 gates, uint32 motherboardVersion, uint16 rentBps, uint16 yieldBps, uint8 node, uint8 status, bool calibrated, bool mounted, bool blackbox, bool payBem, uint256 motherboard, uint256 externalFee, uint256 paidSil, uint256 creditUsed, uint256 lockedSil, bytes32 blueprint, bytes32 trojanSeed, uint64 shieldUntil) chip)",
]);
const materialsAbi = parseAbi([
  "function arena() view returns (address)", "function engine() view returns (address)",
  "function genesis() view returns (address)", "function sil() view returns (address)",
  "function balanceOf(address owner, uint256 id) view returns (uint256)",
]);
const silAbi = parseAbi([
  "function genesis() view returns (address)", "function balanceOf(address owner) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
]);
const genesisLinksAbi = parseAbi(["function sil() view returns (address)", "function genesisScheduleRelay() view returns (address)"]);
const probeEntropyAbi = parseAbi([
  "function streamActive() view returns (bool)", "function arena() view returns (address)", "function fab() view returns (address)",
]);
const dividendsAbi = parseAbi([
  "function genesis() view returns (address)", "function sil() view returns (address)", "function registry() view returns (address)",
]);
const probeRewardsAbi = parseAbi([
  "function liquidCredits(address recipient) view returns (uint256)",
  "function settleChip(uint256 chipId)", "function claimLiquid() returns (uint256 amount)",
]);

const activeStatus = 2;
const annealingStatus = 3;
const probeMaterial = 5n;
const irisMaterial = 4n;
const ticketInterval = 86_400n;
const multicallAddress = "0xcA11bde05977b3631167028862bE2a173976CA11";
const commitmentTypes = [
  { type: "uint256" }, { type: "address" }, { type: "uint256" }, { type: "address" },
  { type: "bytes32" }, { type: "bytes32" },
] as const;
const auditWitnessTypes = [
  { type: "uint256" }, { type: "address" }, { type: "uint256" }, { type: "bytes32" },
  { type: "address" }, { type: "bytes32" },
] as const;
const probeCommitmentDomain = keccak256(stringToHex("SiliconZero synthetic probe commitment v1.1"));
const probeCommitmentTypes = [
  { type: "bytes32" }, { type: "uint256" }, { type: "address" }, { type: "uint256" },
  { type: "address" }, { type: "uint256" }, { type: "uint8" }, { type: "bytes32" },
] as const;

export function parseIrisId(input: string) {
  const value = input.trim().replace(/^#/, "");
  if (!/^\d{1,78}$/.test(value)) throw new Error("Invalid ID.");
  const id = BigInt(value);
  if (id <= 0n || id >= 1n << 256n) throw new Error("Invalid ID.");
  return id;
}

export function parseIrisWord(input: string): Hex {
  const value = input.trim();
  if (!/^0x[0-9a-f]{64}$/i.test(value)) throw new Error("Expected 32 bytes in hexadecimal.");
  return value.toLowerCase() as Hex;
}

export function makeProbeCommitment(arena: Address, chipId: bigint, hunter: Address, nonce: bigint, answer: number, salt: Hex) {
  if (!Number.isInteger(answer) || answer < 0 || answer > 6) throw new Error("Invalid probe answer.");
  return keccak256(encodeAbiParameters(probeCommitmentTypes, [
    probeCommitmentDomain, BigInt(xLayer.id), arena, chipId, hunter, nonce, answer, parseIrisWord(salt),
  ]));
}

function requireAddress(value: string | undefined): Address {
  if (!value || !isAddress(value) || isAddressEqual(value, zeroAddress)) throw new Error("Missing IRIS deployment address.");
  return value;
}

async function readContext() {
  const { registry, genesis } = requireLiveDeployment();
  if (!genesis) throw new Error("Genesis is not configured.");
  const arena = requireAddress(arenaSetting);
  const fab = requireAddress(fabSetting);
  const materials = requireAddress(materialsSetting);
  const sil = requireAddress(silSetting);
  const { blockNumber, arena: linkedArena, miningPool, dividendPool, genesisState } = await readLiveSnapshot();
  if (!linkedArena || !isAddressEqual(linkedArena, arena)) throw new Error("IRIS is not linked to the Test1 Registry.");
  const mining = requireAddress(miningPool);
  const dividends = requireAddress(dividendPool);
  if (new Set([arena, fab, materials, sil, genesis, registry, mining, dividends].map((address) => address.toLowerCase())).size !== 8) {
    throw new Error("Duplicate IRIS contract addresses.");
  }
  const iris = { address: arena, abi: irisAbi } as const;
  const factory = { address: fab, abi: fabAbi } as const;
  const shop = { address: materials, abi: materialsAbi } as const;
  const [links, block] = await Promise.all([
    client.multicall({
      multicallAddress, blockNumber, allowFailure: false, contracts: [
        { ...iris, functionName: "fab" }, { ...iris, functionName: "genesis" }, { ...iris, functionName: "materials" },
        { ...iris, functionName: "boards" }, { ...iris, functionName: "dividends" }, { ...iris, functionName: "mining" },
        { ...iris, functionName: "sil" },
        { ...factory, functionName: "arena" }, { ...factory, functionName: "boards" }, { ...factory, functionName: "mining" },
        { ...factory, functionName: "materials" }, { ...factory, functionName: "sil" }, { ...factory, functionName: "dividends" },
        { ...shop, functionName: "arena" }, { ...shop, functionName: "engine" },
        { ...shop, functionName: "genesis" }, { ...shop, functionName: "sil" },
        { address: mining, abi: miningConnectionsAbi, functionName: "source" },
        { address: genesis, abi: genesisLinksAbi, functionName: "sil" },
        { address: genesis, abi: genesisLinksAbi, functionName: "genesisScheduleRelay" },
        { address: sil, abi: silAbi, functionName: "genesis" },
        { address: dividends, abi: dividendsAbi, functionName: "genesis" },
        { address: dividends, abi: dividendsAbi, functionName: "sil" },
        { address: dividends, abi: dividendsAbi, functionName: "registry" },
      ],
    }),
    client.getBlock({ blockNumber }),
  ]);
  const expected = [
    fab, genesis, materials, registry, dividends, mining, sil,
    arena, registry, mining, materials, sil, dividends,
    arena, fab, genesis, sil, fab, sil, materials, genesis, genesis, sil, registry,
  ];
  if (!links.every((actual, index) => isAddressEqual(actual, expected[index]))) throw new Error("IRIS contract links do not match.");
  return { arena, fab, materials, sil, registry, mining, blockNumber, timestamp: block.timestamp, genesisLive: genesisState === "live" };
}

export async function readLiveIrisChip(chipId: bigint, account?: Address, ticketId?: bigint) {
  const context = await readContext();
  const { arena, fab, blockNumber, timestamp, genesisLive } = context;
  const iris = { address: arena, abi: irisAbi } as const;
  const [chip, pending, grant, probeFee, auditFee, openRedline, revealWindow, vesting, pendingProbe, nextProbe, probeEntropy, fabEntropy] = await client.multicall({
    multicallAddress, blockNumber, allowFailure: false, contracts: [
      { address: fab, abi: fabAbi, functionName: "getChip", args: [chipId] },
      { ...iris, functionName: "pending", args: [chipId] }, { ...iris, functionName: "grants", args: [chipId] },
      { ...iris, functionName: "PROBE_FEE" }, { ...iris, functionName: "AUDIT_FEE" },
      { address: fab, abi: fabAbi, functionName: "openRedlineNode" },
      { ...iris, functionName: "REVEAL_WINDOW" }, { ...iris, functionName: "VESTING" },
      { ...iris, functionName: "pendingProbes", args: [chipId] },
      { ...iris, functionName: "nextProbeAt", args: [chipId] },
      { ...iris, functionName: "probeEntropy" },
      { address: fab, abi: fabAbi, functionName: "entropy" },
    ],
  });
  if (isAddressEqual(chip.owner, zeroAddress)) return null;
  const [hunter, commitment, revealAfterBlock, expires, paidAuditFee] = pending;
  const [winner, awardStart, award, paid] = grant;
  const hasAudit = !isAddressEqual(hunter, zeroAddress);
  const expiresNow = hasAudit && timestamp >= expires;
  const owner = Boolean(account && isAddressEqual(chip.owner, account));
  const isHunter = Boolean(account && isAddressEqual(hunter, account));
  const isWinner = Boolean(account && isAddressEqual(winner, account));
  const elapsed = timestamp > awardStart ? timestamp - awardStart : 0n;
  const vested = vesting > 0n && elapsed < vesting ? award * elapsed / vesting : award;
  const shielded = chip.shieldUntil > timestamp;
  const auditPacks = shielded ? 2n : 1n;
  const auditCost = auditFee * auditPacks;
  const difficulty = chip.blackbox && chip.trojanSeed !== zeroHash
    ? await client.readContract({ ...iris, functionName: "auditDifficulty", args: [chip.node], blockNumber }) : 0n;
  const canAudit = !owner && difficulty > 0n && chip.node > openRedline
    && (!hasAudit || expiresNow) && timestamp >= chip.auditLockUntil
    && (chip.status === activeStatus || (chip.status === annealingStatus && timestamp + revealWindow <= chip.withdrawAt));
  const [probeHunter, , probeCommitment, probeJobId, probeNonce, entropyDeadline, revealDeadline] = pendingProbe;
  const hasProbe = !isAddressEqual(probeHunter, zeroAddress);
  const [probeReady, activeEntropy] = await Promise.all([
    hasProbe ? client.readContract({ ...iris, functionName: "probeResult", args: [chipId], blockNumber }).then(([ready]) => ready).catch(() => null) : null,
    !isAddressEqual(probeEntropy, zeroAddress) && isAddressEqual(probeEntropy, fabEntropy) &&
    client.multicall({ multicallAddress, blockNumber, allowFailure: false, contracts: [
      { address: probeEntropy, abi: probeEntropyAbi, functionName: "streamActive" },
      { address: probeEntropy, abi: probeEntropyAbi, functionName: "arena" },
      { address: probeEntropy, abi: probeEntropyAbi, functionName: "fab" },
    ] }).then(([active, boundArena, boundFab]) => active && isAddressEqual(boundArena, arena) && isAddressEqual(boundFab, fab)).catch(() => false),
  ]);
  const canProbe = genesisLive && activeEntropy && !hasProbe && !owner
    && chip.status === activeStatus && timestamp >= chip.probeUntil && timestamp >= nextProbe;
  const canSettleProbe = Boolean(genesisLive && account && chip.status === activeStatus && isAddressEqual(chip.probeRecipient, account));

  const wallet = account ? await readIrisWallet(context, account, ticketId) : undefined;
  return {
    context, chipId, chip, wallet, probeFee, auditCost, auditPacks, difficulty, shielded, canAudit, canProbe, activeEntropy, nextProbe, canSettleProbe,
    probe: hasProbe ? { hunter: probeHunter, commitment: probeCommitment, jobId: probeJobId, nonce: probeNonce, entropyDeadline, revealDeadline, ready: probeReady,
      canReveal: Boolean(account && isAddressEqual(probeHunter, account) && probeReady === true && timestamp < revealDeadline),
      canExpire: probeReady === true ? timestamp >= revealDeadline : probeReady === false && timestamp >= entropyDeadline } : undefined,
    pending: hasAudit ? { hunter, commitment, revealAfterBlock, expires, expiresNow, paidAuditFee } : undefined,
    grant: award > 0n ? { winner, award, paid, claimable: vested > paid ? vested - paid : 0n } : undefined,
    canReveal: isHunter && !expiresNow && blockNumber >= revealAfterBlock,
    canClaim: genesisLive && isWinner && vested > paid,
  };
}

async function readIrisWallet(context: Awaited<ReturnType<typeof readContext>>, account: Address, ticketId?: bigint) {
  const { arena, sil, materials, registry, mining, blockNumber, timestamp } = context;
  const [balance, allowance, probes, auditPacks, probeNonce, probeCredits, probeRewards] = await client.multicall({
    multicallAddress, blockNumber, allowFailure: false, contracts: [
      { address: sil, abi: silAbi, functionName: "balanceOf", args: [account] },
      { address: sil, abi: silAbi, functionName: "allowance", args: [account, arena] },
      { address: materials, abi: materialsAbi, functionName: "balanceOf", args: [account, probeMaterial] },
      { address: materials, abi: materialsAbi, functionName: "balanceOf", args: [account, irisMaterial] },
      { address: arena, abi: irisAbi, functionName: "probeNonces", args: [account] },
      { address: arena, abi: irisAbi, functionName: "probeMaterialCredits", args: [account] },
      { address: mining, abi: probeRewardsAbi, functionName: "liquidCredits", args: [account] },
    ],
  });
  const ticket = ticketId === undefined ? undefined : await client.multicall({
    multicallAddress, blockNumber, allowFailure: false, contracts: [
      { address: registry, abi: test1RegistryAbi, functionName: "activeHolder", args: [ticketId] },
      { address: registry, abi: test1RegistryAbi, functionName: "registrations", args: [ticketId] },
    ],
  });
  const eligibleTicket = ticket && isAddressEqual(ticket[0], account) && isAddressEqual(ticket[1][0], account)
    && ticket[1][5] >= 2 && (ticket[1][1] === 0n || timestamp >= ticket[1][1] + ticketInterval);
  return { account, balance, allowance, probes, auditPacks, probeNonce, probeCredits, probeRewards, ticketId: eligibleTicket ? ticketId : undefined };
}

export type LiveIrisChip = Exclude<Awaited<ReturnType<typeof readLiveIrisChip>>, null>;
export type LiveIrisAction =
  | { type: "approve"; chipId: bigint; purpose: "probe" | "audit"; fee: bigint }
  | { type: "commitProbe"; chipId: bigint; answer: number; salt: Hex; fee: bigint; nonce: bigint }
  | { type: "revealProbe"; chipId: bigint; answer: number; salt: Hex }
  | { type: "expireProbe" | "claimProbeMaterials" | "settleProbe" | "claimProbeRewards"; chipId: bigint }
  | { type: "commit"; chipId: bigint; witness: Hex; salt: Hex; fee: bigint; ticketId?: bigint }
  | { type: "reveal"; chipId: bigint; witness: Hex; salt: Hex }
  | { type: "expire" | "claim"; chipId: bigint };

export function irisResolution(logs: Log[], arena: Address, chipId: bigint, hunter: Address, kind: "revealProbe" | "reveal") {
  const eventName = kind === "revealProbe" ? "ProbeResolved" : "AuditResolved";
  return parseEventLogs({ abi: irisAbi, logs: logs.filter(({ address }) => isAddressEqual(address, arena)), eventName, strict: true })
    .find(({ args }) => args.chipId === chipId && isAddressEqual(args.hunter, hunter))?.args.hit;
}

export function irisProbeExpiry(logs: Log[], arena: Address, chipId: bigint, hunter: Address) {
  return parseEventLogs({ abi: irisAbi, logs: logs.filter(({ address }) => isAddressEqual(address, arena)), eventName: "ProbeExpired", strict: true })
    .find(({ args }) => args.chipId === chipId && isAddressEqual(args.hunter, hunter))?.args.refunded;
}

function makeCommitment(arena: Address, chipId: bigint, hunter: Address, witness: Hex, salt: Hex) {
  return keccak256(encodeAbiParameters(commitmentTypes, [BigInt(xLayer.id), arena, chipId, hunter, parseIrisWord(witness), parseIrisWord(salt)]));
}

export function validAuditWitness(state: LiveIrisChip, hunter: Address, witness: Hex) {
  if (state.difficulty === 0n) return false;
  const digest = keccak256(encodeAbiParameters(auditWitnessTypes, [
    BigInt(xLayer.id), state.context.arena, state.chipId, state.chip.trojanSeed, hunter, parseIrisWord(witness),
  ]));
  return BigInt(digest) < state.difficulty;
}

async function assertSession(connection: WalletConnection, current: () => WalletConnection | null) {
  const [accounts, chain] = await Promise.all([
    connection.provider.request({ method: "eth_accounts" }), connection.provider.request({ method: "eth_chainId" }),
  ]);
  const session = current();
  const account = walletAccount(accounts);
  if (!session || session.provider !== connection.provider || !isAddressEqual(session.account, connection.account)
    || !account || !isAddressEqual(account, connection.account) || walletChainId(chain) !== xLayer.id) {
    throw new Error("The selected X Layer wallet changed.");
  }
}

export async function sendLiveIrisAction(action: LiveIrisAction, connection: WalletConnection, current: () => WalletConnection | null) {
  await assertSession(connection, current);
  const state = await readLiveIrisChip(action.chipId, connection.account, action.type === "commit" ? action.ticketId : undefined);
  if (!state?.wallet) throw new Error("The chip could not be verified.");
  const { wallet, context, canAudit, canProbe, auditPacks, auditCost, probeFee } = state;
  const account = connection.account;
  const arena = { address: context.arena, abi: irisAbi, account } as const;
  const signer = createWalletClient({ account, chain: xLayer, transport: custom(connection.provider, { retryCount: 0 }) });
  const { chipId } = action;

  // Read at one block for display, then ask the latest chain to simulate before opening the wallet.
  const write = async <Result extends { request: Parameters<typeof signer.writeContract>[0] }>(simulation: Promise<Result>) => {
    const { request } = await simulation;
    await assertSession(connection, current);
    return signer.writeContract({ ...request, chain: xLayer });
  };

  if (action.type === "approve") {
    const probe = action.purpose === "probe";
    const fee = probe ? probeFee : auditCost;
    if (fee <= 0n || fee !== action.fee || wallet.balance < fee || (probe ? !canProbe || wallet.probes === 0n : !canAudit || wallet.auditPacks < auditPacks)) {
      throw new Error("IRIS fee or materials changed.");
    }
    return write(client.simulateContract({ address: context.sil, abi: silAbi, account, functionName: "approve", args: [context.arena, fee] }));
  }
  if (action.type === "commitProbe") {
    if (!canProbe || wallet.probes === 0n || wallet.balance < probeFee || wallet.allowance < probeFee || action.fee !== probeFee
      || wallet.probeNonce !== action.nonce) throw new Error("Probe prerequisites changed.");
    const commitment = makeProbeCommitment(context.arena, chipId, account, action.nonce, action.answer, action.salt);
    return write(client.simulateContract({ ...arena, functionName: "commitProbe", args: [chipId, action.nonce, commitment] }));
  }
  if (action.type === "revealProbe") {
    if (!state.probe?.canReveal || makeProbeCommitment(context.arena, chipId, account, state.probe.nonce, action.answer, action.salt) !== state.probe.commitment) {
      throw new Error("Probe inputs do not match this wallet's eligible commitment.");
    }
    return write(client.simulateContract({ ...arena, functionName: "revealProbe", args: [chipId, action.answer, parseIrisWord(action.salt)] }));
  }
  if (action.type === "expireProbe") {
    if (!state.probe?.canExpire) throw new Error("Probe has not expired.");
    return write(client.simulateContract({ ...arena, functionName: "closeExpiredProbe", args: [chipId] }));
  }
  if (action.type === "claimProbeMaterials") {
    if (wallet.probeCredits === 0n) throw new Error("No probe materials to reclaim.");
    return write(client.simulateContract({ ...arena, functionName: "claimProbeMaterials" }));
  }
  if (action.type === "settleProbe") {
    if (!state.canSettleProbe) throw new Error("The wallet has no probe settlement on this active chip.");
    return write(client.simulateContract({ address: context.mining, abi: probeRewardsAbi, account, functionName: "settleChip", args: [chipId] }));
  }
  if (action.type === "claimProbeRewards") {
    if (!context.genesisLive || wallet.probeRewards === 0n) throw new Error("No settled wallet proceeds to claim.");
    return write(client.simulateContract({ address: context.mining, abi: probeRewardsAbi, account, functionName: "claimLiquid" }).then((simulation) => {
      if (simulation.result === 0n) throw new Error("No settled wallet proceeds to claim.");
      return simulation;
    }));
  }
  if (action.type === "commit") {
    const free = action.ticketId !== undefined;
    if (!canAudit || (free ? wallet.ticketId !== action.ticketId : action.fee !== auditCost || wallet.balance < auditCost
      || wallet.allowance !== auditCost || wallet.auditPacks < auditPacks)) throw new Error("Audit prerequisites changed.");
    if (!validAuditWitness(state, account, action.witness)) throw new Error("The witness does not meet the audit threshold.");
    const commitment = makeCommitment(context.arena, chipId, account, action.witness, action.salt);
    return write(client.simulateContract({ ...arena, functionName: "commitAudit", args: [chipId, commitment, free, action.ticketId ?? 0n] }));
  }
  if (action.type === "reveal") {
    if (!state.canReveal || makeCommitment(context.arena, chipId, account, action.witness, action.salt) !== state.pending?.commitment) {
      throw new Error("The inputs do not match this wallet’s eligible commitment.");
    }
    return write(client.simulateContract({ ...arena, functionName: "revealAudit", args: [chipId, action.witness, action.salt] }));
  }
  if (action.type === "expire") {
    if (!state.pending?.expiresNow) throw new Error("The audit has not expired.");
    return write(client.simulateContract({ ...arena, functionName: "closeExpiredAudit", args: [chipId] }));
  }
  if (!state.canClaim) throw new Error("No vested SIL to claim.");
  return write(client.simulateContract({ ...arena, functionName: "claimVested", args: [chipId] }));
}
