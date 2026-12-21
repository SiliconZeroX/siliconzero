"use client";

import { Activity, ArrowRight, ArrowUpRight, CircleCheck, CircleX, Clock3, FlaskConical, Info, RotateCcw, X, Zap } from "lucide-react";
import { useCallback, useEffect, useReducer, useState } from "react";
import { liveDeploymentConfigured } from "@/config/prelaunch";
import { edaDemoReducer, initialEdaDemoState } from "@/lib/edaBounty";
import { useLocale } from "@/lib/locale";
import { DAY, isBoardActive, nextHalvingSeconds } from "@/lib/protocolMath";
import { type SandboxAction, useSandboxStore } from "@/lib/sandboxStore";
import { sandboxNoticeText } from "@/lib/sandboxText";
import type { NetlistProof } from "@/lib/tapeNetlist";
import { isExplicitJudgeDemo, readMpwBoardId, resolveMainnetSection, resolveWorkbenchRoute, type MainnetSection, type SandboxRoute } from "@/lib/workbenchRoute";
import { EdaBountyEntry, EdaBountyMarket } from "./EdaBountyMarket";
import { GdsMicroscopeCanvas } from "./GdsMicroscopeCanvas";
import { IrisHuntPanel, IrisHuntView, type IrisMode } from "./IrisHuntPanel";
import { KpiStrip } from "./KpiStrip";
import { ActivationProgress, LaunchBanner } from "./LaunchBanner";
import { LiveMpwMarketView } from "./LiveMpwMarketView";
import { LiveRewardsPanel } from "./LiveRewardsPanel";
import { useRegistrySnapshot } from "./LiveRegistryPanel";
import { LithoFabView } from "./LithoFabView";
import { MainnetModule } from "./MainnetModule";
import { HeroIllustration } from "./MainnetOverview";
import { MpwMarketView } from "./MpwMarketView";
import { MainnetSeason } from "./MainnetSeason";
import { Navbar } from "./Navbar";
import { PqcParetoChart } from "./PqcParetoChart";
import { PqcSwarmView } from "./PqcSwarmView";
import { QuickStartBar } from "./QuickStartBar";
import { ProtocolMonitor } from "./ProtocolMonitor";
import { SiteFooter } from "./SiteFooter";
import { Test1QuickStartPanel } from "./Test1QuickStartPanel";
import { ActivityRecords, SectionTitle, type PanelProps } from "./ui";
import { XLayerView } from "./XLAYERView";
import { usePrelaunchWallet } from "./usePrelaunchWallet";

const titles = {
  litho: { title: ["光刻工坊", "Litho Fab"], description: ["选一套方案，缺少的材料随订单补齐。", "Choose a preset and buy any missing materials with your order."] },
  iris: { title: ["IRIS 审计", "IRIS Hunt"], description: ["完成合成硬件审计的提交、揭示和结算，或用 24h 探针发起挑战。", "Run synthetic hardware-audit scenarios through the commit, reveal, and settlement stages."] },
  pqc: { title: ["PQC 量子优化", "PQC Swarm"], description: ["重放设计候选，比较门数、深度和面积的变化。", "Replay design candidates and measure how they improve the gates, depth and area frontier."] },
  mpw: { title: ["MPW 市场", "MPW Market"], description: ["登记 Test1 母板、租用流片槽位，或获得可复用设计的许可。", "Register a Test1 motherboard, rent fabrication slots, and license reusable core designs."] },
} as const;

function readLocation() {
  const { search, hash } = window.location;
  const [section, query] = hash.slice(1).split("?", 2);
  const options = new URLSearchParams(query);
  const preset = options.get("preset");
  const route = resolveWorkbenchRoute(search, hash, liveDeploymentConfigured);
  const mainnetAnchor = route === "xlayer" && ["#wallet-netlist-gds", "#live-test1-activation", "#live-rewards"].includes(hash) ? hash.slice(1) : undefined;
  return {
    route,
    mainnetAnchor,
    judgeDemo: isExplicitJudgeDemo(search),
    seasonQuery: query ?? "",
    section: resolveMainnetSection(hash),
    selectedBoardId: readMpwBoardId(hash),
    focusSettlement: section === "litho" && options.get("focus") === "settlement",
    focusProof: section === "overview" && options.get("focus") === "test1",
    fabPreset: preset === "starter" || preset === "netlist" ? preset : undefined,
  } as const;
}

