import { Activity, ArrowRight, ArrowUpRight, CircuitBoard, Clock3, Cpu, Crosshair, FileCheck2, Gauge, Layers3, RadioTower, Vault } from "lucide-react";
import type { ReactNode } from "react";
import { type Address, zeroAddress } from "viem";
import { parseGenesisTimestamp } from "@/lib/launchPreview";
import { useLocale } from "@/lib/locale";
import type { LiveSnapshot } from "@/lib/prelaunchClient";
import { EdaBountyEntry } from "./EdaBountyMarket";
import { GdsMicroscopeCanvas } from "./GdsMicroscopeCanvas";
import { ActivationProgress, type ActivationSource } from "./LaunchBanner";
import { Metric, SectionTitle } from "./ui";

export function HeroIllustration({ activationCount, source, verified }: { activationCount: bigint | null; source: ActivationSource; verified?: MainnetOverviewProps["verified"] }) {
  return <div className="hero-glass">
    <div className="hero-visual" aria-hidden="true">
      <div className="hero-wafer">{Array.from({ length: 24 }, (_, index) => <i key={index} />)}</div>
      <div className="hero-euv-line" />
    </div>
    <ActivationProgress activationCount={activationCount} source={source} verified={verified} />
  </div>;
}

type MainnetOverviewProps = {
  snapshot?: LiveSnapshot;
  source: ActivationSource;
  verifyHref?: string;
  verification?: ReactNode;
  registryStats?: ReactNode;
  verified?: { active: number; stale: number };
  microscope?: ReactNode;
  children?: ReactNode;
};

