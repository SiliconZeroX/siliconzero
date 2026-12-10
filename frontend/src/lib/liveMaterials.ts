import { type Address, createWalletClient, custom, isAddress, isAddressEqual, parseAbi, zeroAddress } from "viem";
import { xLayer, xLayerClient as client } from "@/config/chains";
import { fabOccupancyAbi, miningConnectionsAbi } from "./abis";
import { readLiveSnapshot, requireLiveDeployment } from "./prelaunchClient";
import { assertSigningSession, switchToXLayer, type WalletConnection } from "./prelaunchWallet";

const addresses = {
  materials: process.env.NEXT_PUBLIC_MATERIALS_ADDRESS,
  sil: process.env.NEXT_PUBLIC_SIL_ADDRESS,
  fab: process.env.NEXT_PUBLIC_FAB_ENGINE_ADDRESS,
  bem: process.env.NEXT_PUBLIC_BEM_ADDRESS,
};
const poolLinks = parseAbi([
  "function sil() view returns (address)",
  "function materials() view returns (address)",
]);
const materialsAbi = parseAbi([
  "function genesis() view returns (address)",
  "function sil() view returns (address)",
  "function bem() view returns (address)",
  "function engine() view returns (address)",
  "function mining() view returns (address)",
  "function arena() view returns (address)",
  "function starterOkb() view returns (uint256)",
  "function starterBem() view returns (uint256)",
  "function quote(uint256 id, address account) view returns (uint256)",
  "function balanceOf(address account, uint256 id) view returns (uint256)",
  "function buy(uint256 id, uint256 maxPrice, bool useReforgeCredit)",
  "function mintGenesisStarterPack(bool payBem) payable",
]);
const paymentAbi = parseAbi([
  "function balanceOf(address account) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
]);
const silAbi = [...paymentAbi, ...parseAbi(["function genesis() view returns (address)"])] as const;
const bemAbi = [...paymentAbi, ...parseAbi(["function decimals() view returns (uint8)"])] as const;

export const liveMaterialsConfigured = Boolean(addresses.materials);

function deployedAddress(input: string | undefined): input is Address {
  return Boolean(input && isAddress(input) && !isAddressEqual(input, zeroAddress));
}

async function readMaterialsContext() {
  const { materials, sil, fab } = addresses;
  const { registry, genesis } = requireLiveDeployment();
  if (!genesis || !deployedAddress(materials) || !deployedAddress(sil) || !deployedAddress(fab)) throw new Error("Materials configuration is incomplete");
  const snapshot = await readLiveSnapshot();
  const { blockNumber, miningPool, arena, genesisState, genesisStartTime } = snapshot;
  if (!deployedAddress(miningPool) || !deployedAddress(arena)) throw new Error("Registry modules are not linked");
  const market = { address: materials, abi: materialsAbi, blockNumber } as const;
  const token = { address: sil, abi: silAbi, blockNumber } as const;
  const [code, materialsGenesis, materialsSil, engine, materialsMining, materialsArena, silGenesis, miningSil, source, fabBoards, fabMaterials, block] = await Promise.all([
    client.getCode({ address: materials, blockNumber }),
    client.readContract({ ...market, functionName: "genesis" }),
    client.readContract({ ...market, functionName: "sil" }),
    client.readContract({ ...market, functionName: "engine" }),
    client.readContract({ ...market, functionName: "mining" }),
    client.readContract({ ...market, functionName: "arena" }),
    client.readContract({ ...token, functionName: "genesis" }),
    client.readContract({ address: miningPool, abi: poolLinks, blockNumber, functionName: "sil" }),
    client.readContract({ address: miningPool, abi: miningConnectionsAbi, blockNumber, functionName: "source" }),
    client.readContract({ address: fab, abi: fabOccupancyAbi, blockNumber, functionName: "boards" }),
    client.readContract({ address: fab, abi: poolLinks, blockNumber, functionName: "materials" }),
    client.getBlock({ blockNumber }),
  ]);
  const linked =
    isAddressEqual(materialsGenesis, genesis) && isAddressEqual(silGenesis, genesis)
    && isAddressEqual(materialsSil, sil) && isAddressEqual(miningSil, sil)
    && isAddressEqual(engine, fab) && isAddressEqual(source, fab)
    && isAddressEqual(materialsMining, miningPool) && isAddressEqual(materialsArena, arena)
    && isAddressEqual(fabBoards, registry) && isAddressEqual(fabMaterials, materials);
  if (!code || code === "0x" || !linked) throw new Error("Materials links could not be verified");
  return {
    market, token, blockNumber, genesisState,
    starterOpen: genesisState === "live" && block.timestamp < genesisStartTime + 604_800n,
  };
}

