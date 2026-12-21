"use client";

import { ArrowRight, ArrowUpRight, Gauge, Timer, Layers2 } from "lucide-react";
import { useState } from "react";
import { g01Preview } from "@/lib/g01Preview";
import { useLocale } from "@/lib/locale";

// Renderer samples from ChipArtwork. Never treat the serials as minted assets.
const samples = [
  { node: 3, size: "S", art: "25-s" },
  { node: 3, size: "M", art: "25-m" },
  { node: 4, size: "S", art: "7-s" },
] as const;

export function ChipStudio() {
  const { t } = useLocale();
  const [index, setIndex] = useState(0);
  const { node, size, art } = samples[index];
  const chip = g01Preview(node, size, 100);
  return <section className="chip-studio" data-chip={art} aria-labelledby="chip-studio-title">
    <div className="chip-specimen">
      <div role="img" aria-label={t(`${chip.nm}nm ${size} 芯片示例图`, `${chip.nm}nm ${size} sample artwork`)} />
      <span>{t("图样预览 · 未铸造", "Sample · Not minted")}</span>
    </div>
    <div className="chip-brief">
      <div className="chip-eyebrow">G01 <span>/</span> {t("先锋季 · 主网", "PIONEER · MAINNET")}</div>
      <h2 id="chip-studio-title">{t("经营你的芯片工厂", "Run a chip foundry")}</h2>
      <p>{t("沿用已登记的 Test1。生产占用一个槽位，结算后释放。开源芯片可独立转让、挂牌或交付。", "Use your registered Test1. Each run reserves a slot until settlement. Open chips can be transferred, listed or delivered.")}</p>
      <div className="chip-presets" role="group" aria-label={t("比较子芯片规格", "Compare chip designs")}>
        {samples.map((sample, i) => <button key={sample.art} type="button" aria-pressed={index === i} onClick={() => setIndex(i)}>
          {g01Preview(sample.node, sample.size, 100).nm}nm {sample.size}
        </button>)}
      </div>
      <div aria-live="polite" aria-atomic="true" className="chip-specs">
        <div><span><Gauge size={14} />{t("基础算力", "Base weight")}</span><strong>{chip.baseHash} <small>H/s</small></strong></div>
        <div><span><Timer size={14} />{t("最早交付", "Earliest delivery")}</span><strong>{chip.hours} <small>h</small></strong></div>
        <div><span><Layers2 size={14} />{t("每路上限", "Per lane")}</span><strong>{chip.maxGates} <small>{t("门", "gates")}</small></strong></div>
      </div>
    </div>
    <div className="chip-desk">
      <h3>{chip.open ? t("开源片 · 可转让", "Open · Transferable") : t("黑盒片 · 禁止交易", "Blackbox · Non-tradable")}</h3>
      <p>{chip.open
        ? t("仅活跃且未锁定的开源片可交易，转手不重置日龄。", "Only active, unlocked open chips can trade. Transfers preserve age.")
        : t("首期排产仅支持开源片。查看 7nm 黑盒的 IRIS 审计风险。", "The initial season supports open chips. See the IRIS risks of 7nm blackbox chips.")}</p>
      <a className="button button-primary" href={chip.open ? "#season?size="+size : "#iris"}>
        {chip.open ? t(`查看 25nm ${size}`, `View 25nm ${size}`) : t("查看审计机制", "Inspect IRIS rules")}<ArrowRight size={16} aria-hidden="true" />
      </a>
      <a className="chip-market" href="#season?tab=market">{t("芯片交易与代工订单", "Trade chips & place orders")} <ArrowUpRight size={15} aria-hidden="true" /></a>
      <small>{t("主网结算以链上创世状态为准", "Settlement follows the on-chain Genesis clock")}</small>
    </div>
  </section>;
}
