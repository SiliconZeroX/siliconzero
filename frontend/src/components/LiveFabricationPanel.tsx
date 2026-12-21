"use client";

import { ArrowUpRight, Cpu, RefreshCw } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { formatUnits, isAddress, isAddressEqual, type Address, type Hash } from "viem";
import { xLayer } from "@/config/chains";
import {
  claimRefund, readRefund, confirmedChipAction, confirmedFabricationId, fabricationAvailable, fabricationNodes, liveFabricationConfigured, LiveFabricationError,
  type FabricationDraft, type LiveChipAction, type LiveFabricationAction, type LiveFabricationChip, type LiveFabricationQuote,
  parseFabricationBlueprint, parseFabricationChipId, readLiveFabricationChip, readLiveFabricationQuote, sendLiveChipAction, sendLiveFabricationAction,
} from "@/lib/liveFabrication";
import { exitMethods, type ExitKind } from "@/lib/exitTerms";
import { useLocale } from "@/lib/locale";
import { hasErrorCode, waitForRegistryReceipt } from "@/lib/prelaunchWallet";
import type { NetlistProof } from "@/lib/tapeNetlist";
import { QuicknetJob } from "./ProtocolMonitor";
import { Empty, SectionTitle, shortAddress, Stat } from "./ui";
import type { usePrelaunchWallet } from "./usePrelaunchWallet";

type Wallet = ReturnType<typeof usePrelaunchWallet>;
type Pending = { hash: Hash; kind: LiveFabricationAction["kind"] | LiveChipAction["kind"]; engine: Address; account: Address; chipId?: string };
type Status = "invalid" | "unavailable" | "checking" | "sign" | "confirming" | "confirmed" | "declined" | "walletBusy" | "changed" | "failed"
  | "fabricated" | "yieldFailure" | "cancelled" | "shielded" | "annealed" | "reforged" | "withdrawn";
const explorer = xLayer.blockExplorers.default.url;
const pendingKey = "siliconzero:live-fabrication:196:v1";

function loadPending(): Pending | undefined {
  try {
    const raw = sessionStorage.getItem(pendingKey);
    if (!raw) return;
    const item = JSON.parse(raw);
    if (!/^0x[0-9a-f]{64}$/i.test(item.hash ?? "") || !isAddress(item.engine ?? "") || !isAddress(item.account ?? "")) return;
    if (["approveFabSil", "approveFabBem", "request", "approveMaterial", "buyMaterial"].includes(item.kind)) return item as Pending;
    if (["resolve", "cancel", "shield", ...Object.keys(exitMethods)].includes(item.kind) && typeof item.chipId === "string") {
      parseFabricationChipId(item.chipId);
      return item as Pending;
    }
  } catch { /* Receipt checks remain available in the current view. */ }
}

function storePending(item?: Pending) {
  try {
    if (item) sessionStorage.setItem(pendingKey, JSON.stringify(item));
    else sessionStorage.removeItem(pendingKey);
  } catch { /* Receipt checks remain available in the current view. */ }
}

