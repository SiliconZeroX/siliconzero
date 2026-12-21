"use client";

import { ArrowUpRight, Crosshair, FlaskConical, LockKeyhole } from "lucide-react";
import { pilotHref } from "./ChipStudio";
import { useLocale } from "@/lib/locale";
import { TapeSwarmEligibilityBadge } from "./MainnetPqcPreview";
import { SectionTitle, Stat } from "./ui";

import { quicknet as drandAddress } from "@/lib/protocolMonitor";
const drandExplorer = `https://www.oklink.com/x-layer/evm/address/${drandAddress}/contract`;

export function MainnetIrisPreview({ preLaunch = true }: { preLaunch?: boolean }) {
  const { t } = useLocale();

  return <section className="surface tool-panel min-w-0" data-mainnet-iris-preview>
    <SectionTitle icon={Crosshair} title={t("IRIS 审计规则预览", "IRIS audit preview")} description={t(
      "7nm / 2nm 黑盒接受审计。180–25nm 开源芯片不会因 IRIS 审计被罚没。",
      "IRIS audits apply to 7nm and 2nm blackboxes. Open-silicon chips from 180nm through 25nm are immune to IRIS slashing.",
    )} />

    <div className="grid min-w-0 gap-3 md:grid-cols-2">
      <article className="inner-card space-y-3">
        <h3 className="text-sm font-semibold text-slate-100">{t("黑盒审计与罚没", "Blackbox audits and slashing")}</h3>
        <div className="stat-grid two">
          <Stat label={t("7nm 哈希阈值", "7nm hash threshold")} value={<>2<sup>232</sup></>} />
          <Stat label={t("2nm 哈希阈值", "2nm hash threshold")} value={<>2<sup>230</sup></>} />
        </div>
        <p className="text-sm leading-relaxed text-slate-300">{t(
          "故障向量种子从 drand Quicknet 固定未来轮次与固定未来区块哈希派生，运维无法预置答案。见证值绑定猎手钱包，先提交承诺，至少隔一个区块再用同一钱包揭示。",
          "The fault-vector seed combines a fixed future drand Quicknet round and a fixed future block hash. Operators cannot set answers. The witness is bound to the hunter’s wallet and must be revealed from that wallet in a later block.",
        )}</p>
        <p className="text-sm leading-relaxed text-slate-300">{t(
          "金属护盾每份增加 48 小时，最多覆盖未来 144 小时。护盾生效时，付费审计消耗 2 份 IRIS 拆解包与 2× 审计费（20 SIL）。合格 Test1 免费券豁免双倍费用。",
          "Each Metal Shield adds 48 hours of protection, capped at 144 hours from the present. While active, paid audits cost 2 IRIS Packs and 2× the audit fee (20 SIL). Eligible Test1 free tickets are exempt.",
        )}</p>
        <div className="stat-grid three">
          <Stat label={t("猎手奖金 · 72 小时归属", "Hunter · 72h vesting")} value="50%" />
          <Stat label={t("活跃 Test1 分红", "Active Test1 dividends")} value="30%" />
          <Stat label={t("销毁 SIL", "SIL burned")} value="20%" />
        </div>
      </article>

      <article className="inner-card min-w-0 space-y-3">
        <h3 className="text-sm font-semibold text-slate-100">{t("24 小时高压探针与随机源", "24-hour high-voltage probes and entropy")}</h3>
        <p className="text-sm leading-relaxed text-slate-300">{t(
          "先提交探针承诺，等随机数就绪后揭示。命中可获得芯片新增挖矿收益的 25%，最多持续 24 小时。芯片持有人可支付 SIL 提前修补。",
          "Commit a probe, then reveal once entropy is ready. A hit redirects 25% of the chip’s newly accrued mining rewards to the hunter for up to 24 hours. Its owner can pay SIL to patch early.",
        )}</p>
        <p className="text-sm leading-relaxed text-slate-300">{t(
          "若熵源在 24 小时后仍未就绪，超时结算可退回 SIL 费用和探针材料。随机数已就绪但错过揭示截止，则按未命中结算。",
          "If entropy is still unavailable after 24 hours, closing the probe refunds the SIL fee and makes the probe material claimable. If entropy was ready and the reveal deadline is missed, the probe settles as a miss.",
        )}</p>
        <div className="space-y-1.5 border-t border-slate-700/60 pt-2.5">
          <a className="inline-flex max-w-full flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold text-cyan-200 hover:underline" href={drandExplorer} target="_blank" rel="noreferrer" title={drandAddress}>
            <span className="break-words">DrandQuicknetEntropy</span><span className="inline-flex items-center gap-1 font-mono text-xs text-slate-400">0x192BD0…67a6e0<ArrowUpRight size={14} aria-hidden="true" /></span>
          </a>
          <p className="text-xs leading-relaxed text-slate-300">{t(
            "随机数适配器已部署到 X Layer 主网。OKLink 源码验证状态待确认。",
            "The entropy adapter is deployed on X Layer Mainnet. OKLink source verification is unconfirmed.",
          )}</p>
          <TapeSwarmEligibilityBadge />
          <p className="text-xs leading-relaxed text-slate-300">{t(
            "材料市场开放后，活跃 TapeSwarm BEM 质押账户购买 IRIS 拆解包和探针材料享 20% 折扣。",
            "When the materials market opens, active TapeSwarm BEM stakers receive 20% off IRIS Packs and Probe materials.",
          )}</p>
        </div>
      </article>
    </div>

    {preLaunch && <div className="inline-actions mt-3">
      <button className="button button-secondary" disabled type="button"><LockKeyhole size={15} aria-hidden="true" />{t("创世启动时开放", "Opens at Genesis launch")}</button>
        <a className="button button-secondary" href={pilotHref("lab")}>{t("先锋季 · 维修与攻防演练", "Chip pilot · Repair and IRIS")}</a>
      <a className="button button-primary" href="?demo=1#iris"><FlaskConical size={15} aria-hidden="true" />{t("去沙盒试跑 IRIS", "Try IRIS in the Sandbox")}<ArrowUpRight size={14} aria-hidden="true" /></a>
    </div>}
  </section>;
}
