import { Boxes, CircuitBoard, Download, ExternalLink, Factory, Layers3, Split, Vote } from "lucide-react";
import { useState } from "react";
import { useLocale } from "@/lib/locale";
import { getMpwBoardOptions, isBoardActive, NODES, TIERS } from "@/lib/protocolMath";
import { makeDewebManifest } from "@/lib/sandboxStore";
import { mpwRentHref } from "@/lib/workbenchRoute";
import { MpwListingCards } from "./MpwListingCards";
import { Empty, fmt, type PanelProps, SectionTitle, Stat } from "./ui";

export function MpwMarketView({ state, dispatch }: PanelProps) {
  const { t } = useLocale();
  const [fee, setFee] = useState(state.motherboard.feeBps);
  const [price, setPrice] = useState(60);
  const [pointId, setPointId] = useState("");
  const tier = TIERS[state.motherboard.tier];
  const active = isBoardActive(state) && state.motherboard.owner === state.wallet;
  const listings = getMpwBoardOptions(state).filter((board) => board.isExternal).map((board) => ({
    tokenId: String(board.tokenId),
    tierLabel: board.title,
    yieldBonus: board.yieldBonus,
    slots: board.totalSlots,
    remainingSlots: board.availableSlots,
    feeBps: board.feeBps,
  }));
  const proposal = NODES.find((node) => node.id === state.redline + 1);
  const listable = state.points.filter((point) => point.owner === state.wallet && !point.superseded && !state.blueprints.some((entry) => entry.pointId === point.id));
  const selectedPoint = listable.find((point) => point.id === pointId) ?? listable[0];

  function downloadManifest() {
    const file = new Blob([JSON.stringify(makeDewebManifest(state), null, 2)], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(file);
    link.download = `siliconzero-test1-${state.motherboard.tokenId}.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  return <div className="view-stack">
    <section className="surface tool-panel" aria-label={t("开放租借的高等级 Test1 母板市场", "Open Test1 motherboard market")}>
      <SectionTitle icon={CircuitBoard} title={t("开放租借的高等级 Test1 母板市场", "Open Test1 motherboard market")} description={t("选择外部房东的空闲槽位，直接带入 Litho Fab 报价。含金率 60% 适用于开放制程。", "Select a landlord's available slot to quote it in Litho Fab. The 60% backing ratio applies to open nodes.")} action={<span className="mode-tag">{t("沙盒挂单", "Sandbox listings")}</span>} />
      <MpwListingCards listings={listings} rentHref={mpwRentHref} />
    </section>
    <div className="two-column">
      <section className="surface tool-panel">
        <SectionTitle icon={CircuitBoard} title={t("Test1 母板", "Test1 motherboard")} description={t("在沙盒登记持有关系，模拟 NFT 保留在原持有者钱包。", "Register ownership in the simulator while leaving the demo NFT in its owner's wallet.")} action={<span className={`mode-tag ${active ? "" : "amber-tag"}`}><i className="status-dot" /> {active ? t("已登记", "REGISTERED") : t("未激活", "INACTIVE")}</span>} />
        <div className="stat-grid three"><Stat label={t("编号", "Token")} value={`#${String(state.motherboard.tokenId).padStart(4, "0")}`} /><Stat label={t("演示等级", "Demo fab class")} value={tier.title} /><Stat label={t("MPW 槽位", "MPW slots")} value={`${state.rentalCount} / ${tier.slots}`} /></div>
        <div className="inline-actions"><button type="button" className="button button-primary" disabled={state.motherboard.owner !== state.wallet} onClick={() => dispatch({ type: "SOFT_STAKE" })}>{t("登记 Test1", "Register Test1")}</button><button type="button" className="button button-secondary" onClick={() => dispatch({ type: "TRANSFER_TCT1" })}>{t("模拟转让", "Simulate transfer")}</button>{state.motherboard.owner !== state.wallet && !isBoardActive(state) && <button type="button" className="button button-secondary" onClick={() => dispatch({ type: "REGISTER_RIVAL" })}>{t("激活演示房东", "Activate demo landlord")}</button>}<a href="?demo=0#xlayer" className="button button-secondary">{t("查询链上持有人", "Read real owner")} <ExternalLink size={14} /></a></div>
        <form className="stack form-separated" onSubmit={(event) => { event.preventDefault(); dispatch({ type: "SET_MPW", open: true, feeBps: fee }); }}>
          <label className="field">{t("MPW 奖励分成", "MPW reward-sharing fee")} · {fee / 100}%<input aria-label={t("MPW 奖励分成", "MPW reward-sharing fee")} type="range" min={1000} max={1500} step={50} value={fee} onChange={(event) => setFee(Number(event.target.value))} /></label>
          <div className="inline-actions"><button type="submit" className="button button-primary" disabled={!active}>{state.motherboard.rentalOpen ? t("更新租赁分成", "Update rental fee") : t("开启 MPW 外租", "Open MPW slots")}</button>{state.motherboard.rentalOpen && active && <button type="button" className="button button-secondary" onClick={() => dispatch({ type: "SET_MPW", open: false, feeBps: fee })}>{t("关闭 MPW 外租", "Close MPW slots")}</button>}</div>
        </form>
      </section>
      <section className="surface tool-panel">
        <SectionTitle icon={Vote} title={t("动态开放制程边界", "Dynamic process redline")} description={t("已登记的 Test1 持有人可在沙盒投票开放更新的制程节点。", "A registered Test1 holder can cast a sandbox governance vote to open a newer process node.")} />
        <div className="stat-grid two"><Stat label={t("当前开放边界", "Current open boundary")} value={`${NODES.find(({ id }) => id === state.redline)?.nm}nm`} /><Stat label={t("投票资格", "Eligible voter")} value={active ? t("Test1 已激活", "Active Test1") : t("未激活", "Inactive")} /></div>
        {proposal ? <div className="stack"><Stat label={t("下一个可开放节点", "Next eligible node")} value={`${proposal.nm}nm · ${proposal.multiplier}×`} /><button type="button" className="button button-primary" disabled={!active} onClick={() => dispatch({ type: "VOTE_REDLINE", node: proposal.id })}><Vote size={16} /> {t("提交 Test1 投票", "Cast Test1 vote")}</button></div> : <Empty>{t("所有模拟制程节点均已开放。", "All simulated process nodes are open.")}</Empty>}
        <div className="form-separated inline-actions"><button type="button" className="button button-secondary" onClick={downloadManifest}><Download size={16} /> {t("导出 DeWEB JSON", "Export DeWEB JSON")}</button><span className="quiet">{t("SiliconZero 清单参考 TapeOut 草案。", "SiliconZero manifest inspired by a TapeOut draft.")}</span></div>
      </section>
    </div>
    <section className="surface tool-panel">
      <SectionTitle icon={Layers3} title={t("IP 蓝图市场", "IP blueprint exchange")} description={t("按项目规则分配版税，已授权蓝图可在流片界面复用。", "Project royalty model. A license can be reused in the fabrication console.")} action={<span className="tiny-caption">{t("80% 作者 / 15% 销毁 / 5% TEST1", "80% AUTHOR / 15% BURN / 5% TEST1")}</span>} />
      <div className="chip-grid">{state.blueprints.map((blueprint) => <article className="inner-card chip-card" key={blueprint.id}><div className="card-heading"><div><h3>{blueprint.title}</h3><span>{blueprint.author === state.wallet ? t("本人", "You") : t("演示作者", "Demo author")}</span></div><span className="mode-tag">{blueprint.owned ? t("已获授权", "LICENSED") : `${fmt(blueprint.price)} SIL`}</span></div><div className="stat-grid three"><Stat label={t("逻辑门数", "Gates")} value={blueprint.gates} /><Stat label={t("深度", "Depth")} value={blueprint.depth} /><Stat label={t("面积", "Area")} value={blueprint.area} /></div>{blueprint.owned ? <a href="#litho" className="button button-secondary"><Factory size={15} /> {t("前往光刻工厂", "Open Litho Fab")}</a> : <button type="button" className="button button-primary" onClick={() => dispatch({ type: "BUY_BLUEPRINT", blueprintId: blueprint.id })}>{t("购买蓝图授权", "License blueprint")}</button>}</article>)}</div>
      {selectedPoint && <form className="listing-form form-separated" onSubmit={(event) => { event.preventDefault(); dispatch({ type: "LIST_BLUEPRINT", pointId: selectedPoint.id, price }); }}><label className="field">{t("前沿候选方案", "Frontier candidate")}<select value={selectedPoint.id} onChange={(event) => setPointId(event.target.value)}>{listable.map((point) => <option key={point.id} value={point.id}>{point.title}</option>)}</select></label><label className="field">{t("授权价格（SIL）", "License price (SIL)")}<input type="number" min={1} max={1000000} required value={price} onChange={(event) => setPrice(Number(event.target.value))} /></label><button type="submit" className="button button-secondary"><Boxes size={15} /> {t("挂牌蓝图", "List blueprint")}</button></form>}
    </section>
    <section className="surface tool-panel"><SectionTitle icon={Split} title={t("OKB / BEM 金库", "OKB / BEM vault")} description={t("在演示账本结算 50% 回购销毁、30% 协议自有流动性和 20% Test1 分红。", "Settle 50% buyback and burn, 30% protocol-owned liquidity and 20% Test1 distributions in the demo ledger.")} /><div className="stat-grid four"><Stat label={t("待结算 OKB", "Pending OKB")} value={fmt(state.treasury.OKB, 4)} /><Stat label={t("待结算 BEM", "Pending BEM")} value={fmt(state.treasury.BEM)} /><Stat label={t("模拟 POL 的 SIL", "POL simulated SIL")} value={fmt(state.liquiditySIL)} /><Stat label={t("已回购并销毁的 SIL", "SIL bought and burned")} value={fmt(state.vaultBurned)} /></div><div className="inline-actions"><button type="button" className="button button-primary" onClick={() => dispatch({ type: "DISTRIBUTE_VAULT" })}>{t("分配金库收入", "Distribute receipts")}</button><button type="button" className="button button-secondary" onClick={() => dispatch({ type: "CLAIM_DIVIDENDS" })}>{t("领取 Test1 分红", "Claim Test1 distributions")}</button></div></section>
  </div>;
}
