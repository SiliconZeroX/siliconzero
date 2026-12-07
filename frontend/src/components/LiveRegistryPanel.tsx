import { ArrowUpRight, CircuitBoard, Clock3, RefreshCw, ShieldCheck, Wallet } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { type Address, type Hash, isAddressEqual } from "viem";
import { xLayer } from "@/config/chains";
import { useLocale } from "@/lib/locale";
import { type LiveSnapshot, type LiveToken, readLiveSnapshot, readLiveToken, readRegisteredPage, verifyRegisteredTokens } from "@/lib/prelaunchClient";
import { type RegistryAction, sendRegistryAction, transactionMessage, waitForRegistryReceipt } from "@/lib/prelaunchWallet";
import { TapeNetlistProof } from "./TapeNetlistProof";
import type { usePrelaunchWallet } from "./usePrelaunchWallet";
import { Empty, SectionTitle, shortAddress, Stat } from "./ui";

type WalletSession = ReturnType<typeof usePrelaunchWallet>;
type History = {
  account: Address;
  ids: Set<bigint>;
  latest: bigint;
  nextBlock: bigint | null;
  active: LiveToken[];
  unavailable: number;
};
type Transaction = { phase: "checking" | "wallet" | "submitted" | "confirmed" | "failed"; message: string; hash?: Hash; action: RegistryAction };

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

function useRegistrationHistory(account: Address | undefined, blockNumber: bigint | undefined) {
  const [history, setHistory] = useState<History>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const current = useRef<History | undefined>(undefined);
  const revision = useRef(0);
  const invalidate = useCallback(() => { ++revision.current; }, []);
  const refresh = useCallback(async (older = false) => {
    if (!account || blockNumber === undefined) return;
    const serial = ++revision.current;
    const previous = current.current?.account === account ? current.current : undefined;
    const ids = new Set(previous?.ids);
    let nextBlock = previous?.nextBlock ?? null;
    setLoading(true);
    setError("");
    try {
      if (older && nextBlock !== null) {
        const page = await readRegisteredPage(account, nextBlock);
        for (const id of page.tokenIds) ids.add(id);
        nextBlock = page.nextBlock;
      } else if (!previous || blockNumber > previous.latest) {
        const page = await readRegisteredPage(account, blockNumber, previous ? previous.latest + 1n : 0n);
        for (const id of page.tokenIds) ids.add(id);
        if (!previous || page.nextBlock !== null) nextBlock = page.nextBlock;
      }
      const verified = await verifyRegisteredTokens(account, ids, blockNumber);
      if (serial === revision.current) {
        const latest = { account, ids, nextBlock, latest: blockNumber, ...verified };
        current.current = latest;
        setHistory(latest);
      }
    } catch {
      if (serial === revision.current) setError("Registration history is unavailable from the RPC. Enter a Test1 token ID to check it directly.");
    } finally {
      if (serial === revision.current) setLoading(false);
    }
  }, [account, blockNumber]);

  useEffect(() => {
    if (account && blockNumber !== undefined) void refresh();
    else { setLoading(false); setError(""); }
    return invalidate;
  }, [account, blockNumber, invalidate, refresh]);
  return { history: history?.account === account ? history : undefined, loading, error, refresh };
}

export function WalletButtons({ wallet, live }: { wallet: WalletSession; live: boolean }) {
  const { t } = useLocale();
  const { connection, busy, error } = wallet;
  return <>
    <div className="inline-actions">
      <button className="button button-primary" type="button" disabled={busy} onClick={() => void wallet.connect("okx")}><Wallet size={16} />{t("连接 OKX 钱包", "Connect OKX Wallet")}</button>
      <button className="button button-secondary" type="button" disabled={busy} onClick={() => void wallet.connect("metamask")}><Wallet size={16} />{t("连接 MetaMask", "Connect MetaMask")}</button>
      {live && connection && connection.chainId !== xLayer.id && <button className="button button-secondary" type="button" disabled={busy} onClick={() => void wallet.switchChain()}>{t("切换到 X Layer", "Switch to X Layer")}</button>}
      {connection && <button className="button button-secondary" type="button" disabled={busy} onClick={wallet.disconnect}>{t("断开钱包", "Disconnect wallet")}</button>}
    </div>
    {busy && <p className="read-only-callout" role="status">{t("请在钱包中确认连接或网络切换。", "Respond to the connection or network prompt in your wallet.")}</p>}
    {error && <p className="inline-error" role="alert">{error}</p>}
  </>;
}

