"use client";

import { Crosshair, RefreshCw, ShieldCheck } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { type Address, type Hash, type Hex, bytesToHex, formatUnits, isAddressEqual } from "viem";
import { xLayer } from "@/config/chains";
import {
  irisProbeExpiry, irisResolution, liveIrisConfigured, makeProbeCommitment, parseIrisId, parseIrisWord, readLiveIrisChip, sendLiveIrisAction,
  validAuditWitness,
  type LiveIrisAction, type LiveIrisChip,
} from "@/lib/liveIris";
import { useLocale } from "@/lib/locale";
import { hasErrorCode, waitForRegistryReceipt } from "@/lib/prelaunchWallet";
import { NODES } from "@/lib/protocolMath";
import { QuicknetJob } from "./ProtocolMonitor";
import { SectionTitle, shortAddress } from "./ui";
import type { usePrelaunchWallet } from "./usePrelaunchWallet";

type Selection = { chipId: bigint; ticketId?: bigint };
type Result = { kind: "chip"; chip: LiveIrisChip } | { kind: "empty" | "unavailable" };
type Notice = "invalidId" | "invalidTicket" | "invalidProof" | "invalidWitness" | "invalidProbe" | "probeMismatch" | "probeBackup" | "rejected" | "failed"
  | "confirmed" | "pending" | "probeHit" | "probeMiss" | "probeRefund" | "probeForfeit" | "auditHit" | "auditMiss";
type SubmittedGame = { kind: "revealProbe" | "expireProbe" | "reveal"; chipId: bigint; arena: Address; hunter: Address; backupKey?: string };
type ProbeWallet = NonNullable<LiveIrisChip["wallet"]>;
type ProbeSecret = { answer: number; salt: Hex };
const explorer = xLayer.blockExplorers.default.url;
const pendingKey = `siliconzero:iris-pending:v1.1:${xLayer.id}:${process.env.NEXT_PUBLIC_IRIS_ARENA_ADDRESS?.trim().toLowerCase() ?? "none"}`;
const inputClass = "min-w-0 rounded-lg border border-white/15 bg-[#081320] px-3 py-2 text-sm text-white";

function savePending(hash?: Hash, game?: SubmittedGame) {
  try {
    if (hash) sessionStorage.setItem(pendingKey, JSON.stringify({ hash, game: game && { ...game, chipId: String(game.chipId) } }));
    else sessionStorage.removeItem(pendingKey);
  } catch { /* The current panel still tracks the transaction. */ }
}

function probeBackupKey(arena: Address, account: Address, chipId: bigint, nonce: bigint, commitment: Hex) {
  return `siliconzero:iris-probe:v1.1:${xLayer.id}:${arena.toLowerCase()}:${account.toLowerCase()}:${chipId}:${nonce}:${commitment}`;
}

function rememberProbe(key: string, secret: ProbeSecret) {
  try { localStorage.setItem(key, JSON.stringify(secret)); return true; }
  catch { return false; }
}

function forgetProbe(key?: string) {
  if (!key) return;
  try { localStorage.removeItem(key); } catch { /* Browser storage is optional. */ }
}

function parseProbeSecret(answer: string, salt: string): ProbeSecret {
  if (!/^[0-6]$/.test(answer.trim())) throw new Error("Invalid probe answer.");
  return { answer: Number(answer), salt: parseIrisWord(salt) };
}

function timeLabel(value: bigint) {
  const number = Number(value);
  return number > 0 && number <= 8_640_000_000_000 ? new Date(number * 1000).toLocaleString() : "—";
}

function sil(value: bigint) { return `${formatUnits(value, 18)} SIL`; }

