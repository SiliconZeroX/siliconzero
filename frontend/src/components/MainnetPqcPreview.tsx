"use client";

import { Activity, ArrowRight, ArrowUpRight, Binary, CircuitBoard, Cpu, Fingerprint, LockKeyhole, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { EDA_ROUTER, EDA_TRACKS } from "@/lib/edaBounty";
import { useLocale } from "@/lib/locale";
import type { TrackId } from "@/lib/protocolMath";
import { PqcParetoChart } from "./PqcParetoChart";
import { TapeNetlistProof } from "./TapeNetlistProof";
import { SectionTitle, shortAddress } from "./ui";

const oklink = "https://www.oklink.com/x-layer/evm/address";
const tapeSwarmEligibility = "0x522f5CcF6c8D16e840AD064b221972DA56762053";

const tracks = [
  { id: "pqc", icon: ShieldCheck, name: ["后量子 Dilithium / NTT", "Post-quantum Dilithium / NTT"],
    detail: ["优化后量子签名的数论变换电路。", "Optimize the number-theoretic transform in a post-quantum signer."], registered: false },
  { id: "signer", icon: Fingerprint, name: ["Vitalik 最简签名器", "Vitalik Minimal Signer"],
    detail: ["比较最简签名电路的门数、深度与面积。", "Compare gate count, depth and area for minimal signing circuits."], registered: false },
  { id: "pod", icon: Cpu, name: ["PoD-Mul4×6", "PoD-Mul4×6"],
    detail: ["逐一验证无符号 4×6 位乘法的 1,024 组输入。", "Verify all 1,024 inputs of an unsigned 4×6-bit multiplier."], registered: true },
  { id: "evm", icon: CircuitBoard, name: ["PoD-AES-SBox / EVM Gas", "PoD-AES-SBox / EVM Gas"],
    detail: ["AES 赛道已注册。EVM Gas 优化为参考方向。", "The AES track is registered. EVM gas optimization is a reference direction."], registered: true },
] as const;

export function TapeSwarmEligibilityBadge() {
  const { t } = useLocale();
  return <a className="inline-flex min-w-0 max-w-full items-center gap-2 rounded-md border border-emerald-300/20 px-2.5 py-1 text-xs text-emerald-200 hover:underline"
    href={`${oklink}/${tapeSwarmEligibility}/contract`} target="_blank" rel="noreferrer">
    <i className="status-dot green" aria-hidden="true" />
    <span>{t("TapeSwarm 资格适配器 · 主网已验真", "TapeSwarm Eligibility · Verified on Mainnet")}</span>
    <ArrowUpRight size={13} aria-hidden="true" />
  </a>;
}

function PqcInfrastructure({ genesisLive }: { genesisLive: boolean }) {
  const { t } = useLocale();
  const [mul, aes] = EDA_TRACKS;
  const items = [
    { name: "TapMul4x6Verifier", address: mul.address, detail: t("PoD-Mul4×6 · 已注册 · 1,024 组输入穷举", "PoD-Mul4×6 · Registered · Exhaustive verification of 1,024 inputs") },
    { name: "TapAesSboxVerifier", address: aes.address, detail: t("PoD-AES-SBox · 已注册 · 256 位并行穷举", "PoD-AES-SBox · Registered · 256-bit parallel exhaustive verification") },
    { name: "TrackParetoVerifier", address: EDA_ROUTER, detail: t("验证路由 · 两条不可变赛道已注册", "Verifier router · Two immutable tracks registered") },
    { name: "TapeSwarmBemEligibility", address: tapeSwarmEligibility, detail: t("连接 BEM 质押与蜂巢任务", "Connects BEM staking and swarm tasks") },
  ];

  return <section className="surface tool-panel min-w-0" data-pqc-infrastructure>
    <SectionTitle icon={Binary} title={t("PoAD 链上设计前沿", "On-chain PoAD design frontier")}
      description={t("X Layer 主网阶段 1 已部署基础设施。", "Phase 1 infrastructure deployed on X Layer Mainnet.")} />
    <ul className="divide-y divide-slate-700/60 border-y border-slate-700/60" aria-label={t("主网基础设施", "Mainnet infrastructure")}>
      {items.map(({ name, address, detail }) => <li key={address} className="py-3">
        <a className="group block min-w-0 rounded-sm" href={`${oklink}/${address}/contract`} target="_blank" rel="noreferrer" title={address}>
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <strong className="break-words text-sm font-semibold text-slate-100 group-hover:underline">{name}</strong>
            <span className="ml-auto inline-flex items-center gap-1.5 whitespace-nowrap text-xs text-emerald-200"><i className="status-dot green" aria-hidden="true" />{t("主网已验真", "Mainnet verified")}</span>
          </span>
          <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-300">
            <span>{detail}</span><span className="inline-flex items-center gap-1 font-mono text-slate-400">{shortAddress(address)} <ArrowUpRight size={12} aria-hidden="true" /></span>
          </span>
        </a>
      </li>)}
    </ul>
    {!genesisLive && <p className="mt-4 text-sm text-slate-300">{t(
      "PoAD 奖励池与三维帕累托结算将在正式创世启动时绑定；现可直连主网验证器只读验算，或在评委沙盒体验完整三维前沿。",
      "The PoAD reward pool and 3D Pareto settlement will be linked at Genesis launch. Use the mainnet verifiers for read-only checks now, or explore the full 3D frontier in the judge sandbox.",
    )}</p>}
    <div className="inline-actions mt-4">
      {!genesisLive && <button className="button button-secondary" type="button" disabled><LockKeyhole size={14} aria-hidden="true" />{t("创世启动时开放", "Opens at Genesis launch")}</button>}
      <a className="button button-primary" href="?demo=1#pqc">{t("在沙盒立即试跑", "Try in the sandbox")}<ArrowRight size={15} aria-hidden="true" /></a>
      <a className="button button-secondary" href="#eda">{t("EDA 悬赏", "EDA Bounties")}<ArrowUpRight size={14} aria-hidden="true" /></a>
    </div>
  </section>;
}

export function MainnetPqcPreview({ genesisLive }: { genesisLive: boolean }) {
  const { t } = useLocale();
  const [trackId, setTrackId] = useState<TrackId>("pqc");

  return <>
    <section className="surface tool-panel min-w-0">
      <SectionTitle icon={Binary} title={t("优化赛道", "Optimization tracks")}
        description={t("选一个赛道，比较逻辑门数、深度和面积。", "Select a track to compare logic gate count, depth and area.")} />
      <div className="track-grid">
        {tracks.map(({ id, icon: Icon, name, detail, registered }) => <button type="button" key={id} className="track-card min-w-0"
          aria-pressed={trackId === id} onClick={() => setTrackId(id)}>
          <Icon size={17} aria-hidden="true" />
          <strong className="break-words">{t(name[0], name[1])}</strong>
          <span>{t(detail[0], detail[1])}</span>
          <span className="mt-1 inline-flex items-center gap-1.5"><i className={`status-dot ${registered ? "green" : "amber"}`} aria-hidden="true" />
            {registered ? t("主网已注册", "Registered on mainnet") : t("协议规格预览", "Protocol preview")}</span>
        </button>)}
      </div>
    </section>
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
      <div className="grid min-w-0 gap-4">
        <TapeNetlistProof compact title={t("核验电路输入", "Verify circuit input")} />
        <section className="surface tool-panel min-w-0" data-pqc-reference>
          <SectionTitle icon={Activity} title={t("三维帕累托前沿", "3D Pareto frontier")}
            description={genesisLive ? t("参考前沿示意", "Illustrative reference frontier") : t("参考前沿示意 · 创世后切换链上实时前沿", "Illustrative reference frontier · Live on-chain frontier after Genesis")} />
          <div className="chart-large"><PqcParetoChart points={[]} trackId={trackId} detailed referenceOnly /></div>
        </section>
      </div>
      <PqcInfrastructure genesisLive={genesisLive} />
    </div>
  </>;
}
