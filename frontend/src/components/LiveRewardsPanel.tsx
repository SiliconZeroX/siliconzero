"use client";

import { ArrowUpRight, Pickaxe, RefreshCw } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { formatUnits, isAddressEqual, isHash, type Address, type Hash } from "viem";
import { xLayer } from "@/config/chains";
import { useLocale } from "@/lib/locale";
import { type RewardAction, type RewardPools, type RewardQuote, readLiveRewardQuote, readLiveRewards, sendLiveRewardClaim } from "@/lib/liveRewards";
import { parseTest1TokenId } from "@/lib/prelaunchClient";
import { hasErrorCode, waitForRegistryReceipt } from "@/lib/prelaunchWallet";
import { Empty, SectionTitle, shortAddress, Stat } from "./ui";
import type { usePrelaunchWallet } from "./usePrelaunchWallet";

type Wallet = ReturnType<typeof usePrelaunchWallet>;
type Notice = "read" | "declined" | "walletBusy" | "submitted" | "confirmed" | "failed";
type SelectedReward = { action: RewardAction; account: Address; kind: RewardAction["kind"]; id: string; quote: RewardQuote };
const explorer = xLayer.blockExplorers.default.url;
const pendingKey = "siliconzero-live-reward-claim";

function savedClaim() {
  try {
    const hash = sessionStorage.getItem(pendingKey);
    return hash && isHash(hash) ? hash : undefined;
  } catch { return undefined; }
}

function saveClaim(hash?: Hash) {
  try {
    if (hash) sessionStorage.setItem(pendingKey, hash);
    else sessionStorage.removeItem(pendingKey);
  } catch { /* The current page still tracks its in-flight claim. */ }
}

