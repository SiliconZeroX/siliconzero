import { ArrowUpRight, CircuitBoard } from "lucide-react";
import { useLocale } from "@/lib/locale";
import { fmt, Stat } from "./ui";

export type MpwListingSummary = {
  tokenId: string;
  tierLabel: string;
  yieldBonus: number;
  slots: number;
  remainingSlots: number | null;
  feeBps: number;
};

export function MpwListingTerms({ listing }: { listing: MpwListingSummary }) {
  const { t } = useLocale();
  const { slots, remainingSlots, yieldBonus, feeBps, tierLabel } = listing;
  return <div className="stat-grid two mpw-listing-stats">
    <Stat label={t("等级", "Tier")} value={tierLabel} />
    <Stat label={t("剩余槽位", "Slots remaining")} value={!slots ? "—" : remainingSlots === null ? t(`待核验 · 共 ${slots}`, `Unverified · ${slots} total`) : `${remainingSlots} / ${slots}`} />
    <Stat label={t("含金率", "SIL backing")} value={<>60% <small className="quiet">{t("开放节点", "open nodes")}</small></>} />
    <Stat label={t("良率增益", "Yield bonus")} value={`+${fmt(yieldBonus)}%`} />
    <Stat label={t("房东抽成", "Landlord share")} value={`${fmt(feeBps / 100)}%`} />
  </div>;
}

export function formatMpwBoardId(tokenId: string) {
  return `#${tokenId.padStart(4, "0")}`;
}

export function MpwListingCards({ listings, rentHref }: { listings: readonly MpwListingSummary[]; rentHref: (tokenId: string) => string }) {
  const { locale, t } = useLocale();
  return <div className="mpw-listings-grid">
    {listings.map((listing) => {
      const full = listing.remainingSlots === 0;
      const action = <>{t("租用此母板流片", "Rent Slot")}{locale === "zh" && <> <small className="mpw-rent-english" lang="en">(Rent Slot)</small></>}<ArrowUpRight size={15} aria-hidden="true" /></>;
      return <article className="inner-card mpw-listing-card" key={listing.tokenId}>
        <div className="card-heading mpw-listing-head">
          <span className="mpw-listing-emblem" aria-hidden="true"><CircuitBoard size={20} /></span>
          <div className="mpw-listing-title"><h3>TapeCode-Test1 {formatMpwBoardId(listing.tokenId)}</h3></div>
          <span className={`mode-tag${full || listing.remainingSlots === null ? " amber-tag" : ""}`}>
            {full ? t("槽位已满", "Full") : listing.remainingSlots === null ? t("已挂牌", "Listed") : t("可租用", "Available")}
          </span>
        </div>
        <MpwListingTerms listing={listing} />
        {full ? <button type="button" className="button button-primary mpw-listing-action" disabled>{action}</button>
          : <a className="button button-primary mpw-listing-action" href={rentHref(listing.tokenId)}>{action}</a>}
      </article>;
    })}
  </div>;
}
