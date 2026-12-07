"use client";

import { ArrowUpRight, CircuitBoard } from "lucide-react";
import { liveDeploymentConfigured } from "@/config/prelaunch";
import { useLocale } from "@/lib/locale";
import type { NetlistProof } from "@/lib/tapeNetlist";
import { TapeNetlistProof } from "./TapeNetlistProof";

type Test1QuickStartProps = {
  judgeDemo: boolean;
  onVerify: (proof: NetlistProof) => void;
  onUseDesign?: (proof: NetlistProof) => void;
  onInvalidateProof?: () => void;
  onActivate: () => void;
  activated: boolean;
  sandboxTokenId?: number;
  initialTokenId?: string;
};

export function Test1QuickStartPanel({ judgeDemo, onVerify, onUseDesign, onInvalidateProof, onActivate, activated, sandboxTokenId = 7, initialTokenId }: Test1QuickStartProps) {
  const { t } = useLocale();
  const demoId = String(sandboxTokenId).padStart(4, "0");
  return <TapeNetlistProof compact
    title={t("实时核验 TapeCode 网表", "Live TapeCode netlist verification")}
    description={t("核验 X Layer 上的 Test1 网表与所有权。", "Verify a Test1 netlist and its ownership on X Layer.")}
    initialTokenId={initialTokenId}
    onTokenChange={onInvalidateProof}
    onTokenSubmit={onInvalidateProof}
    onVerified={onVerify}
    onUseDesign={onUseDesign}
    footer={<div className="mt-3 flex flex-wrap items-center gap-2">
      {judgeDemo ? <button type="button" className="button button-secondary" onClick={onActivate} disabled={activated}>
        <CircuitBoard size={16} aria-hidden="true" />
        {activated ? t(`沙盒主板 #${demoId} 已激活`, `Demo board #${demoId} active`) : t(`激活沙盒主板 #${demoId}`, `Activate demo board #${demoId}`)}
      </button> : liveDeploymentConfigured ? <a className="button button-secondary" href="?demo=0#xlayer">
        {t("前往主网预激活", "Open mainnet pre-activation")} <ArrowUpRight size={15} aria-hidden="true" />
      </a> : <a className="button button-secondary" href="?demo=1#overview">
        {t("在免签名沙盒试用激活", "Try activation in the sandbox")} <ArrowUpRight size={15} aria-hidden="true" />
      </a>}
      {judgeDemo && <span className="text-xs text-slate-400">{t("仅变更沙盒主板，无需签名。", "Updates the demo board without a signature.")}</span>}
    </div>}
  />;
}
