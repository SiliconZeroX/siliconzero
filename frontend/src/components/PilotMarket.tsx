"use client";

import { useEffect, useState } from "react";
import { ArrowRight, Boxes, Clock, Store, ClipboardList } from "lucide-react";
import { formatEther, isAddress, isAddressEqual, zeroAddress, type Address } from "viem";
import { xLayerClient } from "@/config/chains";
import { useLocale } from "@/lib/locale";
import { G01_NODES } from "@/lib/g01Preview";
import { seasonRelease, silUnits } from "@/lib/pilotGate";
import { readPilotChip, readPilotOrder, type PilotChip, type PilotOrder } from "@/lib/pilotLedger";
import { type ChipAction } from "@/lib/chipInteractions";
import { QuicknetJob } from "./ProtocolMonitor";
import type { Pioneer } from "./usePioneer";
import { shortAddress } from "./ui";

function idOf(input:string){return /^[1-9]\d{0,30}$/.test(input)?BigInt(input):null;}
function date(time:bigint){
  return time>0n && time<253402300800n ? new Date(Number(time)*1000).toISOString().slice(0,16).replace("T"," ")+" UTC":"—";
}
const same=(a?:Address|null,b?:Address)=>!!a && !!b && isAddressEqual(a,b);
const design=(node:number,lanes:number)=>G01_NODES[node].nm+"nm "+(lanes===1?"S":"M");
const day=86400n;

export function PayButton({p,spender,amount,label,action,text,disabled=false}:{
  p:Pioneer;spender:"fab"|"market";amount:bigint;action:ChipAction;label:string;text:string;disabled?:boolean;
}) {
  const {t}=useLocale();
  const inv=p.data?.inventory;
  const limit=inv?.[spender==="fab"?"fabAllowance":"marketAllowance"]??0n;
  const approve=limit<amount;
  const insufficient=inv && inv.balance<amount;
  const title=insufficient?t("SIL 余额不足","Insufficient SIL"):!approve?label:
    limit?t("先撤销旧额度","Reset allowance"):t("授权 ","Approve ")+formatEther(amount)+" SIL";
  return <button className="button button-primary" disabled={disabled||!p.canSign||!inv||!!insufficient}
    onClick={()=>approve?p.request({kind:"approveSil",spender,amount:limit?0n:amount},title+" → "+seasonRelease?.[spender]):
      p.request(action,text)}>{title}</button>;
}

