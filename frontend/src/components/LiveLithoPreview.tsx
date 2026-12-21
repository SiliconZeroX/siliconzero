"use client";

import { ArrowLeft, CircuitBoard, Cpu, FlaskConical, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { type Address, isAddressEqual } from "viem";
import { xLayer } from "@/config/chains";
import { liveDeploymentConfigured } from "@/config/prelaunch";
import { useLocale } from "@/lib/locale";
import { type LiveMpwListing, readLiveMpwListing } from "@/lib/liveMpwMarket";
import { parseTest1TokenId } from "@/lib/prelaunchClient";
import { liveMpwListingSummary } from "./LiveMpwMarketView";
import { formatMpwBoardId, MpwListingTerms } from "./MpwListingCards";
import { Empty, fmt, SectionTitle, shortAddress, Stat } from "./ui";

type Selection = { id: string; account?: Address; listing: LiveMpwListing | null; failed: boolean; requestedAt?: bigint };

export function LiveLithoPreview({ blockNumber, selectedBoardId, genesisLive, account }: {
  blockNumber?: bigint; selectedBoardId?: string; genesisLive: boolean; account?: Address;
}) {
  const { t, locale } = useLocale();
  const [selection, setSelection] = useState<Selection>();

  useEffect(() => {
    if (!liveDeploymentConfigured || !selectedBoardId) return;
    let cancelled = false;
    async function inspect(id: string) {
      try {
        const listing = await readLiveMpwListing(parseTest1TokenId(id), account);
        if (!cancelled) setSelection({ id, account, listing, failed: false, requestedAt: blockNumber });
      } catch {
        if (!cancelled) setSelection({ id, account, listing: null, failed: true, requestedAt: blockNumber });
      }
    }
    void inspect(selectedBoardId);
    return () => { cancelled = true; };
  }, [blockNumber, selectedBoardId, account]);

  const selected = selection?.id === selectedBoardId && selection?.account === account ? selection : undefined;
  const loading = Boolean(liveDeploymentConfigured && selectedBoardId && (!selected || selected.requestedAt !== blockNumber));
  const listing = selected?.listing ? liveMpwListingSummary(selected.listing, locale) : null;
  const own = selected?.listing && account && isAddressEqual(account, selected.listing.holder);
  const explorer = xLayer.blockExplorers.default.url;
  const preLaunch = liveDeploymentConfigured && blockNumber === undefined
    ? t("主网开挖状态待核验（可点击右上角进入 ?demo=1 沙盒抢先体验）", "Mainnet mining status is pending verification. Open the judge sandbox (?demo=1) to try fabrication.")
    : t("主网开挖未启动（可点击右上角进入 ?demo=1 沙盒抢先体验）", "Mainnet mining has not started. Open the judge sandbox (?demo=1) to try fabrication.");
  const gateMessage = !genesisLive ? preLaunch : listing?.remainingSlots === null ? t("流片引擎与剩余槽位尚待核验。", "Fab engine and slot availability are pending verification.") : t("当前页面提供链上母板租赁条件预览。", "Preview on-chain motherboard rental terms here.");

  return <section className="surface tool-panel">
    <SectionTitle icon={Cpu} title={t("主网流片预览", "Mainnet fabrication preview")} description={t("确认所选母板及其 MPW 租赁条款。", "Confirm the selected motherboard and its MPW rental terms.")} action={<span className="mode-tag amber-tag">{t("只读预览", "Read-only preview")}</span>} />
    <div className="inline-actions section-actions"><a className="button button-secondary" href="#mpw"><ArrowLeft size={15} aria-hidden="true" />{t("返回 MPW 市场", "Back to MPW Market")}</a><a className="button button-secondary" href="?demo=1#litho"><FlaskConical size={15} aria-hidden="true" />{t("沙盒流片", "Sandbox fabrication")}</a></div>
    {!liveDeploymentConfigured ? <Empty>{t("主网 Registry 待配置", "Mainnet registry configuration pending")}</Empty> : <>
      <label className="check-card"><input type="checkbox" checked={Boolean(selectedBoardId)} disabled /><span><strong>{t("通过 MPW 流片", "Mount via MPW")}</strong><small>{t("通过选定的 Test1 母板流片", "Fabricate through the selected Test1 motherboard")}</small></span></label>
      {!selectedBoardId && <div className="mt-3"><Empty>{t("到 MPW 市场选择一块母板，即可预览其流片条款。", "Choose a motherboard in the MPW Market to preview its fabrication terms.")}</Empty></div>}
      {loading && <p className="quiet mt-2" role="status">{t("正在核验母板", "Verifying motherboard")} {formatMpwBoardId(selectedBoardId || "")}…</p>}
      {selected && !listing && !loading && <p role={selected.failed ? "alert" : "status"} className="inline-error">{selected.failed ? t("X Layer 暂时无法核验所选母板。返回市场刷新后重试。", "The selected motherboard could not be verified on X Layer. Refresh listings and try again.") : t("所选母板已下架或未开放外租。", "The selected motherboard is no longer open for rentals.")}</p>}
      {listing && selected?.listing && <div className="mpw-preview-summary inner-card mt-3">
        <SectionTitle icon={CircuitBoard} title={`TapeCode-Test1 ${formatMpwBoardId(listing.tokenId)}`} action={<span className={`mode-tag${listing.remainingSlots === 0 ? " amber-tag" : ""}`}>{listing.remainingSlots === 0 ? t("槽位已满", "Full") : own ? t("自有主板", "Your board") : t("已核验挂牌", "Verified listing")}</span>} />
        <div className="stat-grid two mpw-preview-jump" role="group" aria-label={t("MPW 流片条件变化", "MPW fabrication comparison")}>
          <Stat label={t("未校准良率", "Uncalibrated yield")} value={`65% → ${fmt(65 + listing.yieldBonus)}%`} />
          <Stat label={t("开源工艺托管比例 · V2 候选", "Open-chip backing · Proposed V2")} value="60%" />
        </div>
        <MpwListingTerms listing={own ? { ...listing, feeBps: 0 } : listing} />
        <p className="mpw-live-source quiet">{t("核验区块", "Verified at block")} {selected.listing.blockNumber.toLocaleString("en-US")} · {t("房东", "Landlord")} <a className="text-cyan-300" href={`${explorer}/address/${selected.listing.holder}`} target="_blank" rel="noreferrer">{shortAddress(selected.listing.holder)}</a></p>
      </div>}
    </>}
    <p className="read-only-callout" id="mpw-preview-submit-reason"><ShieldCheck size={17} aria-hidden="true" />{gateMessage}</p>
    <div className="inline-actions mt-3"><button className="button button-primary" type="button" aria-describedby="mpw-preview-submit-reason" disabled><Cpu size={16} aria-hidden="true" />{t("提交主网流片", "Submit mainnet fabrication")}</button></div>
  </section>;
}
