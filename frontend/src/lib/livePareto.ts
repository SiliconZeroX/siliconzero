import {
  type Address, type Hex, bytesToHex, createWalletClient, custom, encodeAbiParameters, isAddress,
  isAddressEqual, isHex, keccak256, parseAbi, parseUnits, stringToHex, zeroAddress, zeroHash,
} from "viem";
import { xLayer, xLayerClient as client } from "@/config/chains";
import { fabOccupancyAbi, miningConnectionsAbi } from "./abis";
import { readLiveSnapshot, requireLiveDeployment, type LiveSnapshot } from "./prelaunchClient";
import { switchToXLayer, walletAccount, walletChainId, type WalletConnection } from "./prelaunchWallet";

const MUL_TRACK = keccak256(stringToHex("PoD-Mul4x6"));
const MAX_GATES = 384;
const HEADER = "0x5441504e455401000000000a0000000a";
export const MAX_MUL_NETLIST_BYTES = 16 + 7 * MAX_GATES;

const paretoSetting = process.env.NEXT_PUBLIC_PARETO_ADDRESS?.trim();
const mulVerifierSetting = process.env.NEXT_PUBLIC_MUL_VERIFIER_ADDRESS?.trim();
const mulVerifierHash = process.env.NEXT_PUBLIC_MUL_VERIFIER_CODE_HASH?.trim().toLowerCase();
export const liveParetoConfigured = Boolean(paretoSetting);

const paretoAbi = parseAbi([
  "function boards() view returns (address)", "function fab() view returns (address)",
  "function mining() view returns (address)", "function sil() view returns (address)",
  "function verifier() view returns (address)",
  "function frontierOf(bytes32 track) view returns (bytes32[])",
  "function blueprints(bytes32 fingerprint) view returns (address author, bytes32 track, (uint32 gates, uint32 depth, uint32 area) point, uint256 price, bool listed)",
  "function superseded(bytes32 fingerprint) view returns (bool)",
  "function licensed(bytes32 fingerprint, address buyer) view returns (bool)",
  "function verifyAndSubmit(bytes32 track, bytes netlist) returns (bytes32 fingerprint)",
  "function listBlueprint(bytes32 fingerprint, uint256 price, bool listed)",
  "function buyBlueprint(bytes32 fingerprint, uint256 maxPrice)",
]);
const fabLinksAbi = parseAbi(["function pareto() view returns (address)", "function sil() view returns (address)"]);
const genesisLinksAbi = parseAbi(["function pareto() view returns (address)", "function sil() view returns (address)"]);
const silAbi = parseAbi([
  "function genesis() view returns (address)",
  "function balanceOf(address account) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 value) returns (bool)",
]);
const routerAbi = parseAbi(["function verifiers(bytes32 track) view returns (address)"]);
const mulVerifierAbi = parseAbi([
  "function TRACK() view returns (bytes32)", "function MAX_GATES() view returns (uint256)",
  "function verify(bytes32 track, bytes netlist) view returns (bytes32 structuralHash, uint32 gates, uint32 depth, uint32 area)",
]);

type LiveParetoContext = { address: Address; sil: Address; verifier: Address; mulVerifier: Address | null; blockNumber: bigint; genesisState: LiveSnapshot["genesisState"] };
export type LiveBlueprint = { fingerprint: Hex; author: Address; gates: number; depth: number; area: number; price: bigint; listed: boolean };
type PurchaseTerms = Pick<LiveBlueprint, "fingerprint" | "author" | "price">;
export type LivePurchaseQuote = { balance: bigint; allowance: bigint; licensed: boolean; spender: Address };
export type LiveMulDesign = Pick<LiveBlueprint, "fingerprint" | "gates" | "depth" | "area"> & { netlist: Hex };
export type LiveParetoFrontier = LiveParetoContext & { designs: LiveBlueprint[] };
export type LiveParetoAction =
  | { type: "submit"; design: LiveMulDesign }
  | { type: "list"; fingerprint: Hex; price: bigint; listed: boolean }
  | { type: "approve"; design: PurchaseTerms }
  | { type: "buy"; design: PurchaseTerms };