type Page="assets"|"market"|"orders";
export function PilotMarket({p,page}:{p:Pioneer;page:Page}) {
  const {t}=useLocale();
  const {data,live,account}=p;
  const ledger=data?.ledger;
  const orders=page==="orders",assets=page==="assets";
  const [id,input]=useState("");
  const [target,select]=useState<bigint>();
  const [match,setMatch]=useState<{block:bigint;id:bigint;chip?:PilotChip;order?:PilotOrder}>();
  const block=ledger?.blockNumber;
  useEffect(()=>{
    if(!block || !target || !seasonRelease)return;
    let active=true;
    const args=[xLayerClient,seasonRelease,target,block] as const;
    void (orders?readPilotOrder(...args).then(order=>({order})):readPilotChip(...args).then(chip=>({chip})))
      .catch(()=>({})).then(result=>{if(active)setMatch({block,id:target,...result});});
    return ()=>{active=false;};
  },[block,orders,target]);
  const row=target && match?.id===target && match.block===block?match:undefined;
  const items=target?row?.order?[row.order]:[]:ledger?.orders??[];
  const chips=target?row?.chip?[row.chip]:[]:(assets?ledger?.mine:ledger?.listings)??[];
  const empty=target?!row?t("正在核对编号…","Looking up ID…"):t("无法核验该编号，请确认编号和区块。","ID could not be verified at this block."):
    !account&&assets?t("连接钱包查看持有的芯片。","Connect to see your chips."):t("这页没有匹配记录。可按编号查找或翻页。","No matches on this page. Search by ID or change pages.");
  const title=assets?t("我的芯片与生产记录","My chips and runs"):orders?t("指定工厂代工","Made to order"):t("开源芯片挂牌","Open-chip listings");
  const Icon=assets?Boxes:orders?ClipboardList:Store;
  return <div className="ps-grid">
    <section className="ps-sheet">
      <h2><Icon size={21}/>{title}</h2>
      <p>{assets?t("生产完成后结算，芯片直接进入你的钱包。仅活跃、无锁的开源芯片可交易，转手保留日龄。","Settle completed runs to mint. Only active, unlocked open chips can trade. Transfers preserve chip age."):
      orders?t("买家将 SIL 托管给合约。指定厂家可交付或拒单，买家在到期前不可单方面撤回。","The contract holds the buyer’s SIL. Only the named maker can deliver or decline. Buyers cannot withdraw early."):
      t("以 SIL 定价。成交时芯片和款项同时交割，购买成品无需持有 Test1。","Prices are in SIL. Chip and payment settle together. Buyers do not need a Test1.")}</p>
      {ledger && <form className="ps-search" onSubmit={e=>{e.preventDefault();select(idOf(id)??undefined);}}>
        <input value={id} placeholder={orders?t("代工单号","Order ID"):t("芯片编号","Chip ID")} aria-label={orders?t("代工单号","Order ID"):t("芯片编号","Chip ID")} inputMode="numeric" onChange={e=>input(e.target.value)}/>
        <button className="button button-secondary" disabled={!idOf(id)}>{t("查找","Find")}</button>
        {target && <button type="button" onClick={()=>{input("");select(undefined);}}>{t("重置","Clear")}</button>}
      </form>}
      {live && (orders?items.length:chips.length)?orders?items.map(o=><OrderRow key={String(o.orderId)} o={o} p={p}/>):
        chips.map(c=><ChipRow key={String(c.tokenId)} c={c} p={p}/>):<div className="ps-empty"><Clock size={26}/><h3>{live?empty:t("等待主网创世","Awaiting Genesis")}</h3>
          {!live && <p>{orders?t("启动后这里会显示真实托管、交付和退款记录。","Funded orders, deliveries and refunds will appear here."):
          assets?t("启动后可在此结算、转让和挂牌。","Settle, transfer and list your chips here after launch."):
          t("只展示仍可成交的主网挂单。","Only executable mainnet listings will appear here.")}</p>}
          <a href="#season">{t("查看生产规格","Browse production specs")} <ArrowRight size={16}/></a></div>}
      {ledger&&!target && <div className="ps-between">
        <button disabled={p.busy||ledger.page===0} onClick={()=>p.page(ledger.page-1)}>← {t("上一页","Prev")}</button>
        <small>{t("按编号分页","By ID")} · {ledger.page+1}</small>
        <button disabled={p.busy||!ledger.hasMore} onClick={()=>p.page(ledger.page+1)}>{t("下一页","Next")} →</button></div>}
    </section>
    {orders?<Commission p={p}/>:<aside className="ps-sheet ps-invoice">
      <h2>{assets?t("持有与交付","Ownership & delivery"):t("如何交易","How trades settle")}</h2>
      <ol className="ps-steps">{(assets?[
        t("按主板自有槽位或租用槽位生产，每单占一个槽。","Run one job per owned or rented slot."),
        t("到期并满足随机数条件后结算，成功即铸造独立 NFT。","Settle when time and randomness requirements are met. Success mints an NFT."),
        t("代工交付仅限下单后自有主板生产、未转手且无额外负担的新片。","Deliver only new, unencumbered chips made on your own board after funding, with no prior transfer."),
      ]:[
        t("卖家为单枚芯片授权，填写 SIL 售价和有效期。","The seller approves one NFT and sets a SIL price and expiry."),
        t("买家核对锁入量、芯片日龄和价格，逐笔授权并成交。","Review backing, age and price. Approve SIL and buy separately."),
        t("签名前重新核对持有人和挂牌编号。撤单与撤销授权是两个操作。","Ownership and listing ID are checked before signing. Cancelling and revoking are distinct actions."),
      ]).map(x=><li key={x}>{x}</li>)}</ol>
      <a className="button button-secondary" href={assets?"#season?tab=market":"#season?tab=orders"}>{assets?t("浏览市场","Explore market"):t("指定厂家代工","Commission a chip")} →</a>
    </aside>}
  </div>;
}

