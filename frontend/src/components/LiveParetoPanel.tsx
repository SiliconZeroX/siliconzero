"use client";

import { ArrowUpRight, Binary, FileCheck2, RefreshCw } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { formatUnits, isAddressEqual, isHex, type Address, type Hash } from "viem";
import { xLayer } from "@/config/chains";
import { EDA_TRACKS } from "@/lib/edaBounty";
import {
  type LiveBlueprint, type LiveMulDesign, type LiveParetoAction, type LiveParetoFrontier, type LivePurchaseQuote,
  liveParetoConfigured, MAX_MUL_NETLIST_BYTES, parseBlueprintPrice, parseMulNetlist,
  readLiveParetoFrontier, readLivePurchaseQuote, sendLiveParetoAction, verifyLiveMulDesign,
} from "@/lib/livePareto";
import { useLocale } from "@/lib/locale";
import { hasErrorCode, waitForRegistryReceipt } from "@/lib/prelaunchWallet";
import { Empty, SectionTitle, shortAddress, Stat } from "./ui";
import type { usePrelaunchWallet } from "./usePrelaunchWallet";

type Wallet = ReturnType<typeof usePrelaunchWallet>;
type Notice = "failed" | "declined" | "walletBusy" | "confirmed" | "pending";
const explorer = xLayer.blockExplorers.default.url;
const oklink = "https://www.oklink.com/x-layer/evm/address";
const tapeSwarmEligibility = "0x522f5CcF6c8D16e840AD064b221972DA56762053";
const pendingKey = "siliconzero-live-pareto-pending";

export function TapeSwarmEligibilityBadge() {
  const { t } = useLocale();
  return <a className="inline-flex min-w-0 max-w-full items-center gap-2 rounded-md border border-emerald-300/20 px-2.5 py-1 text-xs text-emerald-200 hover:underline"
    href={`${oklink}/${tapeSwarmEligibility}/contract`} target="_blank" rel="noreferrer">
    <i className="status-dot green" aria-hidden="true" />
    <span>{t("TapeSwarm 资格适配器 · 主网已验真", "TapeSwarm Eligibility · Verified on Mainnet")}</span>
    <ArrowUpRight size={13} aria-hidden="true" />
  </a>;
}

function PqcInfrastructure() {
  const { t } = useLocale();
  const [mul, aes] = EDA_TRACKS;
  const items = [
    { ...mul, detail: t("已注册 · 1,024 组输入穷举", "Registered · Exhaustive verification of 1,024 inputs") },
    { ...aes, detail: t("已注册 · 256 位并行穷举", "Registered · 256-bit parallel exhaustive verification") },
    { label: "TapeSwarmBemEligibility", address: tapeSwarmEligibility,
      detail: t("已验真 · 对接 BEM 质押与蜂巢任务", "Verified · Connects BEM staking and swarm tasks") },
  ];

  return <div data-pqc-infrastructure>
    <ul className="divide-y divide-slate-700/60 border-y border-slate-700/60" aria-label={t("主网基础设施", "Mainnet infrastructure")}>
      {items.map(({ label, address, detail }) => <li key={address} className="space-y-1 py-3">
        <a className="flex min-w-0 items-start justify-between gap-3 rounded-sm hover:underline"
          href={`${oklink}/${address}/contract`} target="_blank" rel="noreferrer">
          <span className="min-w-0">
            <strong className="block break-words text-sm font-semibold text-slate-100">{label}</strong>
            <span className="block break-all font-mono text-xs text-cyan-200">{address}</span>
          </span>
          <ArrowUpRight className="mt-1 text-slate-400" size={15} aria-hidden="true" />
        </a>
        <p className="flex items-start gap-2 text-xs text-slate-300"><i className="status-dot green mt-1.5" aria-hidden="true" />{detail}</p>
      </li>)}
    </ul>
    <p className="mt-3 text-sm text-slate-300">{t(
      "PoAD 奖励池与三维帕累托结算将在正式创世启动时绑定；现可直连主网验证器只读验算，或在评委沙盒体验完整三维前沿。",
      "The PoAD reward pool and 3D Pareto settlement will be linked at Genesis launch. Use the mainnet verifiers for read-only checks now, or explore the full 3D frontier in the judge sandbox.",
    )}</p>
    <div className="inline-actions mt-3">
      <a className="button button-secondary" href="#eda">{t("EDA 悬赏", "EDA Bounties")}<ArrowUpRight size={14} aria-hidden="true" /></a>
      <a className="button button-secondary" href="?demo=1#pqc">{t("评委沙盒", "Judge Sandbox")}<ArrowUpRight size={14} aria-hidden="true" /></a>
    </div>
  </div>;
}