const validAddress = (value: string | undefined): value is Address => Boolean(value && isAddress(value) && !isAddressEqual(value, zeroAddress));
const hasCode = (value: Hex | undefined): value is Hex => Boolean(value && value !== "0x");

async function readLiveParetoContext(): Promise<LiveParetoContext> {
  const { registry, genesis } = requireLiveDeployment();
  if (!validAddress(paretoSetting) || !genesis) throw new Error("Missing configured Pareto contract or Genesis vault.");
  const { blockNumber, miningPool, genesisState } = await readLiveSnapshot();
  if (!validAddress(miningPool) || genesisState === "unconfigured") throw new Error("Unverified Genesis or mining pool.");

  const address = paretoSetting;
  const pareto = { address, abi: paretoAbi, blockNumber } as const;
  const genesisContract = { address: genesis, abi: genesisLinksAbi, blockNumber } as const;
  const [code, boards, fab, mining, sil, verifier, genesisPareto, genesisSil, miningFab] = await Promise.all([
    client.getCode({ address, blockNumber }),
    client.readContract({ ...pareto, functionName: "boards" }),
    client.readContract({ ...pareto, functionName: "fab" }),
    client.readContract({ ...pareto, functionName: "mining" }),
    client.readContract({ ...pareto, functionName: "sil" }),
    client.readContract({ ...pareto, functionName: "verifier" }),
    client.readContract({ ...genesisContract, functionName: "pareto" }),
    client.readContract({ ...genesisContract, functionName: "sil" }),
    client.readContract({ address: miningPool, abi: miningConnectionsAbi, functionName: "source", blockNumber }),
  ]);
  if (!hasCode(code) || ![fab, sil, verifier].every(validAddress) || !isAddressEqual(boards, registry)
    || !isAddressEqual(mining, miningPool) || !isAddressEqual(miningFab, fab) || !isAddressEqual(genesisPareto, address)
    || !isAddressEqual(genesisSil, sil)) throw new Error("Pareto contract links could not be verified.");

  const fabContract = { address: fab, abi: fabOccupancyAbi, blockNumber } as const;
  const [fabCode, fabBoards, fabMining, fabPareto, fabSil, silGenesis, verifierCode] = await Promise.all([
    client.getCode({ address: fab, blockNumber }), client.readContract({ ...fabContract, functionName: "boards" }),
    client.readContract({ ...fabContract, functionName: "mining" }),
    client.readContract({ address: fab, abi: fabLinksAbi, functionName: "pareto", blockNumber }),
    client.readContract({ address: fab, abi: fabLinksAbi, functionName: "sil", blockNumber }),
    client.readContract({ address: sil, abi: silAbi, functionName: "genesis", blockNumber }),
    client.getCode({ address: verifier, blockNumber }),
  ]);
  if (!hasCode(fabCode) || !hasCode(verifierCode) || !isAddressEqual(fabBoards, registry) || !isAddressEqual(fabMining, mining)
    || !isAddressEqual(fabPareto, address) || !isAddressEqual(fabSil, sil) || !isAddressEqual(silGenesis, genesis)) {
    throw new Error("Fab or SIL contract links could not be verified.");
  }

  let mulVerifier: Address | null = null;
  if (validAddress(mulVerifierSetting) && mulVerifierHash && /^0x[0-9a-f]{64}$/.test(mulVerifierHash)) {
    const resolved = isAddressEqual(verifier, mulVerifierSetting) ? verifier : await client.readContract({
      address: verifier, abi: routerAbi, functionName: "verifiers", args: [MUL_TRACK], blockNumber,
    });
    if (isAddressEqual(resolved, mulVerifierSetting)) {
      const leaf = { address: resolved, abi: mulVerifierAbi, blockNumber } as const;
      const [leafCode, track, maximum] = await Promise.all([
        isAddressEqual(resolved, verifier) ? verifierCode : client.getCode({ address: resolved, blockNumber }),
        client.readContract({ ...leaf, functionName: "TRACK" }),
        client.readContract({ ...leaf, functionName: "MAX_GATES" }),
      ]);
      if (hasCode(leafCode) && keccak256(leafCode) === mulVerifierHash && track === MUL_TRACK && maximum === BigInt(MAX_GATES)) {
        mulVerifier = resolved;
      }
    }
  }
  return { address, sil, verifier, mulVerifier, blockNumber, genesisState };
}

