"use client";

import { ArrowRight, FileText, RadioTower } from "lucide-react";
import { useEffect, useState } from "react";
import { useLocale } from "@/lib/locale";
import { TEST1_ACTIVATION_TARGET, describeActivationProgress, genesisCountdown, parseGenesisTimestamp } from "@/lib/launchPreview";
import type { LiveSnapshot } from "@/lib/prelaunchClient";

const genesisTimestamp = parseGenesisTimestamp(process.env.NEXT_PUBLIC_GENESIS_TIMESTAMP);
const whitepaperVersion = process.env.NEXT_PUBLIC_WHITEPAPER_VERSION;
const whitepaperBase = `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/SiliconZero-Whitepaper-v${whitepaperVersion}`;
const whitepaperZhRevision = process.env.NEXT_PUBLIC_WHITEPAPER_ZH_REVISION;
const whitepaperEnRevision = process.env.NEXT_PUBLIC_WHITEPAPER_EN_REVISION;
const chineseWhitepaper = `${whitepaperBase}-ZH.pdf${whitepaperZhRevision ? `?v=${encodeURIComponent(whitepaperZhRevision)}` : ""}`;
const englishWhitepaper = `${whitepaperBase}-EN.pdf${whitepaperEnRevision ? `?v=${encodeURIComponent(whitepaperEnRevision)}` : ""}`;

function LaunchTiming({ timestamp, live, checking }: { timestamp: number | null; live: boolean; checking: boolean }) {
  const { t } = useLocale();
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    if (timestamp === null || live) return;
    const scheduled = timestamp;
    const update = () => {
      const current = Math.floor(Date.now() / 1000);
      setNow(current);
      if (current >= scheduled) window.clearInterval(timer);
    };
    const timer = window.setInterval(update, 1000);
    update();
    return () => window.clearInterval(timer);
  }, [timestamp, live]);

  if (checking) return <span>{t("链上创世状态待核验", "On-chain Genesis status pending verification")}</span>;
  if (live) return <span>{t("链上创世已启动", "Genesis is live on-chain")}</span>;
  if (timestamp === null) return <span>{t("开挖日期待定", "Launch date pending")}</span>;
  if (now === null) return <span>{t("创世预告", "Genesis preview")}</span>;
  const countdown = genesisCountdown(timestamp, now);
  if (countdown.remaining === 0) return <span>{t("开挖状态待确认", "Launch status pending")}</span>;
  const clock = [countdown.hours, countdown.minutes, countdown.seconds].map((part) => String(part).padStart(2, "0")).join(":");
  return <span className="launch-countdown" role="timer" aria-label={t(`距创世预告还有 ${countdown.days} 天 ${countdown.hours} 小时 ${countdown.minutes} 分 ${countdown.seconds} 秒`, `Genesis preview countdown ${countdown.days} days, ${countdown.hours} hours, ${countdown.minutes} minutes, ${countdown.seconds} seconds`)}>{t(`${countdown.days} 天 ${clock}`, `${countdown.days}d ${clock}`)}</span>;
}

const activationStatus = {
  sandbox: ["评委沙盒模拟", "Judge sandbox simulation"],
  registry: ["X Layer 链上登记 · NFT 转让同步后更新", "X Layer registrations · transfers update after sync"],
  unconfigured: ["主网登记合约待配置", "Mainnet registry configuration pending"],
  loading: ["正在读取 X Layer 登记", "Reading X Layer registrations"],
  unavailable: ["暂未核验链上登记", "On-chain registrations unverified"],
} as const;

export type ActivationSource = keyof typeof activationStatus;

const launchAnnouncements = [
  [
    "SiliconZero 零硅协议：在 X Layer 落地开源硅与可验证 AI 芯片优化、链上 EDA 悬赏协议",
    "SiliconZero: Open-Silicon AI chip optimization and on-chain EDA bounty protocol on X Layer",
  ],
  [
    "零锁仓参与：持有 TapeCode-Test1 链上签名登记即可，NFT 始终留在你的钱包",
    "Zero-lockup entry: register on-chain with TapeCode-Test1 — your NFT never leaves your wallet",
  ],
  [
    "正式启动待公布：核心模块已就绪，创世开挖时间将在达到目标后提前 48 小时公示",
    "Official launch pending: core modules are ready; Genesis time will be announced 48h in advance",
  ],
] as const;

