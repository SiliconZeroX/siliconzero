import { ArrowRight, ArrowUpRight, Binary, CircuitBoard, Clock3, RefreshCw, ShieldCheck, Wallet } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { type Hash, isAddressEqual, parseEventLogs } from "viem";
import { TCT1_ADDRESS, xLayer } from "@/config/chains";
import { liveDeployment } from "@/config/prelaunch";
import { test1UnregisteredEvent } from "@/lib/abis";
import { useLocale } from "@/lib/locale";
import { type LiveSnapshot, type LiveToken, type WalletTest1, readLiveSnapshot, readLiveToken, readWalletTest1 } from "@/lib/prelaunchClient";
import { type RegistryAction, type WalletConnection, hasErrorCode, sendRegistryAction, switchToXLayer, transactionMessage, waitForRegistryReceipt } from "@/lib/prelaunchWallet";
import { readTest1Netlist, TEST1_COLLECTION, type NetlistProof } from "@/lib/tapeNetlist";
import { readCachedWalletIds, saveWalletIds } from "@/lib/walletTest1Cache";
import { TapeNetlistProof } from "./TapeNetlistProof";
import { BoardPortfolio, Test1RuleReadout } from "./Test1RuleReadout";
import { matchesProfile, summarizeActiveBoards, test1Rules } from "@/lib/test1Rules";
import { BoardHistory, RegistryInsights, useBoardReport, WalletActivity } from "./RegistryInsights";
import type { usePrelaunchWallet } from "./usePrelaunchWallet";
import { Empty, SectionTitle, shortAddress, Stat } from "./ui";

type WalletSession = ReturnType<typeof usePrelaunchWallet>;

const canonical = TCT1_ADDRESS.toLowerCase() === TEST1_COLLECTION;
const explorer = xLayer.blockExplorers.default.url;

export function useRegistrySnapshot(enabled: boolean) {
  const [snapshot, setSnapshot] = useState<LiveSnapshot>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(enabled);
  const revision = useRef(0);
  const invalidate = useCallback(() => { ++revision.current; }, []);
  const refresh = useCallback(async () => {
    if (!enabled) return undefined;
    const serial = ++revision.current;
    setLoading(true);
    try {
      const latest = await readLiveSnapshot();
      if (serial === revision.current) {
        setSnapshot(latest);
        setError("");
      }
      return latest;
    } catch (fault) {
      if (serial === revision.current) {
        setSnapshot(undefined);
        setError(transactionMessage(fault, "Unable to verify the X Layer contracts. Refresh to retry."));
      }
      return undefined;
    } finally {
      if (serial === revision.current) setLoading(false);
    }
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    void refresh();
    const interval = window.setInterval(() => void refresh(), 25_000);
    return () => { invalidate(); window.clearInterval(interval); };
  }, [enabled, invalidate, refresh]);
  return { snapshot, error, loading, refresh };
}

export function WalletButtons({ wallet, live }: { wallet: WalletSession; live: boolean }) {
  const { t } = useLocale();
  const { connection, busy, error } = wallet;
  return <>
    {connection ? <div className="inline-actions">
      <details>
        <summary className="cursor-pointer rounded-sm text-xs leading-6 text-slate-300 hover:text-white">
          {t("已连接", "Connected")} <strong title={connection.account}>{shortAddress(connection.account)}</strong> · {connection.chainId === xLayer.id ? "X Layer (196)" : connection.chainId ? t(`链 ${connection.chainId}`, `Chain ${connection.chainId}`) : "—"}
        </summary>
        <button className="button button-secondary mt-2" type="button" disabled={busy} onClick={wallet.disconnect}>{t("断开钱包", "Disconnect wallet")}</button>
      </details>
      {live && connection.chainId !== xLayer.id && <button className="button button-secondary" type="button" disabled={busy} onClick={() => void wallet.switchChain()}>{t("切换到 X Layer", "Switch to X Layer")}</button>}
    </div> : <div className="inline-actions">
      <button className="button button-primary" type="button" disabled={busy} onClick={() => void wallet.connect("okx")}><Wallet size={16} />{t("连接 OKX 钱包", "Connect OKX Wallet")}</button>
      <button className="button button-secondary" type="button" disabled={busy} onClick={() => void wallet.connect("metamask")}><Wallet size={16} />{t("连接 MetaMask", "Connect MetaMask")}</button>
    </div>}
    {busy && <p className="read-only-callout" role="status">{t("请在钱包中确认连接或网络切换。", "Respond to the connection or network prompt in your wallet.")}</p>}
    {error && <p className="inline-error" role="alert">{error}</p>}
  </>;
}

