import { CircuitBoard, FlaskConical, LockKeyhole } from "lucide-react";
import { useLocale } from "@/lib/locale";
import { ANNEAL_SECONDS, TIERS } from "@/lib/protocolMath";
import { SectionTitle } from "./ui";

const tierLabels = {
  standard: "标准 DUV",
  advanced: "先进 DUV",
  immersion: "浸没式 DUV",
  flagship: "旗舰 EUV",
} as const;

export function MainnetMpwProtocolPreview({ genesisLive }: { genesisLive: boolean }) {
  const { locale, t } = useLocale();
  const annealHours = ANNEAL_SECONDS / 3_600;
  const tiers = (Object.keys(tierLabels) as Array<keyof typeof tierLabels>).map((id) => ({
    ...TIERS[id],
    label: t(tierLabels[id], TIERS[id].title),
  }));
  const exits = [
    {
      label: t("协议内重铸", "In-protocol reforge"),
      charge: t("即时 · 0% 熔炼税", "Immediate · 0% melt charge"),
      description: t("托管额转为仅可用于协议内生产的重铸信用。", "Escrow becomes credit for in-protocol fabrication."),
    },
    {
      label: t("退火提回钱包", "Anneal and withdraw"),
      charge: t(`${annealHours} 小时 · 0% 熔炼税`, `${annealHours} hours · 0% melt charge`),
      description: t("退火期结束后，将可返还托管额提回钱包。", "Withdraw the redeemable escrow to your wallet after annealing."),
    },
    {
      label: t("即时提回钱包", "Instant wallet withdrawal"),
      charge: t("即时 · 15% 销毁税", "Immediate · 15% burn charge"),
      description: t("提回可返还托管额的 85%，其余 15% 永久销毁。", "Receive 85% of redeemable escrow. The remaining 15% is burned."),
    },
  ];
  const royalties = [
    { share: "80%", label: t("蓝图作者版税", "Blueprint author royalty") },
    { share: "15%", label: t("永久销毁", "Permanently burned") },
    { share: "5%", label: t("TCT1 Standard Cell 专利池", "TCT1 Standard Cell patent pool") },
  ];

  const title = t("MPW 槽位与协议规则", "MPW slots and protocol rules");
  return <section className="surface tool-panel" data-mainnet-mpw-preview aria-label={title}>
    <SectionTitle icon={CircuitBoard} title={title}
      description={t("以下为创世协议机制预览。主网挂牌与费率以实盘 Registry 读数为准。", "Genesis protocol preview. On-chain offers and fees come from the live Registry above.")} />
    <div className="space-y-5">
      <div>
        <h3 className="mb-2 font-semibold">{t("Test1 母板等级", "Test1 motherboard tiers")}</h3>
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {tiers.map(({ label, title, slots, yieldBonus, multiplier }) => <li key={title} className="min-w-0 border-t border-slate-700/60 pt-2">
            <strong className="block text-sm">{label}</strong>
            {locale === "zh" && <span lang="en" className="block text-xs text-slate-400">{title}</span>}
            <span className="block text-sm text-cyan-200">{t(`${slots} 个 MPW 槽位`, `${slots} MPW ${slots === 1 ? "slot" : "slots"}`)}</span>
            <span className="block text-xs text-slate-300">
              {t(`良率 +${yieldBonus} 个百分点 · 权重 ${multiplier}×`, `+${yieldBonus} pp yield · ${multiplier}× weight`)}
            </span>
          </li>)}
        </ul>
        <p className="mt-3 text-sm text-slate-300">
          {t("房东可设置 10%–15% 的浮动租赁分成，按挂牌约定从承租芯片的挖矿奖励中结算。", "Landlords set a 10%–15% rental share. The agreed rate applies to the rented chip's mining rewards.")}
        </p>
      </div>
      <div>
        <h3 className="mb-2 font-semibold">{t("熔炼的三种退出路径", "Three ways to exit a chip")}</h3>
        <ul className="grid gap-3 sm:grid-cols-3">
          {exits.map(({ label, charge, description }) => <li key={label} className="min-w-0 border-t border-slate-700/60 pt-2">
            <strong className="block text-sm">{label}</strong>
            <span className="block text-sm text-cyan-200">{charge}</span>
            <span className="block text-sm text-slate-300">{description}</span>
          </li>)}
        </ul>
      </div>
      <div>
        <h3 className="mb-2 font-semibold">{t("TAP-5375 蓝图授权费", "TAP-5375 blueprint licensing fees")}</h3>
        <dl className="grid grid-cols-3 gap-3">
          {royalties.map(({ share, label }) => <div key={share} className="min-w-0 border-t border-slate-700/60 pt-2">
            <dt className="text-xs text-slate-300">{label}</dt>
            <dd className="text-base font-semibold text-cyan-200">{share}</dd>
          </div>)}
        </dl>
      </div>
      <div className="inline-actions">
        {!genesisLive && <button type="button" className="button button-secondary" disabled>
          <LockKeyhole size={15} aria-hidden="true" />{t("创世启动时开放", "Opens at Genesis launch")}
        </button>}
        <a className="button button-primary" href="?demo=1#mpw">
          <FlaskConical size={15} aria-hidden="true" />{t("体验 MPW 评委沙盒", "Try MPW in the judge sandbox")}
        </a>
      </div>
    </div>
  </section>;
}