async function readBlueprint(context: LiveParetoContext, fingerprint: Hex): Promise<LiveBlueprint | null> {
  const contract = { address: context.address, abi: paretoAbi, args: [fingerprint], blockNumber: context.blockNumber } as const;
  const [author, track, point, price, listed] = await client.readContract({ ...contract, functionName: "blueprints" });
  return author === zeroAddress || track !== MUL_TRACK ? null : { fingerprint, author, ...point, price, listed };
}

async function quotePurchase(context: LiveParetoContext, terms: PurchaseTerms, buyer: Address): Promise<LivePurchaseQuote> {
  if (!context.mulVerifier || context.genesisState !== "live" || isAddressEqual(terms.author, buyer)) throw new Error("Purchase unavailable.");
  const { address: spender, sil, blockNumber } = context;
  const market = { address: spender, abi: paretoAbi, blockNumber } as const;
  const token = { address: sil, abi: silAbi, blockNumber } as const;
  const [design, superseded, licensed, balance, allowance] = await Promise.all([
    readBlueprint(context, terms.fingerprint),
    client.readContract({ ...market, functionName: "superseded", args: [terms.fingerprint] }),
    client.readContract({ ...market, functionName: "licensed", args: [terms.fingerprint, buyer] }),
    client.readContract({ ...token, functionName: "balanceOf", args: [buyer] }),
    client.readContract({ ...token, functionName: "allowance", args: [buyer, spender] }),
  ]);
  if (!design?.listed || superseded || design.price === 0n || design.price !== terms.price || !isAddressEqual(design.author, terms.author)) {
    throw new Error("The design listing changed.");
  }
  return { balance, allowance, licensed, spender };
}

export async function readLivePurchaseQuote(terms: PurchaseTerms, buyer: Address) {
  return quotePurchase(await readLiveParetoContext(), terms, buyer);
}

export async function readLiveParetoFrontier(): Promise<LiveParetoFrontier> {
  const context = await readLiveParetoContext();
  if (!context.mulVerifier) return { ...context, designs: [] };
  const fingerprints = await client.readContract({
    address: context.address, abi: paretoAbi, functionName: "frontierOf", args: [MUL_TRACK], blockNumber: context.blockNumber,
  });
  if (fingerprints.length > 12 || new Set(fingerprints).size !== fingerprints.length) throw new Error("Invalid Pareto frontier.");
  const designs = await Promise.all(fingerprints.map((fingerprint) => readBlueprint(context, fingerprint)));
  if (designs.some((design) => design === null)) throw new Error("Incomplete Pareto frontier.");
  return { ...context, designs: designs.filter((design) => design !== null) };
}

export function parseMulNetlist(bytes: Uint8Array): Hex {
  if (bytes.length < 86 || bytes.length > MAX_MUL_NETLIST_BYTES || (bytes.length - 16) % 7 !== 0
    || bytesToHex(bytes.subarray(0, 16)) !== HEADER) throw new Error("Invalid PoD-Mul4x6 TAPNET input.");
  return bytesToHex(bytes);
}

export function parseBlueprintPrice(price: string) {
  if (!/^\d{1,59}(?:\.\d{1,18})?$/.test(price)) throw new Error("Invalid SIL price.");
  const wei = parseUnits(price, 18);
  if (wei === 0n || wei >= 1n << 256n) throw new Error("Invalid SIL price.");
  return wei;
}

