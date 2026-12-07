import Image from "next/image";
import { Activity, ArrowUpRight, Box, Clock3, Cpu, Crosshair, FlaskConical, LayoutGrid, Plus, Wallet } from "lucide-react";
import { useLocale } from "@/lib/locale";
import type { MainnetSection, SandboxRoute } from "@/lib/workbenchRoute";
import { fmt } from "./ui";

export const VIEWS = [
  { id: "overview", label: "Overview", zh: "总览", icon: LayoutGrid },
  { id: "litho", label: "Litho Fab", zh: "光刻工坊", icon: Cpu },
  { id: "iris", label: "IRIS Hunt", zh: "IRIS 审计", icon: Crosshair },
  { id: "pqc", label: "PQC Swarm", zh: "PQC 量子优化", icon: Activity },
  { id: "mpw", label: "MPW Market", zh: "MPW 市场", icon: Box },
] as const;
const logo = `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/logo-siliconzero.svg`;
const mainnetViews = [
  { id: "xlayer", label: "X Layer ownership", zh: "X Layer 所有权", icon: Wallet },
  { id: "mpw", label: "MPW Market", zh: "MPW 市场", icon: Box },
  { id: "litho", label: "Litho Fab", zh: "光刻工坊", icon: Cpu },
] as const;
type NavbarProps =
  | { route: SandboxRoute; mainnetConfigured: boolean; balance: number; halvingDays: number; faucet: () => void; highlightFaucet?: boolean }
  | { route: "xlayer"; section: MainnetSection; mainnetConfigured: boolean };

export function Navbar(props: NavbarProps) {
  const { locale, setLocale, t } = useLocale();
  const { route, mainnetConfigured } = props;
  const live = props.route === "xlayer";
  const faucetLabel = t("沙盒领取 +1,000 SIL", "Sandbox Faucet +1,000 SIL");
  const walletLabel = live
    ? mainnetConfigured ? t("评委沙盒", "Judge Sandbox") : t("沙盒", "Sandbox")
    : mainnetConfigured ? t("X Layer 主网", "X Layer Mainnet") : t("OKX 钱包", "OKX Wallet");
  return <header className="navbar">
    <div className="nav-inner">
      <a href={live ? "?" : "#overview"} className="brand" aria-label={t("SiliconZero 首页", "SiliconZero overview")}>
        <Image className="brand-mark" src={logo} alt="" width={36} height={36} priority unoptimized />
        <span>Silicon<span className="brand-zero">Zero</span></span>
        <span className="chain-tag">X LAYER</span>
      </a>
      <nav aria-label={t("工作区", "Workbench")} className="nav-tabs">
        {props.route === "xlayer" ? mainnetViews.map(({ id, icon: Icon, label, zh }) => (
          <a key={id} href={`#${id}`} className={props.section === id ? "active" : ""} aria-current={props.section === id ? "page" : undefined}><Icon size={15} /><span>{id === "xlayer" && mainnetConfigured ? t("主网预激活", "Mainnet pre-activation") : t(zh, label)}</span></a>
        ))
          : VIEWS.map(({ id, label, zh, icon: Icon }) => <a key={id} href={`#${id}`} className={route === id ? "active" : ""} aria-current={route === id ? "page" : undefined}><Icon size={15} /><span>{t(zh, label)}</span></a>)}
      </nav>
      <div className="nav-actions">
        {props.route !== "xlayer" && <><span className="halving" title={t("距离下次模拟减半的时间", "Time until the next simulated emission halving")}><Clock3 size={14} /> <span>{t("减半", "Halving")}</span> {t(`${props.halvingDays} 天`, `${props.halvingDays}d`)}</span><span className="balance">{fmt(props.balance)} SIL</span><button type="button" className={`icon-button faucet${props.highlightFaucet ? " faucet-pulse" : ""}`} onClick={props.faucet} aria-label={faucetLabel} title={props.highlightFaucet ? `${t("先领测试币", "Get test SIL first")} · ${faucetLabel}` : faucetLabel}><Plus size={15} /><span>1,000</span></button></>}
        <div className="locale-switch" role="group" aria-label={t("界面语言", "Interface language")}>
          <button type="button" lang="zh-CN" aria-pressed={locale === "zh"} onClick={() => setLocale("zh")}>中文</button>
          <span aria-hidden="true">|</span>
          <button type="button" lang="en" aria-pressed={locale === "en"} onClick={() => setLocale("en")}>EN</button>
        </div>
        <a className="button button-secondary wallet-button" href={live ? "?demo=1" : "?demo=0#xlayer"} aria-label={walletLabel}>
          {live ? <FlaskConical size={16} aria-hidden="true" /> : <Wallet size={16} aria-hidden="true" />}
          <span>{walletLabel}</span>
          {!live && <ArrowUpRight className="wallet-arrow" size={12} aria-hidden="true" />}
        </a>
      </div>
    </div>
  </header>;
}
