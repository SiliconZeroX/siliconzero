import { ArrowRight, Clock3, Crosshair, Fingerprint, FlaskConical, Shield, ShieldCheck, Zap } from "lucide-react";
import { useState } from "react";
import { useLocale } from "@/lib/locale";
import { freeTicketAvailable, NODES, PATCH_PRICE, quoteIrisAudit } from "@/lib/protocolMath";
import { ShieldCountdown } from "./ShieldCountdown";
import { ActivityRecords, Empty, fmt, type PanelProps, SectionTitle, Stat } from "./ui";

export type IrisMode = "iris" | "probe";

export function IrisHuntPanel({ state, open }: Pick<PanelProps, "state"> & { open: (mode: IrisMode) => void }) {
  const { t } = useLocale();
  const tickets = freeTicketAvailable(state);
  const targetCount = state.chips.filter((chip) => isIrisTarget(state, chip)).length;
  return <section className="surface hunt-panel">
    <SectionTitle icon={Crosshair} title={t("IRIS 开盖审计", "IRIS Decap Hunt")} description={t("审计演练", "Verification arena")} action={<span className="mode-tag danger"><i className="status-dot" /> {t("黑盒", "BLACKBOX")}</span>} />
    <div className="hunt-summary"><div className="hunt-symbol"><Shield size={30} strokeWidth={1.4} /><Crosshair size={13} /></div><div><strong>{t(`${targetCount} 个可审计目标`, `${targetCount} ${targetCount === 1 ? "target" : "targets"} in scope`)}</strong><p>{t("核验模拟故障向量。", "Verify synthetic fault vectors.")}</p></div></div>
    <div className="ticket-line"><span><ShieldCheck size={15} /> {t("Test1 每日票", "Daily Test1 ticket")}</span><strong className={tickets ? "green-text" : "quiet"}>{tickets ? t("1 张可用", "1 available") : t("暂无可用", "Unavailable")}</strong></div>
    <div className="ticket-meter" role="meter" aria-label={t("每日可用票数", "Daily tickets available")} aria-valuemin={0} aria-valuemax={1} aria-valuenow={tickets ? 1 : 0}><span style={{ width: tickets ? "100%" : "0%" }} /></div>
    <div className="hunt-actions"><button className="button button-danger" type="button" onClick={() => open("iris")}><Crosshair size={15} /> {t("IRIS 开盖", "IRIS Decap")}</button><button className="button button-secondary" type="button" onClick={() => open("probe")}><Zap size={15} /> {t("24 小时探针", "24h Probe")}</button></div>
  </section>;
}

