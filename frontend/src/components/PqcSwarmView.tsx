import { Activity, ArrowRight, Binary, Cpu, Play, Terminal, Zap } from "lucide-react";
import { useMemo, useState } from "react";
import { useLocale } from "@/lib/locale";
import { TRACKS, type TrackId } from "@/lib/protocolMath";
import { PqcParetoChart } from "./PqcParetoChart";
import { ActivityRecords, Empty, fmt, type PanelProps, SectionTitle, Stat } from "./ui";

const chineseTracks = {
  pqc: ["后量子 Dilithium / NTT", "优化后量子签名器中的变换电路。"],
  signer: ["Vitalik 最简签名器", "缩小模拟最简签名电路的规模。"],
  pod: ["PoD Mul4×6", "优化无符号 4 位乘 6 位的乘法器电路。"],
  evm: ["EVM Gas 优化", "比对算术电路的面积和深度。"],
} as const;

export function PqcSwarmView({ state, dispatch }: PanelProps) {
  const { t } = useLocale();
  const [trackId, setTrackId] = useState<TrackId>(TRACKS[0].id);
  const [gates, setGates] = useState(64);
  const [depth, setDepth] = useState(12);
  const [area, setArea] = useState(44);
  const [title, setTitle] = useState("");
  const [hash, setHash] = useState("");
  const track = TRACKS.find(({ id }) => id === trackId) ?? TRACKS[0];
  const points = useMemo(() => state.points.filter((point) => point.track === track.id), [state.points, track.id]);
  const ledgerFrontierCount = points.filter((point) => !point.superseded).length;
  const eligible = points.filter((point) => point.owner === state.wallet && !state.bountyReceipts.some((receipt) => receipt.pointId === point.id));
  const events = state.logs.filter(({ type, detail }) => /proof|pareto|track|crisis|swarm|blueprint/i.test(`${type} ${detail}`));

  return <div className="view-stack">
    <section className="surface tool-panel">
      <SectionTitle icon={Binary} title={t("优化赛道", "Optimization tracks")} description={t("对比模拟设计任务的逻辑门数、深度和面积。", "Compare gate count, logic depth and design area across simulated design tasks.")} action={<a className="button button-secondary" href="#litho?focus=settlement">{t("TCT1 结算", "TCT1 settlement")} <ArrowRight size={15} aria-hidden="true" /></a>} />
      <div className="track-grid">{TRACKS.map((entry) => <button className="track-card" key={entry.id} type="button" onClick={() => setTrackId(entry.id)} aria-pressed={track.id === entry.id}><Cpu size={18} /><strong>{t(chineseTracks[entry.id][0], entry.title)}</strong><span>{t(chineseTracks[entry.id][1], entry.description)}</span></button>)}</div>
    </section>
    <div className="two-column">
      <section className="surface tool-panel">
        <SectionTitle
          icon={Activity}
          title={t("三维帕累托前沿", "3D Pareto frontier")}
          description={t(chineseTracks[track.id][0], track.title)}
          action={<span className="mode-tag">{t(`账本前沿 · ${ledgerFrontierCount}`, `LEDGER FRONTIER · ${ledgerFrontierCount}`)}</span>}
        />
        <div className="chart-large"><PqcParetoChart points={points} trackId={track.id} detailed /></div>
        <div className="switch-row"><div><strong>{t("量子危机演练", "Quantum crisis replay")}</strong><small>{t("为模拟 PQC 和签名器赛道应用 2× 紧急权重。", "Apply a 2× emergency weight to simulated PQC and signer tracks.")}</small></div><button type="button" className="switch" role="switch" aria-label={t("触发量子危机（2×）", "Trigger Quantum Crisis (2×)")} aria-checked={state.crisis} onClick={() => dispatch({ type: "CRISIS", active: !state.crisis })}><span /></button></div>
      </section>
      <section className="surface tool-panel">
        <SectionTitle icon={Cpu} title={t("候选方案核验", "Candidate verification")} description={t("重放预设样例，或在沙盒帕累托账本中验证候选方案。", "Replay a fixture, or evaluate a candidate against the sandbox Pareto ledger.")} />
        <div className="stat-grid two"><Stat label={t("AI 奖励池", "AI pool")} value={`${fmt(state.aiPool)} SIL`} /><Stat label={t("权重", "Weight")} value={state.crisis && (track.id === "pqc" || track.id === "signer") ? "2×" : "1×"} /></div>
        <button type="button" className="button button-primary full-width" onClick={() => dispatch({ type: "REPLAY_PROOF", track: track.id })}><Play size={16} /> {t("重放候选方案", "Replay a candidate")}</button>
        <form className="stack form-separated" onSubmit={(event) => { event.preventDefault(); dispatch({ type: "SUBMIT_PROOF", track: track.id, gates, depth, area, title: title.trim() || undefined, hash: hash.trim() || undefined }); }}>
          <div className="fields-3"><label className="field">{t("逻辑门数", "Gates")}<input type="number" min={1} max={track.reference[0] - 1} required value={gates} onChange={(event) => setGates(Number(event.target.value))} /></label><label className="field">{t("深度", "Depth")}<input type="number" min={1} max={track.reference[1] - 1} required value={depth} onChange={(event) => setDepth(Number(event.target.value))} /></label><label className="field">{t("面积", "Area")}<input type="number" min={1} max={track.reference[2] - 1} required value={area} onChange={(event) => setArea(Number(event.target.value))} /></label></div>
          <label className="field">{t("方案名称", "Candidate name")}<input value={title} onChange={(event) => setTitle(event.target.value)} placeholder={t("选填名称", "Optional name")} maxLength={80} /></label>
          <label className="field">{t("结构指纹", "Structural fingerprint")}<input value={hash} onChange={(event) => setHash(event.target.value)} placeholder={t("选填，留空由沙盒生成", "Optional · generated for sandbox if empty")} maxLength={96} /></label>
          <button type="submit" className="button button-secondary"><ArrowRight size={16} /> {t("核验候选方案", "Verify candidate")}</button>
        </form>
      </section>
    </div>
    <section className="surface tool-panel"><SectionTitle icon={Terminal} title={t("Swarm 账本", "Swarm ledger")} description={t("查看本地候选记录，将演示 BEM 赏金转入金库。", "Inspect local candidate records and route simulated BEM bounties to the vault.")} action={<span className="mode-tag"><Zap size={14} /> {t("本地重放", "LOCAL REPLAY")}</span>} />{eligible.length > 0 && <div className="inline-actions section-actions">{eligible.map((point) => <button type="button" className="button button-secondary" key={point.id} onClick={() => dispatch({ type: "ROUTE_BOUNTY", pointId: point.id })}>{t("转入演示赏金", "Route demo bounty")} · {point.title}</button>)}</div>}{events.length === 0 ? <Empty>{t("重放候选方案后即可查看账本记录。", "Replay a candidate to populate the ledger.")}</Empty> : <ActivityRecords logs={events.slice(0, 12)} terminal />}</section>
  </div>;
}
