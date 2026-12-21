"use client";

import { useEffect, useState, useRef, type ReactNode } from "react";
import { ArrowUpRight, CircuitBoard, RefreshCw, PackageOpen, LockKeyhole, Activity, ArrowRight } from "lucide-react";
import { type Address, formatEther, formatUnits, zeroHash } from "viem";
import { useLocale } from "@/lib/locale";
import { G01_NODES, g01Preview } from "@/lib/g01Preview";
import { type LiveSnapshot, readWalletTest1 } from "@/lib/prelaunchClient";
import { readLiveMpwMarket } from "@/lib/liveMpwMarket";
import { readCachedWalletIds } from "@/lib/walletTest1Cache";
import { test1Rules } from "@/lib/test1Rules";
import { seasonRelease, PILOT_REGISTRY } from "@/lib/pilotGate";
import { WalletButtons } from "./LiveRegistryPanel";
import { LiveMaterialsPanel } from "./LiveMaterialsPanel";
import { usePioneer, type Pioneer, type SeasonWallet } from "./usePioneer";
import { PilotMarket, PayButton } from "./PilotMarket";

const tabs = ["fab","assets","market","orders"] as const;
type Props = {query:string; wallet:SeasonWallet; snapshot?:LiveSnapshot};
const explorer = "https://www.oklink.com/x-layer/evm";
type Board = {id:string; own:boolean; slots:number; fee:number; available?:number|null};

