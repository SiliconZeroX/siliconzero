import { type Address, type EIP1193Provider, type Hash, createWalletClient, custom, getAddress, isAddress, isAddressEqual, numberToHex } from "viem";
import { xLayer, xLayerClient as client } from "@/config/chains";
import { test1RegistryAbi } from "./abis";
import { LiveRegistryError, readLiveSnapshot, readLiveToken, requireLiveDeployment } from "./prelaunchClient";

export type WalletKind = "okx" | "metamask";
export type WalletProvider = Pick<EIP1193Provider, "request"> & Partial<Pick<EIP1193Provider, "on" | "removeListener">> & {
  isMetaMask?: boolean;
  isOkxWallet?: boolean;
  isOKExWallet?: boolean;
};
export type WalletConnection = { provider: WalletProvider; account: Address; chainId: number | null; kind: WalletKind };
export type RegistryAction =
  | { type: "stake"; tokenId: bigint }
  | { type: "mpw"; tokenId: bigint; open: boolean; feeBps: number }
  | { type: "unregister"; tokenId: bigint; version: number }
  | { type: "sync"; tokenId: bigint; version: number; owner: Address };

type InjectedWindow = Window & {
  okxwallet?: WalletProvider & { ethereum?: WalletProvider };
  ethereum?: WalletProvider & { providers?: WalletProvider[] };
};

const chainHex = numberToHex(xLayer.id);

export function walletAccount(accounts: unknown): Address | null {
  if (!Array.isArray(accounts) || typeof accounts[0] !== "string" || !isAddress(accounts[0], { strict: false })) return null;
  return getAddress(accounts[0]);
}

export function walletChainId(chain: unknown): number | null {
  if (typeof chain !== "string" || !/^0x[0-9a-f]+$/i.test(chain)) return null;
  const decoded = Number(chain);
  return Number.isSafeInteger(decoded) ? decoded : null;
}

export function providerFromBrowser(kind: WalletKind, announced: Partial<Record<WalletKind, WalletProvider>>) {
  const injected = window as InjectedWindow;
  if (announced[kind]) return announced[kind];
  const legacy = [...(injected.ethereum?.providers ?? []), injected.ethereum].filter((entry): entry is WalletProvider => Boolean(entry));
  if (kind === "okx") return injected.okxwallet?.ethereum ?? injected.okxwallet ?? legacy.find((provider) => provider.isOkxWallet || provider.isOKExWallet);
  return legacy.find((provider) => provider.isMetaMask && !provider.isOkxWallet && !provider.isOKExWallet);
}

export function walletAnnouncement(event: Event) {
  if (!(event instanceof CustomEvent)) return null;
  const { info, provider } = event.detail ?? {};
  if (typeof info?.rdns !== "string" || typeof provider?.request !== "function") return null;
  const rdns = info.rdns.toLowerCase();
  const kind: WalletKind | null = rdns === "io.metamask" ? "metamask" : /(^|\.)(okx|okex)(\.|$)/.test(rdns) ? "okx" : null;
  return kind ? { kind, provider: provider as WalletProvider } : null;
}

export function hasErrorCode(error: unknown, code: number, depth = 0): boolean {
  if (!error || typeof error !== "object" || depth >= 5) return false;
  const fault = error as { code?: number; cause?: unknown; data?: { originalError?: unknown } };
  return fault.code === code || hasErrorCode(fault.cause, code, depth + 1) || hasErrorCode(fault.data?.originalError, code, depth + 1);
}

export function transactionMessage(error: unknown, fallback: string) {
  if (error instanceof LiveRegistryError) return error.message;
  if (hasErrorCode(error, 4001)) return "The wallet request was declined.";
  if (hasErrorCode(error, -32002)) return "A wallet request is already pending. Open your wallet to respond.";
  return fallback;
}