function formatGenesisTime(value: bigint) {
  if (value <= 0n || value > 253_402_300_799n) return "—";
  return `${new Date(Number(value) * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}


type WalletLookup = { account: WalletConnection["account"]; result?: WalletTest1; loading: boolean };
type Failure = "declined" | "walletBusy" | "reverted" | "replaced" | "failed" | "unchanged";
type Transaction = {
  account: WalletConnection["account"];
  action: RegistryAction;
  phase: "checking" | "switching" | "wallet" | "submitted" | "confirmed" | "failed";
  hash?: Hash;
  failure?: Failure;
  waitingForReceipt?: boolean;
};
type QueueProgress = { index: number; total: number; tokenId: bigint };
const TEST1_MARKET = "https://web3.okx.com/nft/collection/xlayer/tapecode-test1";

function sameWallet(current: WalletConnection | null, expected: WalletConnection) {
  return current?.provider === expected.provider && current.account === expected.account;
}

function MpwOptions({ token, disabled, onSubmit }: {
  token: LiveToken; disabled: boolean; onSubmit: (action: RegistryAction) => void;
}) {
  const { t } = useLocale();
  const [open, setOpen] = useState(token.marketOpen);
  const [fee, setFee] = useState(String(token.feeBps));
  const feeBps = Number(fee);
  const validFee = /^\d{4}$/.test(fee) && feeBps >= 1000 && feeBps <= 1500;
  return <form className="live-mpw-form" onSubmit={(event) => {
    event.preventDefault();
    if (validFee && !disabled) onSubmit({ type: "mpw", tokenId: token.tokenId, open, feeBps });
  }}>
    <label className="check-card"><input type="checkbox" checked={open} onChange={(event) => setOpen(event.target.checked)} disabled={disabled} />{t("开放 MPW 槽位", "Open MPW slots")}</label>
    <label className="field">{t("MPW 费率（基点）", "MPW fee (bps)")}<input type="number" min={1000} max={1500} step={1} value={fee} onChange={(event) => setFee(event.target.value)} disabled={disabled} required /></label>
    <button type="submit" className="button button-primary" disabled={disabled || !validFee}>{t("保存 MPW 设置", "Save MPW configuration")}</button>
  </form>;
}

function RegistryProgress({ transaction, onCheck }: { transaction: Transaction; onCheck: () => void }) {
  const { t } = useLocale();
  const failures = {
    unchanged: t("交易已确认，但没有相应的登记移除记录，请刷新复核。", "Confirmed without a matching removal event. Refresh to check the registration."),
    declined: t("已取消钱包签名。", "The wallet request was declined."),
    walletBusy: t("钱包有待确认的请求，请在钱包里处理。", "Open your wallet to respond to the pending request."),
    reverted: t("这笔交易已在链上回退。", "The transaction reverted on-chain."),
    replaced: t("钱包已替换或取消这笔交易。", "The wallet replaced or cancelled this transaction."),
    failed: t("交易未提交。请核对钱包、网络和持仓后重试。", "The transaction was not submitted. Check your wallet, network, and ownership before retrying."),
  };
  const message = {
    checking: t("正在复核链上持仓…", "Rechecking ownership on X Layer…"),
    switching: t("请在钱包中切换到 X Layer…", "Switch to X Layer in your wallet…"),
    wallet: t("等待钱包签名", "Waiting for wallet signature"),
    submitted: transaction.waitingForReceipt
      ? t("交易已提交，等待 RPC 回执。", "Submitted. Waiting for the RPC receipt.")
      : t("X Layer 打包中", "Confirming on X Layer"),
    confirmed: {
      stake: t("登记成功", "Registration confirmed"),
      mpw: t("MPW 设置已保存", "MPW settings saved"),
      unregister: t("已取消登记", "Registration removed"),
      sync: t(`#${transaction.action.tokenId} 已同步`, `#${transaction.action.tokenId} synchronized`),
    }[transaction.action.type],
    failed: failures[transaction.failure ?? "failed"],
  }[transaction.phase];
  return <div className={"live-transaction " + (transaction.phase === "failed" ? "inline-error" : "")} role={transaction.phase === "failed" ? "alert" : "status"}>
    <p>{message}</p>
    {transaction.hash && <a href={`https://www.oklink.com/x-layer/evm/tx/${transaction.hash}`} target="_blank" rel="noreferrer">{t("查看 OKLink 交易", "View transaction on OKLink")} <ArrowUpRight size={14} /></a>}
    {transaction.waitingForReceipt && <button className="button button-secondary" type="button" onClick={onCheck}>{t("查询交易回执", "Check transaction receipt")}</button>}
  </div>;
}