export function Workbench() {
  const { t } = useLocale();
  const [location, setLocation] = useState<ReturnType<typeof readLocation> | null>(null);

  useEffect(() => {
    const update = () => {
      if (window.location.hash === "#workbench") return;
      const next = readLocation();
      setLocation(next);
      if (!next.mainnetAnchor) window.scrollTo(0, 0);
    };
    setLocation(readLocation());
    window.addEventListener("hashchange", update);
    window.addEventListener("popstate", update);
    return () => {
      window.removeEventListener("hashchange", update);
      window.removeEventListener("popstate", update);
    };
  }, []);

  const mainnetAnchor = location?.mainnetAnchor;
  useEffect(() => {
    if (!mainnetAnchor) return;
    const frame = window.requestAnimationFrame(() => {
      const target = document.getElementById(mainnetAnchor);
      const details = target?.closest<HTMLDetailsElement>("details[data-mainnet-details]");
      if (details) details.open = true;
      target?.scrollIntoView();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [mainnetAnchor]);

  if (location === null) return <main className="workbench" aria-busy="true"><LaunchBanner /><div className="activation-rail"><ActivationProgress activationCount={liveDeploymentConfigured ? null : 0n} source={liveDeploymentConfigured ? "loading" : "unconfigured"} /></div><p role="status">{t("正在打开 SiliconZero…", "Opening SiliconZero…")}</p></main>;
  if (location.route === "xlayer") return <XLayerWorkbench query={location.seasonQuery} section={location.section} selectedBoardId={location.selectedBoardId} />;
  return <SandboxWorkbench route={location.route} judgeDemo={location.judgeDemo} selectedBoardId={location.selectedBoardId} focusSettlement={location.focusSettlement} focusProof={location.focusProof} fabPreset={location.fabPreset} />;
}

function XLayerWorkbench({ section, selectedBoardId, query }: { query:string; section: MainnetSection; selectedBoardId?: string }) {
  const { t } = useLocale();
  const registry = useRegistrySnapshot(liveDeploymentConfigured);
  const wallet = usePrelaunchWallet(false);
  const [verified, setVerified] = useState<{ proof: NetlistProof; fromWallet: boolean }>();
  const account = wallet.connection?.account;
  const proof = verified && (!verified.fromWallet || account?.toLowerCase() === verified.proof.owner.toLowerCase())
    ? verified.proof : undefined;
  const showWalletProof = useCallback((next: NetlistProof | undefined) => {
    setVerified((current) => next ? { proof: next, fromWallet: true } : current?.fromWallet ? undefined : current);
  }, []);
  const showPublicProof = useCallback((next: NetlistProof) => setVerified({ proof: next, fromWallet: false }), []);
  const source = !liveDeploymentConfigured ? "unconfigured" : registry.snapshot ? "registry" : registry.error ? "unavailable" : "loading";
  return <>
    <a className="skip-link" href="#workbench">{t("跳到工作台", "Skip to workbench")}</a>
    <Navbar route="xlayer" section={section} mainnetConfigured={liveDeploymentConfigured} account={account} />
    <main id="workbench" className="workbench" tabIndex={-1} aria-busy="false">
      <LaunchBanner mainnet={registry.snapshot ?? null} />
      <div hidden={section !== "overview"}><XLayerView registry={registry} source={source} wallet={wallet}
        proof={proof} onWalletProof={showWalletProof} onVerifiedProof={showPublicProof}
        rewards={section === "overview" && <div id="live-rewards" className="proof-anchor"><LiveRewardsPanel wallet={wallet} /></div>} />
      </div>
      {section === "overview" && liveDeploymentConfigured && <ProtocolMonitor snapshot={registry.snapshot} />}
      {section === "mpw" && <LiveMpwMarketView blockNumber={registry.snapshot?.blockNumber} genesisLive={registry.snapshot?.genesisState === "live"} />}
      {section === "eda" && <EdaBountyMarket />}
      {section === "season" && <MainnetSeason key={query + account} query={query} wallet={wallet} snapshot={registry.snapshot} />}
      {section !== "overview" && section !== "mpw" && section !== "eda" && section !== "season" && <MainnetModule key={section} module={section}
        registryOnline={Boolean(registry.snapshot)}
        blockNumber={registry.snapshot?.blockNumber}
        arena={registry.snapshot?.arena}
        miningPool={registry.snapshot?.miningPool}
        verifiedDesign={proof}
        wallet={wallet}
        selectedBoardId={selectedBoardId}
        genesisLive={registry.snapshot?.genesisState === "live"} />}
      <SiteFooter
        status={liveDeploymentConfigured ? t("X Layer 主网预激活", "X Layer Mainnet · Pre-Launch") : t("X Layer 主网 · 所有权核验", "X Layer Mainnet · ownership lookup")}
        compactStatus={liveDeploymentConfigured ? t("主网预激活", "Pre-Launch") : t("所有权核验", "Ownership lookup")}
        href="?demo=1"
        linkLabel={t("评委沙盒", "Judge Sandbox")}
      />
    </main>
  </>;
}

function SandboxWorkbench({ route, judgeDemo, selectedBoardId, focusSettlement, focusProof, fabPreset }: {
  route: SandboxRoute;
  judgeDemo: boolean;
  selectedBoardId?: string;
  focusSettlement: boolean;
  focusProof: boolean;
  fabPreset?: "starter" | "netlist";
}) {
  const { locale, t } = useLocale();
  const { state, dispatch, ready } = useSandboxStore();
  const [node, setNode] = useState(3);
  const [irisMode, setIrisMode] = useState<IrisMode>("iris");
  const [verifiedDesign, setVerifiedDesign] = useState<{ tokenId: string; gates: number; nand: number; depth: number; title: string; selection: number }>();
  const [showVerifiedDie, setShowVerifiedDie] = useState(false);
  const [fabLogBeforeSubmit, setFabLogBeforeSubmit] = useState<string | null>(null);
  const [edaState, dispatchEda] = useReducer(edaDemoReducer, initialEdaDemoState);

  function rememberTapeCode(proof: NetlistProof) {
    setShowVerifiedDie(true);
    setVerifiedDesign((previous) => ({
      tokenId: proof.tokenId,
      gates: proof.netlist.gates.length,
      nand: proof.netlist.nand,
      depth: proof.netlist.depth,
      title: `TapeCode-Test1 #${proof.tokenId}`,
      selection: (previous?.selection ?? 0) + 1,
    }));
  }

  function fromTapeCode(proof: NetlistProof) {
    rememberTapeCode(proof);
    setNode(3);
    window.location.hash = "litho?preset=netlist";
  }

  function startAudit(mode: IrisMode) {
    setIrisMode(mode);
    window.location.hash = "iris";
  }

  const details = { state, dispatch };
  const notice = state.notice;
  const latestLog = state.logs[0];
  const fabricationToast = route === "litho" && fabLogBeforeSubmit !== null && latestLog?.type === "FAB COMPLETE"
    && latestLog.id !== fabLogBeforeSubmit && notice?.kind === "success" && notice.message.startsWith("Fabricated ");
  const simulatedRegistrations = judgeDemo && isBoardActive(state) ? 1n : 0n;
  const lowBalance = judgeDemo && state.balance < 50;
  const starterFabricated = state.chips.some((chip) => chip.owner === state.wallet && chip.node === 3);
  const noticeMessage = notice?.message;
  const noticeKind = notice?.kind;

  function dispatchLitho(action: SandboxAction) {
    if (action.type === "CHECKOUT_FAB") setFabLogBeforeSubmit(latestLog?.id ?? "");
    dispatch(action);
  }

  useEffect(() => {
    if (!noticeMessage || noticeKind === "error") return;
    const timeout = window.setTimeout(() => dispatch({ type: "DISMISS_NOTICE" }), 4_000);
    return () => window.clearTimeout(timeout);
  }, [dispatch, noticeKind, noticeMessage]);

  const focusTest1 = useCallback(() => {
    const section = document.getElementById("tapecode-proof");
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    section?.scrollIntoView({ block: "start", behavior: reducedMotion ? "instant" : "smooth" });
    section?.querySelector("input")?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (!focusProof || route !== "overview") return;
    const frame = window.requestAnimationFrame(focusTest1);
    return () => window.cancelAnimationFrame(frame);
  }, [focusProof, focusTest1, route]);

  return <>
    <a className="skip-link" href="#workbench">{t("跳到工作台", "Skip to workbench")}</a>
    <Navbar route={route} mainnetConfigured={liveDeploymentConfigured} balance={state.balance} halvingDays={Math.floor(nextHalvingSeconds(state) / DAY)} highlightFaucet={lowBalance} faucet={() => dispatch({ type: "FAUCET" })} />
    <main id="workbench" className="workbench" tabIndex={-1} aria-busy={!ready}>
      <LaunchBanner sandbox />
      {route === "overview" && <>
        <section className="hero overview-hero">
          <div className="hero-copy">
            <span className="hero-mode"><i className="status-dot green" />{t("X Layer 核验 · 免钱包沙盒", "X Layer verification · Wallet-free sandbox")}</span>
            <h1>{t("从网表到", "Netlist to ")}<span>{t("芯片", "silicon")}</span></h1>
            <p>{t("核验真实 Test1 网表，一键模拟流片、挖矿与结算。", "Verify your Test1 netlist on X Layer, then fabricate and mine in the sandbox.")}</p>
            <div className="hero-actions">
              <a className="button button-primary" href="#litho?preset=starter">{t("一键流片开挖", "Fabricate & mine")} <ArrowRight size={16} aria-hidden="true" /></a>
              <button className="button button-secondary" type="button" onClick={focusTest1}>{t("验证我的 TCT1 主板", "Verify my Test1")}</button>
            </div>
          </div>
          <HeroIllustration activationCount={simulatedRegistrations} source={judgeDemo ? "sandbox" : "unconfigured"} />
        </section>
        <QuickStartBar milestones={state.milestones} starterFabricated={starterFabricated} focusTest1={focusTest1} />
        <div className="overview-workspace">
          <div id="tapecode-proof" className="proof-anchor">
            <Test1QuickStartPanel
              judgeDemo={judgeDemo}
              sandboxTokenId={state.motherboard.tokenId}
              activated={state.milestones.test1Activated && isBoardActive(state) && state.motherboard.owner === state.wallet}
              initialTokenId={verifiedDesign?.tokenId}
              onInvalidateProof={() => setShowVerifiedDie(false)}
              onVerify={(proof) => { rememberTapeCode(proof); dispatch({ type: "MARK_TEST1_VERIFIED" }); }}
              onUseDesign={fromTapeCode}
              onActivate={() => dispatch({ type: "SOFT_STAKE", active: true })}
            />
          </div>
          <KpiStrip state={state} />
        </div>
        <div className="overview-stage">
          <GdsMicroscopeCanvas proof={showVerifiedDie ? verifiedDesign : undefined} />
          <aside className="overview-aside">
            <section className="surface pqc-panel">
              <SectionTitle icon={Activity} title={t("PQC 三维帕累托前沿", "PQC 3D Pareto frontier")} action={<a className="icon-button" aria-label={t("打开 PQC 量子优化", "Open PQC Swarm")} href="#pqc"><ArrowUpRight size={17} /></a>} />
              <PqcParetoChart points={state.points.filter((point) => point.track === "pqc")} />
              <div className="switch-row">
                <div><strong><Zap size={14} /> {t("量子危机", "Quantum crisis")}</strong><small>{t("紧急赛道权重 2×", "2× emergency track weight")}</small></div>
                <button className="switch" type="button" role="switch" aria-label={t("触发量子危机 (2×)", "Trigger Quantum Crisis (2×)")} aria-checked={state.crisis} onClick={() => dispatch({ type: "CRISIS", active: !state.crisis })}><span /></button>
              </div>
            </section>
            <IrisHuntPanel state={state} open={startAudit} />
          </aside>
        </div>
        <EdaBountyEntry sandbox />
        <SandboxActivity {...details} />
      </>}
      {route === "eda" && <EdaBountyMarket demo={{ state: edaState, dispatch: dispatchEda }} />}
      {route !== "overview" && route !== "eda" && <>
        <section className="page-heading">
          <div>
            <div className="page-status">
              <span className="mode-tag sandbox-tag"><FlaskConical size={12} /> {t("沙盒模式", "SANDBOX MODE")}</span>
              {route === "pqc" && <span className="mode-tag adapter-tag" title={t("适配接口就绪，结算使用沙盒数据。", "The adapter interface is ready. Settlements use sandbox data.")}><i className="status-dot green" aria-hidden="true" />{t("TapeSwarm UTXO 适配器 · 已就绪", "TapeSwarm UTXO Adapter · Ready")}</span>}
            </div>
            <h1>{t(titles[route].title[0], titles[route].title[1])}</h1>
            <p>{t(titles[route].description[0], titles[route].description[1])}</p>
          </div>
          <div className="faucet-callout">
            {route === "litho" && lowBalance && <span className="faucet-hint" id="litho-faucet-hint">{t("先领测试币", "Get test SIL first")}</span>}
            <button type="button" className={`button ${route === "litho" && lowBalance ? "button-primary faucet-pulse" : "button-secondary"}`} aria-describedby={route === "litho" && lowBalance ? "litho-faucet-hint" : undefined} onClick={() => dispatch({ type: "FAUCET" })}>{t("领测试币 · +1,000 SIL", "Sandbox Faucet · +1,000 SIL")}</button>
          </div>
        </section>
        {route === "litho" && <LithoFabView key={`${verifiedDesign?.selection ?? 0}:${selectedBoardId ?? ""}:${fabPreset ?? ""}`} state={state} dispatch={dispatchLitho} node={node} chooseNode={setNode} verifiedDesign={verifiedDesign} initialPreset={fabPreset} initialBoardId={selectedBoardId} focusSettlement={focusSettlement} />}
        {route === "iris" && <IrisHuntView {...details} mode={irisMode} setMode={setIrisMode} />}
        {route === "pqc" && <PqcSwarmView {...details} />}
        {route === "mpw" && <MpwMarketView {...details} />}
      </>}
      <SiteFooter
        status={t("本地模拟 · Test1 数据来自 X Layer", "Local simulation · Test1 lookups read X Layer")}
        compactStatus={t("本地模拟", "Local simulation")}
        href="?demo=0#overview"
        linkLabel={liveDeploymentConfigured ? t("X Layer 主网预激活", "X Layer Pre-Launch") : t("Test1 链上所有权", "Live Test1 ownership")}
      />
    </main>
    {ready && notice && <div key={fabricationToast ? latestLog.id : "notice"} className={`toast ${notice.kind}${fabricationToast ? " fab-toast" : ""}`} role={notice.kind === "error" ? "alert" : "status"}>
      {notice.kind === "error" ? <CircleX size={18} /> : notice.kind === "info" ? <Info size={18} /> : <CircleCheck size={18} />}
      <span>{sandboxNoticeText(notice.message, locale)}</span>
      <button type="button" aria-label={t("关闭提示", "Dismiss notification")} onClick={() => dispatch({ type: "DISMISS_NOTICE" })}><X size={16} /></button>
    </div>}
  </>;
}

function SandboxActivity({ state, dispatch }: PanelProps) {
  const { t } = useLocale();
  const [confirmReset, setConfirmReset] = useState(false);
  return <section className="surface tool-panel activity-panel">
    <SectionTitle icon={Activity} title={t("沙盒活动记录", "Sandbox ledger")} description={t("查看模拟流片、审计和结算记录。", "Fabrication, audits and settlement appear here.")} action={<button type="button" className="button button-secondary" onClick={() => dispatch({ type: "ADVANCE", seconds: DAY })}><Clock3 size={15} /> {t("推进 24 小时", "Advance 24h")}</button>} />
    <ActivityRecords logs={state.logs.slice(0, 5)} />
    <div className="reset-row">{confirmReset ? <><span>{t("清除本浏览器的模拟余额和活动？", "Clear this browser’s simulated balances and activity?")}</span><button type="button" className="button button-danger" onClick={() => { dispatch({ type: "RESET" }); setConfirmReset(false); }}>{t("确认重置", "Confirm reset")}</button><button type="button" className="button button-secondary" onClick={() => setConfirmReset(false)}>{t("取消", "Cancel")}</button></> : <button type="button" className="button button-secondary" onClick={() => setConfirmReset(true)}><RotateCcw size={14} /> {t("重置沙盒", "Reset sandbox")}</button>}</div>
  </section>;
}