function readPending(): Hash | undefined {
  try {
    const hash = sessionStorage.getItem(pendingKey);
    if (hash && /^0x[0-9a-f]{64}$/i.test(hash) && isHex(hash)) return hash;
  } catch { /* Transaction confirmation is still available in this tab. */ }
}

function savePending(hash?: Hash) {
  try {
    if (hash) sessionStorage.setItem(pendingKey, hash);
    else sessionStorage.removeItem(pendingKey);
  } catch { /* Transaction confirmation is still available in this tab. */ }
}

function BlueprintListing({ design, disabled, submit }: { design: LiveBlueprint; disabled: boolean; submit: (action: LiveParetoAction) => void }) {
  const { t } = useLocale();
  const [price, setPrice] = useState(design.listed ? formatUnits(design.price, 18) : "");
  const [invalid, setInvalid] = useState(false);
  function list(event: FormEvent) {
    event.preventDefault();
    try {
      submit({ type: "list", fingerprint: design.fingerprint, price: parseBlueprintPrice(price.trim()), listed: true });
    } catch {
      setInvalid(true);
    }
  }
  return <form onSubmit={list} className="mt-3 space-y-2">
    <label className="field">{t("挂牌价格（SIL）", "Asking price (SIL)")}
      <input value={price} onChange={(event) => { setPrice(event.target.value); setInvalid(false); }} inputMode="decimal" maxLength={79} disabled={disabled} aria-invalid={invalid} required />
    </label>
    <div className="inline-actions">
      <button type="submit" className="button button-secondary" disabled={disabled}>{design.listed ? t("更新挂牌", "Update listing") : t("挂牌蓝图", "List blueprint")}</button>
      {design.listed && <button type="button" className="button button-secondary" disabled={disabled}
        onClick={() => submit({ type: "list", fingerprint: design.fingerprint, price: 0n, listed: false })}>{t("撤下挂牌", "Remove listing")}</button>}
    </div>
    {invalid && <p className="text-sm amber-text" role="alert">{t("请输入正数价格，最多 18 位小数。", "Enter a positive price with up to 18 decimal places.")}</p>}
  </form>;
}

function BlueprintPurchase({ design, buyer, disabled, submit, receiptHash }: {
  design: LiveBlueprint; buyer: Address; disabled: boolean; submit: (action: LiveParetoAction) => Promise<void>; receiptHash?: Hash;
}) {
  const { t } = useLocale();
  const [quote, setQuote] = useState<LivePurchaseQuote>();
  const [checked, setChecked] = useState(false);
  const [reading, setReading] = useState(false);
  const { author, fingerprint, price } = design;
  const refresh = useCallback(async () => {
    setChecked(true);
    setReading(true);
    try { setQuote(await readLivePurchaseQuote({ author, fingerprint, price }, buyer)); }
    catch { setQuote(undefined); }
    finally { setReading(false); }
  }, [author, buyer, fingerprint, price]);
  const lastReceipt = useRef(receiptHash);
  useEffect(() => {
    if (lastReceipt.current === receiptHash) return;
    lastReceipt.current = receiptHash;
    if (receiptHash && checked) void refresh();
  }, [checked, receiptHash, refresh]);

  const formattedPrice = `${formatUnits(price, 18)} SIL`;
  const enoughAllowance = quote && quote.allowance >= price;
  const enoughBalance = quote && quote.balance >= price;
  return <div className="mt-3 space-y-2">
    {quote && <p className="quiet text-sm">{t("钱包余额", "Wallet balance")} {formatUnits(quote.balance, 18)} SIL · {t("已授权", "Allowance")} {formatUnits(quote.allowance, 18)} SIL</p>}
    {quote?.licensed ? <p className="text-sm text-cyan-200">{t("此钱包已获许可。", "This wallet already holds the license.")}</p>
      : quote && !enoughBalance ? <p className="text-sm amber-text">{t("钱包 SIL 不足。", "Insufficient wallet SIL.")}</p>
        : quote && enoughAllowance ? <button type="button" className="button button-primary" disabled={disabled || reading}
            onClick={() => void submit({ type: "buy", design })}>{t(`购买许可 · ${formattedPrice}`, `Buy license · ${formattedPrice}`)}</button>
          : quote && <>
            <button type="button" className="button button-secondary" disabled={disabled || reading}
              onClick={() => void submit({ type: "approve", design })}>{t(`授权 ${formattedPrice}`, `Approve ${formattedPrice}`)}</button>
            <p className="quiet text-xs break-all">{t("授权对象", "Spender")} <a className="text-cyan-200" title={quote.spender} href={`${explorer}/address/${quote.spender}`} target="_blank" rel="noreferrer">PoAD {shortAddress(quote.spender)}</a>{t("。授权确认后可单独签署购买。", ". Approve first, then sign the purchase separately.")}</p>
          </>}
    {!quote && checked && !reading && <p className="text-sm amber-text" role="status">{t("挂牌变动或暂无法核验交易条件。请刷新挂牌后重试。", "The listing changed or purchase conditions could not be verified. Refresh the listings and try again.")}</p>}
    <button type="button" className="button button-secondary" disabled={disabled || reading} onClick={() => void refresh()}>
      {reading ? t("正在核对许可…", "Checking the license…") : checked ? t("更新购买条件", "Refresh purchase details") : t("核对购买条件", "Check purchase details")}
    </button>
  </div>;
}