function LaunchTicker() {
  const { t } = useLocale();
  const messages = launchAnnouncements.map(([zh, en]) => t(zh, en));
  const separator = "   ·   ";
  const cycle = messages.join(separator) + separator;

  return <div className="launch-ticker" tabIndex={0} role="group" aria-label={t("主网公告", "Mainnet announcements")}>
    <ul className="sr-only">{messages.map((message) => <li key={message}>{message}</li>)}</ul>
    <div className="launch-ticker-track" aria-hidden="true"><span>{cycle}</span><span>{cycle}</span></div>
    <p className="launch-ticker-static" aria-hidden="true">{messages[0]}</p>
  </div>;
}

export function LaunchBanner({ sandbox = false, mainnet }: { sandbox?: boolean; mainnet?: LiveSnapshot | null }) {
  const { locale, t } = useLocale();
  const live = mainnet?.genesisState === "live";
  const timestamp = mainnet === undefined ? genesisTimestamp : parseGenesisTimestamp(mainnet?.genesisStartTime.toString());
  return <section className="launch-banner" aria-label={sandbox ? t("评委沙盒状态", "Judge sandbox status") : t("主网创世状态", "Mainnet Genesis status")}>
    <div className="launch-copy">
      <RadioTower size={15} aria-hidden="true" />
      <strong>{sandbox ? t("评委沙盒", "Judge Sandbox") : live ? t("X Layer 主网", "X Layer Mainnet") : t("主网预激活", "Pre-launch")}</strong>
      <span className="launch-separator" aria-hidden="true" />
      {sandbox ? <span>{t("模拟交易 · Test1 网表来自链上", "Simulated transactions · live Test1 verification")}</span>
        : <LaunchTiming timestamp={timestamp} live={live} checking={mainnet === null} />}
    </div>
    {!sandbox && !live && timestamp === null && <LaunchTicker />}
    <div className="launch-actions">
      <a className="button button-primary" href={sandbox ? "?demo=0#overview" : "?demo=1"}>{sandbox ? t("返回主网", "Back to Mainnet") : t("体验评委沙盒", "Judge sandbox")}<ArrowRight size={14} aria-hidden="true" /></a>
      <a className="button button-secondary" href={locale === "zh" ? chineseWhitepaper : englishWhitepaper} target="_blank" rel="noreferrer"><FileText size={14} aria-hidden="true" />{t("白皮书 PDF", "Whitepaper PDF")}</a>
      <a className="launch-alternate" aria-label={t("英文白皮书 PDF", "Chinese whitepaper PDF")} href={locale === "zh" ? englishWhitepaper : chineseWhitepaper} target="_blank" rel="noreferrer">{t("EN", "中文")}</a>
    </div>
  </section>;
}

export function ActivationProgress({ activationCount, source, verified }: {
  activationCount: bigint | null; source: ActivationSource; verified?: { active: number; stale: number };
}) {
  const { t } = useLocale();
  const progress = describeActivationProgress(activationCount);
  const [zhStatus, enStatus] = activationStatus[source];
  return <section className="launch-progress" aria-labelledby="test1-activation-caption">
    <div className="launch-progress-copy">
      <p id="test1-activation-caption">{t("创世预激活进度", "Genesis activation progress")}</p>
      <span>{source === "registry" && verified
        ? t(`登记中有效 ${verified.active} · 待同步 ${verified.stale}`, `${verified.active} active · ${verified.stale} pending sync`)
        : t(zhStatus, enStatus)}{progress.reached && (source === "registry"
          ? t(" · 登记达标", " · registration target reached")
          : t(" · 里程碑已达成", " · milestone reached"))}</span>
    </div>
    <p className="activation-total"><strong>{progress.label}</strong><span> / 1,000</span></p>
    <div className="launch-meter-shell">
      <progress className="launch-progress-meter" aria-label={t("TapeCode-Test1 激活进度", "TapeCode-Test1 activation progress")} aria-valuetext={activationCount === null ? t("登记数量待核验", "Registration count pending verification") : t(`已登记 ${progress.label} / 1,000 张`, `${progress.label} of 1,000 registered`)} max={TEST1_ACTIVATION_TARGET} value={progress.value} />
    </div>
    <small>{t("零锁仓 · 达标后提前 48 小时公示开挖时间", "Zero lockup · launch announced 48h ahead after reaching the target")}</small>
  </section>;
}