async function verifyMul(netlist: Hex, context: LiveParetoContext): Promise<LiveMulDesign> {
  if (!context.mulVerifier) throw new Error("The PoD verifier could not be authenticated.");
  const verify = (address: Address) => client.readContract({
    address, abi: mulVerifierAbi, functionName: "verify", args: [MUL_TRACK, netlist], blockNumber: context.blockNumber,
  });
  const [leaf, routed] = await Promise.all([
    verify(context.mulVerifier),
    isAddressEqual(context.verifier, context.mulVerifier) ? null : verify(context.verifier),
  ]);
  if (routed && !leaf.every((field, i) => field === routed[i])) throw new Error("The approved verifier and routed result disagree.");
  const [hash, gates, depth, area] = leaf;
  if (hash === zeroHash || gates === 0 || depth === 0 || area === 0) throw new Error("Invalid design verification.");
  const fingerprint = keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "bytes32" }], [MUL_TRACK, hash]));
  return { fingerprint, gates, depth, area, netlist };
}

export async function verifyLiveMulDesign(netlist: Hex) {
  const context = await readLiveParetoContext();
  return verifyMul(netlist, context);
}

async function assertAccount(connection: WalletConnection, current: () => WalletConnection | null) {
  const [accounts, chain] = await Promise.all([
    connection.provider.request({ method: "eth_accounts" }), connection.provider.request({ method: "eth_chainId" }),
  ]);
  const account = walletAccount(accounts);
  const session = current();
  if (!account || !session || session.provider !== connection.provider || !isAddressEqual(session.account, connection.account)
    || !isAddressEqual(account, connection.account) || walletChainId(chain) !== xLayer.id) throw new Error("Wallet account or network changed.");
}

export async function sendLiveParetoAction(action: LiveParetoAction, connection: WalletConnection, current: () => WalletConnection | null) {
  const session = current();
  if (!session || session.provider !== connection.provider || !isAddressEqual(session.account, connection.account)) throw new Error("Wallet account changed.");
  await switchToXLayer(connection.provider);
  const context = await readLiveParetoContext();
  if (!context.mulVerifier) {
    throw new Error("The PoD verifier could not be authenticated.");
  }
  const contract = { address: context.address, abi: paretoAbi, account: connection.account, blockNumber: context.blockNumber } as const;
  const signer = createWalletClient({ account: connection.account, chain: xLayer, transport: custom(connection.provider, { retryCount: 0 }) });

  if (action.type === "submit") {
    const result = await client.simulateContract({ ...contract, functionName: "verifyAndSubmit", args: [MUL_TRACK, action.design.netlist] });
    if (result.result !== action.design.fingerprint) throw new Error("The verified design fingerprint changed.");
    await assertAccount(connection, current);
    return signer.writeContract({ ...result.request, chain: xLayer });
  }

  if (action.type === "approve" || action.type === "buy") {
    const quote = await quotePurchase(context, action.design, connection.account);
    const { fingerprint, price } = action.design;
    if (quote.licensed || quote.balance < price) throw new Error("A new license and sufficient SIL are required.");
    if (action.type === "approve") {
      if (quote.allowance >= price) throw new Error("The existing allowance already covers this purchase.");
      const { request, result } = await client.simulateContract({
        ...contract, address: context.sil, abi: silAbi, functionName: "approve", args: [context.address, price],
      });
      if (!result) throw new Error("The SIL approval could not be simulated.");
      await assertAccount(connection, current);
      return signer.writeContract({ ...request, chain: xLayer });
    }
    if (quote.allowance < price) throw new Error("The current SIL allowance is insufficient.");
    const { request } = await client.simulateContract({ ...contract, functionName: "buyBlueprint", args: [fingerprint, price] });
    await assertAccount(connection, current);
    return signer.writeContract({ ...request, chain: xLayer });
  }

  if (!isHex(action.fingerprint) || action.fingerprint.length !== 66 || action.price < 0n || (action.listed && action.price === 0n)) {
    throw new Error("Invalid listing terms.");
  }
  const design = await readBlueprint(context, action.fingerprint);
  if (!design || !isAddressEqual(design.author, connection.account)) throw new Error("Only the current design author may change its listing.");
  const { request } = await client.simulateContract({ ...contract, functionName: "listBlueprint", args: [action.fingerprint, action.price, action.listed] });
  await assertAccount(connection, current);
  return signer.writeContract({ ...request, chain: xLayer });
}