function formatWeight(weight: bigint, locale: string) {
  const whole = (weight / 10_000n).toLocaleString(locale);
  const fraction = (weight % 10_000n).toString().padStart(4, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
}

export function MainnetOverview({ snapshot, source, verifyHref = "#live-test1-activation", verification, microscope, registryStats, verified, children }: MainnetOverviewProps) {
  const { locale, t } = useLocale();
  const numberLocale = locale === "zh" ? "zh-CN" : "en-US";
  const state = snapshot?.genesisState;
  const recordedGenesis = parseGenesisTimestamp(snapshot?.genesisStartTime.toString());
  const genesisDate = recordedGenesis === null ? null : new Date(recordedGenesis * 1_000).toISOString();
  const genesisLabel = state === "live" ? t("已启动", "Live") :
    state === "scheduled" ? t("已排程", "Scheduled") :
      state ? t("待定", "Pending") : "—";
  const genesisDetail = genesisDate
    ? <time dateTime={genesisDate}>{genesisDate.slice(0, 16).replace("T", " ")} UTC</time>
    : state === "unconfigured"
      ? snapshot?.awaitingBinding ? t("等待矿池绑定", "Awaiting pool binding") : t("链上创世时钟待配置", "Genesis clock pending")
      : state === "unscheduled"
        ? t("链上创世时间待公布", "On-chain start time pending")
        : t("正在核对链上创世状态", "On-chain status unverified");

  const steps = [
    { icon: CircuitBoard, href: verifyHref, label: t("核验 / 零锁仓登记 Test1", "Verify and register Test1") },
    { icon: Layers3, href: "#mpw", label: t("浏览主网 MPW 市场", "Explore the MPW market") },
    { icon: Cpu, href: "#litho", label: t("核验网表与测算流片用料", "Verify a design and size the fab order") },
  ];

  function binding(address: Address | null | undefined) {
    if (!address) return { detail: t("待核验", "Unverified"), status: "unverified" };
    return address === zeroAddress
      ? { detail: t("启动时绑定", "Binds at launch"), status: "unlinked" }
      : { detail: t("已绑定", "Linked"), status: "linked" };
  }

  const modules = [
    { icon: Cpu, title: t("光刻工坊", "Litho Fab"), detail: state === "live" ? t("链上工作台", "On-chain workbench") : t("用料与报价", "Materials and quotes"), status: "available", href: "#litho" },
    { icon: Crosshair, title: t("IRIS 审计", "IRIS Audit"), ...binding(snapshot?.arena), href: "#iris" },
    { icon: Activity, title: t("PQC 量子优化", "PQC Swarm"), detail: t("电路核验", "Circuit verification"), status: "available", href: "#pqc" },
    { icon: FileCheck2, title: t("IP 蓝图市场", "IP Marketplace"), detail: t("来源核验", "Provenance verification"), status: "available", href: "#ip" },
    { icon: Clock3, title: t("普通挖矿池", "Mining pool"), ...binding(snapshot?.miningPool), href: "#live-rewards" },
    { icon: Vault, title: t("TCT1 SIL 分红池", "TCT1 SIL dividend pool"), ...binding(snapshot?.dividendPool), href: "#live-rewards" },
    { icon: Vault, title: t("TCT1 外部资产分红池", "TCT1 external dividend pool"), ...binding(snapshot?.externalDividendPool) },
  ];

  return <div data-mainnet-overview>
    <section className="hero overview-hero">
      <div className="hero-copy">
        <span className="hero-mode"><i className="status-dot green" aria-hidden="true" />{t("X Layer 主网 · 196", "X Layer Mainnet · 196")}</span>
        <h1>{t("从网表到", "Netlist to ")}<span>{t("芯片", "silicon")}</span></h1>
        <p>{t("核验真实 TapeCode-Test1 网表，登记主板和配置 MPW 外租。", "Verify a real TapeCode-Test1 netlist, register your motherboard, and configure MPW rental.")}</p>
        <div className="hero-actions">
          <a className="button button-primary" href={verifyHref}>{t("预激活我的 Test1", "Activate my Test1")} <ArrowRight size={16} aria-hidden="true" /></a>
          <a className="button button-secondary" href="?demo=1">{t("体验完整沙盒", "Try the full sandbox")}</a>
        </div>
      </div>
      <HeroIllustration activationCount={snapshot?.registeredCount ?? null} source={source} verified={verified} />
    </section>

    <nav className="quick-start" aria-labelledby="mainnet-quick-start-title">
      <div className="quick-start-heading"><h2 id="mainnet-quick-start-title">{t("三步上手", "Quick start")}</h2></div>
      <ol className="quick-start-grid">
        {steps.map(({ icon: Icon, href, label }, index) => <li key={href}>
          <a className="quick-step-link" href={href}>
            <span className="quick-step-index" aria-hidden="true">{`0${index + 1}`}</span>
            <span className="quick-step-label"><Icon size={14} aria-hidden="true" />{label}</span>
            <ArrowRight className="quick-step-arrow" size={14} aria-hidden="true" />
          </a>
        </li>)}
      </ol>
    </nav>

    <div className="overview-workspace">
      <div className="grid min-w-0 gap-3">{verification ?? <section className="surface tool-panel proof-panel">
        <SectionTitle icon={CircuitBoard} title={t("核验真实 Test1", "Verify a real Test1")}
          description={t("读取 X Layer 上的网表与持有人。", "Check the netlist and current holder on X Layer.")} />
        <div className="mt-3"><a className="button button-secondary" href={verifyHref}>{t("打开 Test1 核验", "Open Test1 verification")} <ArrowRight size={15} aria-hidden="true" /></a></div>
      </section>}{children}</div>
      <section className="kpi-strip" aria-label={t("主网指标", "Mainnet metrics")} data-mainnet-metrics>
        <Metric icon={CircuitBoard} label={t("已登记 Test1", "Registered Test1")}
          value={snapshot?.registeredCount.toLocaleString(numberLocale) ?? "—"}
          detail={t("Registry 链上计数", "Registry count on X Layer")} />
        <Metric tone="green" icon={Gauge} label={t("登记算力权重", "Registered hashrate weight")}
          value={snapshot?.registeredWeight == null ? "—" : <>{formatWeight(snapshot.registeredWeight, numberLocale)} <small>H/s</small></>}
          detail={t("当前登记总权重", "Total recorded registration weight")} />
        <Metric tone="amber" icon={Clock3} label={t("创世状态", "Genesis status")}
          value={genesisLabel} detail={genesisDetail} />
        <Metric tone="violet" icon={RadioTower} label={t("已核验区块", "Verified block")}
          value={snapshot?.blockNumber.toLocaleString(numberLocale) ?? "—"} detail="X Layer · 196" />
      </section>
    </div>

    {registryStats}
    <div className="overview-stage">
      {microscope ?? <GdsMicroscopeCanvas />}
      <aside className="overview-aside">
        <section className="surface tool-panel" aria-label={t("主网模块", "Mainnet modules")} data-mainnet-modules>
          <SectionTitle icon={Layers3} title={t("主网模块", "Mainnet modules")}
            description={t("核心模块已就绪，将在正式创世启动时一次性绑定主网 Registry。", "Core modules are ready and bind to the mainnet Registry once at Genesis launch.")} />
          <ul className="module-list">
            {modules.map(({ icon: Icon, title, detail, status, href }) => <li key={title} className="module-row">
              <span className="module-name"><span className="module-icon"><Icon size={14} aria-hidden="true" /></span>{title}</span>
              {href ? <a className="module-status" data-status={status} href={href} aria-label={`${title} · ${detail}`}>
                {detail} <ArrowUpRight size={13} aria-hidden="true" />
              </a> : <span className="module-status" data-status={status}>{detail}</span>}
            </li>)}
          </ul>
        </section>
      </aside>
    </div>
    <EdaBountyEntry />
  </div>;
}