function Commission({p}:{p:Pioneer}) {
  const {t}=useLocale();
  const [maker,setMaker]=useState("");
  const [price,setPrice]=useState("");
  const [node,setNode]=useState(3);
  const [lanes,setLanes]=useState<1|2>(1);
  const [days,setDays]=useState("7");
  const {api,live,revision}=p;
  const [quote,setQuote]=useState<{node:number;lanes:number;floor:bigint}>();
  useEffect(()=>{
    if(!api||!live)return;
    let active=true;
    void api.quoteSpec({node,lanes}).then(q=>{if(active)setQuote({node,lanes,floor:q.cost*60n/100n});},
      ()=>{if(active)setQuote(undefined);});
    return ()=>{active=false;};
  },[api,live,node,lanes,revision]);
  const amount=silUnits(price);
  const floor=quote?.node===node&&quote.lanes===lanes?quote.floor:0n;
  const expiresAt=(p.data?.gate.now??0n)+BigInt(days)*day;
  const title=t("托管代工款","Fund order");
  return <aside className="ps-sheet ps-invoice">
    <h2>{t("新建代工单","New commission")}</h2>
    <label>{t("指定厂家钱包","Manufacturer address")}<input value={maker} placeholder="0x…" autoComplete="off" onChange={e=>setMaker(e.target.value.trim())}/></label>
    <div className="ps-options">{G01_NODES.slice(0,4).map((n,i)=><button key={i} aria-pressed={node===i} onClick={()=>setNode(i)}>{n.nm}nm</button>)}</div>
    <div className="ps-options">{([1,2] as const).map(l=><button key={l} aria-pressed={lanes===l} onClick={()=>setLanes(l)}>{l===1?"S":"M"}</button>)}</div>
    <label>{t("代工总价 · SIL","Order total · SIL")}<input inputMode="decimal" placeholder="0.00" value={price} onChange={e=>setPrice(e.target.value)}/></label>
    <label>{t("交付期限","Delivery deadline")}<select value={days} onChange={e=>setDays(e.target.value)}>{[3,7,14,30].map(d=><option key={d} value={d}>{d} {t("天","days")}</option>)}</select></label>
    <p>{t("最低锁入量按下单报价的 60% 固定。厂家须在铸造后 24 小时内且订单到期前交付。到期未交付可全额取回。","Minimum backing is 60% of the quoted fabrication fee. Deliver within 24h of mint and before expiry. Unfilled orders are fully refundable at expiry.")}</p>
    {!!floor && <strong>{t("最低锁入","Minimum backing")} · {formatEther(floor)} SIL</strong>}
    {live && amount && floor>0n && isAddress(maker) && !same(maker,p.account) && !same(maker,zeroAddress) && !Object.values(seasonRelease??{}).some(x=>same(maker,x)) ?
      <PayButton p={p} amount={amount} spender="market" label={title} text={title+" · "+maker+" · "+design(node,lanes)+" · "+price+" SIL · ≥ "+formatEther(floor)+" SIL · "+date(expiresAt)}
        action={{kind:"placeOrderWithFloor",node,lanes,price:amount,manufacturer:maker,minimumLockedSil:floor,expiresAt}}/>:
      <button className="button button-primary" disabled>{live?t("请核对厂家与金额","Check maker and price"):t("创世后开放托管","Escrow opens at Genesis")}</button>}
  </aside>;
}

function ChipRow({p,c}:{p:Pioneer;c:PilotChip}) {
  const {t}=useLocale();
  const [price,setPrice]=useState("");
  const [recipient,setRecipient]=useState("");
  const amount=silUnits(price);
  const me=same(c.owner,p.account),ask=c.listing,now=p.data!.gate.now;
  const trade={tokenId:c.tokenId,owner:c.owner??zeroAddress,state:c.state};
  const name="#"+c.tokenId+" · "+design(c.node,c.lanes);
  const statuses={pending:t("生产中","In production"),active:t("运行中","Active"),annealing:t("退火中","Annealing"),melted:t("已熔炼","Melted"),
    slashed:t("已罚没","Slashed"),failed:t("失败","Failed"),cancelled:t("已取消","Cancelled")};
  const act=(action:ChipAction,label:string,desc=label,disabled=false)=>
    <button className="button button-secondary" disabled={!p.canSign||disabled} onClick={()=>p.request(action,name+" · "+desc)}>{label}</button>;
  return <article className="ps-row">
    <div className="ps-between"><h3>{name}</h3><b>{statuses[c.status]}</b></div>
    <small>Test1 #{String(c.motherboard)} · {t("锁入","Backing")} {formatEther(c.lockedSil)} SIL · {c.status==="pending"?t("最早结算","Ready from")+" "+date(c.readyAt):c.issuedAt?date(c.issuedAt):"—"}</small>
    {c.owner && <p>{t("持有人","Owner")} · {c.owner}</p>}
    {c.rentBps>0 && <p>{t("出租方分成","Landlord share")} {c.rentBps/100}% · {c.landlord}</p>}
    {c.needsEntropy && seasonRelease && <QuicknetJob id={c.tokenId} expected={seasonRelease.fab}/>}
    {ask && <p>{ask.active?t("在售","Listed"):t("非有效挂牌","Inactive listing")} · {formatEther(ask.price)} SIL · {date(ask.expiresAt)}</p>}
    <div className="inline-actions">
      {c.status==="pending" && <>
        {act({kind:"resolveFabrication",tokenId:c.tokenId},t("结算生产","Settle run"),undefined,now<c.readyAt)}
        {c.cancelAt>0n && act({kind:"cancelUnfulfilled",tokenId:c.tokenId},t("随机数超时退款","Refund on entropy timeout"),undefined,now<c.cancelAt)}
      </>}
      {me && c.transferable && act({kind:"approveChip",tokenId:c.tokenId,enabled:!c.approved},
        c.approved?t("撤销单枚授权","Revoke NFT approval"):t("授权单枚芯片给市场","Approve this NFT for market"))}
      {ask && same(ask.seller,p.account) && act({kind:"cancelListing",tokenId:c.tokenId,listingId:ask.listingId},t("撤单","Cancel listing"))}
      {!me && ask?.active && <PayButton p={p} amount={ask.price} spender="market" label={t("购买","Buy")} text={t("购买 ","Buy ")+name+" · "+formatEther(ask.price)+" SIL → "+ask.seller}
        action={{...trade,kind:"buy",listingId:ask.listingId,maxPrice:ask.price}}/>}
    </div>
    {me && c.transferable && !ask?.active && <details><summary>{t("挂牌或转让","List or transfer")}</summary>
      <label>{t("一口价 · SIL · 有效期 7 天","Fixed price · SIL · 7 days")}<input inputMode="decimal" value={price} onChange={e=>setPrice(e.target.value)}/></label>
      {act({...trade,kind:"list",price:amount??0n,expiresAt:now+7n*day},t("挂牌","List"),t("挂牌 7 天","List for 7 days")+" · "+price+" SIL",!amount||!c.approved)}
      <label>{t("无偿转让至钱包","Transfer without payment")}<input placeholder="0x…" value={recipient} onChange={e=>setRecipient(e.target.value.trim())}/></label>
      {act({...trade,kind:"safeTransferFrom",recipient:recipient as Address},t("转让","Transfer"),t("无偿转让给 ","Transfer without payment to ")+recipient,
        !isAddress(recipient)||same(recipient,p.account)||same(recipient,zeroAddress))}
    </details>}
  </article>;
}

