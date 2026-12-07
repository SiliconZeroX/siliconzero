import { CircuitBoard } from "lucide-react";
import { useLocale } from "@/lib/locale";
import { NODES } from "@/lib/protocolMath";
import { SectionTitle } from "./ui";

export function NanometerLadder({ selected, redline, choose }: { selected: number; redline: number; choose: (id: number) => void }) {
  const { t } = useLocale();
  return <section className="surface ladder-panel" aria-label={t("制程选择", "Process node selection")}>
    <SectionTitle icon={CircuitBoard} title={t("制程梯度", "Process nodes")} />
    <div className="ladder-grid">
      {NODES.map((node) => <button type="button" key={node.id} aria-pressed={selected === node.id} onClick={() => choose(node.id)} className={`ladder-node${node.id > redline ? " blackbox" : ""}${node.id === redline ? " redline" : ""}`}>
        <span className="node-main">{node.nm}<small>nm</small></span><span className="node-meta">{node.multiplier}× <span>{node.id === redline ? t("开放红线", "OPEN LINE") : node.id > redline ? t("黑盒", "BLACKBOX") : t("开放", "OPEN")}</span></span>
      </button>)}
    </div>
  </section>;
}