function LiveProbeControls({ chip, position, disabled, submit, report, refresh }: {
  chip: LiveIrisChip; position?: ProbeWallet; disabled: boolean; submit: (action: LiveIrisAction) => Promise<void>;
  report: (notice: Notice | undefined) => void; refresh: () => void;
}) {
  const { t } = useLocale();
  const [answer, setAnswer] = useState("");
  const [salt, setSalt] = useState("");
  const [backup, setBackup] = useState<ProbeSecret>();
  const [copied, setCopied] = useState(false);
  const [manualBackup, setManualBackup] = useState(false);
  const { arena, genesisLive, timestamp } = chip.context;
  const { probe, chipId } = chip;
  const account = position?.account;
  const ownProbe = probe && account && isAddressEqual(probe.hunter, account) ? probe : undefined;
  const nonce = ownProbe?.nonce ?? position?.probeNonce;
  const commitment = ownProbe?.commitment;

  useEffect(() => {
    if (!account || nonce === undefined || !commitment) return;
    try {
      const cached = localStorage.getItem(probeBackupKey(arena, account, chipId, nonce, commitment));
      if (!cached) return;
      const raw = JSON.parse(cached);
      const secret = parseProbeSecret(String(raw.answer), raw.salt);
      if (makeProbeCommitment(arena, chipId, account, nonce, secret.answer, secret.salt) !== commitment) return;
      setAnswer(String(secret.answer));
      setSalt(secret.salt);
    } catch { /* A manual backup can be pasted when browser storage is absent. */ }
  }, [account, arena, chipId, commitment, nonce]);

  function updateDraft(nextAnswer: string, nextSalt: string) {
    setAnswer(nextAnswer);
    setSalt(nextSalt);
    setBackup(undefined);
    setCopied(false);
    setManualBackup(false);
    report(undefined);
  }

  async function showBackup() {
    let secret: ProbeSecret;
    try { secret = parseProbeSecret(answer, salt); }
    catch { report("invalidProbe"); return; }
    setBackup(secret);
    setCopied(false);
    try {
      await navigator.clipboard.writeText(`${secret.answer} ${secret.salt}`);
      setCopied(true);
      setManualBackup(true);
    } catch { /* The editable input below allows the user to copy manually. */ }
  }

  function act(kind: "commitProbe" | "revealProbe") {
    if (!account || nonce === undefined) return;
    let secret: ProbeSecret;
    try { secret = parseProbeSecret(answer, salt); }
    catch { report("invalidProbe"); return; }
    const digest = makeProbeCommitment(arena, chipId, account, nonce, secret.answer, secret.salt);
    if (kind === "revealProbe") {
      if (digest !== commitment) { report("probeMismatch"); return; }
      void submit({ type: kind, chipId, ...secret });
      return;
    }
    if (!rememberProbe(probeBackupKey(arena, account, chipId, nonce, digest), secret) && !manualBackup) {
      report("probeBackup");
      return;
    }
    void submit({ type: kind, chipId, ...secret, nonce, fee: chip.probeFee });
  }

  const funded = position && position.probes > 0n && position.balance >= chip.probeFee;
  const needsApproval = position && position.allowance < chip.probeFee;
  const canEdit = Boolean(ownProbe?.canReveal || (!probe && chip.canProbe && funded && !needsApproval));
  const showingAttempt = Boolean(ownProbe && answer && salt);

  return <div className="grid min-w-0 gap-2 rounded-lg border border-white/10 bg-[#081320]/80 p-3" data-live-probe>
    <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-100"><Crosshair size={15} aria-hidden="true" />{t("24 小时探针", "24-hour probe")}</h3>
    <p className="text-xs text-slate-400">{t(`提交需 ${sil(chip.probeFee)} 和 1 枚探针。随机数认证后，用同一钱包揭示。`, `Commit with ${sil(chip.probeFee)} and one probe. Reveal with the same wallet once randomness is certified.`)}</p>
    {probe ? <div className="grid gap-2 text-xs text-slate-400" data-probe-pending>
      <QuicknetJob key={probe.jobId} id={probe.jobId} expected={arena} />
      <p>{t("提交钱包", "Committed by")} {shortAddress(probe.hunter)}</p>
      <p>{t("随机数截止", "Randomness deadline")} {timeLabel(probe.entropyDeadline)} · {t("揭示截止", "Reveal deadline")} {timeLabel(probe.revealDeadline)}</p>
      <p role="status">{probe.ready === null ? t("暂未读到随机数状态。", "Randomness status is temporarily unavailable.")
        : probe.canExpire ? probe.ready ? t("揭示已到期，可按未命中结算。", "The reveal deadline passed. This probe can settle as a miss.")
          : t("随机数未及时认证，可退回费用与探针材料额度。", "Randomness timed out. Close the probe to refund the fee and credit one probe.")
          : probe.ready ? t("随机数已认证，提交者现在可揭示。", "Randomness is certified. The submitting wallet can now reveal.")
            : t("正在等待信标与锚定验证。", "Waiting for the beacon and block anchor.")}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="button button-secondary" onClick={refresh}>{t("更新探针状态", "Refresh probe status")}</button>
        {probe.canExpire && position && <button type="button" className="button button-secondary" disabled={disabled} onClick={() => void submit({ type: "expireProbe", chipId })}>
          {probe.ready ? t("结算超时探针", "Settle expired probe") : t("关闭并退回探针费用", "Close and refund probe fee")}</button>}
      </div>
    </div> : chip.chip.probeUntil > timestamp ? <p className="text-xs text-slate-400">{t("当前探针结束", "Active probe ends")} {timeLabel(chip.chip.probeUntil)}</p>
      : chip.nextProbe > timestamp ? <p className="text-xs text-slate-400">{t("下一次允许提交", "Next commitment available")} {timeLabel(chip.nextProbe)}</p>
        : !genesisLive ? <p className="text-xs text-slate-400">{t("主网创世启动后开放探针。", "Probes open after mainnet Genesis starts.")}</p>
          : !chip.activeEntropy ? <p className="text-xs text-slate-400">{t("随机源暂不可用。", "Entropy is unavailable.")}</p>
            : !chip.canProbe ? <p className="text-xs text-slate-400">{t("探针需对其他持有人的运行中芯片使用。", "Choose an active chip held by another wallet.")}</p>
              : position && !funded ? <p className="text-xs amber-text">{t("钱包的 SIL 或探针不足。", "The wallet needs more SIL or a probe.")}</p>
                : position && needsApproval && <button className="button button-secondary justify-self-start" type="button" disabled={disabled} onClick={() => void submit({ type: "approve", chipId, purpose: "probe", fee: chip.probeFee })}>{t(`授权 ${sil(chip.probeFee)}`, `Approve ${sil(chip.probeFee)}`)}</button>}
    {canEdit && <div className="grid min-w-0 gap-2 sm:grid-cols-[6.5rem_minmax(0,1fr)]">
      <label className="grid gap-1 text-xs text-slate-400">{t("猜测 (0–6)", "Guess (0–6)")}
        <input className={inputClass} inputMode="numeric" maxLength={1} value={answer} disabled={disabled} onChange={(event) => updateDraft(event.target.value, salt)} />
      </label>
      <label className="grid gap-1 text-xs text-slate-400">{t("探针盐值", "Probe salt")}
        <input className={inputClass} type="password" maxLength={66} autoComplete="off" value={salt} disabled={disabled} onChange={(event) => updateDraft(answer, event.target.value)} />
      </label>
    </div>}
    {(canEdit || showingAttempt) && <div className="flex flex-wrap items-center gap-2">
      {canEdit && !probe && <button type="button" className="button button-secondary" disabled={disabled} onClick={() => updateDraft(answer, bytesToHex(crypto.getRandomValues(new Uint8Array(32))))}>{t("生成探针盐值", "Generate probe salt")}</button>}
      <button type="button" className="button button-secondary" disabled={!answer || !salt || disabled} onClick={() => void showBackup()}>{t("备份猜测和盐值", "Back up guess and salt")}</button>
      {canEdit && <button type="button" className="button button-primary" disabled={!answer || !salt || disabled} onClick={() => act(ownProbe ? "revealProbe" : "commitProbe")}>
        {ownProbe ? t("揭示探针", "Reveal probe") : t("提交探针承诺", "Commit probe")}
      </button>}
    </div>}
    {backup && <div className="grid min-w-0 gap-2 text-xs text-slate-400">
      <label className="grid gap-1">{copied ? t("已复制备份，请私下保存。", "Backup copied. Keep it private.") : t("请私下复制并保存此备份。", "Copy and keep this backup privately.")}
        <input type="text" readOnly className={inputClass} value={`${backup.answer} ${backup.salt}`} onFocus={(event) => event.target.select()} />
      </label>
      {!copied && <label className="flex items-center gap-2"><input type="checkbox" checked={manualBackup} onChange={(event) => setManualBackup(event.target.checked)} />{t("已保存备份", "I saved the backup")}</label>}
    </div>}
    {canEdit && <p className="text-xs text-slate-400">{t("提交前会在此浏览器保存猜测和盐值。换设备时可分别粘贴备份中的猜测和盐值。", "Your guess and salt are saved in this browser before submission. On a different device, enter them from your backup.")}</p>}
    {position && position.probeCredits > 0n && <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs text-slate-400">{t(`可领回 ${position.probeCredits} 枚探针`, `${position.probeCredits} probe(s) can be reclaimed`)}</span>
      <button type="button" className="button button-secondary" disabled={disabled} onClick={() => void submit({ type: "claimProbeMaterials", chipId })}>{t("领回一枚探针", "Reclaim one probe")}</button>
    </div>}
    {position && genesisLive && (chip.canSettleProbe || position.probeRewards > 0n) && <div className="grid gap-2 border-t border-white/10 pt-2 text-xs text-slate-400">
      <p>{t("钱包已结算挖矿收益", "Settled wallet mining proceeds")} <strong className="text-slate-100">{sil(position.probeRewards)}</strong></p>
      <p>{t("结算把该芯片尚未记账的探针收益计入钱包额度，领取需单独确认。", "Settle this chip to credit its pending probe proceeds to your wallet. Claiming requires a separate confirmation.")}</p>
      <div className="flex flex-wrap gap-2">
        {chip.canSettleProbe && <button type="button" className="button button-secondary" disabled={disabled} onClick={() => void submit({ type: "settleProbe", chipId })}>{t("结算此芯片的探针收益", "Settle this chip’s probe proceeds")}</button>}
        {position.probeRewards > 0n && <button type="button" className="button button-primary" disabled={disabled} onClick={() => void submit({ type: "claimProbeRewards", chipId })}>{t("领取钱包已结算收益", "Claim settled wallet proceeds")}</button>}
      </div>
    </div>}
  </div>;
}