function OrderRow({o,p}:{o:PilotOrder;p:Pioneer}) {
  const {t}=useLocale();
  const [id,set]=useState("");
  const tokenId=idOf(id);
  const funded=o.status==="funded",isMaker=same(o.manufacturer,p.account);
  const title="#"+o.orderId+" · "+(o.node!==null && o.lanes?design(o.node,o.lanes):t("其他规格","Other design"));
  const label={funded:t("已托管","Funded"),expired:t("可退款","Refundable"),delivered:t("已交付","Delivered"),refunded:t("已退回","Refunded")};
  const ledger=p.data?.ledger;
  const current=ledger?.chips.find(c=>c.tokenId===tokenId);
  return <article className="ps-row">
    <div className="ps-between"><h3>{title}</h3><b>{label[o.status]}</b></div>
    <p>{formatEther(o.price)} SIL · {t("锁入下限","Backing floor")} {formatEther(o.minimumLockedSil)} SIL</p>
    <small title={o.buyer+" / "+o.manufacturer}>{shortAddress(o.buyer)} → {shortAddress(o.manufacturer)} · {date(o.expiresAt)}</small>
    {o.deliveredId>0n && <p>{t("芯片","Chip")} #{String(o.deliveredId)}</p>}
    {o.status==="expired" && same(o.buyer,p.account) &&
      <button className="button button-secondary" disabled={!p.canSign} onClick={()=>p.request({kind:"refundExpired",orderId:o.orderId,recipient:o.buyer},title+" · "+t("全额退款","Full refund")+" → "+o.buyer)}>{t("取回代工款","Recover deposit")}</button>}
    {funded && isMaker && <>
      {o.node!==null && o.lanes && <a href={"#season?node="+o.node+"&size="+(o.lanes===1?"S":"M")}>{t("按规格安排生产","Open recipe")} →</a>}
      <label>{t("交付前请在我的芯片中授权单枚新片","Approve a new NFT in My chips before delivery")}
        <input value={id} onChange={e=>set(e.target.value)} inputMode="numeric" placeholder={t("芯片编号","Chip ID")}/></label>
      <div className="inline-actions">
        <button className="button button-primary" disabled={!p.canSign||!tokenId||tokenId<o.firstEligibleId||!!(current&&!current.deliveryReady)}
          onClick={()=>tokenId && p.request({kind:"deliver",tokenId,orderId:o.orderId},title+" · "+t("交付芯片 #","Deliver chip #")+id+" → "+o.buyer+" · "+formatEther(o.price)+" SIL")}>{t("交付收款","Deliver & collect")}</button>
        <button className="button button-secondary" disabled={!p.canSign} onClick={()=>p.request({kind:"declineOrder",orderId:o.orderId},title+" · "+t("拒单并退款","Decline and refund")+" → "+o.buyer)}>{t("拒单并退款","Decline & refund")}</button>
      </div>
    </>}
  </article>;
}
