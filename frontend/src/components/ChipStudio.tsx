"use client";

import { ArrowRight, ArrowUpRight, Gauge, Timer, Layers2 } from "lucide-react";
import { useState } from "react";
import { g01Preview } from "@/lib/g01Preview";
import { useLocale } from "@/lib/locale";

type PilotTab = "fab" | "market" | "lab" | "eda" | "reports";
export function pilotHref(tab: PilotTab, recipe?: "A" | "S" | "M") {
  return `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/season0/${recipe ? "?recipe=" + recipe : ""}#${tab}`;
}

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
      <div className="chip-eyebrow">G01 <span>/</span> {t("先锋季 · 免钱包试玩", "PILOT · NO WALLET")}</div>
      <h2 id="chip-studio-title">{t("经营你的芯片工厂", "Run a chip foundry")}</h2>
      <p>{t("用一个槽位排产，完工后释放槽位。切换工厂与买家，试试维修、转让和挂牌。", "Queue a chip, free the slot on completion, then switch between maker and buyer to repair, transfer or list it.")}</p>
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
        : t("7nm 黑盒仅提供 IRIS 风险演练，无法在先锋季排产。", "Explore 7nm IRIS risks in the practice lab. Pilot production excludes blackbox chips.")}</p>
      <a className="button button-primary" href={chip.open ? pilotHref("fab", size) : pilotHref("lab")}>
        {chip.open ? t(`试产 25nm ${size}`, `Try 25nm ${size}`) : t("进入攻防演练", "Try IRIS practice")}<ArrowRight size={16} aria-hidden="true" />
      </a>
      <a className="chip-market" href={pilotHref("market")}>{t("芯片交易与代工订单", "Trade chips & place orders")} <ArrowUpRight size={15} aria-hidden="true" /></a>
      <small>{t("仅本地模拟 · 无真实 SIL 或 NFT", "Local simulation · No real SIL or NFTs")}</small>
    </div>
  </section>;
}
