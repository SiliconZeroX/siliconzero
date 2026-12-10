import { createWalletClient, custom, decodeAbiParameters, encodeFunctionData, isAddress, isAddressEqual, parseAbi, zeroAddress, type Address } from "viem";
import { TCT1_ADDRESS, xLayer, xLayerClient as client } from "@/config/chains";
import { liveDeployment } from "@/config/prelaunch";
import { fabOccupancyAbi, miningConnectionsAbi, tapeCodeTest1Abi, test1RegistryAbi } from "./abis";
import { readLiveSnapshot, type LiveSnapshot } from "./prelaunchClient";
import { switchToXLayer, walletAccount, walletChainId, type WalletConnection } from "./prelaunchWallet";

const genesisTokenAbi = parseAbi(["function sil() view returns (address)"]);
const rewardsLinkAbi = parseAbi([
  "function registry() view returns (address)", "function genesis() view returns (address)", "function sil() view returns (address)",
]);
const fabTokenAbi = parseAbi(["function sil() view returns (address)"]);
const tokenAbi = parseAbi([
  "function genesis() view returns (address)", "function balanceOf(address account) view returns (uint256)",
  "function decimals() view returns (uint8)",
]);
const miningRewardAbi = parseAbi([
  "function claimBoard(uint256 tokenId) returns (uint256 amount)",
  "function claimChip(uint256 chipId) returns (uint256 amount)",
  "function claimLiquid() returns (uint256 amount)",
]);
const silDividendAbi = parseAbi(["function claimDividend(uint256 tokenId) returns (uint256 amount)"]);
const externalDividendAbi = parseAbi([
  "function bem() view returns (address)", "function claimDividend(address asset, uint256 tokenId) returns (uint256 amount)",
]);

type RewardPool = { address: Address; silBalance: bigint };
type ExternalPool = { address: Address; bem: { address: Address; decimals: number } | null };
type LinkedRewards = {
  registry: Address; sil: Address; mining: RewardPool; dividends: RewardPool; external: ExternalPool | null;
  genesisState: LiveSnapshot["genesisState"]; blockNumber: bigint;
};
export type RewardPools = LinkedRewards | null;
export type RewardAction =
  | { kind: "board" | "dividend" | "okb" | "bem"; id: bigint }
  | { kind: "chip"; id: bigint }
  | { kind: "liquid" };
export type RewardQuote = { amount: bigint; unit: "SIL" | "OKB" | "BEM"; decimals: number; blockNumber: bigint };

const nonzero = (address?: Address): address is Address => Boolean(address && !isAddressEqual(address, zeroAddress));
const hasCode = (code?: string) => Boolean(code && code !== "0x");

async function verifyPool(address: Address, registry: Address, genesis: Address, sil: Address, blockNumber: bigint) {
  const contract = { address, abi: rewardsLinkAbi, blockNumber } as const;
  const [code, boardLink, clockLink, tokenLink] = await Promise.all([
    client.getCode({ address, blockNumber }),
    client.readContract({ ...contract, functionName: "registry" }),
    client.readContract({ ...contract, functionName: "genesis" }),
    client.readContract({ ...contract, functionName: "sil" }),
  ]);
  return hasCode(code) && isAddressEqual(boardLink, registry) && isAddressEqual(clockLink, genesis) && isAddressEqual(tokenLink, sil);
}

async function verifyExternal(address: Address, registry: Address, genesis: Address, sil: Address, blockNumber: bigint): Promise<ExternalPool | null> {
  try {
    if (!await verifyPool(address, registry, genesis, sil, blockNumber)) return null;
    const bem = await client.readContract({ address, abi: externalDividendAbi, functionName: "bem", blockNumber });
    if (!nonzero(bem)) return { address, bem: null };
    const configuredBem = process.env.NEXT_PUBLIC_BEM_ADDRESS?.trim();
    if (configuredBem && (!isAddress(configuredBem) || !isAddressEqual(configuredBem, bem))) return { address, bem: null };
    const decimals = await client.readContract({ address: bem, abi: tokenAbi, functionName: "decimals", blockNumber }).catch(() => undefined);
    return { address, bem: decimals !== undefined && decimals <= 36 ? { address: bem, decimals } : null };
  } catch { return null; }
}

