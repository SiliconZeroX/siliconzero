"use client";

import { ArrowRight, Cpu, FlaskConical, LockKeyhole } from "lucide-react";
import { useId, useState } from "react";
import { useLocale } from "@/lib/locale";
import { NODES, TIERS, photoMaskCost, standardCellsForGates } from "@/lib/protocolMath";
import { SectionTitle, Stat } from "./ui";

const OPEN_REDLINE_NODE = 3;
const REFERENCE_GATES = 100;
const BASE_YIELD = 65;
const MPW_TIER_LABELS = {
  standard: "标准 DUV",
  advanced: "先进 DUV",
  immersion: "浸没式 DUV",
  flagship: "旗舰 EUV",
} as const;
type Mounting = "standalone" | keyof typeof TIERS;

type MainnetProcessPreviewProps = {
  node: number;
  onNodeChange: (node: number) => void;
  gates?: number;
  tokenId?: string;
  preLaunch?: boolean;
};

export function MainnetProcessPreview({
  node, onNodeChange, gates, tokenId, preLaunch = true,
}: MainnetProcessPreviewProps) {
  const { locale, t } = useLocale();
  const [calibrated, setCalibrated] = useState(false);
  const [mounting, setMounting] = useState<Mounting>("standalone");
  const lockReasonId = useId();
  const numberFormat = new Intl.NumberFormat(locale === "zh" ? "zh-CN" : "en-US", { maximumFractionDigits: 2 });
  const process = NODES[node] ?? NODES[OPEN_REDLINE_NODE];
  const blackbox = process.id > OPEN_REDLINE_NODE;
  const mounted = mounting !== "standalone";
  // The Registry's tier bonus applies to every mounted process. Only open nodes receive 60% SIL backing.
  const yieldPct = calibrated ? 100 : BASE_YIELD + (mounted ? TIERS[mounting].yieldBonus : 0);
  const backingPct = mounted && !blackbox ? 60 : 50;
  const gateCount = gates ?? REFERENCE_GATES;
  const supportedSize = Number.isSafeInteger(gateCount) && gateCount >= 1 && gateCount <= 10_000;
  const fabricationSil = supportedSize ? numberFormat.format((gateCount + 8) * process.multiplier) : "—";

  return <section className="surface tool-panel grid min-w-0 gap-3" data-mainnet-process-preview
    aria-label={t("主网制程预览", "Mainnet process preview")}>
    <SectionTitle icon={Cpu} title={t("主网制程预览", "Mainnet process preview")}
      description={t("选择制程，比较良率、材料与 SIL 含金率。", "Select a node to compare yield, materials and SIL backing.")}
      action={<span className="mode-tag">{t("协议规格预览", "Protocol preview")}</span>} />

    <div className="grid grid-cols-3 gap-2" role="group" aria-label={t("制程", "Process nodes")}>
      {NODES.map((item) => <button key={item.id} type="button" aria-pressed={process.id === item.id}
        className={`ladder-node min-w-0${item.id > OPEN_REDLINE_NODE ? " blackbox" : ""}`}
        onClick={() => onNodeChange(item.id)}>
        <span className="node-main">{item.nm}<small>nm</small></span>
        <span className="node-meta">{item.id > OPEN_REDLINE_NODE
          ? t("黑盒", "Blackbox")
          : item.id === OPEN_REDLINE_NODE ? t("开源红线", "Open limit") : t("开源", "Open silicon")}</span>
        <span className="node-meta">{numberFormat.format(item.multiplier)}× · {t(`${photoMaskCost(item.id)} 掩模`,
          `${photoMaskCost(item.id)} ${photoMaskCost(item.id) === 1 ? "mask" : "masks"}`)}</span>
        <span className="node-meta">{item.id > OPEN_REDLINE_NODE
          ? t("含金率 50%", "50% backing")
          : t("含金率 50% / MPW 60%", "50% backing / MPW 60%")}</span>
      </button>)}
    </div>

    <label className="field">
      {t("良率对照 · MPW 母板", "Yield comparison · MPW board")}
      <select value={mounting} onChange={(event) => setMounting(event.target.value as Mounting)}>
        <option value="standalone">{t("独立流片", "Standalone")} · {BASE_YIELD}%</option>
        {(Object.keys(TIERS) as Array<keyof typeof TIERS>).map((tier) => <option key={tier} value={tier}>
          {t(MPW_TIER_LABELS[tier], TIERS[tier].title)} · {BASE_YIELD + TIERS[tier].yieldBonus}%
        </option>)}
      </select>
    </label>
    <label className="check-card">
      <input type="checkbox" checked={calibrated} onChange={(event) => setCalibrated(event.target.checked)} />
      <span>
        <strong>{t("使用 EDA 校准", "Use EDA calibration")}</strong>
        <small>{t("消耗 1 份 EDA 校准，良率提升至 100%。", "Use one EDA Calibration to raise yield to 100%.")}</small>
      </span>
    </label>

    <div className="stat-grid two" aria-live="polite">
      <Stat label={t("算力倍率", "Hashrate multiplier")} value={`${numberFormat.format(process.multiplier)}×`} />
      <Stat label={t("模拟流片良率", "Simulated yield")} value={`${yieldPct}%`} />
      <Stat label={t("标准单元", "Standard Cells")} value={supportedSize ? numberFormat.format(standardCellsForGates(gateCount)) : "—"} />
      <Stat label={t("光掩模", "Photomasks")} value={photoMaskCost(process.id)} />
      <Stat label={t("EDA 校准", "EDA Calibration")} value={calibrated ? 1 : 0} />
      <Stat label={t("SIL 含金率（成功后）", "SIL backing on success")} value={`${backingPct}%`} />
      <Stat label={t("基础流片费（材料另计）", "Base fab fee (excludes materials)")}
        value={supportedSize ? `${fabricationSil} SIL` : fabricationSil} />
      <Stat label={t("制程风险", "Process risk")} value={blackbox ? t("需许可 · 可被 IRIS 审计", "License required · IRIS auditable")
        : t("免 IRIS 罚没", "Exempt from IRIS slashing")} />
    </div>

    <p className="quiet">
      {gates === undefined
        ? t(`参考电路 · ${REFERENCE_GATES} 门`, `Reference circuit · ${REFERENCE_GATES} gates`)
        : t(`核验网表${tokenId ? ` Test1 #${tokenId}` : ""} · ${numberFormat.format(gateCount)} 门`,
          `Verified netlist${tokenId ? ` Test1 #${tokenId}` : ""} · ${numberFormat.format(gateCount)} gates`)}
      {!supportedSize && t(" · 流片支持 1–10,000 门。", " · Fabrication supports 1–10,000 gates.")}
    </p>

    {preLaunch && <p id={lockReasonId} className="read-only-callout">
      <LockKeyhole size={16} aria-hidden="true" />
      {t("主网流片尚未开放。可先在评委沙盒完成完整流程。", "Mainnet fabrication is locked until Genesis. Try the full flow in the judge sandbox.")}
    </p>}
    <div className="inline-actions">
      {preLaunch && <button className="button button-secondary" type="button" disabled aria-describedby={lockReasonId}>
        {t("创世启动时开放", "Opens at Genesis launch")}
      </button>}
      <a className="button button-primary" href="?demo=1#litho">
        <FlaskConical size={16} aria-hidden="true" />
        {t("去沙盒试跑流片", "Try sandbox fabrication")} <ArrowRight size={15} aria-hidden="true" />
      </a>
      <a className="button button-secondary" href="#mpw">{t("查看主网 MPW 挂牌", "Browse mainnet MPW listings")}</a>
    </div>
  </section>;
}