export function MainnetSeason({query,wallet,snapshot}:Props) {
  const {t} = useLocale();
  const opts = new URLSearchParams(query);
  const page = tabs.find(x=>x===opts.get("tab"))??"fab";
  const labels = [t("生产排程","Production"),t("我的芯片","My chips"),t("芯片市场","Chip market"),t("代工订单","Foundry orders")];
  const p = usePioneer(wallet);
  const {live,data,account,tx,review}=p;
  const modal=useRef<HTMLDialogElement>(null);
  useEffect(()=>{ if(review)modal.current?.showModal(); else modal.current?.close(); },[review]);
  const phases = {
    reading:t("复核主网状态与交易条件…","Checking the release and simulating…"),
    review:t("核对交易","Review"),sign:t("请在钱包内核对本笔交易","Review this transaction in your wallet"),
    mining:t("等待 X Layer 确认…","Waiting for X Layer…"),
    confirmed:t("交易已确认，正在同步链上记录","Confirmed. Refreshing on-chain records."),
    unknown:t("回执待核验，请勿重复提交。","Receipt pending. Do not submit again."),
    rejected:t("已取消钱包请求","Wallet request cancelled"),
    reverted:t("链上执行失败，请刷新后复核条件。","Transaction reverted. Refresh and verify terms."),
    invalid:t("未能完成请求。请检查网络、持有人、授权、期限和库存，重试前先核对钱包记录。","Request incomplete. Check network, ownership, allowances, expiry and stock. Check wallet history before retrying."),
  };
  const count=snapshot?.registeredCount;
  const ledger=data?.ledger;
  const status=live?t("已启动","Live"):p.failed?t("链上核验异常 · 已锁定","Check failed · Locked")
    :data?.gate.start?t("已排期","Scheduled"):seasonRelease && !data?t("核验中","Checking"):t("未启动","Not started");
  return <section className="pioneer" aria-labelledby="season-title">
    <header className="ps-hero">
      <div>
        <div className="ps-overline"><span>G01</span> X LAYER / 196 <b className={live?"is-live":""}>{status}</b></div>
        <h1 id="season-title">{t("主网先锋季","Pioneer season")}</h1>
        <p>{t("用已登记的 Test1 排产、出租槽位，或为其他玩家代工。芯片产权和订单由所有玩家共用同一份链上记录。","Run your registered Test1, rent slots or build to order. Players share a single on-chain record of chip ownership and orders.")}</p>
        <div className="ps-links"><a href="#live-test1-activation">{t("我的主板与招租设置","Boards & rental settings")} <ArrowUpRight size={15}/></a>
          <a href="#mpw">{t("浏览 MPW 挂牌","Browse MPW slots")} <ArrowUpRight size={15}/></a></div>
      </div>
      <aside>
        <div className="ps-between"><span>{t("Test1 登记记录","Test1 registrations")}</span><a target="_blank" rel="noopener noreferrer" href={explorer+"/address/"+PILOT_REGISTRY}>Registry ↗</a></div>
        <strong>{count?.toLocaleString("en-US")??"—"}</strong>
        <p>{t("有效登记自动沿用。转手后的资格按当前持有人复核。","Valid registrations carry over. Transfers require a current-owner check.")}</p>
        <WalletButtons wallet={wallet} live />
      </aside>
    </header>
    <div className="ps-notice">{live?<Activity size={18}/>:<LockKeyhole size={18}/>}
      <span>{live?t("主网结算已开放。每笔授权和交易均由你签署。","Mainnet is live. You sign each approval and transaction."):
      t("生产与交易尚未开放。登记数不会触发开挖。","Production and trading open at Genesis. Counts cannot trigger launch.")}
      {!!data?.gate.start && !live && " · "+new Date(Number(data.gate.start)*1000).toUTCString()}</span>
      <a href="#overview">{t("返回总览","Overview")} ↗</a>
    </div>
    {ledger && <div className="ps-stats">{[
      [t("在产工单","In production"),String(ledger.pending)],[t("运行芯片","Active rigs"),String(ledger.rigs)],
      [t("累计代工单","Orders placed"),String(ledger.totalOrders)],[t("订单托管","In escrow"),formatEther(ledger.escrowed)+" SIL"],
      [t("我的芯片","Owned NFTs"),ledger.ownedCount?.toString()??"—"],
      [t("钱包余额","My balance"),data.inventory?formatEther(data.inventory.balance)+" SIL":"—"],
    ].map(([label,v])=><div key={label}>{label}<strong>{v}</strong></div>)}</div>}
    <div className="ps-toolbar">
      <nav aria-label={t("先锋季工作区","Season workspaces")}>{tabs.map((tab,i)=>
        <a key={tab} aria-current={tab===page?"page":undefined} href={"#season?tab="+tab}>{labels[i]}</a>)}</nav>
      <div>{(ledger?.blockNumber??snapshot?.blockNumber)?.toLocaleString("en-US")}
      {seasonRelease && <button className="icon-button" aria-label={t("刷新主网数据","Refresh mainnet")} disabled={p.busy} onClick={p.refresh}><RefreshCw size={15}/></button>}</div>
    </div>
    {tx && <div className="ps-notice" role="status"><span>{phases[tx.phase]}</span>
      {tx.hash && <a href={explorer+"/tx/"+tx.hash} target="_blank" rel="noopener noreferrer">OKLink ↗</a>}
      {tx.phase==="unknown" && <button onClick={p.check}>{t("再查回执","Check receipt")}</button>}</div>}
    {page==="fab"?<Production p={p} wallet={wallet} opts={opts}/>:<PilotMarket p={p} page={page}/>}
    <dialog ref={modal} className="ps-confirm" onCancel={p.cancel}>
      <h2>{t("确认主网操作","Review mainnet action")}</h2>
      <p>{review?.text}</p><small>X Layer · 196<br/>{account}</small>
      <p>{t("确认后仅请求本笔签名，网络费用以钱包为准。","One wallet request follows. Check gas in your wallet.")}</p>
      <div className="inline-actions"><button className="button button-secondary" onClick={p.cancel}>{t("取消","Cancel")}</button>
        <button className="button button-primary" disabled={!live} onClick={()=>void p.confirm()}>{t("在钱包核对","Review in wallet")}</button></div>
    </dialog>
  </section>;
}

type Quote=Awaited<ReturnType<NonNullable<Pioneer["api"]>["quoteMounted"]>>;
type BoardResult={boards:Board[];partial:boolean};
function useBoards(account:Address|undefined,revision:number){
  const [list,update] = useState<BoardResult>();
  useEffect(()=>{
    const abort = new AbortController();
    const signal=abort.signal;
    const personal=account?readWalletTest1(account,signal,readCachedWalletIds(account)):Promise.resolve(undefined);
    void Promise.allSettled([personal,readLiveMpwMarket(signal)]).then(([mine,all])=>{
      if(signal.aborted)return;
      const personal=mine.status==="fulfilled"?mine.value:undefined;
      const publicData=all.status==="fulfilled"?all.value:undefined;
      const boards=new Map<string,Board>();
      for(const item of publicData?.listings??[]){
        const id=String(item.tokenId);
        const own=item.holder.toLowerCase()===account?.toLowerCase();
        boards.set(id,{id,own,slots:item.slots,fee:own?0:item.feeBps,available:item.availableSlots});
      }
      for(const token of personal?.tokens??[]){
        const rules=test1Rules(token.tokenId),id=String(token.tokenId);
        if(token.active && rules)boards.set(id,{...boards.get(id),id,own:true,slots:rules.slots,fee:0});
      }
      update({boards:Array.from(boards.values()).sort((a,b)=>Number(b.own)-Number(a.own)),
        partial:!publicData?.complete||!!(account&&!personal?.complete)});
    });
    return ()=>abort.abort();
  },[account,revision]);
  return list;
}