export async function readLiveRewards(): Promise<RewardPools> {
  if (!liveDeployment) return null;
  if (liveDeployment.invalidGenesis) throw new Error("Configured Genesis address is invalid.");
  const { registry, genesis } = liveDeployment;
  if (!genesis) return null;
  const { blockNumber, genesisState, miningPool, dividendPool, externalDividendPool } = await readLiveSnapshot();
  if (!nonzero(miningPool) || !nonzero(dividendPool) || isAddressEqual(miningPool, dividendPool)) {
    throw new Error("The mining and TCT1 dividend pools are not linked.");
  }
  const [sil, fab] = await Promise.all([
    client.readContract({ address: genesis, abi: genesisTokenAbi, functionName: "sil", blockNumber }),
    client.readContract({ address: miningPool, abi: miningConnectionsAbi, functionName: "source", blockNumber }),
  ]);
  const configuredSil = process.env.NEXT_PUBLIC_SIL_ADDRESS?.trim();
  if (!nonzero(sil) || !nonzero(fab) || (configuredSil && (!isAddress(configuredSil) || !isAddressEqual(configuredSil, sil)))) {
    throw new Error("SIL or the fabrication engine could not be authenticated.");
  }
  const token = { address: sil, abi: tokenAbi, blockNumber } as const;
  const engine = { address: fab, abi: fabOccupancyAbi, blockNumber } as const;
  const [silCode, tokenGenesis, tokenDecimals, fabCode, fabBoards, fabMining, fabSil, miningLinked, dividendsLinked, miningBalance, dividendsBalance, external] = await Promise.all([
    client.getCode({ address: sil, blockNumber }),
    client.readContract({ ...token, functionName: "genesis" }),
    client.readContract({ ...token, functionName: "decimals" }),
    client.getCode({ address: fab, blockNumber }),
    client.readContract({ ...engine, functionName: "boards" }),
    client.readContract({ ...engine, functionName: "mining" }),
    client.readContract({ address: fab, abi: fabTokenAbi, functionName: "sil", blockNumber }),
    verifyPool(miningPool, registry, genesis, sil, blockNumber),
    verifyPool(dividendPool, registry, genesis, sil, blockNumber),
    client.readContract({ ...token, functionName: "balanceOf", args: [miningPool] }),
    client.readContract({ ...token, functionName: "balanceOf", args: [dividendPool] }),
    nonzero(externalDividendPool) ? verifyExternal(externalDividendPool, registry, genesis, sil, blockNumber) : null,
  ]);
  if (!hasCode(silCode) || !hasCode(fabCode) || tokenDecimals !== 18 || !isAddressEqual(tokenGenesis, genesis)
    || !isAddressEqual(fabBoards, registry) || !isAddressEqual(fabMining, miningPool) || !isAddressEqual(fabSil, sil)
    || !miningLinked || !dividendsLinked) throw new Error("Reward pool connections could not be verified.");
  return {
    registry, sil, genesisState, blockNumber, external,
    mining: { address: miningPool, silBalance: miningBalance }, dividends: { address: dividendPool, silBalance: dividendsBalance },
  };
}

async function requireLiveRewards(action: RewardAction, account: Address) {
  const pools = await readLiveRewards();
  if (!pools || pools.genesisState !== "live") throw new Error("Genesis is not active.");
  if ("id" in action && (action.id < 0n || action.id >= 1n << 256n)) throw new Error("Invalid token ID.");
  if (action.kind !== "chip" && action.kind !== "liquid") {
    const args = [action.id] as const;
    const [holder, owner] = await Promise.all([
      client.readContract({ address: pools.registry, abi: test1RegistryAbi, functionName: "activeHolder", args, blockNumber: pools.blockNumber }),
      client.readContract({ address: TCT1_ADDRESS, abi: tapeCodeTest1Abi, functionName: "ownerOf", args, blockNumber: pools.blockNumber }),
    ]);
    if (!isAddressEqual(holder, account) || !isAddressEqual(owner, account)) throw new Error("The wallet is not this Test1's active holder.");
  }
  return pools;
}

function claimCall(pools: LinkedRewards, action: RewardAction) {
  if (action.kind === "dividend") return { to: pools.dividends.address, data: encodeFunctionData({ abi: silDividendAbi, functionName: "claimDividend", args: [action.id] }) };
  if (action.kind === "okb" || action.kind === "bem") {
    const asset = action.kind === "okb" ? zeroAddress : pools.external?.bem?.address;
    if (!pools.external || !asset) throw new Error("External dividend pool unavailable.");
    return { to: pools.external.address, data: encodeFunctionData({ abi: externalDividendAbi, functionName: "claimDividend", args: [asset, action.id] }) };
  }
  const data = action.kind === "liquid"
    ? encodeFunctionData({ abi: miningRewardAbi, functionName: "claimLiquid" })
    : encodeFunctionData({ abi: miningRewardAbi, functionName: action.kind === "chip" ? "claimChip" : "claimBoard", args: [action.id] });
  return { to: pools.mining.address, data };
}

async function simulateClaim(pools: LinkedRewards, action: RewardAction, account: Address) {
  const request = claimCall(pools, action);
  const { data } = await client.call({ ...request, account, blockNumber: pools.blockNumber });
  if (!data || data.length !== 66) throw new Error("Invalid claim simulation result.");
  const [amount] = decodeAbiParameters([{ type: "uint256" }], data);
  return { request, amount };
}

export async function readLiveRewardQuote(action: RewardAction, account: Address): Promise<RewardQuote> {
  const pools = await requireLiveRewards(action, account);
  const { amount } = await simulateClaim(pools, action, account);
  const unit = action.kind === "okb" ? "OKB" : action.kind === "bem" ? "BEM" : "SIL";
  const decimals = action.kind === "bem" ? pools.external!.bem!.decimals : 18;
  return { amount, unit, decimals, blockNumber: pools.blockNumber };
}

export async function sendLiveRewardClaim(action: RewardAction, connection: WalletConnection, current: () => WalletConnection | null) {
  const requireCurrentWallet = () => {
    const now = current();
    if (!now || now.provider !== connection.provider || !isAddressEqual(now.account, connection.account)) throw new Error("The wallet account changed.");
  };
  requireCurrentWallet();
  await switchToXLayer(connection.provider);
  const pools = await requireLiveRewards(action, connection.account);
  const { request, amount } = await simulateClaim(pools, action, connection.account);
  if (amount === 0n) throw new Error("No reward is currently claimable.");
  const [accounts, chain] = await Promise.all([
    connection.provider.request({ method: "eth_accounts" }), connection.provider.request({ method: "eth_chainId" }),
  ]);
  requireCurrentWallet();
  const account = walletAccount(accounts);
  if (!account || !isAddressEqual(account, connection.account) || walletChainId(chain) !== xLayer.id) throw new Error("The wallet account or network changed.");
  const signer = createWalletClient({ account, chain: xLayer, transport: custom(connection.provider, { retryCount: 0 }) });
  return signer.sendTransaction({ ...request, chain: xLayer });
}
