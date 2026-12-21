"use client";

import { ArrowUpRight, CircuitBoard, FlaskConical, RefreshCw } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { liveDeploymentConfigured } from "@/config/prelaunch";
import { useLocale } from "@/lib/locale";
import { type LiveMpwListing, type LiveMpwMarketSnapshot, readLiveMpwMarket } from "@/lib/liveMpwMarket";
import { parseTest1TokenId } from "@/lib/prelaunchClient";
import { rarityNames, test1Rules, summarizeActiveBoards } from "@/lib/test1Rules";
import { mpwRentHref } from "@/lib/workbenchRoute";
import { MainnetMpwProtocolPreview } from "./MainnetMpwProtocolPreview";
import { TCT1_ADDRESS } from "@/config/chains";
import { TEST1_COLLECTION } from "@/lib/tapeNetlist";
import { formatMpwBoardId, type MpwListingSummary } from "./MpwListingCards";
import { Empty, fmt, SectionTitle, Stat } from "./ui";

const VISIBLE_LISTINGS = 16;

const canonical = TCT1_ADDRESS.toLowerCase() === TEST1_COLLECTION;

// Display production capacity without converting a preview slot into an on-chain offer.
export function liveMpwListingSummary(listing: LiveMpwListing, locale: "zh" | "en"): MpwListingSummary {
  const profile = canonical ? test1Rules(listing.tokenId) : null;
  return {
    tokenId: String(listing.tokenId),
    tierLabel: profile ? rarityNames[profile.slots - 1][locale === "zh" ? 0 : 1] : "—",
    yieldBonus: listing.yieldBps / 100,
    slots: profile?.slots ?? 0,
    remainingSlots: profile?.slots === listing.slots ? listing.availableSlots : null,
    feeBps: listing.feeBps,
  };
}