export function LiveFabricationPanel({ wallet, proof, selectedBoardId }: {
  wallet?: Wallet;
  proof?: NetlistProof;
  selectedBoardId?: string;
}) {
  const { t, locale } = useLocale();
  const proofKey = proof ? [proof.tokenId, proof.sha256].join(":") : "";
  const [manualGates, setManualGates] = useState<{ proofKey: string; value: string }>();
  const [node, setNode] = useState(3);
  const [useCredit, setUseCredit] = useState(false);
  const [calibrated, setCalibrated] = useState(false);
  const [payBem, setPayBem] = useState(false);
  const [blueprintInput, setBlueprintInput] = useState("");
  const [checked, setChecked] = useState<{ key: string; data: LiveFabricationQuote }>();
  const [reading, setReading] = useState(false);
  const [status, setStatus] = useState<Status>();
  const [pending, setPending] = useState<Pending>();
  const [lastHash, setLastHash] = useState<Hash>();
  const [chipId, setChipId] = useState<bigint>();
  const [chipInput, setChipInput] = useState("");
  const [chipChecked, setChipChecked] = useState<{ key: string; data: LiveFabricationChip | null }>();
  const [chipStatus, setChipStatus] = useState<"reading" | "invalid" | "unavailable">();
  const [busy, setBusy] = useState(false);
  const pendingRef = useRef<Pending | undefined>(undefined);
  const locked = useRef(false);
  const mounted = useRef(false);

  useEffect(() => {
    pendingRef.current = loadPending();
    setPending(pendingRef.current);
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const connected = wallet?.connection;
  const gates = manualGates?.proofKey === proofKey ? manualGates.value : proof?.netlist.gates.length.toString() ?? "";
  const draft = { useCredit,
    gates: /^\d{1,5}$/.test(gates) ? Number(gates) : 0, node, calibrated, payBem,
    boardId: selectedBoardId === undefined ? undefined : /^[0-9]{1,5}$/.test(selectedBoardId) ? BigInt(selectedBoardId) : 0n,
  } satisfies FabricationDraft;
  const draftKey = [useCredit, proofKey, gates, node, calibrated, payBem, selectedBoardId, connected?.account, blueprintInput].join("/");
  const chipKey = [chipInput, connected?.account].join("/");
  const quote = checked?.key === draftKey ? checked.data : undefined;
  const chip = chipChecked?.key === chipKey ? chipChecked.data : undefined;
  const chainReady = connected?.chainId === xLayer.id;
  const walletActive = chainReady && quote?.genesisLive && Boolean(quote.wallet);
  const disabled = reading || chipStatus === "reading" || busy || Boolean(pending);
  const isProof = proof && Number(gates) === proof.netlist.gates.length;

  async function updateQuote() {
    if (!liveFabricationConfigured || reading) return;
    setReading(true);
    setStatus(undefined);
    setChecked(undefined);
    try {
      const data = await readLiveFabricationQuote({ ...draft, blueprint: parseFabricationBlueprint(blueprintInput) }, connected?.account);
      if (mounted.current) setChecked({ key: draftKey, data });
    } catch (error) {
      if (mounted.current) setStatus(error instanceof LiveFabricationError && error.code === "invalid" ? "invalid" : "unavailable");
    } finally {
      if (mounted.current) setReading(false);
    }
  }

  async function lookupChip() {
    if (!liveFabricationConfigured || disabled) return;
    setChipStatus("reading");
    setChipChecked(undefined);
    try {
      const data = await readLiveFabricationChip(parseFabricationChipId(chipInput), connected?.account);
      if (mounted.current) { setChipChecked({ key: chipKey, data }); setChipStatus(undefined); }
    } catch (error) {
      if (mounted.current) setChipStatus(error instanceof LiveFabricationError && error.code === "invalid" ? "invalid" : "unavailable");
    }
  }

  async function confirm(item: Pending) {
    setStatus("confirming");
    try {
      const { receipt, replaced } = await waitForRegistryReceipt(item.hash);
      const lifecycle = receipt.status === "success" && !replaced && item.chipId
        && (item.kind === "resolve" || item.kind === "cancel" || item.kind === "shield" || Object.hasOwn(exitMethods, item.kind))
        ? await confirmedChipAction(receipt, item.engine, item.account, { kind: item.kind as LiveChipAction["kind"], chipId: BigInt(item.chipId) })
        : undefined;
      pendingRef.current = undefined;
      storePending();
      if (!mounted.current) return false;
      setPending(undefined);
      setLastHash(receipt.transactionHash);
      if (replaced || receipt.status !== "success") { setStatus("failed"); return false; }
      if (item.kind === "request") {
        const id = confirmedFabricationId(receipt, item.engine, item.account);
        if (id === undefined) { setStatus("failed"); return false; }
        setChipId(id);
        setChipInput(id.toString());
      }
      if (item.chipId && !lifecycle) { setStatus("failed"); return false; }
      setStatus(lifecycle ?? "confirmed");
      return true;
    } catch {
      if (mounted.current) setStatus("confirming");
      return false;
    }
  }

  async function checkReceipt() {
    const item = pendingRef.current;
    if (!item || locked.current) return;
    locked.current = true;
    setBusy(true);
    try { if (await confirm(item)) { setChecked(undefined); setChipChecked(undefined); } }
    finally { locked.current = false; setBusy(false); }
  }

  async function execute(action: LiveFabricationAction | LiveChipAction) {
    if (!wallet || !connected || !chainReady || locked.current || pendingRef.current || loadPending()) return;
    const subject = "chipId" in action ? chip : walletActive ? quote : undefined;
    if (!subject) return;
    locked.current = true;
    setBusy(true);
    setStatus("checking");
    setChipId(undefined);
    setLastHash(undefined);
    try {
      const current = () => mounted.current ? wallet.current.current : null;
      const sign = () => setStatus("sign");
      const hash = "chipId" in action && chip
        ? await sendLiveChipAction(action, chip, connected, current, sign)
        : !("chipId" in action) && quote ? await sendLiveFabricationAction(action,
          { ...draft, blueprint: parseFabricationBlueprint(blueprintInput) }, quote, connected, current, sign) : undefined;
      if (!hash) return;
      if (!/^0x[0-9a-f]{64}$/i.test(hash) || /^0x0{64}$/i.test(hash)) throw new Error("Invalid wallet transaction hash");
      const item = {
        hash, kind: action.kind, engine: "engine" in subject ? subject.engine : subject.fab, account: connected.account,
        chipId: "chipId" in action ? action.chipId.toString() : undefined,
      } satisfies Pending;
      pendingRef.current = item;
      storePending(item);
      if (!mounted.current) return;
      setPending(item);
      if (await confirm(item)) { setChecked(undefined); setChipChecked(undefined); }
    } catch (error) {
      if (!mounted.current) return;
      if (hasErrorCode(error, 4001)) setStatus("declined");
      else if (hasErrorCode(error, -32002)) setStatus("walletBusy");
      else if (error instanceof LiveFabricationError) {
        setChecked(undefined);
        setChipChecked(undefined);
        setStatus("changed");
      } else setStatus("failed");
    } finally {
      locked.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  const statusCopy = {
    invalid: t("请核对门数、母板编号或蓝图指纹。", "Check the gate count, motherboard ID, or blueprint fingerprint."),
    unavailable: t("暂时无法核验光刻合约连接或读取报价。", "The fabrication links or quote could not be verified."),
    checking: t("正在重新核验链上条件…", "Rechecking on-chain conditions…"),
    sign: t("请在钱包中核对并确认。", "Review and confirm in your wallet."),
    confirming: t("已提交，正在等待链上确认。", "Submitted, awaiting on-chain confirmation."),
    confirmed: t("链上交易已确认。请更新报价查看最新库存和授权。", "Transaction confirmed. Refresh the quote for current stock and allowances."),
    declined: t("钱包请求已拒绝。", "Wallet request declined."),
    walletBusy: t("请先处理钱包中待确认的请求。", "Respond to the pending request in your wallet."),
    changed: t("报价、钱包或余额条件已改变。请更新报价。", "The quote, wallet, or available funds changed. Refresh the quote."),
    failed: t("交易未完成预期操作。核对浏览器记录后更新报价。", "The transaction did not complete the expected action. Check the explorer and refresh the quote."),
    fabricated: t("流片已结算，芯片已激活。", "Fabrication settled and the chip is active."),
    yieldFailure: t("订单已结算，未达到流片良率。", "The order settled with a fabrication yield failure."),
    cancelled: t("超时订单已取消，合约已退回托管资产和材料。", "The timed-out order was cancelled and the contract returned the escrow and materials."),
    annealed: t("已开始退火，72 小时后可领取。", "Annealing started. Claim after 72 hours."),
    reforged: t("芯片已熔炼，重铸额度已入账。", "Melt confirmed. Reforge credit added."),
    withdrawn: t("已确认熔炼提取。", "Melt withdrawal confirmed."),
    shielded: t("金属护盾充能已确认。", "Metal Shield charge confirmed."),
  };
  const materialName = { "1": t("标准单元", "Standard Cell"), "2": t("光掩模", "Photomask"), "3": t("EDA 校准", "EDA Calibration") };
  const chipStatuses = [
    t("无", "None"), t("待结算", "Pending"), t("已激活", "Active"), t("退火中", "Annealing"),
    t("已熔毁", "Melted"), t("已罚没", "Slashed"), t("流片失败", "Failed"), t("已取消", "Cancelled"),
  ];
  const chipBlockDate = (timestamp: bigint) => new Date(Number(timestamp) * 1_000).toISOString().slice(0, 16).replace("T", " ") + " UTC";
  const visibleHash = pending?.hash ?? lastHash;

  return <section className="surface tool-panel min-w-0" data-live-fabrication>
    <SectionTitle icon={Cpu} title={t("主网流片订单", "Mainnet fabrication checkout")}
      description={t("读取合约报价与材料库存，分开确认代币授权和流片请求。", "Read the contract quote and wallet stock, then sign approvals and the fabrication request separately.")} />
    {!liveFabricationConfigured ? <Empty>{t("光刻引擎与材料合约待接入。", "Fabrication and materials contracts are pending integration.")}</Empty> : <>
      <form className="mt-3 grid min-w-0 gap-3" onSubmit={(event: FormEvent) => { event.preventDefault(); void updateQuote(); }}>
        <div className="grid gap-2 sm:grid-cols-3">
          <label className="field">{t("逻辑门数", "Gate count")}<input value={gates} maxLength={5} inputMode="numeric" required disabled={disabled}
            onChange={(event) => setManualGates({ proofKey, value: event.target.value })} /></label>
          <label className="field">{t("制程", "Process node")}<select value={node} onChange={(event) => setNode(Number(event.target.value))} disabled={disabled}>
            {fabricationNodes.map((nm, index) => <option key={nm} value={index}>{nm}nm</option>)}
          </select></label>
          <label className="field">{t("外部费用币种", "External fee asset")}<select value={payBem ? "bem" : "okb"} onChange={(event) => setPayBem(event.target.value === "bem")} disabled={disabled}>
            <option value="okb">OKB</option><option value="bem">BEM</option>
          </select></label>
        </div>
        <label className="check-card"><input type="checkbox" checked={calibrated} onChange={(event) => setCalibrated(event.target.checked)} disabled={disabled} />
          <span><strong>{t("使用 1 个 EDA 校准材料", "Use one EDA Calibration")}</strong></span></label>
        <label className="check-card"><input type="checkbox" checked={useCredit} onChange={e => setUseCredit(e.target.checked)} disabled={disabled} />
          <span>{t("优先使用重铸额度抵扣流片费", "Apply reforge credit to fabrication first")}</span></label>
        <label className="field">{t("PoAD 蓝图指纹（可选）", "PoAD blueprint fingerprint (optional)")}
          <input className="min-w-0 font-mono" value={blueprintInput} onChange={(event) => setBlueprintInput(event.target.value)} placeholder="0x…" maxLength={66} disabled={disabled} />
        </label>
        <p className="quiet text-sm">{isProof
          ? t("门数取自已核验的 Test1 #" + proof.tokenId + " 网表。", "Gate count comes from verified Test1 #" + proof.tokenId + ".")
          : t("按填写的门数向合约请求流片。", "The contract request uses the gate count entered above.")}{selectedBoardId ? " · MPW #" + selectedBoardId : ""}</p>
        <button className="button button-secondary w-fit" type="submit" disabled={disabled}><RefreshCw size={15} aria-hidden="true" />
          {reading ? t("正在核验报价…", "Verifying quote…") : t("读取链上报价", "Read on-chain quote")}
        </button>
      </form>

      {wallet && <div className="inline-actions mt-3">
        {connected ? <><span className="quiet">{t("钱包", "Wallet")} {shortAddress(connected.account)}</span>
          {!chainReady && <button className="button button-secondary" type="button" disabled={wallet.busy || busy} onClick={() => void wallet.switchChain()}>
            {t("切换到 X Layer", "Switch to X Layer")}
          </button>}</> : <>
          <button className="button button-secondary" type="button" disabled={wallet.busy || busy} onClick={() => void wallet.connect("okx")}>{t("连接 OKX 钱包", "Connect OKX Wallet")}</button>
          <button className="button button-secondary" type="button" disabled={wallet.busy || busy} onClick={() => void wallet.connect("metamask")}>{t("连接 MetaMask", "Connect MetaMask")}</button>
        </>}
        {wallet.error && <span className="amber-text text-sm" role="status">{t("请检查钱包连接或网络。", "Check your wallet connection or network.")}</span>}
      </div>}

      {quote && <div className="mt-4 grid gap-3">
        <p className="quiet flex flex-wrap gap-x-2 text-sm"><a className="text-cyan-200" href={explorer + "/address/" + quote.fab} title={quote.fab} target="_blank" rel="noreferrer">Fab {shortAddress(quote.fab)} <ArrowUpRight size={13} className="inline" aria-hidden="true" /></a>
          <span>{t("报价区块", "Quote block")} {quote.blockNumber.toLocaleString(locale === "zh" ? "zh-CN" : "en-US")}</span></p>
        <div className="stat-grid two">
          <Stat label={t("流片费用上限", "Fabrication spending cap")} value={formatUnits(quote.totalSil, 18) + " SIL"} />
          <Stat label={t("外部费用", "External fee")} value={formatUnits(quote.externalFee, quote.payBem ? quote.bemDecimals : 18) + (quote.payBem ? " BEM" : " OKB")} />
        </div>
        {quote.board && <p className="quiet text-sm">{t("生产中 / 总槽位", "In use / total production slots")} {quote.board.used.toString()}/{quote.board.slots}
          {" · "}{t("工单结算或取消即释放", "Released on settlement or cancellation")}{" · "}
          {connected && isAddressEqual(quote.board.holder, connected.account)
            ? t("自有主板免租金", "No rent on your own board")
            : t("挂牌房东抽成", "Listed landlord share") + " " + quote.board.feeBps / 100 + "%"}</p>}
        {quote.blueprint && <p className={quote.blueprint.usable && !quote.blueprint.superseded ? "quiet text-sm" : "amber-text text-sm"}>{
          quote.blueprint.superseded ? t("这份蓝图已被前沿上的新设计替代。", "A newer frontier design has superseded this blueprint.")
            : quote.blueprint.usable ? t("已核对钱包许可与蓝图门数。", "Blueprint authorization and gate count verified.")
              : t("请核对钱包授权、蓝图指纹和门数。", "Check the wallet license, blueprint fingerprint, and gate count.")
        }</p>}
        {!quote.genesisLive && <p className="read-only-callout">{t("创世待启动。链上报价可查，钱包交易尚未开放。", "Genesis is pending. On-chain quotes are available and wallet transactions open at Genesis.")}</p>}
        {!quote.boardEligible && <p className="amber-text text-sm">{t("所选母板未开放外租或已无空闲槽位。", "The selected motherboard is unavailable or has no free slots.")}</p>}
        {quote.wallet && <div className="stat-grid two">
          <Stat label={t("钱包 SIL 余额", "Wallet SIL balance")} value={formatUnits(quote.wallet.silBalance, 18) + " SIL"} />
          <Stat label={quote.payBem ? t("钱包 BEM 余额", "Wallet BEM balance") : t("钱包 OKB 余额", "Wallet OKB balance")}
            value={quote.payBem ? formatUnits(quote.wallet.bemBalance, quote.bemDecimals) + " BEM" : formatUnits(quote.wallet.okbBalance, 18) + " OKB"} />
        </div>}
        <ul className="grid gap-2 sm:grid-cols-3">
          {quote.materialsRows.map((row) => {
            const missing = row.owned !== null && row.owned < row.required;
            const enoughSil = (quote.wallet?.silBalance ?? 0n) >= row.price;
            const allowBuy = (quote.wallet?.materialsAllowance ?? 0n) >= row.price;
            return <li key={String(row.id)} className="inner-card min-w-0 space-y-2">
              <strong className="text-sm">{materialName[String(row.id) as keyof typeof materialName]}</strong>
              <p className="quiet text-sm">{t("库存 / 需用", "Stock / required")} {row.owned?.toString() ?? "—"} / {row.required.toString()}</p>
              {missing && walletActive && quote.boardEligible && <button type="button" className="button button-secondary w-full" disabled={disabled || !enoughSil}
                onClick={() => void execute({ kind: allowBuy ? "buyMaterial" : "approveMaterial", id: row.id })}>
                {allowBuy ? t("购买 1 件", "Buy one") : t("授权 1 件金额", "Approve one")} · {formatUnits(row.price, 18)} SIL
              </button>}
            </li>;
          })}
        </ul>
        {walletActive && quote.wallet && <>
          <p className="quiet text-sm">{t("重铸余额", "Reforge balance")} {formatUnits(quote.wallet.creditBalance, 18)} SIL · {t("抵扣", "Credit used")} {formatUnits(quote.credit, 18)} · {t("钱包支付", "Wallet pays")} {formatUnits(quote.due, 18)} SIL</p>
          {fabricationAvailable(quote) ? <div className="inline-actions">
            {quote.wallet.fabSilAllowance < quote.due && <button type="button" disabled={disabled} className="button button-secondary"
              onClick={() => void execute({ kind: "approveFabSil" })}>{t("授权光刻引擎", "Approve Fab")} · {formatUnits(quote.due, 18)} SIL</button>}
            {quote.payBem && quote.wallet.fabBemAllowance < quote.externalFee && <button type="button" disabled={disabled} className="button button-secondary"
              onClick={() => void execute({ kind: "approveFabBem" })}>{t("授权光刻引擎", "Approve Fab")} · {formatUnits(quote.externalFee, quote.bemDecimals)} BEM</button>}
            {quote.wallet.fabSilAllowance >= quote.due && (!quote.payBem || quote.wallet.fabBemAllowance >= quote.externalFee) &&
              <button type="button" className="button button-primary" disabled={disabled} onClick={() => void execute({ kind: "request" })}>
                {t("请求主网流片", "Request mainnet fabrication")}
              </button>}
          </div> : <p className="quiet text-sm">{t("流片需要足量材料、余额和可用容量。", "Fabrication requires sufficient materials, balance, and capacity.")}</p>}
        </>}
      </div>}

      <div className="mt-5 grid gap-3 border-t border-slate-700/60 pt-4" data-fab-chip-lookup>
        <h3 className="font-semibold">{t("查询与结算主网芯片", "Look up and settle a mainnet chip")}</h3>
        <form className="flex flex-wrap items-end gap-2" onSubmit={(event: FormEvent) => { event.preventDefault(); void lookupChip(); }}>
          <label className="field min-w-0 flex-1">{t("芯片编号", "Chip ID")}
            <input value={chipInput} onChange={(event) => { setChipInput(event.target.value); setChipStatus(undefined); }}
              inputMode="numeric" maxLength={79} disabled={disabled} required />
          </label>
          <button type="submit" className="button button-secondary" disabled={disabled}>
            {chipStatus === "reading" ? t("正在读取…", "Reading…") : t("核对芯片", "Check chip")}
          </button>
        </form>
        {chipStatus === "invalid" && <p role="alert" className="amber-text text-sm">{t("请输入有效的正整数芯片编号。", "Enter a valid positive chip ID.")}</p>}
        {chipStatus === "unavailable" && <p role="alert" className="amber-text text-sm">{t("暂时无法读取芯片。请重试。", "Unable to read this chip. Try again.")}</p>}
        {chip === null && <p role="status" className="quiet text-sm">{t("该编号在核验区块未找到。", "No chip with that ID was found at the verified block.")}</p>}
        {chip && <div className="inner-card grid gap-3">
          <div className="stat-grid two">
            <Stat label={t("芯片状态", "Chip status")} value={chipStatuses[chip.status] ?? t("未知", "Unknown")} />
            <Stat label={t("持有人", "Owner")} value={<a className="text-cyan-200" href={explorer + "/address/" + chip.owner} title={chip.owner} target="_blank" rel="noreferrer">{shortAddress(chip.owner)}</a>} />
          </div>
          <p className="quiet text-sm">#{chip.id.toString()} · {fabricationNodes[chip.node]}nm · {chip.gates} {t("门", "gates")} · {t("核验区块", "Verified block")} {chip.blockNumber.toLocaleString(locale === "zh" ? "zh-CN" : "en-US")}</p>
          {chip.status === 1 && <>
            {chip.cancelAt > 0n && <QuicknetJob key={String(chip.id)} id={chip.id} expected={chip.engine} />}
            {chip.own && !chip.canResolve && !chip.canCancel && <p className="quiet text-sm">{t("流片结算尚未通过链上预演。可稍后重新核对。", "Settlement is not ready in the on-chain simulation. Check again later.")}</p>}
            {chip.cancelAt > 0n && !chip.canResolve && <p className="quiet text-sm">{t("未完成订单最早可取消时间", "Earliest cancellation time for an unfulfilled order")} {chipBlockDate(chip.cancelAt)}</p>}
          </>}
          {chip.status === 2 && chip.blackbox && <p className="quiet text-sm">
            {chip.shieldUntil > 0n ? t("护盾到期", "Shield expiry") + " " + chipBlockDate(chip.shieldUntil) : t("护盾尚未充能。", "Shield has not been charged.")}
            {chip.shieldStock !== undefined && " · " + t("金属护盾库存", "Metal Shield stock") + " " + chip.shieldStock}
          </p>}
          {chip.own && chainReady && (chip.status === 2 || chip.status === 3) &&
            <ChipExit key={chipKey + String(chip.blockNumber)} chip={chip} disabled={disabled} execute={execute} />}
          {chip.own && chainReady && <div className="inline-actions">
            {chip.canResolve && <button type="button" className="button button-primary" disabled={disabled}
              onClick={() => void execute({ kind: "resolve", chipId: chip.id })}>{t("结算主网流片", "Settle mainnet fabrication")}</button>}
            {chip.canCancel && <button type="button" className="button button-secondary" disabled={disabled}
              onClick={() => void execute({ kind: "cancel", chipId: chip.id })}>{t("取消未完成订单并退款", "Cancel unfulfilled order and refund")}</button>}
            {chip.canShield && <button type="button" className="button button-secondary" disabled={disabled}
              onClick={() => void execute({ kind: "shield", chipId: chip.id })}>{t("消耗 1 个金属护盾充能", "Charge with one Metal Shield")}</button>}
          </div>}
        </div>}
      </div>

      {chainReady && wallet && connected &&
        <NativeRefund key={connected.account} wallet={wallet} disabled={disabled} />}

      {(status || visibleHash || pending) && <div className="inner-card mt-4 space-y-2" role="status" aria-live="polite">
        {chipId !== undefined
          ? <p>{t("链上订单已确认，等待流片结果。芯片 #" + chipId, "On-chain request confirmed. Awaiting fabrication result for chip #" + chipId + ".")}</p>
          : status && <p>{statusCopy[status]}</p>}
        {visibleHash && <a className="break-all text-sm text-cyan-200" href={explorer + "/tx/" + visibleHash} title={visibleHash} target="_blank" rel="noreferrer">
          {t("查看交易", "View transaction")} <ArrowUpRight size={13} className="inline" aria-hidden="true" />
        </a>}
        {pending && !busy && <button className="button button-secondary" type="button" onClick={() => void checkReceipt()}>{t("再次核对交易确认", "Check receipt again")}</button>}
      </div>}
    </>}
  </section>;
}

function ChipExit({ chip, disabled, execute }: {
  chip: LiveFabricationChip; disabled: boolean; execute: (action: LiveChipAction) => Promise<void>;
}) {
  const { t, locale } = useLocale();
  const [review, setReview] = useState<ExitKind>();
  const labels = {
    anneal: t("开始 72h 退火", "Start 72h anneal"), reforge: t("转入重铸额度", "Convert to reforge credit"),
    instant: t("即时提取 · 销毁 15%", "Withdraw now · 15% burned"), withdraw: t("领取退火资产", "Claim annealed SIL"),
  };
  const date = (ts: bigint) => new Date(Number(ts) * 1000).toLocaleString(locale === "zh" ? "zh-CN" : "en-US");
  const choices = (Object.keys(labels) as ExitKind[]).filter(k => chip.exits.allowed[k]);
  return <div className="grid gap-3 border-t border-white/10 pt-3 text-sm" data-chip-exit>
    <strong>{t("可熔炼锁仓", "Melt backing")} · {formatUnits(chip.lockedSil, 18)} SIL</strong>
    {chip.status === 3 && <span>{t("退火到期", "Anneal ends")} · {date(chip.withdrawAt)}</span>}
    {!choices.length && <p className="quiet">{t("尚未满足领取条件，请在退火和审计锁结束后重新核对。", "Check again after annealing and any audit lock end.")}</p>}
    {chip.auditLockUntil > 0n && <span className="quiet">{t("审计锁到期", "Audit lock ends")} · {date(chip.auditLockUntil)}</span>}
    <div className="inline-actions">{choices.map(k =>
      <button className="button button-secondary" type="button" key={k} disabled={disabled} onClick={() => setReview(k)}>{labels[k]}</button>)}</div>
    {review && <div className="inner-card space-y-2" role="group" aria-label={labels[review]}>
      <p>#{String(chip.id)} · {labels[review]} · {formatUnits(review === "instant" ? chip.exits.immediate : chip.lockedSil, 18)} SIL</p>
      {review === "instant" && <p>{t("永久销毁", "Permanent burn")} {formatUnits(chip.exits.tax, 18)} SIL</p>}
      {review === "reforge" && <p>{t("重铸额度只能抵扣协议消费，无法提回钱包。", "Reforge credit is for protocol purchases only and cannot be withdrawn.")}</p>}
      {review === "anneal" && <p>{t("到期后需再签署一笔领取交易。", "A second claim transaction is required at maturity.")}</p>}
      {review !== "withdraw" && <p className="amber-text">{t("确认后立即停止该芯片挖矿，无法撤销。", "This permanently stops the chip from mining.")}</p>}
      <div className="inline-actions"><button className="button button-primary" disabled={disabled} onClick={() => void execute({kind: review, chipId: chip.id})}>{t("核对并请求钱包确认", "Review in wallet")}</button>
        <button className="button button-secondary" disabled={disabled} onClick={() => setReview(undefined)}>{t("取消", "Cancel")}</button></div>
    </div>}
  </div>;
}

function NativeRefund({ wallet, disabled }: { wallet: Wallet; disabled: boolean }) {
  const { t } = useLocale();
  const [review, setReview] = useState<Awaited<ReturnType<typeof readRefund>>>();
  const [recipient, setRecipient] = useState(wallet.connection?.account.toString() ?? "");
  const [hash, setHash] = useState<Hash>();
  const [notice, setNotice] = useState<"error" | "pending" | "success">();
  const [busy, setBusy] = useState(false);
  const mounted = useRef(false);
  const lock = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  async function run(mode: "read" | "claim" | "confirm") {
    if (lock.current || disabled || !wallet.connection) return;
    lock.current = true;
    setBusy(true);
    setNotice(undefined);
    let submitted = mode === "confirm" ? hash : undefined;
    try {
      if (mode === "read") { setReview(undefined); setHash(undefined); setReview(await readRefund(wallet.connection.account)); return; }
      if (!review) return;
      if (mode === "claim") {
        if (!window.confirm(t("请核对 OKB 退款接收地址", "Check OKB refund recipient") + "\n" + recipient + "\n" + formatUnits(review.amount, 18) + " OKB")) return;
        submitted = await claimRefund(review, recipient, wallet.connection, () => mounted.current ? wallet.current.current : null);
        setHash(submitted);
      }
      if (!submitted) return;
      const { receipt, replaced } = await waitForRegistryReceipt(submitted);
      setHash(receipt.transactionHash);
      setReview(undefined);
      setNotice(!replaced && receipt.status === "success" && receipt.to?.toLowerCase() === review.fab.toLowerCase()
        && receipt.from.toLowerCase() === review.account.toLowerCase() ? "success" : "error");
    } catch { setNotice(submitted ? "pending" : "error"); }
    finally { setBusy(false); lock.current = false; }
  }
  const off = disabled || busy;
  return <details className="mt-4 border-t border-white/10 pt-4 text-sm">
    <summary className="cursor-pointer">{t("智能账户 · OKB 退款", "Smart account · OKB refund")}</summary>
    <div className="mt-3 grid gap-3">
      <p className="quiet">{t("智能账户取消或流片失败后，可将合约记账的原生币退至可接收 OKB 的地址。", "After cancellation or a failed fabrication, send credited funds to an address that accepts OKB.")}</p>
      <button disabled={off} className="button button-secondary" onClick={() => void run(notice === "pending" ? "confirm" : "read")}>
        {notice === "pending" ? t("复核回执", "Recheck receipt") : t("查询退款", "Check refund")}</button>
      {review && <strong>{formatUnits(review.amount, 18)} OKB</strong>}
      {review && review.amount > 0n && notice !== "pending" && <>
        <label className="field">{t("退款接收地址", "Recipient")}<input value={recipient} disabled={off} onChange={e=>setRecipient(e.target.value.trim())} /></label>
        <button disabled={off || !isAddress(recipient) || /^0x0{40}$/i.test(recipient)} className="button button-primary" onClick={() => void run("claim")}>{t("核对并领取退款", "Review and claim refund")}</button>
      </>}
      {notice && <p role="status">{notice === "pending" ? t("等待链上确认", "Awaiting confirmation") :
        notice === "success" ? t("退款已在链上确认", "Refund confirmed on-chain") : t("未确认退款，请核对账户、状态和回执。", "Refund unconfirmed. Check account, status and receipt.")}</p>}
      {hash && <a href={explorer + "/tx/" + hash} className="break-all" target="_blank" rel="noopener noreferrer">{hash}</a>}
    </div>
  </details>;
}