export function LiveRegistryPanel({ wallet, registry, onVerifiedProof, onWalletProof, render }: {
  wallet: WalletSession;
  registry: ReturnType<typeof useRegistrySnapshot>;
  onVerifiedProof: (proof: NetlistProof) => void;
  onWalletProof?: (proof: NetlistProof | undefined) => void;
  render: (panels: { assets: ReactNode; verification: ReactNode; network: ReactNode; registryStats: ReactNode;
    verified?: { active: number; stale: number; weight?: number } }) => ReactNode;
}) {
  const { locale, t } = useLocale();
  const { connection, current: walletCurrent } = wallet;
  const { snapshot, error, loading, refresh } = registry;
  const boardStats = useBoardReport(snapshot);
  const account = connection?.account;
  const registryReady = Boolean(snapshot);
  const [lookup, setLookup] = useState<WalletLookup>();
  const [lookupRevision, setLookupRevision] = useState(0);
  const forceLookup = useRef(false);
  const proofRequest = useRef<AbortController | null>(null);
  const [proofStatus, setProofStatus] = useState<{ tokenId: bigint; phase: "loading" | "verified" | "failed" }>();
  const [inspection, setInspection] = useState<{ token: LiveToken; block: bigint }>();
  const [conflicts, setConflicts] = useState<ReadonlySet<bigint>>(new Set());
  const [checking, setChecking] = useState(false);
  const [inspectError, setInspectError] = useState(false);
  const [transactions, setTransactions] = useState<Record<string, Transaction>>({});
  const [running, setRunning] = useState(false);
  const [queue, setQueue] = useState<QueueProgress>();
  const pendingAction = useRef(false);
  const unconfirmed = useRef<Transaction | undefined>(undefined);
  const inspectionRevision = useRef(0);

  const inventoryLookup = lookup?.account === account ? lookup : undefined;
  const inventory = inventoryLookup?.result;
  const tokens = inventory?.tokens ?? [];
  const inspected = inspection?.token;
  // A later inventory scan takes precedence over a previously typed ID.
  // Never present an obsolete register button after a transfer or activation.
  const wasMine = inspected && account && isAddressEqual(inspected.owner, account);
  const candidate = inspection && inventory && inventory.blockNumber >= inspection.block
    ? tokens.find(item => item.tokenId === inspection.token.tokenId) ?? (wasMine ? undefined : inspected)
    : inspected;
  const hasParameters = (id: bigint) => canonical && !conflicts.has(id) && Boolean(test1Rules(id));
  const inactive = tokens.filter(token => !token.active);
  const available = inactive.filter(token => hasParameters(token.tokenId));
  const active = tokens.filter((token) => token.active);
  const portfolio = summarizeActiveBoards(active.map(token => token.tokenId),
    Boolean(canonical && registryReady && inventory?.complete && !active.some(token => conflicts.has(token.tokenId))));
  const waiting = Object.values(transactions).some((tx) => tx.phase === "submitted");
  const busy = running || waiting;
  const canWrite = registryReady && Boolean(connection) && !busy && !wallet.busy && !inventoryLookup?.loading;
  const numberLocale = locale === "zh" ? "zh-CN" : "en-US";
  const genesisStates = {
    unconfigured: t("未配置", "Not configured"), unscheduled: t("未排程", "Unscheduled"),
    scheduled: t("已排程", "Scheduled"), live: t("已启动", "Started"),
  };

  const clearInspection = useCallback(() => {
    ++inspectionRevision.current;
    setInspection(undefined);
    setChecking(false);
    setInspectError(false);
  }, []);

  useEffect(() => {
    clearInspection();
    setProofStatus(undefined);
    onWalletProof?.(undefined);
    return () => { proofRequest.current?.abort(); };
  }, [account, clearInspection, onWalletProof]);

  useEffect(() => {
    if (!account || !registryReady) return;
    const controller = new AbortController();
    setLookup((current) => ({ account, result: current?.account === account ? current.result : undefined, loading: true }));
    const cachedIds = forceLookup.current ? [] : readCachedWalletIds(account);
    forceLookup.current = false;
    void readWalletTest1(account, controller.signal, cachedIds).then((result) => {
      if (controller.signal.aborted || walletCurrent.current?.account !== account) return;
      if (result.complete) saveWalletIds(account, result.tokens.map((token) => token.tokenId));
      setLookup({ account, result, loading: false });
    }, () => {
      if (!controller.signal.aborted) setLookup({ account, loading: false });
    });
    return () => controller.abort();
  }, [account, registryReady, lookupRevision, walletCurrent]);

  // Recheck custody even if balanceOf is unchanged (for example, two NFTs were exchanged).
  // Skip background tabs, scans already running and wallet prompts.
  useEffect(() => {
    if (!account || !registryReady || busy || inventoryLookup?.loading) return;
    const refreshAssets = () => {
      if (document.visibilityState === "visible" && !pendingAction.current) setLookupRevision(value => value + 1);
    };
    const timer = window.setInterval(refreshAssets, 60_000);
    document.addEventListener("visibilitychange", refreshAssets);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", refreshAssets); };
  }, [account, registryReady, busy, inventoryLookup?.loading]);

  async function inspect(tokenId: bigint) {
    const serial = ++inspectionRevision.current;
    setInspection(undefined);
    setInspectError(false);
    setChecking(true);
    try {
      const latest = await refresh();
      if (!latest) throw new Error("Registry snapshot unavailable.");
      const token = await readLiveToken(tokenId, latest.blockNumber);
      if (serial === inspectionRevision.current) setInspection({ token, block: latest.blockNumber });
    } catch {
      if (serial === inspectionRevision.current) setInspectError(true);
    } finally {
      if (serial === inspectionRevision.current) setChecking(false);
    }
  }

  function reconcileDesign(proof: NetlistProof) {
    const id = BigInt(proof.tokenId);
    const row = test1Rules(id);
    const conflict = !row || !matchesProfile(id, row, proof);
    setConflicts(previous => {
      if (previous.has(id) === conflict) return previous;
      const next = new Set(previous);
      if (conflict) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  async function verifyCard(tokenId: bigint) {
    if (!connection) return;
    proofRequest.current?.abort();
    const controller = new AbortController();
    proofRequest.current = controller;
    onWalletProof?.(undefined);
    setProofStatus({ tokenId, phase: "loading" });
    try {
      const proof = await readTest1Netlist(tokenId, controller.signal);
      if (controller.signal.aborted || !sameWallet(wallet.current.current, connection)) return;
      if (!isAddressEqual(proof.owner, connection.account)) throw new Error("Ownership changed.");
      reconcileDesign(proof);
      onWalletProof?.(proof);
      setProofStatus({ tokenId, phase: "verified" });
    } catch {
      if (!controller.signal.aborted) setProofStatus({ tokenId, phase: "failed" });
    }
  }

  function putTransaction(tx: Transaction) {
    setTransactions((current) => ({ ...current, [String(tx.action.tokenId)]: tx }));
  }

  async function observeTransaction(tx: Transaction & { hash: Hash }) {
    let result: Awaited<ReturnType<typeof waitForRegistryReceipt>>;
    try {
      result = await waitForRegistryReceipt(tx.hash);
    } catch {
      const waitingTx = { ...tx, waitingForReceipt: true };
      unconfirmed.current = waitingTx;
      putTransaction(waitingTx);
      return false;
    }
    unconfirmed.current = undefined;
    const { receipt, replaced } = result;
    const hash = receipt.transactionHash;
    if (replaced || receipt.status !== "success") {
      putTransaction({ ...tx, hash, phase: "failed", failure: replaced ? "replaced" : "reverted", waitingForReceipt: false });
      return false;
    }

    const removal = tx.action.type === "sync" || tx.action.type === "unregister";
    const removed = !removal || parseEventLogs({ abi: [test1UnregisteredEvent], logs: receipt.logs })
      .some(log => liveDeployment && isAddressEqual(log.address, liveDeployment.registry) && log.args.tokenId === tx.action.tokenId);
    putTransaction({ ...tx, hash, phase: removed ? "confirmed" : "failed", failure: removed ? undefined : "unchanged", waitingForReceipt: false });
    const latest = await refresh();
    try {
      const block = latest && latest.blockNumber > receipt.blockNumber ? latest.blockNumber : receipt.blockNumber;
      const token = await readLiveToken(tx.action.tokenId, block);
      setLookup((current) => {
        if (current?.account !== tx.account || !current.result) return current;
        const known = current.result.tokens.filter((row) => row.tokenId !== token.tokenId);
        const owned = isAddressEqual(token.owner, tx.account) ? [...known, token] : known;
        owned.sort((a, b) => a.tokenId < b.tokenId ? -1 : a.tokenId > b.tokenId ? 1 : 0);
        return { ...current, result: { ...current.result, blockNumber: block, tokens: owned, complete: BigInt(owned.length) === current.result.balance } };
      });
      setInspection(current => current?.token.tokenId === token.tokenId ? { token, block } : current);
    } catch {
      setLookupRevision((current) => current + 1);
    }
    return true;
  }

  async function submit(actions: readonly RegistryAction[]) {
    if (!canWrite || !connection || pendingAction.current || unconfirmed.current || !actions.length) return;
    for (const action of actions) {
      if (action.type === "unregister" && !window.confirm(t(
        `确认取消 Test1 #${action.tokenId} 的主网登记？这会移除登记权重及外租设置。NFT 仍留在钱包，需支付网络费。`,
        `Remove Test1 #${action.tokenId} from the mainnet Registry? Registration weight and MPW listings will be removed. Your NFT stays in your wallet. Network fees apply.`,
      ))) return;
      if (action.type === "sync" && !window.confirm(t(
        `确认在主网同步 #${action.tokenId}？这会移除转手前的失效登记。不会为新持有人登记或转移 NFT。你需支付网络费。`,
        `Sync #${action.tokenId} on mainnet? This clears the previous holder’s stale registration. It does not register the new owner or transfer the NFT. You pay the network fee.`,
      ))) return;
    }
    pendingAction.current = true;
    setRunning(true);
    try {
      for (const [index, action] of actions.entries()) {
        if (!sameWallet(wallet.current.current, connection)) break;
        if (actions.length > 1) setQueue({ index: index + 1, total: actions.length, tokenId: action.tokenId });
        const tx = { account: connection.account, action, phase: "checking" } as const;
        putTransaction(tx);
        try {
          if (wallet.current.current?.chainId !== xLayer.id) {
            putTransaction({ ...tx, phase: "switching" });
          }
          await switchToXLayer(connection.provider);
          const hash = await sendRegistryAction(action, connection, () => wallet.current.current, () => putTransaction({ ...tx, phase: "wallet" }));
          const submitted = { ...tx, hash, phase: "submitted" } as const;
          putTransaction(submitted);
          if (!(await observeTransaction(submitted))) break;
        } catch (fault) {
          putTransaction({ ...tx, phase: "failed", failure: hasErrorCode(fault, 4001) ? "declined" : hasErrorCode(fault, -32002) ? "walletBusy" : "failed" });
          break;
        }
      }
    } finally {
      pendingAction.current = false;
      setRunning(false);
      setQueue(undefined);
    }
  }

  async function checkReceipt() {
    const tx = unconfirmed.current;
    if (!tx?.hash || pendingAction.current) return;
    pendingAction.current = true;
    setRunning(true);
    putTransaction({ ...tx, waitingForReceipt: false });
    try { await observeTransaction({ ...tx, hash: tx.hash }); }
    finally { pendingAction.current = false; setRunning(false); }
  }

  function progress(tokenId: bigint) {
    const tx = transactions[String(tokenId)];
    return tx && tx.account === account ? <RegistryProgress transaction={tx} onCheck={() => void checkReceipt()} /> : null;
  }

  const manualCanWrite = canWrite && !checking && Boolean(candidate && connection && isAddressEqual(candidate.owner, connection.account));
  const outstanding = Object.values(transactions).find((tx) => tx.phase === "submitted");
  const outstandingOutsideCards = outstanding && (outstanding.account !== account || !tokens.some(({ tokenId }) => outstanding.action.tokenId === tokenId));

  const assets = <section id="live-test1-activation" className="surface tool-panel proof-panel proof-anchor">
      <SectionTitle icon={CircuitBoard} title={t("我的 Test1 资产", "Your Test1 assets")}
        description={t("连接钱包自动查卡。网表决定初始算力，官方稀有度决定生产槽位。", "Connect to find your boards. Netlists determine initial weight. Official rarity sets production slots.")}
        action={account && inventoryLookup && <button className="button button-secondary shrink-0" type="button"
          title={t("刷新资产", "Refresh assets")} disabled={busy || inventoryLookup.loading}
          onClick={() => { forceLookup.current = true; setLookupRevision((current) => current + 1); }}><RefreshCw size={15} aria-hidden="true" /><span className="sr-only sm:not-sr-only">{t("刷新资产", "Refresh assets")}</span></button>} />
      <div className="mt-3"><WalletButtons wallet={wallet} live /></div>
      {account && (inventoryLookup?.loading || (!inventoryLookup && !error)) && <p className="read-only-callout" role="status">{t("正在从 X Layer 查找钱包里的 Test1…", "Finding your Test1 on X Layer…")}</p>}
      {account && !inventory && !inventoryLookup?.loading && (inventoryLookup || error) && <p className="read-only-callout" role="status">{t("暂时无法读取钱包资产。可刷新资产，或手动查编号。", "Wallet lookup is unavailable. Refresh assets or check a token ID below.")}</p>}
      {inventory && !inventory.complete && <p className="read-only-callout text-amber-200" role="status">{t("部分 Test1 暂未核实。可刷新资产重试。", "Some Test1 could not be verified. Refresh assets to try again.")}</p>}
      {inventory?.balance === 0n && <div className="mt-3 grid gap-3">
        <Empty>{t("此钱包没有持有 Test1。", "This wallet holds no Test1.")}</Empty>
        <div className="inline-actions">
          <a className="button button-secondary" href={TEST1_MARKET} target="_blank" rel="noreferrer">{t("前往 OKX NFT 市场查看 Test1", "View Test1 on OKX NFT Marketplace")} <ArrowUpRight size={15} aria-hidden="true" /></a>
          <a className="button button-primary" href="?demo=1">{t("免钱包体验评委沙盒", "Try the wallet-free judge sandbox")} <ArrowRight size={15} aria-hidden="true" /></a>
        </div>
      </div>}
      {tokens.length > 0 && <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-slate-300">{t(`可登记 ${available.length} 张 · 已激活 ${active.length} 张`, `${available.length} ready to register · ${active.length} active`)}</p>
        {available.length >= 2 && <button className="button button-primary" type="button" disabled={!canWrite}
          onClick={() => void submit(available.map(({ tokenId }) => ({ type: "stake", tokenId })))}>{t(`依次全部登记（${available.length} 张）`, `Register all in order (${available.length})`)}</button>}
      </div>}
      {active.length > 0 && <BoardPortfolio totals={portfolio} count={active.length} />}
      {account && inventory && <WalletActivity key={account} account={account} inventory={inventory} />}
      {queue && <p className="read-only-callout" role="status">{t(`正在登记 ${queue.index}/${queue.total} · #${queue.tokenId}`, `Registering ${queue.index}/${queue.total} · #${queue.tokenId}`)}</p>}
      {outstandingOutsideCards && (outstanding.action.type !== "sync" || outstanding.account !== account) && <RegistryProgress transaction={outstanding} onCheck={() => void checkReceipt()} />}
      {tokens.length > 0 && <div className="board-list">
        {[...inactive, ...active].map((token) => {
          const { tokenId } = token;
          const selectedProof = proofStatus?.tokenId === tokenId ? proofStatus.phase : undefined;
          return <article key={String(tokenId)} data-test1-card={String(tokenId)} className="board-asset">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button type="button" onClick={() => void verifyCard(tokenId)} className="min-w-0 cursor-pointer text-left hover:text-cyan-200"
                aria-label={t(`核验 Test1 #${tokenId} 网表`, `Verify Test1 #${tokenId} netlist`)}>
                <strong className="flex items-center gap-2 text-lg text-white"><CircuitBoard size={18} aria-hidden="true"/>#{String(tokenId)}</strong>
                <span className="text-xs text-cyan-200">{t("核验网表", "Verify netlist")} ↗</span>
              </button>
              {!token.active && hasParameters(tokenId) && <button type="button" className="button button-primary" disabled={!canWrite}
                onClick={() => void submit([{ type: "stake", tokenId }])}>{t("一键登记（零锁仓）", "Register with zero lockup")}</button>}
              {token.active && <span className="rounded-full bg-emerald-400/10 px-2 py-1 text-xs font-semibold text-emerald-300">{t("已激活", "Active")}</span>}
            </div>
            {canonical && <Test1RuleReadout tokenId={tokenId} asset conflict={conflicts.has(tokenId)} />}
            {token.stale && hasParameters(tokenId) && <p className="mt-2 text-sm text-amber-200">{t("转手前的登记已失效，新持有人可直接登记。", "Previous registration expired on transfer. The new owner can register directly.")}</p>}
            {token.active && <p className="board-rental">MPW · {token.marketOpen
              ? t(`挂牌中 · 费率 ${token.feeBps / 100}%`, `Listed · ${token.feeBps / 100}% fee`)
              : t("未挂牌", "Not listed")}</p>}
            {token.active && <details className="mt-2">
              <summary className="cursor-pointer text-sm text-cyan-300">{t("配置 MPW 招租", "Configure MPW rental")}</summary>
              <MpwOptions key={`${token.feeBps}:${token.marketOpen}`} token={token} disabled={!canWrite} onSubmit={(action) => void submit([action])} />
            </details>}
            {inventory && <BoardHistory key={`${account}:${tokenId}:${token.version}`} tokenId={tokenId} block={inventory.blockNumber} />}
            {token.active && <button className="mt-3 cursor-pointer text-sm text-slate-400 hover:text-rose-200 disabled:opacity-50" type="button" disabled={!canWrite}
              onClick={() => void submit([{ type: "unregister", tokenId, version: token.version }])}>{t("取消登记", "Unregister")}</button>}
            {selectedProof && <p className="read-only-callout" role="status">{{
              loading: t("正在核验 TapeRelay 网表…", "Verifying the TapeRelay netlist…"),
              verified: t("SHA-256 已核验 · 已更新 GDSII 显微镜", "SHA-256 verified · GDSII microscope updated"),
              failed: t("网表暂未核验成功，请重试或手动查编号。", "Netlist verification is unavailable. Retry or check the token ID manually."),
            }[selectedProof]}</p>}
            {selectedProof === "verified" && <a className="inline-flex items-center gap-1 text-sm text-cyan-300" href="#wallet-netlist-gds">{t("查看 GDSII 显微镜", "View GDSII microscope")} <ArrowRight size={15} aria-hidden="true" /></a>}
            {progress(tokenId)}
          </article>;
        })}
      </div>}
    </section>;

  const verification = <section className="surface tool-panel proof-panel">
    <SectionTitle icon={Binary} title={t("TapeCode 网表实时核验", "Live TapeCode netlist verification")}
      description={t("从 X Layer 读取持有人，对照 SHA-256 核验 TapeRelay 网表，结果同步至下方显微镜。", "Read the owner from X Layer and check the TapeRelay netlist against its SHA-256 commitment. The verified design updates the microscope.")} />
    <details className="mt-3">
      <summary className="cursor-pointer text-sm font-semibold text-cyan-300">{t("查询任意编号（如 #421）· 查看算力与槽位", "Check any token ID (e.g. #421) · View weight and slots")}</summary>
      <div className="mt-3">
        <TapeNetlistProof compact key={account ?? "read-only"} initialTokenId={account ? "" : "421"}
          title={t("核验 TapeCode-Test1 网表", "Verify a TapeCode-Test1 netlist")}
          onTokenChange={clearInspection} onTokenSubmit={(tokenId) => void inspect(tokenId)} onVerified={proof => { reconcileDesign(proof); onVerifiedProof(proof); }}
          disabled={busy}
          footer={<div className="mt-3">
            {checking && <p className="read-only-callout" role="status">{t("正在核对链上所有权及登记状态…", "Checking on-chain ownership and registration…")}</p>}
            {inspectError && <p className="inline-error" role="alert">{t("无法核验该 Test1 的登记状态，请重试。", "Could not verify this Test1 registration. Try again.")}</p>}
            {candidate && <div className="live-result">
              <div className="stat-grid three">
                <Stat label={t("编号", "Token")} value={`#${candidate.tokenId}`} />
                <Stat label={t("当前持有人", "Current owner")} value={<a href={`${explorer}/address/${candidate.owner}`} target="_blank" rel="noreferrer">{shortAddress(candidate.owner)} <ArrowUpRight size={12} className="inline-block" /></a>} />
                <Stat label={t("登记状态", "Registration")} value={candidate.active ? t("已激活 · 无需重签", "Active · no new signature") : hasParameters(candidate.tokenId) ? t("待激活", "Inactive") : t("当前不可登记", "Unavailable for registration")} />
              </div>
              {!candidate.active && hasParameters(candidate.tokenId) && manualCanWrite && <button type="button" className="button button-primary"
                onClick={() => void submit([{ type: "stake", tokenId: candidate.tokenId }])}>{t("在主网激活 Test1", "Activate Test1 on mainnet")}</button>}
              {candidate.active && manualCanWrite && <MpwOptions key={`${candidate.tokenId}:${candidate.feeBps}:${candidate.marketOpen}`} token={candidate} disabled={false} onSubmit={(action) => void submit([action])} />}
              {progress(candidate.tokenId)}
            </div>}
            <p className="read-only-callout"><ShieldCheck size={17} />{t("登记不需要 NFT 授权。", "Registration requires no NFT approval.")}</p>
          </div>}
        />
      </div>
    </details>
  </section>;

  const network = <section className="surface tool-panel">
      <SectionTitle icon={Clock3} title={t("创世与 Test1 登记", "Genesis and Test1 registry")}
        description={t("登记数量随 Registry 记录的所有权变化更新。", "The count updates after the registry records an ownership change.")}
        action={<button className="button button-secondary" type="button" disabled={loading} onClick={() => void refresh()}><RefreshCw size={15} />{t("刷新 X Layer", "Refresh X Layer")}</button>} />
      <div className="stat-grid four">
        <Stat label={t("已登记的 Test1", "Registered Test1 count")} value={snapshot?.registeredCount.toLocaleString(numberLocale) ?? "—"} />
        <Stat label={t("创世状态", "Genesis state")} value={snapshot?.awaitingBinding ? t("等待矿池绑定", "Awaiting pool binding") : snapshot ? genesisStates[snapshot.genesisState] : t("待核验", "Unverified")} />
        <Stat label={t("创世时间", "Genesis time")} value={snapshot ? formatGenesisTime(snapshot.genesisStartTime) : "—"} />
        <Stat label={t("已核验区块", "Verified at block")} value={snapshot?.blockNumber.toLocaleString(numberLocale) ?? "—"} />
      </div>
      {loading && !snapshot && <p className="read-only-callout" role="status">{t("正在核验主网合约…", "Verifying the configured mainnet contracts…")}</p>}
      {error && <p className="inline-error" role="alert">{t("暂时无法核验主网合约，请刷新 X Layer 重试。", "Mainnet contract verification is temporarily unavailable. Refresh X Layer to retry.")}</p>}
    </section>;

  const syncProgress = Object.values(transactions).filter(tx => tx.action.type === "sync" && tx.account === account)
    .map(tx => <RegistryProgress key={String(tx.action.tokenId)} transaction={tx} onCheck={() => void checkReceipt()} />);
  const registryStats = <RegistryInsights {...boardStats} connected={Boolean(account)} disabled={!canWrite}
    onSync={action => void submit([action])} progress={syncProgress} />;
  return render({ assets, verification, network, registryStats, verified: boardStats.verified });
}