export function LiveMpwMarketView({ blockNumber, genesisLive = false }: { blockNumber?: bigint; genesisLive?: boolean }) {
  const { locale, t } = useLocale();
  const [market, setMarket] = useState<LiveMpwMarketSnapshot>();
  const [loading, setLoading] = useState(liveDeploymentConfigured);
  const [error, setError] = useState(false);
  const [visibleCount, setVisibleCount] = useState(VISIBLE_LISTINGS);
  const [manualId, setManualId] = useState("");
  const [manualError, setManualError] = useState(false);
  const request = useRef<AbortController>(null);

  const load = useCallback(async (automatic = false) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    if (!automatic) setLoading(true);
    setError(false);
    try {
      const snapshot = await readLiveMpwMarket(controller.signal);
      if (!controller.signal.aborted) {
        setMarket(snapshot);
        if (!automatic) setVisibleCount(VISIBLE_LISTINGS);
      }
    } catch {
      if (!controller.signal.aborted) setError(true);
    } finally {
      if (!controller.signal.aborted) { request.current = null; setLoading(false); }
    }
  }, []);

  useEffect(() => {
    if (!liveDeploymentConfigured) return;
    void load();
    const poll = window.setInterval(() => {
      if (document.visibilityState === "visible" && !request.current) void load(true);
    }, 60_000);
    return () => { request.current?.abort(); window.clearInterval(poll); };
  }, [load]);

  function inspectListing(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      window.location.hash = mpwRentHref(String(parseTest1TokenId(manualId.trim().replace(/^#/, ""))));
    } catch {
      setManualError(true);
    }
  }

  const listed = market?.listings.slice(0, visibleCount).map(row => liveMpwListingSummary(row, locale)) ?? [];
  const listedTotals = market && canonical ? summarizeActiveBoards(market.listings.map(item => item.tokenId), market.complete) : null;
  const scannedBlock = market?.blockNumber ?? blockNumber;
  const numberLocale = locale === "zh" ? "zh-CN" : "en-US";
  const marketPanel = <section className="surface tool-panel" aria-busy={loading}>
    <SectionTitle icon={CircuitBoard} title={t("主网 MPW 母板挂牌", "Mainnet MPW motherboard listings")} description={t("核验公开外租的 Test1 母板及当前条款。", "Verify Test1 motherboards listed for rent and inspect their terms.")} action={liveDeploymentConfigured ? <button type="button" className="button button-secondary" disabled={loading} onClick={() => void load()}><RefreshCw size={15} aria-hidden="true" />{t("刷新挂牌", "Refresh listings")}</button> : undefined} />
    {!liveDeploymentConfigured && <>
      <Empty>{t("主网 Registry 待配置", "Mainnet registry configuration pending")}</Empty>
      <div className="inline-actions mt-3"><a className="button button-primary" href="?demo=1#mpw"><FlaskConical size={15} aria-hidden="true" />{t("体验评委沙盒", "Open Judge Sandbox")}</a></div>
    </>}
    {liveDeploymentConfigured && <>
      <div className="inline-actions section-actions">
        <a className="button button-secondary" href="#live-test1-activation">{t("设置母板外租", "Configure motherboard rentals")}</a>
        <a className="button button-secondary" href="#ip">{t("IP 授权状态", "IP licensing status")}</a>
      </div>
      <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={inspectListing}>
        <label className="field max-w-xs flex-1">{t("按 Test1 编号查看挂牌", "Look up a listing by Test1 ID")}
          <input value={manualId} onChange={(event) => { setManualId(event.target.value); setManualError(false); }} inputMode="numeric" maxLength={79} placeholder="#421" required />
        </label>
        <button className="button button-secondary" type="submit">{t("核验挂牌", "Check listing")}</button>
      </form>
      {manualError && <p className="inline-error" role="alert">{t("请输入有效的 Test1 编号。", "Enter a valid Test1 token ID.")}</p>}
      {loading && <p className="quiet mt-3" role="status">{t("正在核验 X Layer 上的 MPW 挂牌…", "Verifying MPW listings on X Layer…")}</p>}
      {error && <p role="alert" className="inline-error">{t("X Layer 挂牌读取失败，请重试。", "Unable to read X Layer listings. Please try again.")}</p>}
      {market && <>
        <p className="mpw-live-source quiet">{t("X Layer 核验区块", "Verified at X Layer block")} {scannedBlock?.toLocaleString(numberLocale)} · {t("登记母板", "Registered boards")} {market.registeredCount.toLocaleString(numberLocale)}</p>
        <div className="stat-grid three mt-3" data-market-stats>
          <Stat label={t("开放挂牌", "Open listings")} value={market.complete ? market.listings.length : "—"} />
          <Stat label={t("挂牌主板初始算力", "Listed board weight")} value={listedTotals ? `${listedTotals.weight.toLocaleString(numberLocale)} H/s` : "—"} />
          <Stat label={t("生产槽位", "Production slots")} value={listedTotals?.slots ?? "—"} />
        </div>
        {market.occupancy !== "verified" && <p className="read-only-callout">{market.occupancy === "unconfigured"
          ? t("当前可发布和查看外租条款。生产槽位按官方稀有度计算，可租数量待工坊接入后核验。", "The fabrication engine is pending connection. You can publish and inspect rental terms now.")
          : t("暂时无法核验槽位占用。可继续查看已核验的外租条款。", "Slot occupancy is unavailable. You can still inspect verified rental terms.")}</p>}
        {!market.complete && <p className="read-only-callout" role="status">{t("本次只核实了部分链上状态。可刷新，或按 Test1 编号单独核验。", "Only part of the on-chain state could be verified. Refresh or look up a specific Test1 ID.")}</p>}
        {listed.length > 0 && <div className="mpw-listings-grid">
          {listed.map((listing) => <article className="inner-card mpw-listing-card" key={listing.tokenId}>
            <div className="card-heading mpw-listing-head">
              <span className="mpw-listing-emblem" aria-hidden="true"><CircuitBoard size={20} /></span>
              <div className="mpw-listing-title"><h3>TapeCode-Test1 {formatMpwBoardId(listing.tokenId)}</h3></div>
              <span className="mode-tag">{t("已核验挂牌", "Verified listing")}</span>
            </div>
            <div className="stat-grid two mpw-listing-stats">
              <Stat label={t("官方稀有度", "Official rarity")} value={listing.tierLabel} />
              <Stat label={listing.remainingSlots === null ? t("生产槽位", "Production slots") : t("空闲 / 总槽位", "Free / total slots")}
                value={listing.remainingSlots === null ? listing.slots || "—" : `${listing.remainingSlots} / ${listing.slots}`} />
              <Stat label={t("良率增益", "Yield bonus")} value={`+${fmt(listing.yieldBonus)}%`} />
              <Stat label={t("房东抽成", "Landlord share")} value={`${fmt(listing.feeBps / 100)}%`} />
            </div>
            <a className="button button-secondary mpw-listing-action" href={mpwRentHref(listing.tokenId)}>{t("查看流片条款", "Preview fabrication terms")} <ArrowUpRight size={15} aria-hidden="true" /></a>
          </article>)}
        </div>}
        {!loading && !error && market.complete && listed.length === 0 && <Empty>{t("当前没有开放外租的 Test1 母板。", "No Test1 motherboards are open for rent at this block.")}</Empty>}
        {market.listings.length > visibleCount && <div className="inline-actions mt-3">
          <button type="button" className="button button-secondary" onClick={() => setVisibleCount((previous) => previous + VISIBLE_LISTINGS)}>{t("显示更多挂牌", "Show more listings")}</button>
        </div>}
      </>}
    </>}
  </section>;
  return <div className="view-stack">
    {marketPanel}
    <MainnetMpwProtocolPreview genesisLive={genesisLive} />
  </div>;
}