export async function switchToXLayer(provider: WalletProvider) {
  if (walletChainId(await provider.request({ method: "eth_chainId" })) === xLayer.id) return xLayer.id;
  const requestSwitch = () => provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: chainHex }] });
  try {
    await requestSwitch();
  } catch (error) {
    if (!hasErrorCode(error, 4902)) throw error;
    await provider.request({ method: "wallet_addEthereumChain", params: [{
      chainId: chainHex,
      chainName: xLayer.name,
      nativeCurrency: xLayer.nativeCurrency,
      rpcUrls: [...xLayer.rpcUrls.default.http],
      blockExplorerUrls: [xLayer.blockExplorers.default.url],
    }] });
    if (walletChainId(await provider.request({ method: "eth_chainId" })) !== xLayer.id) await requestSwitch();
  }
  const chain = walletChainId(await provider.request({ method: "eth_chainId" }));
  if (chain !== xLayer.id) throw new LiveRegistryError("Select X Layer Mainnet (196) in your wallet.");
  return chain;
}

export async function assertSigningSession(connection: WalletConnection, current: () => WalletConnection | null) {
  const [accounts, chain] = await Promise.all([
    connection.provider.request({ method: "eth_accounts" }),
    connection.provider.request({ method: "eth_chainId" }),
  ]);
  const account = walletAccount(accounts);
  const session = current();
  if (!account || !session || session.provider !== connection.provider || !isAddressEqual(session.account, account)
    || !isAddressEqual(account, connection.account)) throw new LiveRegistryError("The selected wallet account changed. Verify your Test1 again.");
  if (walletChainId(chain) !== xLayer.id) throw new LiveRegistryError("Switch your wallet to X Layer Mainnet (196) before signing.");
}

export async function sendRegistryAction(action: RegistryAction, connection: WalletConnection, current: () => WalletConnection | null, readyToSign: () => void) {
  await assertSigningSession(connection, current);
  const snapshot = await readLiveSnapshot();
  const token = await readLiveToken(action.tokenId, snapshot.blockNumber);
  if (action.type !== "sync" && !isAddressEqual(token.owner, connection.account)) throw new LiveRegistryError("The wallet must still own this Test1 before signing.");
  if (action.type === "sync" && (!token.stale || token.version !== action.version || !isAddressEqual(token.owner, action.owner))) {
    throw new LiveRegistryError("Outdated registration changed. Recheck before synchronizing.");
  }
  if (action.type === "unregister" && (!token.active || action.version !== token.version)) {
    throw new LiveRegistryError("This registration has changed. Recheck your assets.");
  }
  if (action.type === "stake" && token.active) throw new LiveRegistryError("This Test1 is already registered by the current holder.");
  if (action.type === "mpw" && (!token.active || !Number.isInteger(action.feeBps) || action.feeBps < 1_000 || action.feeBps > 1_500)) {
    throw new LiveRegistryError("MPW configuration requires an active Test1 and a whole fee from 1000 to 1500 bps.");
  }

  const { registry } = requireLiveDeployment();
  const contract = { address: registry, abi: test1RegistryAbi, account: connection.account };
  const signer = createWalletClient({ account: connection.account, chain: xLayer, transport: custom(connection.provider, { retryCount: 0 }) });
  const confirmSession = async () => {
    await assertSigningSession(connection, current);
    readyToSign();
  };
  if (action.type === "stake") {
    const { request } = await client.simulateContract({ ...contract, functionName: "softStake", args: [action.tokenId] });
    await confirmSession();
    return signer.writeContract({ ...request, chain: xLayer });
  }
  if (action.type === "sync") {
    const { request, result } = await client.simulateContract({ ...contract, functionName: "syncBoard", args: [action.tokenId] });
    if (!result) throw new LiveRegistryError("The registration is already synchronized.");
    await confirmSession();
    return signer.writeContract({ ...request, chain: xLayer });
  }
  if (action.type === "unregister") {
    const { request } = await client.simulateContract({ ...contract, functionName: "unregister", args: [action.tokenId] });
    await confirmSession();
    return signer.writeContract({ ...request, chain: xLayer });
  }
  const { request } = await client.simulateContract({ ...contract, functionName: "setMpwConfig", args: [action.tokenId, action.open, action.feeBps] });
  await confirmSession();
  return signer.writeContract({ ...request, chain: xLayer });
}

export async function waitForRegistryReceipt(hash: Hash) {
  let replaced = false;
  const receipt = await client.waitForTransactionReceipt({ hash, confirmations: 1, timeout: 60_000, onReplaced: ({ reason }) => { replaced = reason !== "repriced"; } });
  return { receipt, replaced };
}