function formatGenesisTime(value: bigint) {
  if (value <= 0n || value > 253_402_300_799n) return "—";
  return `${new Date(Number(value) * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

export function LiveRegistryPanel({ wallet, registry, onVerify, onActivate }: {
  wallet: WalletSession;
  registry: ReturnType<typeof useRegistrySnapshot>;
  onVerify?: () => void;
  onActivate?: () => void;
}) {
  const { locale, t } = useLocale();
  const { connection } = wallet;
  const { snapshot, error, loading, refresh } = registry;
  const { history, loading: historyLoading, error: historyError, refresh: refreshHistory } = useRegistrationHistory(connection?.account, snapshot?.blockNumber);
  const [selection, setSelection] = useState({ tokenId: "421", revision: 0 });
  const [candidate, setCandidate] = useState<LiveToken>();
  const [checking, setChecking] = useState(false);
  const [inspectError, setInspectError] = useState("");
  const [open, setOpen] = useState(false);
  const [fee, setFee] = useState("1000");
  const [transaction, setTransaction] = useState<Transaction>();
  const [transacting, setTransacting] = useState(false);
  const pendingAction = useRef(false);
  const inspectionRevision = useRef(0);

  const ownsCandidate = Boolean(candidate && connection && isAddressEqual(candidate.owner, connection.account));
  const feeBps = Number(fee);
  const feeValid = /^\d{4}$/.test(fee) && feeBps >= 1_000 && feeBps <= 1_500;
  const pending = transacting || transaction?.phase === "submitted";
  const canWrite = Boolean(snapshot && ownsCandidate && connection?.chainId === xLayer.id && !wallet.busy && !checking && !pending);
  const genesisLive = snapshot?.genesisState === "live";
  const numberLocale = locale === "zh" ? "zh-CN" : "en-US";
  const genesisStates = {
    unconfigured: t("未配置", "Not configured"),
    unscheduled: t("未排程", "Unscheduled"),
    scheduled: t("已排程", "Scheduled"),
    live: t("已启动", "Started"),
  };
  const genesisState = snapshot ? genesisStates[snapshot.genesisState] : t("待核验", "Unverified");

  function showToken(token: LiveToken) {
    setCandidate(token);
    setFee(token.active ? String(token.feeBps) : "1000");
    setOpen(token.active && token.marketOpen);
  }

  function chooseToken(token: LiveToken) {
    ++inspectionRevision.current;
    setChecking(false);
    setInspectError("");
    setSelection((current) => ({ tokenId: String(token.tokenId), revision: current.revision + 1 }));
    showToken(token);
  }

  function clearInspection() {
    ++inspectionRevision.current;
    setCandidate(undefined);
    setChecking(false);
    setInspectError("");
  }

  async function inspect(tokenId: bigint) {
    const serial = ++inspectionRevision.current;
    setCandidate(undefined);
    setInspectError("");
    setChecking(true);
    try {
      const latest = await refresh();
      if (!latest) throw new Error("Registry snapshot unavailable.");
      const token = await readLiveToken(tokenId, latest.blockNumber);
      if (serial === inspectionRevision.current) showToken(token);
    } catch (fault) {
      if (serial === inspectionRevision.current) setInspectError(transactionMessage(fault, t("无法核验该 Test1 的登记状态。请检查编号后重试。", "Could not verify this Test1 registration. Check the token ID and try again.")));
    } finally {
      if (serial === inspectionRevision.current) setChecking(false);
    }
  }

  async function observeTransaction(hash: Hash, action: RegistryAction) {
    try {
      const { receipt, replaced } = await waitForRegistryReceipt(hash);
      if (replaced || receipt.status !== "success") {
        setTransaction({ phase: "failed", message: replaced ? t("钱包已替换或取消这笔交易。", "The wallet replaced or cancelled this registry transaction.") : t("登记交易已回退。", "The registry transaction reverted."), hash: receipt.transactionHash, action });
        return;
      }
      setTransaction({ phase: "confirmed", message: t(`登记交易已在区块 ${receipt.blockNumber} 确认。`, `Registry transaction confirmed at block ${receipt.blockNumber}.`), hash: receipt.transactionHash, action });
      if (action.type === "stake") onActivate?.();
      const latest = await refresh();
      if (!latest) return;
      const account = wallet.current.current?.account;
      try {
        const token = await readLiveToken(action.tokenId, latest.blockNumber);
        if (account && wallet.current.current?.account === account && isAddressEqual(token.owner, account)) showToken(token);
      } catch {
        setInspectError(t("交易已确认。待 RPC 同步后可再次核验 Test1。", "Transaction confirmed. Verify Test1 again when the RPC has caught up."));
      }
    } catch {
      setTransaction({ phase: "submitted", message: t("交易已提交，RPC 尚未返回回执。可在浏览器查看或重试。", "Transaction submitted. The RPC has not confirmed its receipt. Inspect it in the explorer or check again."), hash, action });
    }
  }

  async function submit(action: RegistryAction) {
    if (!canWrite || !connection || pendingAction.current) return;
    pendingAction.current = true;
    setTransacting(true);
    setTransaction({ phase: "checking", message: t("正在复核钱包、X Layer 和当前 Test1 所有权…", "Rechecking the wallet, X Layer, and current Test1 ownership…"), action });
    try {
      const signed = () => setTransaction({ phase: "wallet", message: t("请在钱包中核对登记交易。", "Review the registry transaction in your wallet."), action });
      const hash = await sendRegistryAction(action, connection, () => wallet.current.current, signed);
      setTransaction({ phase: "submitted", message: t("已提交登记交易，正在等待 X Layer 回执…", "Registry transaction submitted. Waiting for an X Layer receipt…"), hash, action });
      await observeTransaction(hash, action);
    } catch (fault) {
      setTransaction({ phase: "failed", message: transactionMessage(fault, t("登记交易未提交。请检查钱包网络和所有权后重试。", "The registry transaction was not submitted. Check the wallet network and ownership, then try again.")), action });
    } finally {
      pendingAction.current = false;
      setTransacting(false);
    }
  }

  async function checkReceipt() {
    if (transaction?.phase !== "submitted" || !transaction.hash || pendingAction.current) return;
    pendingAction.current = true;
    setTransacting(true);
    try { await observeTransaction(transaction.hash, transaction.action); }
    finally { pendingAction.current = false; setTransacting(false); }
  }

  return <>
    <div id="live-test1-activation" className="proof-anchor">
      <TapeNetlistProof compact key={selection.revision} initialTokenId={selection.tokenId}
        title={t("核验并激活 Test1", "Verify and activate Test1")}
        description={t("核验真实网表与当前持有人。激活只需持有人签署登记交易。", "Verify the live netlist and owner. The owner signs a registry transaction to activate Test1.")}
        onTokenChange={clearInspection}
        onTokenSubmit={(tokenId) => void inspect(tokenId)}
        onVerified={onVerify}
        disabled={pending}
        footer={<div className="mt-4">
          {checking && <p className="read-only-callout" role="status">{t("正在核对链上所有权及登记状态…", "Checking on-chain ownership and registration…")}</p>}
          {inspectError && <p className="inline-error" role="alert">{inspectError}</p>}
          {candidate && <div className="live-result">
            <div className="stat-grid three">
              <Stat label={t("编号", "Token")} value={`#${candidate.tokenId}`} />
              <Stat label={t("当前持有人", "Current owner")} value={<a href={`${explorer}/address/${candidate.owner}`} target="_blank" rel="noreferrer">{shortAddress(candidate.owner)} <ArrowUpRight size={12} className="inline-block" /></a>} />
              <Stat label={t("登记状态", "Registration")} value={candidate.active ? t("已激活", "Active") : t("待激活", "Inactive")} />
            </div>
            {connection && !ownsCandidate && <p className="read-only-callout">{t("请连接当前持有此 Test1 的钱包才能签署。", "Connect the wallet that currently owns this Test1 to sign.")}</p>}
            {!candidate.active && <button type="button" className="button button-primary" disabled={!canWrite} onClick={() => void submit({ type: "stake", tokenId: candidate.tokenId })}>{t("在主网激活 Test1", "Activate Test1 on mainnet")}</button>}
            {candidate.active && <form className="live-mpw-form" onSubmit={(event) => { event.preventDefault(); void submit({ type: "mpw", tokenId: candidate.tokenId, open, feeBps }); }}>
              <label className="check-card"><input type="checkbox" checked={open} onChange={(event) => setOpen(event.target.checked)} disabled={!canWrite} />{t("开放 MPW 槽位", "Open MPW slots")}</label>
              <label className="field">{t("MPW 费率（基点）", "MPW fee (bps)")}<input type="number" min={1000} max={1500} step={1} value={fee} onChange={(event) => setFee(event.target.value)} disabled={!canWrite} required /></label>
              <button type="submit" className="button button-primary" disabled={!canWrite || !feeValid}>{t("保存 MPW 设置", "Save MPW configuration")}</button>
            </form>}
          </div>}
          {transaction && <div className={`live-transaction ${transaction.phase === "failed" ? "inline-error" : ""}`} role={transaction.phase === "failed" ? "alert" : "status"}>
            <p>{transaction.message}</p>
            {transaction.hash && <a href={`${explorer}/tx/${transaction.hash}`} target="_blank" rel="noreferrer">{t("查看 X Layer 交易", "View X Layer transaction")} <ArrowUpRight size={14} /></a>}
            {transaction.phase === "submitted" && !transacting && <button className="button button-secondary" type="button" onClick={() => void checkReceipt()}>{t("查询交易回执", "Check transaction receipt")}</button>}
          </div>}
          {connection && <p className="read-only-callout">{t("已连接", "Connected")} <strong title={connection.account}>{shortAddress(connection.account)}</strong> · {connection.chainId === xLayer.id ? "X Layer (196)" : connection.chainId ? t(`链 ${connection.chainId}`, `Chain ${connection.chainId}`) : "—"}</p>}
          <WalletButtons wallet={wallet} live />
          <p className="read-only-callout"><ShieldCheck size={17} />{t("Test1 留在你的钱包中，登记不需要 NFT 授权。", "Test1 stays in your wallet, and registration requires no NFT approval.")}</p>
        </div>}
      />
    </div>
    <section className="surface tool-panel">
      <SectionTitle icon={Clock3} title={t("创世与 Test1 登记", "Genesis and Test1 registry")}
        description={t("登记数量随 Registry 记录的所有权变化更新。", "The count updates after the registry records an ownership change.")}
        action={<button className="button button-secondary" type="button" disabled={loading} onClick={() => void refresh()}><RefreshCw size={15} />{t("刷新 X Layer", "Refresh X Layer")}</button>} />
      <div className="stat-grid four">
        <Stat label={t("已登记的 Test1", "Registered Test1 count")} value={snapshot?.registeredCount.toLocaleString(numberLocale) ?? "—"} />
        <Stat label={t("创世状态", "Genesis state")} value={genesisState} />
        <Stat label={t("创世时间", "Genesis time")} value={snapshot ? formatGenesisTime(snapshot.genesisStartTime) : "—"} />
        <Stat label={t("已核验区块", "Verified at block")} value={snapshot?.blockNumber.toLocaleString(numberLocale) ?? "—"} />
      </div>
      {loading && !snapshot && <p className="read-only-callout" role="status">{t("正在核验主网合约…", "Verifying the configured mainnet contracts…")}</p>}
      {error && <p className="inline-error" role="alert">{error}</p>}
    </section>
    <section className="surface tool-panel">
      <SectionTitle icon={CircuitBoard} title={t("我的 Test1 登记", "Your Test1 registrations")} />
      {!connection && <Empty>{t("连接钱包后查询此地址的有效登记。", "Connect a wallet to find its active registrations.")}</Empty>}
      {connection && historyLoading && !history && <p className="read-only-callout" role="status">{t("正在读取登记历史…", "Reading registration history…")}</p>}
      {connection && history && !history.active.length && <Empty>{t("已查询区块中没有发现有效登记。", "No verified active registrations in the searched blocks.")}</Empty>}
      {connection && history?.active.map((token) => <div className="live-board-row" key={String(token.tokenId)}>
        <div><strong>Test1 #{String(token.tokenId)}</strong><span>{token.marketOpen ? t("MPW 已开放", "MPW open") : t("MPW 已关闭", "MPW closed")} · {token.feeBps} bps</span></div>
        <button type="button" className="button button-secondary" disabled={pending} onClick={() => { chooseToken(token); document.getElementById("live-test1-activation")?.scrollIntoView(); }}>{t(`管理 Test1 #${token.tokenId}`, `Manage Test1 #${token.tokenId}`)}</button>
      </div>)}
      {connection && historyError && <p className="inline-error" role="alert">{historyError}</p>}
      {connection && history && history.unavailable > 0 && <p className="read-only-callout">{t(`${history.unavailable} 条历史记录未能核验。`, `${history.unavailable} historical token records could not be verified.`)}</p>}
      {connection && history?.nextBlock !== null && history?.nextBlock !== undefined && <button type="button" className="button button-secondary live-older" disabled={historyLoading || !snapshot} onClick={() => void refreshHistory(true)}>{t("查询更早的登记", "Search earlier registrations")}</button>}
    </section>
    <section className="surface tool-panel">
      <SectionTitle icon={Clock3} title={t("主网开挖", "Mainnet mining")} />
      <p id="live-mining-gate">{!snapshot ? t("主网开挖状态待核验。", "Mainnet mining status has yet to be verified.") : genesisLive ? t("链上创世已启动。此页开放 Test1 登记与 MPW 配置。", "Genesis is live on-chain. This page supports Test1 registration and MPW settings.") : t("主网开挖未启动。", "Mainnet mining has yet to start.")}</p>
      <div className="inline-actions section-actions live-gated-actions">
        <button type="button" className="button button-secondary" aria-describedby="live-mining-gate" disabled>{t("领取挖矿奖励", "Claim mining rewards")}</button>
        <button type="button" className="button button-secondary" aria-describedby="live-mining-gate" disabled>{t("制造芯片", "Fabricate chip")}</button>
      </div>
    </section>
  </>;
}
