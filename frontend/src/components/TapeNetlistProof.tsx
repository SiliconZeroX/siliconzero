"use client";

import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowRight, Binary, CircleCheck, ExternalLink, Search } from "lucide-react";
import { useLocale } from "@/lib/locale";
import { genesisHashrate } from "@/lib/protocolMath";
import { evaluateTapeBeat, hexBytes, NetlistProofError, readTest1Netlist, TEST1_COLLECTION, type NetlistProof } from "@/lib/tapeNetlist";
import { SectionTitle, shortAddress, Stat } from "./ui";

const patterns = [0x00, 0x55, 0xff] as const;
const designHashrate = `${genesisHashrate(0, "standard")}–${genesisHashrate(100, "flagship")} H/s`;

type ProofProps = {
  compact?: boolean;
  title?: string;
  description?: string;
  initialTokenId?: string;
  disabled?: boolean;
  onTokenChange?: () => void;
  onTokenSubmit?: (tokenId: bigint) => void;
  onVerified?: (proof: NetlistProof) => void;
  onUseDesign?: (proof: NetlistProof) => void;
  footer?: ReactNode;
};

export function TapeNetlistProof({
  compact = false, initialTokenId = "421", disabled = false, title, description,
  onTokenChange, onTokenSubmit, onVerified, onUseDesign, footer,
}: ProofProps) {
  const { t } = useLocale();
  const titleId = useId();
  const inputId = useId();
  const [tokenId, setTokenId] = useState(initialTokenId);
  const [proof, setProof] = useState<NetlistProof>();
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [pattern, setPattern] = useState(0);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  function updateToken(value: string) {
    request.current?.abort();
    setTokenId(value);
    setProof(undefined);
    setProblem("");
    setBusy(false);
    onTokenChange?.();
  }

  async function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = tokenId.trim().replace(/^#/, "");
    request.current?.abort();
    setProof(undefined);
    setProblem("");
    if (!/^\d{1,78}$/.test(value) || BigInt(value) >= (1n << 256n)) {
      setBusy(false);
      setProblem(t("请输入有效的 Test1 编号。", "Enter a valid nonnegative Test1 token ID."));
      return;
    }

    const token = BigInt(value);
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    onTokenSubmit?.(token);
    try {
      const result = await readTest1Netlist(token, controller.signal);
      if (!controller.signal.aborted) {
        setProof(result);
        onVerified?.(result);
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      const message = error instanceof Error ? error.message.split("\n")[0] : "";
      if (error instanceof NetlistProofError) {
        setProblem({
          rpc: t("X Layer 读取失败，请确认编号或稍后重试。", "X Layer read failed. Check the token ID or retry later."),
          relay: t("暂时无法读取 TapeRelay 文件，请稍后重试。", "TapeRelay data is unavailable. Please retry later."),
          commitment: t("网表 SHA-256 或文件长度与元数据不一致，已停止核验。", "Netlist SHA-256 or size mismatch. Verification stopped."),
        }[error.code]);
      } else if (/fetch|timeout|network|HTTP/i.test(message)) {
        setProblem(t("暂时无法从 X Layer 或 TapeRelay 读取数据，请稍后重试。", message));
      } else {
        setProblem(t("无法核验 TapeCode-Test1，请检查编号后重试。", message || "Unable to verify TapeCode-Test1."));
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  const input = proof && new Uint8Array(Math.ceil(proof.netlist.nIn / 8)).fill(patterns[pattern]);
  const lastInput = (proof?.netlist.nIn ?? 0) % 8;
  if (lastInput && input) input[input.length - 1] &= (1 << lastInput) - 1;
  const evaluation = proof && input && evaluateTapeBeat(proof.netlist, input);
  const patternLabels = [t("全零", "All zeros"), t("交替", "Alternating"), t("全一", "All ones")];
  const details = proof && input && evaluation && <>
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      <Stat label={t("逻辑深度", "Depth")} value={proof.netlist.depth} />
      <Stat label={t("输入 / 输出", "Inputs / outputs")} value={`${proof.netlist.nIn} / ${proof.netlist.nOut}`} />
      <Stat label={t("文件大小", "File size")} value={`${proof.byteLength} B`} />
    </div>
    <code className="break-all text-xs text-slate-300" title={t("TapeRelay 元数据 SHA-256", "TapeRelay metadata SHA-256")}>{proof.sha256}</code>
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <label className="flex items-center gap-2">{t("TAP-02 输入模式", "TAP-02 input pattern")}
        <select value={pattern} onChange={(event) => setPattern(Number(event.target.value))} className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1">
          {patternLabels.map((label, index) => <option key={index} value={index}>{label}</option>)}
        </select>
      </label>
      <code className="max-w-full break-all text-cyan-200" title={t("打包输入 → 打包输出", "Packed input to packed output")}>{hexBytes(input)} → {hexBytes(evaluation.outputs)}</code>
      {proof.netlist.latch > 0 && <code className="max-w-full break-all text-amber-200">{t("下一状态", "Next state")} {hexBytes(evaluation.nextState)}</code>}
    </div>
  </>;

  return <section className={`surface tool-panel ${compact ? "proof-panel" : ""}`} aria-labelledby={titleId}>
    <div id={titleId}><SectionTitle icon={Binary}
      title={title ?? t("核验 TapeCode 网表", "Verify a TapeCode netlist")}
      description={description ?? t("从 X Layer 读取 Test1，并用其链上 URI 指向的 TapeRelay 元数据核验网表 SHA-256。", "Read Test1 on X Layer and verify the netlist against the SHA-256 in its linked TapeRelay metadata.")}
    /></div>
    {compact && <span className="mode-tag test1-design-range mt-3" title={t("协议设计区间，按网表分数与主板档位计算。", "Protocol design range based on netlist score and motherboard tier.")}>
      {t("首日设计算力", "Day-one design hashrate")} · {designHashrate}
    </span>}
    <form onSubmit={(event) => void verify(event)} className="mt-3 flex flex-wrap items-end gap-2">
      <label className="field min-w-0 flex-1" htmlFor={inputId}>{t("Test1 编号", "Test1 token ID")}
        <input id={inputId} aria-label={t("Test1 编号", "Test1 token ID")} inputMode="numeric" value={tokenId} placeholder="#421"
          onChange={(event) => updateToken(event.target.value)} maxLength={79} disabled={disabled} required />
      </label>
      <button type="submit" className="button button-primary" disabled={busy || disabled}>
        <Search size={16} aria-hidden="true" />{busy ? t("核验中…", "Verifying…") : t("核验 Test1", "Verify Test1")}
      </button>
      {!compact && <a className="inline-flex items-center gap-1 py-2 text-sm text-cyan-300" href={`https://web3.okx.com/explorer/xlayer/address/${TEST1_COLLECTION}`} target="_blank" rel="noreferrer">{t("查看合约", "Collection")} <ExternalLink size={13} /></a>}
    </form>
    {problem && <p className="mt-3 text-sm text-rose-300" role="alert">{problem}</p>}
    {proof && <div className="mt-3 grid gap-3" aria-live="polite">
      <span className="inline-flex items-center gap-2 text-sm text-emerald-300"><CircleCheck size={15} className="shrink-0" />{t(`网表 SHA-256 已核验 · 区块 ${proof.block}`, `Netlist SHA-256 verified · block ${proof.block}`)}</span>
      <div className="grid grid-cols-3 gap-2">
        <Stat label={t("与非门", "NAND gates")} value={proof.netlist.nand} />
        <Stat label={t("逻辑深度", "Logic depth")} value={proof.netlist.depth} />
        <Stat label={t("所有者", "Owner")} value={<span title={proof.owner}>{shortAddress(proof.owner)}</span>} />
      </div>
      {onUseDesign && <button type="button" className="button button-primary w-fit" onClick={() => onUseDesign(proof)}>
        {t("用此网表去流片", "Fabricate with this netlist")} <ArrowRight size={15} aria-hidden="true" />
      </button>}
    </div>}
    {footer}
    {compact && details ? <details className="mt-3 text-sm"><summary className="cursor-pointer text-cyan-300">{t("区块与网表详情", "Block and netlist details")}</summary><div className="mt-3 grid gap-3">{details}</div></details>
      : details && <div className="mt-3 grid gap-3">{details}</div>}
  </section>;
}

export default TapeNetlistProof;
