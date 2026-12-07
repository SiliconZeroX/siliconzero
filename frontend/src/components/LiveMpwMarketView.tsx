"use client";

import { CircuitBoard, FlaskConical, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { liveDeploymentConfigured } from "@/config/prelaunch";
import { useLocale } from "@/lib/locale";
import { type LiveMpwListing, type LiveMpwMarketCursor, type LiveMpwMarketPage, readLiveMpwMarketPage } from "@/lib/liveMpwMarket";
import { TIERS } from "@/lib/protocolMath";
import { mpwRentHref } from "@/lib/workbenchRoute";
import { MpwListingCards, type MpwListingSummary } from "./MpwListingCards";
import { Empty, SectionTitle } from "./ui";

export function liveMpwListingSummary(listing: LiveMpwListing): MpwListingSummary {
  const yieldBonus = listing.yieldBps / 100;
  const tier = Object.values(TIERS).find((candidate) => candidate.slots === listing.slots && candidate.yieldBonus === yieldBonus);
  return {
    tokenId: String(listing.tokenId),
    tierLabel: tier?.title ?? "Test1",
    yieldBonus,
    slots: listing.slots,
    remainingSlots: listing.availableSlots,
    feeBps: listing.feeBps,
  };
}

export function LiveMpwMarketView({ blockNumber }: { blockNumber?: bigint }) {
  const { t } = useLocale();
  const [market, setMarket] = useState<LiveMpwMarketPage>();
  const [loading, setLoading] = useState(liveDeploymentConfigured);
  const [error, setError] = useState(false);
  const revision = useRef(0);
  const invalidate = useCallback(() => { ++revision.current; }, []);

  const load = useCallback(async (cursor?: LiveMpwMarketCursor) => {
    const serial = ++revision.current;
    setLoading(true);
    setError(false);
    try {
      const page = await readLiveMpwMarketPage(cursor);
      if (serial !== revision.current) return;
      setMarket((previous) => {
        if (cursor === undefined || !previous) return page;
        const byToken = new Map(previous.listings.map((listing) => [listing.tokenId, listing]));
        for (const listing of page.listings) byToken.set(listing.tokenId, listing);
        return { ...page, listings: [...byToken.values()] };
      });
    } catch {
      if (serial === revision.current) setError(true);
    } finally {
      if (serial === revision.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!liveDeploymentConfigured) return;
    void load();
    return invalidate;
  }, [load, invalidate]);

  const listed = market?.listings.map(liveMpwListingSummary) ?? [];
  const scannedBlock = market?.blockNumber ?? blockNumber;
  return <section className="surface tool-panel" aria-busy={loading}>
    <SectionTitle icon={CircuitBoard} title={t("主网 MPW 母板挂牌", "Mainnet MPW motherboard listings")} description={t("核验公开外租的 Test1 母板及当前条款。", "Verify Test1 motherboards listed for rent and inspect their terms.")} action={liveDeploymentConfigured ? <button type="button" className="button button-secondary" disabled={loading} onClick={() => void load()}><RefreshCw size={15} aria-hidden="true" />{t("刷新挂牌", "Refresh listings")}</button> : undefined} />
    {!liveDeploymentConfigured && <>
      <Empty>{t("主网 Registry 待配置", "Mainnet registry configuration pending")}</Empty>
      <div className="inline-actions mt-3"><a className="button button-primary" href="?demo=1#mpw"><FlaskConical size={15} aria-hidden="true" />{t("体验评委沙盒", "Open Judge Sandbox")}</a></div>
    </>}
    {liveDeploymentConfigured && <>
      {loading && !market && <p className="quiet" role="status">{t("正在核验 X Layer 上的 MPW 挂牌…", "Verifying MPW listings on X Layer…")}</p>}
      {error && <p role="alert" className="inline-error">{t("X Layer 挂牌读取失败，请重试。", "Unable to read X Layer listings. Please try again.")}</p>}
      {market && <>
        <p className="mpw-live-source quiet">{t("X Layer 最近核验区块", "Latest X Layer verification block")} {scannedBlock?.toLocaleString("en-US")}{market.occupancy !== "verified" && t(" · 槽位占用待流片引擎核验", " · slot availability pending fab engine verification")}</p>
        {listed.length > 0 && <MpwListingCards listings={listed} rentHref={mpwRentHref} />}
        {!loading && !error && listed.length === 0 && (market.nextCursor === null ? <>
          <Empty>{t("成为首批开启 MPW 外租的创世房东", "Become one of the first Genesis landlords to open MPW slots")}</Empty>
          <div className="inline-actions mt-3"><a className="button button-primary" href="#xlayer">{t("设置母板外租", "Configure motherboard rentals")}</a></div>
        </> : <Empty>{t("本次扫描区间尚无已核验挂牌。", "No verified listings in the current block range.")}</Empty>)}
        {market.nextCursor !== null && <div className="inline-actions mt-3"><button type="button" className="button button-secondary" disabled={loading} onClick={() => { if (market.nextCursor !== null) void load(market.nextCursor); }}>{t("载入更早挂牌", "Load earlier listings")}</button></div>}
      </>}
    </>}
  </section>;
}