export function LiveIrisPanel({ wallet }: { wallet?: ReturnType<typeof usePrelaunchWallet> }) {
  const { t } = useLocale();
  const [input, setInput] = useState("");
  const [ticket, setTicket] = useState("");
  const [witness, setWitness] = useState("");
  const [salt, setSalt] = useState("");
  const [selection, setSelection] = useState<Selection>();
  const [result, setResult] = useState<Result>();
  const [reading, setReading] = useState(false);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  const [pending, setPending] = useState<Hash>();
  const [lastHash, setLastHash] = useState<Hash>();
  const readJob = useRef({ revision: 0 });
  const busy = useRef(false);
  const pendingHash = useRef<Hash | undefined>(undefined);
  const submittedGame = useRef<SubmittedGame | undefined>(undefined);
  const account = wallet?.connection?.account;

  const refresh = useCallback(async (query: Selection, checkedAccount?: Address) => {
    const job = readJob.current;
    const request = ++job.revision;
    setReading(true);
    try {
      const chip = await readLiveIrisChip(query.chipId, checkedAccount, query.ticketId);
      if (request === job.revision) setResult(chip ? { kind: "chip", chip } : { kind: "empty" });
    } catch {
      if (request === job.revision) setResult({ kind: "unavailable" });
    } finally {
      if (request === job.revision) setReading(false);
    }
  }, []);

  useEffect(() => {
    const job = readJob.current;
    if (selection) void refresh(selection, account);
    return () => { ++job.revision; };
  }, [account, refresh, selection]);

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(pendingKey);
      if (!saved) return;
      const { hash, game } = JSON.parse(saved);
      if (!/^0x[\da-f]{64}$/i.test(hash)) return;
      pendingHash.current = hash as Hash;
      setPending(pendingHash.current);
      if (!game || !["reveal", "revealProbe", "expireProbe"].includes(game.kind) || !/^0x[\da-f]{40}$/i.test(game.arena)
        || !/^0x[\da-f]{40}$/i.test(game.hunter)) return;
      const chipId = parseIrisId(game.chipId);
      submittedGame.current = { ...game, chipId };
      setInput(chipId.toString());
      setSelection({ chipId });
    } catch { /* Pending checks are still available after submission in this tab. */ }
  }, []);

  async function confirmReceipt(hash: Hash) {
    try {
      const { receipt, replaced } = await waitForRegistryReceipt(hash);
      pendingHash.current = undefined;
      savePending();
      setPending(undefined);
      setLastHash(receipt.transactionHash);
      const game = submittedGame.current;
      submittedGame.current = undefined;
      if (receipt.status === "success" && !replaced) {
        if (!game) setNotice("confirmed");
        else if (game.kind === "expireProbe") {
          const refunded = irisProbeExpiry(receipt.logs, game.arena, game.chipId, game.hunter);
          if (refunded !== undefined) forgetProbe(game.backupKey);
          setNotice(refunded === undefined ? "confirmed" : refunded ? "probeRefund" : "probeForfeit");
        } else {
          const hit = irisResolution(receipt.logs, game.arena, game.chipId, game.hunter, game.kind);
          if (hit !== undefined && game.kind === "revealProbe") forgetProbe(game.backupKey);
          setNotice(hit === undefined ? "confirmed" : game.kind === "revealProbe" ? hit ? "probeHit" : "probeMiss" : hit ? "auditHit" : "auditMiss");
        }
      } else setNotice("failed");
      if (selection) await refresh(selection, wallet?.current.current?.account);
    } catch { setNotice("pending"); }
  }

  async function checkReceipt() {
    if (!pendingHash.current || busy.current) return;
    busy.current = true;
    setSending(true);
    try { await confirmReceipt(pendingHash.current); }
    finally { busy.current = false; setSending(false); }
  }

  async function submit(action: LiveIrisAction) {
    const connection = wallet?.current.current;
    if (!wallet || !connection || connection.chainId !== xLayer.id || busy.current || pendingHash.current) return;
    busy.current = true;
    setSending(true);
    setNotice(undefined);
    try {
      const hash = await sendLiveIrisAction(action, connection, () => wallet.current.current);
      if (result?.kind === "chip" && action.type === "reveal") {
        submittedGame.current = { kind: action.type, chipId: action.chipId, arena: result.chip.context.arena, hunter: connection.account };
      } else if (result?.kind === "chip" && result.chip.probe && (action.type === "revealProbe" || action.type === "expireProbe")) {
        const { arena } = result.chip.context;
        const { hunter, nonce, commitment } = result.chip.probe;
        submittedGame.current = { kind: action.type, chipId: action.chipId, arena, hunter, backupKey: probeBackupKey(arena, hunter, action.chipId, nonce, commitment) };
      }
      pendingHash.current = hash;
      setPending(hash);
      savePending(hash, submittedGame.current);
      await confirmReceipt(hash);
    } catch (error) { setNotice(hasErrorCode(error, 4001) ? "rejected" : "failed"); }
    finally { busy.current = false; setSending(false); }
  }

  function lookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current) return;
    try {
      const chipId = parseIrisId(input);
      setNotice(undefined);
      setResult(undefined);
      if (selection?.chipId !== chipId) { setWitness(""); setSalt(""); setTicket(""); }
      setSelection({ chipId, ticketId: selection?.chipId === chipId ? selection.ticketId : undefined });
    } catch { setNotice("invalidId"); }
  }

  const chip = result?.kind === "chip" && result.chip.chipId === selection?.chipId ? result.chip : undefined;
  const position = account && chip?.wallet && isAddressEqual(chip.wallet.account, account) ? chip.wallet : undefined;
  const disabled = sending || reading || Boolean(pending) || wallet?.connection?.chainId !== xLayer.id;

  function checkTicket() {
    if (!chip) return;
    try {
      setSelection({ chipId: chip.chipId, ticketId: parseIrisId(ticket) });
      setNotice(undefined);
    } catch { setNotice("invalidTicket"); }
  }

  function submitProof(kind: "commit" | "reveal", ticketId?: bigint) {
    if (!chip) return;
    try {
      const proof = { chipId: chip.chipId, witness: parseIrisWord(witness), salt: parseIrisWord(salt) };
      if (kind === "commit" && (!account || !validAuditWitness(chip, account, proof.witness))) {
        setNotice("invalidWitness");
        return;
      }
      void submit(kind === "commit" ? { type: kind, ...proof, ticketId, fee: ticketId === undefined ? chip.auditCost : 0n } : { type: kind, ...proof });
    } catch { setNotice("invalidProof"); }
  }

  const messages: Record<Notice, string> = {
    invalidId: t("请输入有效的流片芯片 ID。", "Enter a valid fabricated chip ID."),
    invalidTicket: t("请输入有效的 Test1 主板 ID。", "Enter a valid Test1 motherboard ID."),
    invalidProof: t("见证值和盐值都需要是 0x 开头的 32 字节十六进制值。", "The witness and salt must each contain 32 hexadecimal bytes prefixed by 0x."),
    invalidWitness: t("此见证值未达到当前钱包与芯片的公开难度门槛。", "This witness does not meet the public threshold for this wallet and chip."),
    invalidProbe: t("请输入 0–6 的猜测和以 0x 开头的 32 字节盐值。", "Enter a guess from 0 to 6 and a 32-byte salt prefixed by 0x."),
    probeMismatch: t("猜测或盐值与此钱包原先的承诺不匹配。", "The guess or salt does not match this wallet's original commitment."),
    probeBackup: t("浏览器无法保存数据。请先复制并私下保存备份。", "Browser storage is unavailable. Back up your guess and salt privately first."),
    rejected: t("钱包请求已拒绝。", "Wallet request declined."),
    failed: t("交易未完成。请核对最新芯片状态、费用或提交的凭证。", "Transaction incomplete. Check the current chip state, fee or supplied proof."),
    confirmed: t("交易已在 X Layer 确认。", "Transaction confirmed on X Layer."),
    pending: t("交易仍待确认，可以重新检查回执。", "Transaction is pending. You can check its receipt again."),
    probeHit: t("链上回执确认探针命中。", "The on-chain receipt confirmed a probe hit."),
    probeMiss: t("链上回执确认探针未命中。", "The on-chain receipt confirmed the probe missed."),
    probeRefund: t("探针费用已退给提交者，探针材料可单独领回。", "The probe fee was refunded to the submitting wallet. The probe material can be reclaimed separately."),
    probeForfeit: t("揭示窗口已结束，探针按未命中结算。", "The reveal window expired. The probe settled as a miss."),
    auditHit: t("链上回执确认审计命中。", "The on-chain receipt confirmed an audit hit."),
    auditMiss: t("链上回执确认审计未命中。", "The on-chain receipt confirmed the audit missed."),
  };

  const statusNames = [t("未创建", "None"), t("待流片", "Pending"), t("运行中", "Active"), t("退火中", "Annealing"),
    t("已熔炼", "Melted"), t("已结算", "Slashed"), t("流片失败", "Failed"), t("已取消", "Cancelled")];

  return <section className="surface min-w-0 p-4 sm:p-6" aria-label={t("主网 IRIS 游戏操作", "Mainnet IRIS game actions")}>
    <SectionTitle icon={ShieldCheck} title={t("主网 IRIS", "Mainnet IRIS")} description={t("按流片芯片 ID 查看 SiliconZero 合成游戏的探针、审计和赏金状态。", "Look up a fabricated chip to inspect probe, audit, and bounty status for the SiliconZero game.")} />
    {!liveIrisConfigured ? <p className="mt-3 text-sm text-slate-400">{t("IRIS 暂未接入主网。合约部署并连接后，这里会启用芯片查询与钱包操作。", "IRIS is awaiting mainnet wiring. Chip lookup and wallet actions will be available after deployment and linking.")}</p> : <>
      <form className="mt-4 grid items-end gap-2 sm:grid-cols-[minmax(0,1fr)_auto]" onSubmit={lookup}>
        <label className="grid gap-1 text-xs text-slate-400">{t("流片芯片 ID", "Fabricated chip ID")}
          <input className={inputClass} value={input} onChange={(event) => setInput(event.target.value)} inputMode="numeric" maxLength={79} disabled={sending} />
        </label>
        <button className="button button-secondary" type="submit" disabled={reading || sending}><RefreshCw size={14} />{reading ? t("读取中…", "Reading…") : t("核对芯片", "Check chip")}</button>
      </form>
      {result?.kind === "empty" && <p className="mt-3 text-sm text-slate-400" role="status">{t("此芯片 ID 尚未在流片合约中创建。", "There is no fabricated chip with this ID.")}</p>}
      {result?.kind === "unavailable" && <p className="mt-3 text-sm amber-text" role="status">{t("无法核验 IRIS 合约接线或读取还未完成。钱包操作暂不可用。", "IRIS wiring or chain data could not be verified. Wallet actions are unavailable.")}</p>}
    </>}

    {chip && <div className="mt-4 grid gap-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-white/10 bg-[#081320]/80 p-3 text-sm">
        <strong className="text-slate-100">#{chip.chipId.toString()} · {statusNames[chip.chip.status] ?? "—"}</strong>
        <span className="text-slate-400">{NODES[chip.chip.node]?.title ?? "—"} · {chip.chip.blackbox ? t("黑盒", "Blackbox") : t("开放", "Open")}</span>
        <a href={`${explorer}/address/${chip.chip.owner}`} className="text-cyan-200" target="_blank" rel="noreferrer">{t("持有人", "Owner")} {shortAddress(chip.chip.owner)}</a>
        <span className="text-xs text-slate-500">{t("区块", "Block")} {chip.context.blockNumber.toString()}</span>
      </div>

      {!account && wallet && <div className="flex flex-wrap gap-2">
        <button type="button" className="button button-secondary" disabled={wallet.busy} onClick={() => void wallet.connect("okx")}>{t("连接 OKX 钱包", "Connect OKX Wallet")}</button>
        <button type="button" className="button button-secondary" disabled={wallet.busy} onClick={() => void wallet.connect("metamask")}>{t("连接 MetaMask", "Connect MetaMask")}</button>
      </div>}
      {account && wallet?.connection?.chainId !== xLayer.id && <button type="button" className="button button-secondary justify-self-start" disabled={wallet?.busy} onClick={() => void wallet?.switchChain()}>{t("切换到 X Layer", "Switch to X Layer")}</button>}
      {wallet?.error && <p className="break-words text-xs amber-text" role="status">{wallet.error}</p>}

      <LiveProbeControls key={`${chip.context.arena}:${chip.chipId}:${position?.account ?? ""}:${position && chip.probe && isAddressEqual(chip.probe.hunter, position.account) ? chip.probe.nonce : position?.probeNonce ?? ""}`}
        chip={chip} position={position} disabled={disabled} submit={submit} report={setNotice}
        refresh={() => { if (!reading && !sending && selection) void refresh(selection, account); }} />

      <div className="grid gap-2 rounded-lg border border-white/10 bg-[#081320]/80 p-3">
        <h3 className="text-sm font-semibold text-slate-100">{t("合成芯片审计", "Synthetic chip audit")}</h3>
        {chip.pending && <div className="grid gap-1 text-xs text-slate-400">
          <p>{t("提交钱包", "Committed by")} {shortAddress(chip.pending.hunter)} · {t("截止", "Deadline")} {timeLabel(chip.pending.expires)}</p>
          {chip.pending.expiresNow ? position && <button className="button button-secondary justify-self-start" disabled={disabled} type="button" onClick={() => void submit({ type: "expire", chipId: chip.chipId })}>{t("结算超时审计", "Close expired audit")}</button>
            : <p>{t("从区块揭示", "Reveal from block")} {chip.pending.revealAfterBlock.toString()}</p>}
        </div>}
        {!chip.canAudit && !chip.pending && <p className="text-xs text-slate-400">{t("此芯片目前不符合审计条件。", "This chip is not currently eligible for an audit.")}</p>}
        {chip.canAudit && <p className="text-xs text-slate-400">{t(`付费提交 ${sil(chip.auditCost)} 和 ${chip.auditPacks} 份 IRIS 包。`, `Paid commitment costs ${sil(chip.auditCost)} and ${chip.auditPacks} IRIS pack(s).`)} {chip.shielded && t("金属护罩生效中。", "Metal shield active.")}</p>}
        {chip.difficulty > 0n && <dl className="grid gap-1 text-xs text-slate-400">
          <div><dt>{t("公开审计种子", "Public audit seed")}</dt><dd className="break-all font-mono">{chip.chip.trojanSeed}</dd></div>
          <div><dt>{t("哈希门槛（十六进制）", "Hash threshold (hex)")}</dt><dd className="break-all font-mono">0x{chip.difficulty.toString(16)}</dd></div>
        </dl>}
        {position && (chip.canAudit || chip.canReveal) && <>
          <p className="text-xs text-slate-400">{t("为当前钱包生成达到公开门槛的见证值。保存同一见证值和盐值，至少等到下一个区块再用同一钱包揭示。", "Use a witness that meets the public threshold for this wallet. Keep the witness and salt, then reveal from the same wallet in a later block.")}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="grid gap-1 text-xs text-slate-400">{t("审计见证值", "Audit witness")}
              <input className={inputClass} type="password" maxLength={66} autoComplete="off" value={witness} onChange={(event) => setWitness(event.target.value)} />
            </label>
            <label className="grid gap-1 text-xs text-slate-400">{t("盐值", "Salt")}
              <input className={inputClass} type="password" maxLength={66} autoComplete="off" value={salt} onChange={(event) => setSalt(event.target.value)} />
            </label>
          </div>
          {chip.canReveal && <button type="button" className="button button-primary justify-self-start" disabled={disabled} onClick={() => submitProof("reveal")}>{t("揭示审计", "Reveal audit")}</button>}
          {chip.canAudit && <>
            <button type="button" className="button button-secondary justify-self-start" disabled={disabled} onClick={() => setSalt(bytesToHex(crypto.getRandomValues(new Uint8Array(32))))}>{t("生成盐值", "Generate salt")}</button>
            <div className="flex flex-wrap items-end gap-2">
              <label className="grid gap-1 text-xs text-slate-400">{t("免费门票的 Test1 ID", "Test1 ID for a free ticket")}
                <input className={`${inputClass} w-40`} value={ticket} onChange={(event) => setTicket(event.target.value)} inputMode="numeric" maxLength={79} />
              </label>
              <button type="button" className="button button-secondary" disabled={disabled || !ticket.trim()} onClick={checkTicket}>{t("核对门票", "Check ticket")}</button>
            </div>
            {selection?.ticketId !== undefined && position.ticketId === undefined && <p className="text-xs amber-text">{t("该主板无可用门票。请核对主板等级、当前持有人与 24 小时冷却。", "No ticket is available for this board. Check its tier, active holder, and 24-hour cooldown.")}</p>}
            <div className="flex flex-wrap items-center gap-2">
              {position.ticketId !== undefined && ticket.trim().replace(/^#/, "").replace(/^0+(?=\d)/, "") === position.ticketId.toString()
                && <button type="button" className="button button-primary" disabled={disabled} onClick={() => submitProof("commit", position.ticketId)}>{t("使用门票提交", "Commit with ticket")}</button>}
              {position.balance < chip.auditCost || position.auditPacks < chip.auditPacks ? <p className="text-xs amber-text">{t("付费提交所需的 SIL 或 IRIS 包不足。", "The wallet needs more SIL or IRIS packs for a paid commitment.")}</p>
                : position.allowance !== chip.auditCost ? <button type="button" className="button button-secondary" disabled={disabled} onClick={() => void submit({ type: "approve", chipId: chip.chipId, purpose: "audit", fee: chip.auditCost })}>{t(`设定授权为 ${sil(chip.auditCost)}`, `Set allowance to ${sil(chip.auditCost)}`)}</button>
                  : <button type="button" className="button button-primary" disabled={disabled} onClick={() => submitProof("commit")}>{t("付费提交审计", "Commit paid audit")}</button>}
            </div>
          </>}
        </>}
        {chip.grant && <p className="text-xs text-slate-400">{t("赏金", "Bounty")} {sil(chip.grant.award)} · {t("已归属未领", "Vested and unpaid")} {sil(chip.grant.claimable)}</p>}
        {position && chip.canClaim && <button type="button" className="button button-primary justify-self-start" disabled={disabled} onClick={() => void submit({ type: "claim", chipId: chip.chipId })}>{t("领取已归属赏金", "Claim vested bounty")}</button>}
      </div>
      {position && <p className="break-all text-xs text-slate-500">{t("SIL 授权对象", "SIL allowance spender")} <a className="text-cyan-200" href={`${explorer}/address/${chip.context.arena}`} title={chip.context.arena} target="_blank" rel="noreferrer">IRIS {shortAddress(chip.context.arena)}</a></p>}
    </div>}

    {sending && <p className="mt-3 text-xs text-slate-400" role="status">{pending ? t("正在确认交易…", "Confirming transaction…") : t("正在模拟或等待钱包…", "Simulating or awaiting wallet…")}</p>}
    {notice && <p className={`mt-3 text-xs ${notice === "confirmed" || notice === "probeHit" || notice === "probeRefund" || notice === "auditHit" ? "text-cyan-200" : "amber-text"}`} role="status">{messages[notice]}</p>}
    {(pending || lastHash) && <a className="mt-2 block text-xs text-cyan-200" href={`${explorer}/tx/${pending ?? lastHash}`} target="_blank" rel="noreferrer">{t("在浏览器查看交易", "View transaction on explorer")}</a>}
    {pending && !sending && <button className="button button-secondary mt-2" type="button" onClick={() => void checkReceipt()}>{t("检查交易回执", "Check transaction receipt")}</button>}
  </section>;
}
