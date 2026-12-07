import { ArrowRight, Check, CircuitBoard, Cpu, Vault } from "lucide-react";
import { useLocale } from "@/lib/locale";
import type { SandboxMilestones } from "@/lib/sandboxStore";

export function QuickStartBar({ milestones, starterFabricated, focusTest1 }: {
  milestones: SandboxMilestones;
  starterFabricated: boolean;
  focusTest1: () => void;
}) {
  const { t } = useLocale();
  const steps = [
    { label: t("验证 / 软质押 TCT1 主板", "Verify & soft-stake Test1"), icon: CircuitBoard, done: milestones.test1Verified && milestones.test1Activated },
    { label: t("一键 25nm 流片开挖", "Fabricate a 25nm miner"), icon: Cpu, done: starterFabricated, href: "#litho?preset=starter" },
    { label: t("领取 SIL 分红 / 参与 IRIS 审计", "Claim SIL or run an IRIS audit"), icon: Vault, done: milestones.audited || milestones.dividendClaimed, href: "#litho?focus=settlement" },
  ];
  const complete = steps.filter(({ done }) => done).length;

  return <nav className="quick-start" aria-labelledby="quick-start-title">
    <div className="quick-start-heading">
      <h2 id="quick-start-title">{t("三步上手", "Quick start")}</h2>
      <span aria-live="polite">{t(`已完成 ${complete} / 3`, `${complete} / 3 complete`)}</span>
    </div>
    <ol className="quick-start-grid">
      {steps.map(({ label, icon: Icon, done, href }, index) => {
        const content = <>
          <span className="quick-step-index" aria-label={done ? t("已完成", "Complete") : t(`第 ${index + 1} 步，待完成`, `Step ${index + 1}, pending`)}>
            {done ? <Check size={15} aria-hidden="true" /> : `0${index + 1}`}
          </span>
          <span className="quick-step-label"><Icon size={14} aria-hidden="true" />{label}</span>
          <ArrowRight className="quick-step-arrow" size={14} aria-hidden="true" />
        </>;
        return <li key={label} data-complete={done}>
          {href ? <a className="quick-step-link" href={href}>{content}</a> : <button className="quick-step-link" type="button" onClick={focusTest1}>{content}</button>}
          {index === 2 && <a className="quick-step-secondary" href="#iris">{t("前往审计", "Open audit")} <ArrowRight size={12} aria-hidden="true" /></a>}
        </li>;
      })}
    </ol>
  </nav>;
}