export async function readMaterialQuote(id: bigint, account: Address = zeroAddress) {
  if (id < 1n || id > 6n) throw new Error("Invalid material");
  const { market, token, blockNumber, genesisState, starterOpen } = await readMaterialsContext();
  const connected = account !== zeroAddress;
  const starterBem = async () => {
    if (!starterOpen || !deployedAddress(addresses.bem)) return null;
    const bem = { address: addresses.bem, abi: bemAbi, blockNumber } as const;
    const [asset, decimals, price] = await Promise.all([
      client.readContract({ ...market, functionName: "bem" }),
      client.readContract({ ...bem, functionName: "decimals" }),
      client.readContract({ ...market, functionName: "starterBem" }),
    ]);
    if (!isAddressEqual(asset, bem.address) || decimals !== 8 || price === 0n) return null;
    const [balance, allowance] = connected ? await Promise.all([
      client.readContract({ ...bem, functionName: "balanceOf", args: [account] }),
      client.readContract({ ...bem, functionName: "allowance", args: [account, market.address] }),
    ]) : [null, null];
    return { address: bem.address, price, balance, allowance };
  };
  const [price, stock, balance, allowance, starterPrice, bem] = await Promise.all([
    client.readContract({ ...market, functionName: "quote", args: [id, account] }),
    connected ? client.readContract({ ...market, functionName: "balanceOf", args: [account, id] }) : null,
    connected ? client.readContract({ ...token, functionName: "balanceOf", args: [account] }) : null,
    connected ? client.readContract({ ...token, functionName: "allowance", args: [account, market.address] }) : null,
    client.readContract({ ...market, functionName: "starterOkb" }),
    starterBem().catch(() => null),
  ]);
  return { id, account, market, token, blockNumber, genesisState, starterOpen, price, stock, balance, allowance, starterPrice, bem };
}

export type MaterialQuote = Awaited<ReturnType<typeof readMaterialQuote>>;

export async function sendMaterialAction(action: "approve" | "buy" | "starter" | "starterBem" | "approveBem", terms: MaterialQuote, wallet: WalletConnection, current: () => WalletConnection | null) {
  if (!isAddressEqual(terms.account, wallet.account)) throw new Error("The wallet changed");
  await switchToXLayer(wallet.provider);
  await assertSigningSession(wallet, current);
  const account = wallet.account;
  const fresh = await readMaterialQuote(terms.id, account);
  if (fresh.genesisState !== "live" || !isAddressEqual(fresh.market.address, terms.market.address)) throw new Error("Materials temporarily unavailable");
  const market = { address: fresh.market.address, abi: fresh.market.abi, account } as const;
  const signer = createWalletClient({ account, chain: xLayer, transport: custom(wallet.provider, { retryCount: 0 }) });
  if (action === "approveBem" || action === "starterBem") {
    const { bem } = fresh;
    if (!bem || !terms.bem || !isAddressEqual(bem.address, terms.bem.address) || bem.price !== terms.bem.price
      || bem.balance === null || bem.balance < bem.price || bem.allowance === null) throw new Error("BEM starter terms changed");
    if (action === "approveBem") {
      if (bem.allowance >= bem.price) throw new Error("No BEM approval required");
      const { request, result } = await client.simulateContract({
        address: bem.address, abi: bemAbi, account, functionName: "approve", args: [market.address, bem.price],
      });
      if (!result) throw new Error("BEM approval is unavailable");
      await assertSigningSession(wallet, current);
      return signer.writeContract({ ...request, chain: xLayer });
    }
    if (bem.allowance < bem.price) throw new Error("BEM approval is required");
  }
  if (action === "starter" || action === "starterBem") {
    if (!fresh.starterOpen || (action === "starter" && (fresh.starterPrice === 0n || fresh.starterPrice !== terms.starterPrice))) {
      throw new Error("Starter terms changed");
    }
    const payBem = action === "starterBem";
    const { request } = await client.simulateContract({
      ...market, functionName: "mintGenesisStarterPack", args: [payBem], value: payBem ? 0n : fresh.starterPrice,
    });
    await assertSigningSession(wallet, current);
    return signer.writeContract({ ...request, chain: xLayer });
  }
  if (fresh.balance === null || fresh.balance < fresh.price || fresh.price > terms.price || fresh.allowance === null) throw new Error("Price or balance changed");
  if (action === "approve") {
    if (fresh.allowance >= fresh.price || fresh.balance < terms.price) throw new Error("No approval required");
    const { request, result } = await client.simulateContract({
      address: fresh.token.address, abi: fresh.token.abi, account, functionName: "approve", args: [market.address, terms.price],
    });
    if (!result) throw new Error("SIL approval is unavailable");
    await assertSigningSession(wallet, current);
    return signer.writeContract({ ...request, chain: xLayer });
  }
  if (fresh.allowance < fresh.price) throw new Error("SIL approval is required");
  const { request } = await client.simulateContract({ ...market, functionName: "buy", args: [terms.id, terms.price, false] });
  await assertSigningSession(wallet, current);
  return signer.writeContract({ ...request, chain: xLayer });
}
