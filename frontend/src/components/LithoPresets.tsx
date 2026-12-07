import { ArrowRight, Binary, Cpu, Layers3 } from "lucide-react";
import { useLocale } from "@/lib/locale";
import styles from "./LithoFabView.module.css";

export type LithoPreset = "open" | "blackbox" | "verified";

export type VerifiedFabDesign = {
  gates: number;
  depth?: number;
  area?: number;
  title?: string;
};

export function LithoPresets({ active, choose, verifiedDesign }: {
  active: LithoPreset | "custom";
  choose: (preset: LithoPreset) => void;
  verifiedDesign?: VerifiedFabDesign;
}) {
  const { t } = useLocale();
  const presets = [
    {
      id: "open",
      icon: Layers3,
      title: t("25nm 稳健开源矿机", "25nm open miner"),
      badge: t("推荐", "Recommended"),
      subtitle: t("3.2× 算力 · 2 张光掩模", "3.2× hashrate · 2 masks"),
      detail: t("免 IRIS 开盖扣罚 · MPW 挂载锁定 60% SIL", "No IRIS slash risk · 60% SIL backing with MPW"),
    },
    {
      id: "blackbox",
      icon: Cpu,
      title: t("7nm / 2nm 黑盒巨鲸", "7nm / 2nm blackbox"),
      badge: t("高收益潜力", "Higher yield potential"),
      subtitle: t("6×–10× 算力 · 4–6 张光掩模", "6×–10× hashrate · 4–6 masks"),
      detail: t("支持金属护盾 · 封闭制程需许可并可被审计", "Metal Shield compatible · Licensed and auditable while closed"),
    },
    {
      id: "verified",
      icon: Binary,
      title: t("我的 TCT1 真实网表", "My verified Test1 netlist"),
      badge: null,
      subtitle: verifiedDesign
        ? t(`${verifiedDesign.gates} 门 · SHA-256 已核验`, `${verifiedDesign.gates} gates · SHA-256 verified`)
        : t("导入链上核验设计", "Import an on-chain verified design"),
      detail: verifiedDesign?.title ?? t("核验 Test1 网表以解锁此方案", "Verify a Test1 netlist to use this preset"),
    },
  ] as const;

  return <div className={styles.presets} role="group" aria-label={t("选择流片方案", "Fabrication presets")}>
    {presets.map(({ id, icon: Icon, title, badge, subtitle, detail }) => {
      const selected = active === id;
      const content = <>
        <span className={styles.presetIcon}><Icon size={20} aria-hidden="true" /></span>
        <span className={styles.presetBody}>
          <span className={styles.presetTitle}>{title}{badge && <small className={styles.presetBadge}>{badge}</small>}</span>
          <strong className={styles.presetSpec}>{subtitle}</strong>
          <span className={styles.presetDetail}>{detail}</span>
        </span>
        <ArrowRight className={styles.presetArrow} size={16} aria-hidden="true" />
      </>;

      if (id === "verified" && !verifiedDesign) return <a key={id} href="#overview?focus=test1" className={styles.preset} data-tone={id}>{content}</a>;
      return <button type="button" key={id} className={styles.preset} data-tone={id} aria-pressed={selected} onClick={() => choose(id)}>{content}</button>;
    })}
  </div>;
}