function Production({p,wallet,opts}:{p:Pioneer;wallet:SeasonWallet;opts:URLSearchParams}) {
  const {t}=useLocale();
  const [node,selectNode]=useState(/^[0-3]$/.test(opts.get("node")??"")?Number(opts.get("node")):3);
  const [size,setSize]=useState<"S"|"M">(opts.get("size")==="M"?"M":"S");
  const initial=opts.get("mpw")??"";
  const [id,choose]=useState(/^\d{1,5}$/.test(initial)?initial:"");
  const [calibrated,calibrate]=useState(true);
  const {api,account,data,live,revision}=p;
  const result=useBoards(account,revision);
  const spec=g01Preview(node,size,1);
  const board=result?.boards.find(x=>x.id===id);
  const lanes=size==="S"?1:2;
  const inv=data?.inventory;
  const key=[account,id,node,size,revision].join("/");
  const [examined,setExamined]=useState<{key:string;quote?:Quote}>();
  const quote=examined?.key===key?examined.quote:undefined;
  useEffect(()=>{
    if(!live||!api||!account||!id)return;
    let valid=true;
    void api.quoteMounted(account,{node,lanes,payBem:false,motherboard:BigInt(id)})
      .then(q=>{if(valid)setExamined({key,quote:q});},()=>{if(valid)setExamined({key});});
    return ()=>{valid=false;};
  },[live,api,account,key,id,node,lanes]);
  const cells=BigInt(quote?.cells??spec.cells),masks=quote?.masks??BigInt(spec.masks);
  const supplies=!!inv && inv.cells>=cells && inv.masks>=masks && (!calibrated||inv.calibrations>=1n);
  const name=spec.nm+"nm "+size;
  const quoteText=quote?formatEther(quote.cost):String(spec.feeSil);
  const fee=quote?.rentBps??board?.fee;
  const description=quote && "Test1 #"+id+" · "+name+" · "+quoteText+" SIL + "+formatEther(quote.externalFee)+" OKB · "+
    t("分成 ","Share ")+(quote.rentBps/100)+"% · "+t("主板持有人 ","Board holder ")+quote.holder+
    " · "+String(cells)+" / "+String(masks)+" / "+Number(calibrated)+t(" 份标准单元 / 掩膜 / 校准包"," cells / masks / calibration");
  return <>
    <div className="ps-grid">
      <section className="ps-sheet">
        <h2><CircuitBoard size={22}/>{t("安排生产","Schedule production")}</h2>
        <label>{t("选择已登记的主板或 MPW 槽位","Registered Test1 or MPW slot")}
          <select value={id} onChange={e=>choose(e.target.value)}>
            <option value="">{result?t("选择 Test1","Select Test1"):t("读取主网登记…","Checking registrations…")}</option>
            {id&&!board && <option value={id}>Test1 #{id} · {t("按编号核对","Check by ID")}</option>}
            {result?.boards.map(b=><option key={b.id} value={b.id} disabled={b.available===0}>
              #{b.id} · {b.own?t("自有","Mine"):t("外租","MPW")+" "+b.fee/100+"%"} · {b.available??"—"} / {b.slots} {t("空闲","free")}
            </option>)}
          </select>
        </label>
        {result?.partial && <p>{t("节点返回的列表不完整，可按编号核对。","Partial listing data. You can check a board by ID.")}</p>}
        <details><summary>{t("按 Test1 编号选择","Choose by Test1 ID")}</summary>
          <input aria-label="Test1 ID" inputMode="numeric" maxLength={5} value={id} onChange={e=>choose(e.target.value.replace(/\D/g,"").replace(/^0+/,""))}/></details>
        <div className="ps-between"><span>{t("开源工艺","Open process")}</span><small>{t("一单占用一个槽位","One slot per run")}</small></div>
        <div className="ps-options">{G01_NODES.slice(0,4).map((n,i)=>
          <button key={n.nm} aria-pressed={i===node} onClick={()=>selectNode(i)}>{n.nm}nm</button>)}</div>
        <div className="ps-options">{(["S","M"] as const).map(s=><button key={s} aria-pressed={s===size} onClick={()=>setSize(s)}>
          {s==="S"?t("S · 单路","S · Single lane"):t("M · 双路","M · Dual lane")}</button>)}</div>
        <label className="ps-flex"><input type="checkbox" checked={calibrated} onChange={e=>calibrate(e.target.checked)}/>
          {t("使用 1 份 EDA 校准包 · 良率 100%","Use 1 EDA calibration · 100% yield")}</label>
        <p>{calibrated?t("开源片校准后无需随机数。完工需提交结算，成功后芯片进入你的钱包并释放槽位。","Calibrated open chips skip randomness. Settle the finished run to mint your chip and release the slot."):
          t("未校准有失败风险。发单后需及时提交 Quicknet 证明并锚定区块，不能等到完工再处理。","Uncalibrated production can fail. Submit the Quicknet proof and anchor promptly after ordering, before completion.")}</p>
        <div className="ps-links"><a href="#litho">{t("材料市场与参数","Materials & specs")} ↗</a>
        <a href="#season?tab=orders">{t("查看代工订单","Foundry orders")} ↗</a></div>
      </section>
      <aside className="ps-sheet ps-invoice">
        <div className="ps-between"><h2><PackageOpen size={20}/>{name}</h2>
          <small>{quote?t("链上报价","On-chain quote"):t("规格预览","Reference only")}</small></div>
        <div className="ps-chip-art" data-size={size} aria-hidden="true"><span>G01 / {size} · {spec.maxGates} {t("门 / 路","gates / lane")}</span></div>
        <Line label={t("基础算力","Base weight")}>{quote?formatUnits(quote.weight,4):spec.baseHash} H/s</Line>
        <Line label={t("生产周期","Production time")}>{quote?String(quote.duration/3600n):spec.hours} h</Line>
        <Line label={t("标准单元 / 掩膜 / 校准包","Cells / masks / calibration")}>{String(cells)} / {String(masks)} / {Number(calibrated)}</Line>
        {inv && <Line label={t("当前库存","In stock")}>{String(inv.cells)} / {String(inv.masks)} / {String(inv.calibrations)}</Line>}
        <Line label={t("良率 / 房东分成","Yield / landlord share")}>{calibrated?"100%":quote?quote.yieldBps/100+"%":"65–85%"} · {fee==null?"—":fee/100+"%"}</Line>
        {quote && <Line label={t("当前空闲槽位","Available slots")}>{String(BigInt(quote.slots)-quote.usedSlots)} / {quote.slots}</Line>}
        <div className="ps-total">{quoteText} SIL {quote && quote.externalFee>0n && "+ "+formatEther(quote.externalFee)+" OKB"}</div>
        <small>{t("流片费不含材料采购与网络费用。","Excludes material purchases and gas.")}</small>
        {live && account && id && examined?.key===key && !quote && <p role="alert">{t("主板不可用或报价失效，请刷新核对。","Board unavailable or quote expired. Refresh to retry.")}</p>}
        {live && inv && !supplies && <p>{t("库存不足，请先补足材料。","Buy missing materials first.")}</p>}
        {quote && description ? <PayButton p={p} amount={quote.cost} spender="fab" label={t("确认排产","Start production")} disabled={!supplies}
          text={description} action={{kind:"requestSpecPinned",node,lanes,motherboard:BigInt(id),gates:quote.maxGates,calibrated,payBem:false,
            holder:quote.holder,rentBps:quote.rentBps,externalFee:quote.externalFee,credit:0n,blueprint:zeroHash,maxSil:quote.cost,
            expectedPolicy:quote.expectedPolicy,expectedLease:quote.expectedLease}}/>:
          <button className="button button-primary" disabled>{live?t("连接钱包并选择可用主板","Connect and choose a board"):t("创世后开放排产","Production opens at Genesis")}<ArrowRight size={16}/></button>}
      </aside>
    </div>
    {live && <LiveMaterialsPanel wallet={wallet}/>}
  </>;
}
function Line({label,children}:{label:string;children:ReactNode}) {
  return <div className="ps-between ps-line"><span>{label}</span><b>{children}</b></div>;
}