export function LiveRewardsPanel({ wallet }: { wallet: Wallet }) {
  const { t, locale } = useLocale();
  const [pools, setPools] = useState<RewardPools>(null);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [kind, setKind] = useState<RewardAction["kind"]>("board");
  const [id, setId] = useState("");
  const [selected, setSelected] = useState<SelectedReward>();
  const [checking, setChecking] = useState(false);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  const [pending, setPending] = useState<Hash>();
  const [completed, setCompleted] = useState<Hash>();
  const session = useRef({ revision: 0, mounted: false });
  const checkingClaim = useRef(false);
  const pendingClaim = useRef<Hash | undefined>(undefined);
  const connected = wallet.connection;
  const live = pools?.genesisState === "live";

  const refresh = useCallback(async () => {
    const revision = ++session.current.revision;
    setLoading(true);
    setUnavailable(false);
    try {
      const next = await readLiveRewards();
      if (session.current.revision === revision) setPools(next);
    } catch {
      if (session.current.revision === revision) { setPools(null); setUnavailable(true); }
    } finally {
      if (session.current.revision === revision) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const current = session.current;
    current.mounted = true;
    pendingClaim.current = savedClaim();
    setPending(pendingClaim.current);
    void refresh();
    return () => { current.mounted = false; ++current.revision; };
  }, [refresh]);

  const displayed = selected && connected && isAddressEqual(selected.account, connected.account) && selected.kind === kind && selected.id === id ? selected : undefined;
  const page = displayed?.quote.rentPage;
  const busy = sending || checking || loading || Boolean(pending);

  async function inspect(event: FormEvent) {
    event.preventDefault();
    if (!connected || !live || busy) return;
    setChecking(true);
    setSelected(undefined);
    setNotice(undefined);
    try {
      const action: RewardAction = kind === "liquid" ? { kind } : { kind, id: parseTest1TokenId(id) };
      const quote = await readLiveRewardQuote(action, connected.account);
      if (session.current.mounted) setSelected({ action, account: connected.account, kind, id, quote });
    } catch {
      setNotice("read");
    } finally { setChecking(false); }
  }

  async function confirm(hash: Hash) {
    try {
      const { receipt, replaced } = await waitForRegistryReceipt(hash);
      pendingClaim.current = undefined;
      saveClaim();
      setPending(undefined);
      setCompleted(receipt.transactionHash);
      const success = !replaced && receipt.status === "success";
      setNotice(success ? "confirmed" : "failed");
      if (success) { setSelected(undefined); if (session.current.mounted) await refresh(); }
    } catch { setNotice("submitted"); }
  }

  async function claim() {
    if (!connected || !live || !displayed || (displayed.quote.amount === 0n && !page) || busy || checkingClaim.current || savedClaim()) return;
    checkingClaim.current = true;
    setSending(true);
    setNotice(undefined);
    setCompleted(undefined);
    try {
      const hash = await sendLiveRewardClaim(displayed.action, connected, () => session.current.mounted ? wallet.current.current : null,
        displayed.quote.amount === 0n ? page : undefined);
      pendingClaim.current = hash;
      saveClaim(hash);
      setPending(hash);
      await confirm(hash);
    } catch (error) {
      setNotice(hasErrorCode(error, 4001) ? "declined" : hasErrorCode(error, -32002) ? "walletBusy" : "failed");
    } finally { checkingClaim.current = false; setSending(false); }
  }

  async function checkPending() {
    if (!pendingClaim.current || checkingClaim.current) return;
    checkingClaim.current = true;
    setSending(true);
    try { await confirm(pendingClaim.current); }
    finally { checkingClaim.current = false; setSending(false); }
  }

  const notices = {
    read: t("无法核验可领取奖励。请检查编号、活跃登记和当前持有人。", "Claimable rewards could not be verified. Check the ID, active registration and current owner."),
    declined: t("钱包请求已拒绝。", "Wallet request declined."),
    walletBusy: t("请在钱包中处理待确认请求。", "Respond to the pending request in your wallet."),
    submitted: t("结算交易已提交，等待区块确认。", "Settlement submitted and awaiting confirmation."),
    confirmed: t("结算交易已确认，可再次核对余额。", "Settlement confirmed. Check your balance again."),
    failed: t("交易未通过链上校验。请重新核对可领取数额。", "Settlement failed its on-chain checks. Check the claimable amount again."),
  };
  const hash = pending ?? completed;

  return <section id="mainnet-rewards" className="surface tool-panel min-w-0" data-live-rewards>
    <SectionTitle icon={Pickaxe} title={t("主网挖矿与 TCT1 分红", "Mainnet mining and TCT1 dividends")}
      description={t("挖矿池与母板分红池单独结算。选择奖励来源以核对当前可领取金额。", "Mining rewards and motherboard dividends settle separately. Select a source to check what the connected wallet can claim.")}
      action={<button type="button" className="button button-secondary" disabled={loading || sending} onClick={() => void refresh()}><RefreshCw size={14} aria-hidden="true" />{t("刷新", "Refresh")}</button>} />
    {loading && !pools ? <p role="status" className="quiet">{t("正在核验主网奖励池。", "Verifying mainnet reward pools.")}</p>
      : unavailable ? <Empty>{t("主网奖励合约连接暂未核验。", "Mainnet reward pool bindings could not be verified.")}</Empty>
        : !pools ? <Empty>{t("主网创世和奖励池尚未接入，当前不可领取。", "Mainnet Genesis and reward pools are pending integration. Claims are unavailable.")}</Empty>
          : <>
            <div className="stat-grid two">
              <Stat label={t("普通挖矿池 SIL 余额", "Mining pool SIL balance")} value={`${formatUnits(pools.mining.silBalance, 18)} SIL`} />
              <Stat label={t("TCT1 分红池 SIL 余额", "TCT1 dividend pool SIL balance")} value={`${formatUnits(pools.dividends.silBalance, 18)} SIL`} />
            </div>
            <p className="quiet mt-2 text-xs">{t("核验区块", "Verified block")} {pools.blockNumber.toLocaleString(locale === "zh" ? "zh-CN" : "en-US")}</p>
            {!live ? <p className="read-only-callout mt-3">{t("创世尚未启动。链上已核验余额可查，领取将在创世启动后开放。", "Genesis has yet to start. Verified pool balances are available. Claims open after Genesis.")}</p>
              : !connected ? <div className="inline-actions mt-3">
                <button type="button" className="button button-secondary" disabled={wallet.busy} onClick={() => void wallet.connect("okx")}>{t("连接 OKX 钱包", "Connect OKX Wallet")}</button>
                <button type="button" className="button button-secondary" disabled={wallet.busy} onClick={() => void wallet.connect("metamask")}>{t("连接 MetaMask", "Connect MetaMask")}</button>
                {wallet.error && <p role="alert" className="amber-text">{wallet.error}</p>}
              </div> : <form onSubmit={inspect} className="mt-3 space-y-3">
                <label className="field" htmlFor="reward-kind">{t("奖励来源", "Reward source")}
                  <select id="reward-kind" value={kind} disabled={busy} onChange={(event) => { setKind(event.target.value as RewardAction["kind"]); setSelected(undefined); setNotice(undefined); }}>
                    <option value="board">{t("Test1 挖矿与 MPW 租金 · SIL", "Test1 mining and MPW rent · SIL")}</option>
                    <option value="chip">{t("流片芯片挖矿 · SIL", "Fab chip mining · SIL")}</option>
                    <option value="liquid">{t("钱包累计挖矿分成 · SIL", "Wallet mining allocations · SIL")}</option>
                    <option value="dividend">{t("TCT1 分红 · SIL", "TCT1 dividend · SIL")}</option>
                    {pools.external && <option value="okb">{t("TCT1 外部金库分红 · OKB", "TCT1 external vault dividend · OKB")}</option>}
                    {pools.external?.bem && <option value="bem">{t("TCT1 外部金库分红 · BEM", "TCT1 external vault dividend · BEM")}</option>}
                  </select>
                </label>
                {kind !== "liquid" && <label className="field" htmlFor="reward-id">{kind === "chip" ? t("流片芯片 ID", "Fab chip ID") : t("Test1 编号", "Test1 token ID")}
                  <input id="reward-id" inputMode="numeric" value={id} maxLength={78} required disabled={busy} onChange={(event) => { setId(event.target.value); setSelected(undefined); setNotice(undefined); }} />
                </label>}
                <button type="submit" className="button button-secondary" disabled={busy}>{checking ? t("正在读取…", "Reading…") : t("核对可领取金额", "Check claimable amount")}</button>
                {displayed && <div className="inner-card" aria-live="polite">
                  <Stat label={t("该区块可领取金额", "Claimable at this block")} value={`${formatUnits(displayed.quote.amount, displayed.quote.decimals)} ${displayed.quote.unit}`} />
                  <p className="quiet my-2 text-xs">{t("核验区块", "Verified block")} {displayed.quote.blockNumber.toLocaleString(locale === "zh" ? "zh-CN" : "en-US")} · {t("签名前重新模拟，需网络 Gas。", "Simulated again before signing. Network gas applies.")}</p>
                  {page && <p className="quiet my-2 text-sm">
                    {t(`本次结算第 ${page.cursor + 1n}–${page.end} 条租约，共 ${page.count} 条。确认后请再次核对余下租金。`,
                      `This transaction settles leases ${page.cursor + 1n}–${page.end} of ${page.count}. Check again after confirmation for remaining rent.`)}
                  </p>}
                  {displayed.quote.amount > 0n
                    ? <button type="button" className="button button-primary" disabled={busy} onClick={() => void claim()}>{t("在 X Layer 领取", "Claim on X Layer")}</button>
                    : page && <button type="button" className="button button-secondary" disabled={busy} onClick={() => void claim()}>
                      {t("仅结算本页并翻页（不提币，需 Gas）", "Advance rental page (no withdrawal, gas applies)")}
                    </button>}
                </div>}
              </form>}
          </>}
    {hash && <p className="my-2 text-sm"><a className="text-cyan-200" href={`${explorer}/tx/${hash}`} target="_blank" rel="noreferrer" title={hash}>{t("查看结算交易", "View settlement transaction")} {shortAddress(hash)} <ArrowUpRight size={13} className="inline" aria-hidden="true" /></a></p>}
    {pending && <button type="button" className="button button-secondary" disabled={sending} onClick={() => void checkPending()}>{t("检查交易回执", "Check transaction receipt")}</button>}
    {(notice || sending) && <p className="quiet mt-2 text-sm" role="status">{sending ? pending ? notices.submitted : t("正在核验领取资格并等待钱包确认。", "Checking claim eligibility and waiting for wallet approval.") : notice && notices[notice]}</p>}
  </section>;
}