export function IrisHuntView({ state, dispatch, mode, setMode }: PanelProps & { mode: IrisMode; setMode: (mode: IrisMode) => void }) {
  const { t } = useLocale();
  const [selected, setSelected] = useState("");
  const [vector, setVector] = useState("");
  const [useTicket, setUseTicket] = useState(false);
  const tickets = freeTicketAvailable(state);
  const useFreeTicket = useTicket && tickets;
  const targets = state.chips.filter((chip) => mode === "iris" ? isIrisTarget(state, chip) : chip.status === "active" && chip.owner !== state.wallet);
  const target = targets.find((chip) => String(chip.id) === selected) ?? targets[0];
  const auditQuote = target && mode === "iris" ? quoteIrisAudit(state, target, useFreeTicket) : null;
  const missingPacks = Math.max(0, (auditQuote?.packs ?? 0) - state.materials.IRISPack);
  const missingSil = Math.max(0, (auditQuote?.feeSil ?? 0) - state.balance);
  const canCommit = missingPacks === 0 && missingSil === 0;
  const auditShortage = [
    missingPacks > 0 ? t(`缺少 ${missingPacks} 份 IRIS 拆解包`, `${missingPacks} IRIS pack(s) short`) : "",
    missingSil > 0 ? t(`缺少 ${fmt(missingSil, 4)} SIL`, `${fmt(missingSil, 4)} SIL short`) : "",
  ].filter(Boolean).join(" · ");
  const audits = state.audits.filter(({ status }) => status === "committed");
  const events = state.logs.filter((log) => /audit|probe|slashi|commit|patch|hijack/i.test(`${log.type} ${log.detail}`));
  const clue = target ? (mode === "iris" ? target.auditClue : target.probeClue) : "";
  const chineseClue = clue
    .replace(/^Audit the sample register (\[[\d, ]+\])\. Enter its lowest value\.$/, "检查样本寄存器 $1，输入其中的最小值。")
    .replace(/^The sample red LED blinks (\d+) then (\d+) times\. Enter the total\.$/, "样本红色 LED 先闪烁 $1 次，再闪烁 $2 次。请输入总次数。");

  return <div className="view-stack">
    <div className="two-column iris-columns">
      <section className="surface tool-panel">
        <SectionTitle icon={Crosshair} title={t("选择模拟审计目标", "Select a synthetic target")} description={t("选择演示芯片可查看题目线索。", "Fixtures and fabricated demo chips expose puzzle clues.")} />
        <div className="segmented" aria-label={t("审计模式", "Audit mode")}><button type="button" onClick={() => { setMode("iris"); setVector(""); }} aria-pressed={mode === "iris"}><Crosshair size={15} /> {t("IRIS 开盖", "IRIS Decap")}</button><button type="button" onClick={() => { setMode("probe"); setVector(""); }} aria-pressed={mode === "probe"}><Zap size={15} /> {t("24 小时探针", "24h Probe")}</button></div>
        {targets.length === 0 && <Empty>{t("暂无符合条件的演示芯片。可在总览页重置沙盒后重试。", "No active demo counterparts qualify. Reset the sandbox from Overview to replay the fixtures.")}</Empty>}
        <div className="target-list">{targets.map((chip) => {
          const paidQuote = quoteIrisAudit(state, chip, false);
          const shield = paidQuote.shielded ? t("护盾生效", "Metal Shield active") : "";
          const paidHint = shield && mode === "iris" ? t(`付费审计翻倍 · ${paidQuote.packs} 份 IRIS 拆解包`, `Double audit cost · ${paidQuote.packs} IRIS packs`) : "";
          return <button key={chip.id} type="button" className="target-row" aria-label={[chip.title, shield, paidHint].filter(Boolean).join(" · ")} aria-pressed={chip.id === target?.id} onClick={() => { setSelected(String(chip.id)); setVector(""); }}>
            <span className={chip.blackbox ? "target-icon danger-text" : "target-icon"}><Crosshair size={19} /></span>
            <span>
              <strong>{chip.title}</strong>
              <small>{NODES[chip.node]?.nm}nm · {t("演示对手", "Demo counterpart")}</small>
              {shield && <>
                <span className="target-shield-state"><ShieldCheck size={12} aria-hidden="true" /> {shield} <ShieldCountdown seconds={chip.shieldUntil - state.now} /></span>
                {paidHint && <small>{paidHint}</small>}
              </>}
            </span>
            <span className="target-value">{fmt(chip.lockedSil)} SIL<small>{t("锁定含金", "locked backing")}</small></span>
            <ArrowRight className="target-arrow" size={16} />
          </button>;
        })}</div>
      </section>
      <section className="surface tool-panel">
        <SectionTitle icon={mode === "iris" ? Fingerprint : Zap} title={mode === "iris" ? t("提交与揭示", "Commit & reveal") : t("定时探针", "Timed probe")} description={mode === "iris" ? t("匹配的向量会扣罚模拟芯片，赏金将在 72 小时内释放。", "A matching vector slashes the simulated chip. Bounty releases over 72 hours.") : t("匹配的向量将在 24 小时内将未来 25% 的模拟奖励分流。", "A matching vector redirects 25% of future simulated rewards for 24 hours.")} action={<span className="mode-tag danger"><FlaskConical size={13} /> {t("模拟", "SYNTHETIC")}</span>} />
        <div className="stat-grid three"><Stat label={t("每日票", "Daily ticket")} value={tickets ? t("1 张可用", "1 ready") : t("0 张可用", "0 ready")} /><Stat label={t("IRIS 审计包", "IRIS packs")} value={state.materials.IRISPack} /><Stat label={t("电压探针", "Voltage probes")} value={state.materials.HighVoltageProbe} /></div>
        <div className="switch-row"><div><strong>{t("模拟质押 BEM", "Simulate BEM stake")}</strong><small>{t("光刻材料市场的审计材料享 20% 折扣。", "20% discount on audit materials in the Litho exchange.")}</small></div><button type="button" className="switch" role="switch" aria-label={t("模拟质押 BEM", "Simulate BEM stake")} aria-checked={state.bemStaked} onClick={() => dispatch({ type: "STAKE_BEM", active: !state.bemStaked })}><span /></button></div>
        {target && <form className="stack" onSubmit={(event) => {
          event.preventDefault();
          if (mode === "iris") {
            if (canCommit) dispatch({ type: "COMMIT_IRIS", chipId: target.id, vector, useTicket: useFreeTicket });
          } else {
            dispatch({ type: "PROBE", chipId: target.id, vector });
          }
        }}>
          <div className="clue"><span>{t("题目线索", "PUZZLE CLUE")}</span><p>{t(chineseClue, clue)}</p></div>
          <label className="field">{mode === "iris" ? t("模拟审计向量", "Synthetic audit vector") : t("模拟探针向量", "Synthetic probe vector")}<input value={vector} placeholder={t("输入题目答案", "Enter the puzzle answer")} maxLength={128} onChange={(event) => setVector(event.target.value)} required /></label>
          {auditQuote && <>
            <label className="check-card"><input type="checkbox" disabled={!tickets} checked={useFreeTicket} onChange={(event) => setUseTicket(event.target.checked)} /><span>{t("使用 Test1 免费每日票", "Use free daily Test1 ticket")}</span></label>
            <div id="iris-audit-quote" className="iris-audit-quote" role="status">
              <span className="quiet">{t("本次审计费用", "Audit cost")}</span>
              <strong>{useFreeTicket
                ? t("1 张 Test1 每日票 · 0 SIL", "1 daily Test1 ticket · 0 SIL")
                : t(`${auditQuote.packs} 份 IRIS 拆解包 + ${auditQuote.feeSil} SIL`, `${auditQuote.packs} IRIS ${auditQuote.packs === 1 ? "pack" : "packs"} + ${auditQuote.feeSil} SIL`)}</strong>
              {auditQuote.shielded && <small>{useFreeTicket
                ? t("目标已开启护盾，本次由 Test1 免费券覆盖。", "Target shield is active. Your free Test1 ticket covers this audit.")
                : t("目标已开启护盾：付费审计消耗翻倍（2 份拆解包 + 2× 审计费）。", "Target shield is active. Paid audits cost 2 disassembly packs and 2× the fee.")}</small>}
              {auditShortage && <small className="amber-text">{auditShortage}</small>}
            </div>
          </>}
          <button type="submit" className="button button-danger full-width" disabled={!canCommit} aria-describedby={auditQuote ? "iris-audit-quote" : undefined}>{mode === "iris" ? <Fingerprint size={16} /> : <Zap size={16} />}{mode === "iris" ? t("提交 IRIS 指纹", "Commit IRIS fingerprint") : t("运行 24 小时探针", "Run 24h probe")}</button>
        </form>}
      </section>
    </div>
    {audits.length > 0 && <section className="surface tool-panel"><SectionTitle icon={Clock3} title={t("待揭示向量", "Pending reveals")} description={t("等待模拟提交延迟结束，再揭示原始向量。", "Reveal the original vector after the simulated commit delay.")} /><div className="chip-grid">{audits.map((audit) => <RevealCard key={audit.id} audit={audit} state={state} dispatch={dispatch} />)}</div></section>}
    {mode === "probe" && <section className="surface tool-panel"><SectionTitle icon={Zap} title={t("探针奖励分流", "Probe reward routing")} description={t("快进一个排放周期，查看当前窗口内分流的奖励。", "Advance one emission epoch to inspect rewards redirected within the active window.")} /><div className="stat-grid two"><Stat label={t("演示生效窗口", "Active demo windows")} value={state.chips.filter((chip) => chip.hijackRecipient === state.wallet && chip.hijackUntil > state.now).length} /><Stat label={t("待领取分流 SIL", "Pending redirected SIL")} value={fmt(state.hijackPending)} /></div><div className="inline-actions"><button type="button" className="button button-secondary" onClick={() => dispatch({ type: "ADVANCE", seconds: 600 })}><Clock3 size={15} /> {t("快进 10 分钟", "Advance 10m")}</button><button type="button" className="button button-primary" onClick={() => dispatch({ type: "CLAIM_MINING" })}>{t("领取模拟奖励", "Claim simulated rewards")}</button></div></section>}
    {state.vesting.length > 0 && <section className="surface tool-panel"><SectionTitle icon={Clock3} title={t("IRIS 赏金释放", "IRIS bounty vesting")} description={t("成功审计的赏金在 72 个沙盒小时内线性释放。", "Successful audit bounties release linearly over 72 sandbox hours.")} /><div className="stat-grid two"><Stat label={t("赏金总额", "Total bounty")} value={`${fmt(state.vesting.reduce((sum, item) => sum + item.total, 0))} SIL`} /><Stat label={t("已领取", "Already claimed")} value={`${fmt(state.vesting.reduce((sum, item) => sum + item.claimed, 0))} SIL`} /></div><div className="inline-actions"><button type="button" className="button button-secondary" onClick={() => dispatch({ type: "ADVANCE", seconds: 24 * 3600 })}>{t("快进 24 小时", "Advance 24h")}</button><button type="button" className="button button-primary" onClick={() => dispatch({ type: "CLAIM_VESTING" })}>{t("领取已释放赏金", "Claim vested bounty")}</button></div></section>}
    {state.chips.some((chip) => chip.owner === state.wallet && chip.status === "active") && <section className="surface tool-panel"><SectionTitle icon={Shield} title={t("防御修复演练", "Defender patch drill")} description={t("为自己的芯片加载预设分流情景，并恢复后续奖励。", "Load a seeded sample allocation onto your chip and restore its future routing.")} />{state.chips.filter((chip) => chip.owner === state.wallet && chip.status === "active").map((chip) => <div key={chip.id} className="switch-row"><strong>{chip.title}</strong>{chip.hijackUntil > state.now ? <button type="button" className="button button-secondary" onClick={() => dispatch({ type: "PATCH", chipId: chip.id })}>{t(`修复 · ${PATCH_PRICE} SIL`, `Patch for ${PATCH_PRICE} SIL`)}</button> : <button type="button" className="button button-secondary" onClick={() => dispatch({ type: "DEMO_PATCH_DRILL", chipId: chip.id })}>{t("加载防御演练", "Load defender drill")}</button>}</div>)}</section>}
    <section className="surface tool-panel"><SectionTitle icon={ShieldCheck} title={t("审计活动", "Arena activity")} description={t("查看提交、揭示、结算和探针的进展。", "Commitment, reveal, settlement and probe state transitions.")} />{events.length === 0 ? <Empty>{t("暂无审计活动。", "No arena events yet.")}</Empty> : <ActivityRecords logs={events.slice(0, 12)} />}</section>
  </div>;
}