export function LiveParetoPanel({ mode, wallet }: { mode: "pqc" | "ip"; wallet?: Wallet }) {
  const { t, locale } = useLocale();
  const [frontier, setFrontier] = useState<LiveParetoFrontier>();
  const [reading, setReading] = useState(liveParetoConfigured);
  const [unavailable, setUnavailable] = useState(false);
  const [file, setFile] = useState<File>();
  const [design, setDesign] = useState<LiveMulDesign>();
  const [checking, setChecking] = useState(false);
  const [invalidFile, setInvalidFile] = useState(false);
  const [pending, setPending] = useState<Hash>();
  const [lastHash, setLastHash] = useState<Hash>();
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  const loading = useRef({ revision: 0, mounted: false });
  const locked = useRef(false);
  const pendingHash = useRef<Hash | undefined>(undefined);

  const refresh = useCallback(async () => {
    if (!liveParetoConfigured) return;
    const job = ++loading.current.revision;
    setReading(true);
    setUnavailable(false);
    try {
      const data = await readLiveParetoFrontier();
      if (job === loading.current.revision) setFrontier(data);
    } catch {
      if (job === loading.current.revision) { setFrontier(undefined); setUnavailable(true); }
    } finally {
      if (job === loading.current.revision) setReading(false);
    }
  }, []);

  useEffect(() => {
    const request = loading.current;
    request.mounted = true;
    pendingHash.current = readPending();
    setPending(pendingHash.current);
    void refresh();
    return () => { ++request.revision; request.mounted = false; };
  }, [refresh]);

  async function checkFile(event: FormEvent) {
    event.preventDefault();
    if (!file || checking || sending) return;
    setChecking(true);
    setInvalidFile(false);
    try {
      if (file.size > MAX_MUL_NETLIST_BYTES) throw new Error("Netlist exceeds verifier limit.");
      setDesign(await verifyLiveMulDesign(parseMulNetlist(new Uint8Array(await file.arrayBuffer()))));
    } catch {
      setDesign(undefined);
      setInvalidFile(true);
    } finally {
      setChecking(false);
    }
  }

  async function confirm(hash: Hash) {
    try {
      const { receipt, replaced } = await waitForRegistryReceipt(hash);
      pendingHash.current = undefined;
      savePending();
      setPending(undefined);
      setLastHash(receipt.transactionHash);
      if (receipt.status === "success" && !replaced) {
        setNotice("confirmed");
        setDesign(undefined);
        await refresh();
      } else setNotice("failed");
    } catch {
      setNotice("pending");
    }
  }

  async function resendReceiptCheck() {
    if (locked.current || !pendingHash.current) return;
    locked.current = true;
    setSending(true);
    try { await confirm(pendingHash.current); }
    finally { locked.current = false; setSending(false); }
  }

  const connected = wallet?.connection;
  const verifiedTrack = Boolean(frontier?.mulVerifier);
  const walletActions = verifiedTrack;

  async function submit(action: LiveParetoAction) {
    if (!wallet || !connected || !walletActions || locked.current || pendingHash.current || readPending()) return;
    locked.current = true;
    setSending(true);
    setNotice(undefined);
    setLastHash(undefined);
    try {
      const hash = await sendLiveParetoAction(action, connected, () => loading.current.mounted ? wallet.current.current : null);
      pendingHash.current = hash;
      savePending(hash);
      setPending(hash);
      await confirm(hash);
    } catch (error) {
      setNotice(hasErrorCode(error, 4001) ? "declined" : hasErrorCode(error, -32002) ? "walletBusy" : "failed");
    } finally {
      locked.current = false;
      setSending(false);
    }
  }

  const noticeCopy = {
    failed: t("当前设计或交易未通过链上校验。请刷新后重试。", "The design or transaction did not pass on-chain checks. Refresh and retry."),
    declined: t("钱包请求已拒绝。", "Wallet request declined."),
    walletBusy: t("请在钱包中处理待确认请求。", "Respond to the pending request in your wallet."),
    confirmed: t("链上交易已确认。", "Transaction confirmed on-chain."),
    pending: t("交易已提交，等待区块确认。", "Transaction submitted, awaiting confirmation."),
  };
  const txHash = pending ?? lastHash;
  const busy = sending || checking || reading || Boolean(pending);

  return <section className="surface tool-panel min-w-0" data-live-pareto={mode}>
    <SectionTitle icon={mode === "pqc" ? Binary : FileCheck2} title={mode === "pqc" ? t("PoAD 链上设计前沿", "On-chain PoAD design frontier") : t("PoAD 蓝图挂牌", "PoAD blueprint listings")}
      description={mode === "pqc"
        ? (liveParetoConfigured ? t("PoD Mul4×6 验证 1,024 组输入，并记录门数、深度和面积。", "PoD Mul4×6 verifies 1,024 input combinations and records gates, depth, and area.") : undefined)
        : t("已核验设计的作者可在链上报价。创世启动、钱包持有足量 SIL 后，可购买已挂牌的许可。", "Authors of verified designs can set an on-chain price. Once Genesis is active, a wallet with enough SIL can buy a listed license.")}
      action={liveParetoConfigured && <button type="button" className="button button-secondary" onClick={() => void refresh()} disabled={reading || sending}><RefreshCw size={14} aria-hidden="true" />{t("刷新", "Refresh")}</button>} />
    {!liveParetoConfigured ? (mode === "pqc" ? <PqcInfrastructure /> : <Empty>{t("当前主网尚未接入 PoAD 合约。", "The PoAD contract is pending mainnet integration.")}</Empty>)
      : reading && !frontier ? <p role="status" className="quiet">{t("正在核验主网合约并读取前沿。", "Verifying mainnet contracts and reading the frontier.")}</p>
      : unavailable ? <Empty>{t("暂未核验 PoAD 合约连接。请刷新后重试。", "PoAD contract links could not be verified. Refresh and retry.")}</Empty>
      : frontier && !frontier.mulVerifier ? <Empty>{t("PoD Mul4×6 验证器待核验。", "The PoD Mul4×6 verifier awaits verification.")}</Empty>
      : frontier && <>
        <p className="quiet break-all text-sm"><a className="text-cyan-200" href={`${explorer}/address/${frontier.address}`} target="_blank" rel="noreferrer">PoAD <ArrowUpRight size={13} className="inline" aria-hidden="true" /></a>{" · "}{t("区块", "Block")} {frontier.blockNumber.toLocaleString(locale === "zh" ? "zh-CN" : "en-US")}</p>
        {mode === "pqc" && verifiedTrack && <form onSubmit={checkFile} className="my-4 space-y-3">
          <label className="field">{t("PoD Mul4×6 网表文件（.tapnet）", "PoD Mul4×6 netlist file (.tapnet)")}
            <input className="max-w-full" type="file" accept=".tapnet,application/octet-stream" disabled={busy}
              onChange={(event) => { setFile(event.target.files?.[0]); setDesign(undefined); setInvalidFile(false); }} />
          </label>
          <button type="submit" className="button button-secondary" disabled={!file || busy || Boolean(design)}>{checking ? t("正在核验…", "Verifying…") : t("读取链上验证结果", "Verify using the on-chain verifier")}</button>
          {invalidFile && <p className="text-sm amber-text" role="alert">{t("无法验证此文件。请选择有效的 PoD Mul4×6 TAPNET 文件。", "Verification failed. Choose a valid PoD Mul4×6 TAPNET file.")}</p>}
          {design && <div className="inner-card">
            <div className="stat-grid three"><Stat label={t("门数", "Gates")} value={design.gates} /><Stat label={t("深度", "Depth")} value={design.depth} /><Stat label={t("面积指标", "Area metric")} value={design.area} /></div>
            <p className="quiet mt-2 break-all text-xs" title={design.fingerprint}>{t("设计指纹", "Design fingerprint")} {design.fingerprint}</p>
            <button type="button" className="button button-primary mt-3" disabled={!connected || busy} onClick={() => void submit({ type: "submit", design })}>{t("提交设计到主网", "Submit design to mainnet")}</button>
            <p className="quiet mt-2 text-xs">{frontier.genesisState === "live"
              ? t("交易需支付网络 Gas，奖励由主网前沿变化与奖励池余额决定。", "Network gas applies. Rewards depend on the change to the mainnet frontier and the reward pool balance.")
              : t("交易需支付网络 Gas。创世前通过的设计奖励为 0 SIL，指纹将被记录，创世后不会补发奖励。", "Network gas applies. A design accepted before Genesis earns 0 SIL. Its fingerprint is recorded and earns no retroactive reward.")}</p>
          </div>}
        </form>}
        {walletActions && wallet && !connected && <div className="inline-actions my-3">
          <button type="button" className="button button-secondary" disabled={wallet.busy} onClick={() => void wallet.connect("okx")}>{t("连接 OKX 钱包", "Connect OKX Wallet")}</button>
          <button type="button" className="button button-secondary" disabled={wallet.busy} onClick={() => void wallet.connect("metamask")}>{t("连接 MetaMask", "Connect MetaMask")}</button>
          {wallet.error && <p role="alert" className="text-sm amber-text">{wallet.error}</p>}
        </div>}
        {txHash && <p className="my-2 text-sm"><a className="text-cyan-200" href={`${explorer}/tx/${txHash}`} title={txHash} target="_blank" rel="noreferrer">{t("查看交易", "View transaction")} {shortAddress(txHash)} <ArrowUpRight size={13} className="inline" aria-hidden="true" /></a></p>}
        {pending && <button type="button" className="button button-secondary" disabled={sending} onClick={() => void resendReceiptCheck()}>{t("检查交易回执", "Check transaction receipt")}</button>}
        {(notice || sending) && <p className="quiet my-2 text-sm" role="status">{sending ? (pending ? noticeCopy.pending : t("正在预演交易并等待钱包确认。", "Simulating the transaction and waiting for wallet approval.")) : notice && noticeCopy[notice]}</p>}
        {frontier.designs.length === 0 ? <Empty>{t("此已核验前沿暂无设计。", "The verified frontier has no designs yet.")}</Empty>
          : <ul className="mt-3 grid gap-2" aria-label={t("主网 PoD 设计", "Mainnet PoD designs")}>
            {frontier.designs.map((entry) => <li key={entry.fingerprint} className="inner-card min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong title={entry.fingerprint}>{shortAddress(entry.fingerprint)}</strong>
                <span className="quiet text-xs">{entry.gates} {t("门", "gates")} · {t("深度", "depth")} {entry.depth} · {t("面积指标", "area metric")} {entry.area}</span>
              </div>
              <p className="quiet mt-2 text-xs">{t("作者", "Author")} <a className="text-cyan-200" href={`${explorer}/address/${entry.author}`} title={entry.author} target="_blank" rel="noreferrer">{shortAddress(entry.author)}</a></p>
              {mode === "ip" && <>
                <p className="mt-2 break-all text-sm">{entry.listed ? `${formatUnits(entry.price, 18)} SIL` : t("未挂牌", "Unlisted")}</p>
                {verifiedTrack && connected && isAddressEqual(entry.author, connected.account)
                  && <BlueprintListing key={`${entry.fingerprint}:${entry.price}:${entry.listed}`} design={entry} disabled={busy} submit={(action) => void submit(action)} />}
                {frontier.genesisState === "live" && entry.listed && entry.price > 0n && connected && !isAddressEqual(entry.author, connected.account)
                  && <BlueprintPurchase key={`${entry.fingerprint}:${entry.price}:${connected.account}`} design={entry} buyer={connected.account} disabled={busy} submit={submit} receiptHash={lastHash} />}
              </>}
            </li>)}
          </ul>}
      </>}
    {mode === "pqc" && liveParetoConfigured && <p className="quiet mt-3 text-sm">{t("Dilithium / NTT、极简签名器和 EVM Gas 赛道的主网验证待接入。", "Mainnet verification for Dilithium / NTT, Minimal Signer, and EVM Gas is pending integration.")}</p>}
  </section>;
}
