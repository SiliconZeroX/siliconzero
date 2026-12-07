import { Binary, CircleGauge, Flame, Vault } from "lucide-react";
import { useLocale } from "@/lib/locale";
import { DAY, EPOCH_SECONDS, epochReward, isBoardActive, TIERS } from "@/lib/protocolMath";
import { fmt, Metric, type PanelProps } from "./ui";

export function KpiStrip({ state }: Pick<PanelProps, "state">) {
  const { t } = useLocale();
  const active = isBoardActive(state);
  const tier = TIERS[state.motherboard.tier];
  const daily = epochReward(state) * (DAY / EPOCH_SECONDS);
  return <section className="kpi-strip" aria-label={t("协议指标", "Protocol metrics")}>
    <Metric icon={Flame} label={t("全网创世排放", "Network emission")} value={<>{fmt(daily)} <small>{t("SIL / 天", "SIL / day")}</small></>} detail={<><span>{t("2,100 万 SIL 硬顶", "21M SIL hard cap")}</span><span className="delimiter" /><span>{t(`销毁 ${fmt(state.burned)}`, `${fmt(state.burned)} burned`)}</span></>} />
    <Metric tone="green" icon={CircleGauge} label={t("沙盒工作台算力", "Sandbox hashrate")} value={<>{fmt(state.hashrate)} <small>H/s</small></>} detail={<><i className={`status-dot ${active ? "green" : "amber"}`} />{active ? t(`${tier.title} · 已登记`, `${tier.title} · registered`) : t("登记未激活", "Registration inactive")}</>} />
    <Metric tone="amber" icon={Binary} label={t("开放制程 MPW 含金率", "Open-node MPW backing")} value={<>60<small>%</small></>} detail={<><span>{t("72 小时退火", "72h anneal")}</span><span className="delimiter" /><span>{t("即时熔炼扣 15%", "15% instant exit tax")}</span></>} />
    <Metric tone="violet" icon={Vault} label={t("OKB / BEM 外部金库", "OKB / BEM vault")} value={<span className="metric-split">50 <b>/</b> 30 <b>/</b> 20</span>} detail={<><span>{t("销毁", "Burn")}</span><span className="delimiter" /><span>{t("协议流动性", "POL")}</span><span className="delimiter" /><span>Test1</span></>} />
  </section>;
}