function isIrisTarget(state: PanelProps["state"], chip: PanelProps["state"]["chips"][number]) {
  return chip.blackbox && chip.node > state.redline && chip.status === "active" && chip.owner !== state.wallet;
}

function RevealCard({ state, dispatch, audit }: PanelProps & { audit: PanelProps["state"]["audits"][number] }) {
  const { t } = useLocale();
  const [vector, setVector] = useState("");
  const target = state.chips.find((chip) => chip.id === audit.chipId);
  const available = state.now >= audit.readyAt;
  return <form className="inner-card stack" onSubmit={(event) => { event.preventDefault(); dispatch({ type: "REVEAL_IRIS", auditId: audit.id, vector }); }}>
    <div className="card-heading"><div><h3>{target?.title ?? t("已提交的审计", "Committed audit")}</h3><span>{String(audit.commitment).slice(0, 16)}…</span></div><span className="mode-tag">{available ? t("可揭示", "READY") : t("已提交", "COMMITTED")}</span></div>
    <label className="field">{t("原始模拟向量", "Original synthetic vector")}<input value={vector} onChange={(event) => setVector(event.target.value)} maxLength={128} required /></label>
    <div className="inline-actions">{!available && <button type="button" className="button button-secondary" onClick={() => dispatch({ type: "ADVANCE", seconds: Math.ceil(audit.readyAt - state.now) })}>{t("快进至可揭示", "Advance to reveal")}</button>}<button type="submit" disabled={!available} className="button button-danger">{t("揭示向量", "Reveal vector")}</button></div>
  </form>;
}
