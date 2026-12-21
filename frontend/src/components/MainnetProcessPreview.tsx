"use client";

import { ArrowRight, Cpu, FlaskConical, LockKeyhole } from "lucide-react";
import { useId, useState } from "react";
import { G01_NODES, g01Preview, type G01Size } from "@/lib/g01Preview";
import { useLocale } from "@/lib/locale";
import { pilotHref } from "./ChipStudio";
import { SectionTitle, Stat } from "./ui";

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
  const [bonus, setBonus] = useState(5);
  const [size, setSize] = useState<G01Size>("S");
  const [reference, setReference] = useState("100");
  const lockReasonId = useId();
  const numberFormat = new Intl.NumberFormat(locale === "zh" ? "zh-CN" : "en-US", { maximumFractionDigits: 3 });
  const gateCount = gates ?? Number(reference);
  const spec = g01Preview(node, size, gateCount);
  const yieldPct = calibrated ? 100 : 65 + bonus;

  return <section className="surface tool-panel grid min-w-0 gap-3" data-mainnet-process-preview
    aria-label={t("主网制程预览", "Mainnet process preview")}>
    <SectionTitle icon={Cpu} title={t("G01 · 子芯片试算", "G01 · Chip calculator")}
      description={t("V2 每单占用一个自有或租用的 Test1 槽位，结算或取消后释放。", "Each V2 order uses one owned or rented Test1 slot until settlement or cancellation.")}
      action={<span className="mode-tag amber-tag">{t("候选规格 · 未上线", "Proposed · Not live")}</span>} />

    <div className="grid grid-cols-2 gap-2" role="group" aria-label={t("子芯片规格", "Chip size")}>
      {(["S", "M"] as const).map((edition) => {
        const option = g01Preview(node, edition, gateCount);
        return <button key={edition} type="button" className="ladder-node min-w-0" aria-pressed={size === edition}
          onClick={() => setSize(edition)}>
          <span className="node-main">{edition}<small>{edition === "S" ? t("单路", "Single") : t("双路", "Dual")}</small></span>
          <span className="node-meta">{numberFormat.format(option.feeSil)} SIL · {numberFormat.format(option.baseHash)} H/s</span>
        </button>;
      })}
    </div>
    <p className="quiet">{t("M 复制同一电路，基础费与标准单元为 S 的 2 倍，基础算力为 1.955 倍。光掩模按单计。", "M duplicates the circuit at twice the fee and cells for 1.955× the base weight. Masks are per order.")}</p>

    <div className="grid grid-cols-3 gap-2" role="group" aria-label={t("制程", "Process nodes")}>
      {G01_NODES.map((item, id) => <button key={item.nm} type="button" aria-pressed={node === id}
        className={`ladder-node min-w-0${item.nm < 25 ? " blackbox" : ""}`}
        onClick={() => onNodeChange(id)}>
        <span className="node-main">{item.nm}<small>nm</small></span>
        <span className="node-meta">{item.nm < 25
          ? t("黑盒", "Blackbox")
          : item.nm === 25 ? t("开源红线", "Open limit") : t("开源", "Open silicon")} · {item.hours}h</span>
        <span className="node-meta">{item.laneCells * 16} {t("门 / 路", "gates / lane")}</span>
        <span className="node-meta">{numberFormat.format(item.laneHash / 100)}× · {t(`${item.masks} 掩模`,
          `${item.masks} ${item.masks === 1 ? "mask" : "masks"}`)}</span>
      </button>)}
    </div>

    <div className="grid gap-2 sm:grid-cols-2">
      {gates === undefined ? <label className="field min-w-0">{t("参考电路门数", "Reference gates")}
        <input type="number" min={1} step={1} value={reference} onChange={(event) => setReference(event.target.value)} />
      </label> : <Stat label={t("已核验网表", "Verified netlist")}
        value={`${tokenId ? `Test1 #${tokenId} · ` : ""}${numberFormat.format(gates)} ${t("门", "gates")}`} />}
      <label className="field min-w-0">
        {t("母板良率加成试算", "Board yield scenario")}
        <select value={bonus} onChange={(event) => setBonus(Number(event.target.value))}>
          {[5, 10, 15, 20].map((points) => <option key={points} value={points}>
            65% + {points}% → {65 + points}%
          </option>)}
        </select>
      </label>
    </div>
    <p role="status" className={spec.fits ? "quiet" : "text-sm text-amber-200"}>
      {spec.fits ? t(`符合单路容量 · 每路上限 ${spec.maxGates} 门。门数不改变同档价格或算力。`,
        `Fits the ${spec.maxGates}-gate lane. Gate count does not change price or weight within this size.`)
        : t(`当前电路不适用。每路须为 1–${spec.maxGates} 个门，双路不能合并容量。下方仅列规格基准。`,
          `Circuit does not fit. Each lane requires 1–${spec.maxGates} gates. M cannot pool capacity. Figures below are reference specs only.`)}
    </p>
    <label className="check-card">
      <input type="checkbox" checked={calibrated} onChange={(event) => setCalibrated(event.target.checked)} />
      <span>
        <strong>{t("使用 EDA 校准", "Use EDA calibration")}</strong>
        <small>{t("每单消耗 1 份 EDA 校准，良率提升至 100%。", "One EDA Calibration per order raises yield to 100%.")}</small>
      </span>
    </label>

    <div className="stat-grid two" aria-live="polite">
      <Stat label={t("基础流片费", "Base fab fee")} value={`${numberFormat.format(spec.feeSil)} SIL`} />
      <Stat label={t("基础算力权重", "Base game weight")} value={`${numberFormat.format(spec.baseHash)} H/s`} />
      <Stat label={t("标准单元", "Standard Cells")} value={spec.cells} />
      <Stat label={t("光掩模", "Photomasks")} value={spec.masks} />
      <Stat label={t("最短生产周期", "Minimum production time")} value={`${spec.hours} h`} />
      <Stat label={t("模拟流片良率", "Simulated yield")} value={`${yieldPct}%`} />
      <Stat label={t("成功后回熔托管", "Escrow on success")} value={`${numberFormat.format(spec.lockedSil)} SIL · ${spec.lockedPct}%`} />
      <Stat label={t("制程风险", "Process risk")} value={spec.open ? t("免 IRIS 罚没", "Exempt from IRIS slashing")
        : t("需许可 · 可被 IRIS 审计", "License required · IRIS auditable")} />
    </div>
    <p className="quiet">{t("按 G01 默认费率试算，不含 VRGDA 材料费、租金与许可费。仅完工、活跃且未锁定的开源芯片 NFT 可转让或交易。黑盒芯片不可交易。",
      "G01 defaults exclude VRGDA materials, rent and license fees. Only completed, active, unlocked open-chip NFTs can transfer or trade. Blackbox chips cannot trade.")}</p>

    {preLaunch && <p id={lockReasonId} className="read-only-callout">
      <LockKeyhole size={16} aria-hidden="true" />
      {t("主网流片尚未开放。先锋季用本地点数试产，评委沙盒沿用旧版规则。", "Mainnet fabrication is locked. The pilot uses local points. The judge sandbox uses legacy rules.")}
    </p>}
    <div className="inline-actions">
      {preLaunch && <button className="button button-secondary" type="button" disabled aria-describedby={lockReasonId}>
        {t("创世启动时开放", "Opens at Genesis launch")}
      </button>}
      <a className="button button-primary" href={pilotHref("fab", node === 3 ? size : node === 0 && size === "S" ? "A" : undefined)}>
        {node === 3 || (node === 0 && size === "S")
          ? t(`试玩 ${spec.nm}nm ${size} 生产`, `Try ${spec.nm}nm ${size} in pilot`)
          : t("查看先锋季试产配方", "See pilot recipes")} <ArrowRight size={15} aria-hidden="true" />
      </a>
      <a className="button button-secondary" href="?demo=1#litho">
        <FlaskConical size={16} aria-hidden="true" />
        {t("去沙盒试跑流片", "Try sandbox fabrication")} <ArrowRight size={15} aria-hidden="true" />
      </a>
      <a className="button button-secondary" href="#mpw">{t("查看主网 MPW 挂牌", "Browse mainnet MPW listings")}</a>
    </div>
  </section>;
}
