import { useCallback, useEffect, useRef, useState } from "react";
import { type WalletConnection, type WalletKind, type WalletProvider, providerFromBrowser, switchToXLayer, transactionMessage, walletAccount, walletAnnouncement, walletChainId } from "@/lib/prelaunchWallet";

export function usePrelaunchWallet(switchChainOnConnect: boolean) {
  const [connection, setConnection] = useState<WalletConnection | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const current = useRef<WalletConnection | null>(null);
  const pending = useRef(false);
  const announced = useRef<Partial<Record<WalletKind, WalletProvider>>>({});

  const update = useCallback((session: WalletConnection | null) => {
    current.current = session;
    setConnection(session);
  }, []);

  useEffect(() => {
    const discover = (event: Event) => {
      const wallet = walletAnnouncement(event);
      if (wallet) announced.current[wallet.kind] = wallet.provider;
    };
    window.addEventListener("eip6963:announceProvider", discover);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    return () => window.removeEventListener("eip6963:announceProvider", discover);
  }, []);

  const provider = connection?.provider;
  useEffect(() => {
    if (!provider) return;
    const accountsChanged = (accounts: unknown) => {
      const session = current.current;
      if (!session || session.provider !== provider) return;
      const account = walletAccount(accounts);
      setError("");
      update(account ? { ...session, account } : null);
    };
    const chainChanged = (chain: string) => {
      const session = current.current;
      if (!session || session.provider !== provider) return;
      setError("");
      update({ ...session, chainId: walletChainId(chain) });
    };
    const disconnect = () => {
      if (current.current?.provider === provider) update(null);
    };
    provider.on?.("accountsChanged", accountsChanged);
    provider.on?.("chainChanged", chainChanged);
    provider.on?.("disconnect", disconnect);
    return () => {
      provider.removeListener?.("accountsChanged", accountsChanged);
      provider.removeListener?.("chainChanged", chainChanged);
      provider.removeListener?.("disconnect", disconnect);
    };
  }, [provider, update]);

  async function connect(kind: WalletKind) {
    if (pending.current) return;
    setError("");
    const provider = providerFromBrowser(kind, announced.current);
    if (!provider || typeof provider.request !== "function") {
      setError(`Open this page with ${kind === "okx" ? "OKX Wallet" : "MetaMask"} installed to connect.`);
      return;
    }
    pending.current = true;
    setBusy(true);
    try {
      const account = walletAccount(await provider.request({ method: "eth_requestAccounts" }));
      if (!account) {
        setError("The wallet did not share an account.");
        return;
      }
      const chainId = walletChainId(await provider.request({ method: "eth_chainId" }));
      update({ provider, account, chainId, kind });
      if (switchChainOnConnect) {
        const target = await switchToXLayer(provider);
        const session = current.current;
        if (session?.provider === provider) update({ ...session, chainId: target });
      }
    } catch (error) {
      setError(transactionMessage(error, "Wallet connection or X Layer switch was unavailable."));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function switchChain() {
    const wallet = current.current;
    if (!wallet || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const chainId = await switchToXLayer(wallet.provider);
      const session = current.current;
      if (session?.provider === wallet.provider) update({ ...session, chainId });
    } catch (error) {
      setError(transactionMessage(error, "Use your wallet to choose X Layer Mainnet (196)."));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function disconnect() {
    setError("");
    update(null);
  }

  return { connection, current, error, busy, connect, switchChain, disconnect };
}
