"use client";

import { useEffect, useState } from "react";
import { formatUnits, zeroAddress, type Address, type Hex } from "viem";
import { useLocale } from "@/lib/locale";
import type { LiveSnapshot } from "@/lib/prelaunchClient";
import { prepareProof, quicknet, readJob, readProtocol } from "@/lib/protocolMonitor";
import { shortAddress, Stat } from "./ui";

function AddressLink({ value }: { value?: Address }) {
  const { t } = useLocale();
  if (!value) return <span>{t("读取失败", "Unknown")}</span>;
  if (value === zeroAddress) return <span>{t("未绑定", "Not linked")}</span>;
  return <a className="text-cyan-200" href={`https://www.oklink.com/x-layer/evm/address/${value}`} target="_blank"
    rel="noopener noreferrer" title={value}>{shortAddress(value)} ↗</a>;
}

export function ProtocolMonitor({ snapshot }: { snapshot?: LiveSnapshot }) {
  const { t, locale } = useLocale();
  const [open, setOpen] = useState(false);
  const [reading, setReading] = useState<{block: bigint; data: Awaited<ReturnType<typeof readProtocol>> | null}>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!open || !snapshot) return;
    let active = true;
    readProtocol(snapshot).then(data => {
      if (active) setReading({block: snapshot.blockNumber, data});
    }).catch(() => { if (active) setReading({block: snapshot.blockNumber, data: null}); });
    return () => { active = false; };
  }, [open, snapshot, retry]);
  const record = snapshot && snapshot.blockNumber === reading?.block ? reading.data : undefined;
  const status = snapshot ? ({
    unconfigured: t("尚未核验创世时钟", "Genesis clock not verified"),
    unscheduled: t("时间待定", "Unscheduled"), scheduled: t("已锁定时间", "Scheduled"),
    live: t("已启动", "Live"),
  })[snapshot.genesisState] : "—";
  return <details data-protocol-monitor className="surface min-w-0 p-4" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary className="cursor-pointer font-semibold">{t("协议运行看板", "Protocol status")} <span className="quiet text-sm"> · Quicknet / POL / {t("实际分账", "Settlements")}</span></summary>
    {open && <div className="mt-4 grid min-w-0 gap-4 text-sm">
      {!snapshot ? <p>{t("等待主网快照。", "Waiting for mainnet data.")}</p> : <>
        <p className="quiet">X Layer · 196 · {t("区块", "Block")} {snapshot.blockNumber.toLocaleString(locale === "zh" ? "zh-CN" : "en-US")}</p>
        <div className="stat-grid three">
          <Stat label={t("创世时钟", "Genesis")} value={status} />
          <Stat label={t("挖矿池", "Mining pool")} value={<AddressLink value={snapshot.miningPool} />} />
          <Stat label={t("外部金库", "External vault")} value={<AddressLink value={snapshot.externalDividendPool} />} />
        </div>
        {record === undefined ? <p role="status">{t("核对同一区块的运行状态…", "Checking this block…")}</p> :
          !record ? <button className="button button-secondary" onClick={()=>{setReading(undefined);setRetry(n=>n+1);}}>{t("部分状态未核验 · 重试", "Unverified data · Retry")}</button> : <>
            <div className="stat-grid three">
              <Stat label="Quicknet" value={<AddressLink value={quicknet} />} />
              <Stat label={t("流片绑定", "Bound fab")} value={<AddressLink value={record.entropy.fab} />} />
              <Stat label={t("审计绑定", "Bound arena")} value={<AddressLink value={record.entropy.arena} />} />
            </div>
            {record.vault ? <>
              <p>{t("金库可配对余额", "SIL in vault for pairing")} · {formatUnits(record.vault.balance, 18)} SIL</p>
              <div className="grid gap-3 md:grid-cols-2">{record.vault.pools.map(pool=>{
                const native = pool.asset === zeroAddress;
                const amount = (v: bigint) => formatUnits(v, native ? 18 : 8) + (native ? " OKB" : " BEM");
                return <div className="inner-card min-w-0 space-y-2 break-words" key={pool.asset}>
                  <strong>SIL / {native ? "OKB" : "BEM"} · {pool.funded ? t("双边有储备", "Both reserves funded") : t("流动性未就绪", "Liquidity not ready")}</strong>
                  {pool.pair !== zeroAddress && <p>LP · <AddressLink value={pool.pair} /> · {t("销毁地址持有量（原始单位）", "Sink balance (raw)")} {String(pool.sinkBalance)}</p>}
                  <p>{t("入门包待注入", "Starter POL pending")} · {amount(pool.reserve)}</p>
                  <p>{t("普通收入待分配", "Revenue pending")} · {amount(pool.pending)}</p>
                  <p>{t("分红负债", "Dividend liability")} · {amount(pool.liability)}</p>
                  <p>{t("最近回购", "Last buyback")} · {pool.last ? new Date(Number(pool.last)*1000).toISOString() : t("暂无记录", "No record")}</p>
                  <p>{t("近 100 块创世加池回执", "Genesis LP receipts in last 100 blocks")} · {pool.recent?.length ?? "—"}</p>
                  {pool.recent?.map(log=><a className="block break-all text-cyan-200" key={log.transactionHash + log.logIndex}
                    target="_blank" rel="noopener noreferrer" href={"https://www.oklink.com/x-layer/tx/" + log.transactionHash}>{log.transactionHash}</a>)}
                </div>;
              })}</div>
            </> : <p className="quiet">{snapshot.externalDividendPool === zeroAddress
              ? t("外部金库尚未绑定，暂无可核验的双池与分账数据。", "The vault is unlinked. Pool and settlement data are not yet available.")
              : t("外部金库读取失败。", "Could not read the external vault.")}</p>}
          </>}
      </>}
    </div>}
  </details>;
}

export function QuicknetJob({ id, expected }: { id: bigint | Hex; expected: Address }) {
  const { t } = useLocale();
  const [job, setJob] = useState<Awaited<ReturnType<typeof readJob>> | null>();
  const [proof, setProof] = useState<{key:string; data?: Hex}>();
  const [busy, setBusy] = useState(false);
  useEffect(()=>{
    let active = true;
    let timer: number;
    async function poll() {
      try { const value = await readJob(id,expected); if (active) setJob(value); }
      catch { if (active) setJob(null); }
      finally { if (active) timer = window.setTimeout(poll, 8000); }
    }
    void poll();
    return () => { active = false; window.clearTimeout(timer); };
  },[id,expected]);
  if (!job) return <p className="quiet text-sm">Quicknet · {job === null ? t("未核验到轮次", "Round unverified") : t("读取中…", "Reading…")}</p>;
  const label = {
    waiting: t("等待信标签名", "Awaiting beacon proof"), future: t("等待目标区块", "Awaiting target block"),
    pin: t("待保存区块哈希", "Awaiting anchor"), ready: t("双重校验就绪，请刷新订单", "Both inputs ready. Refresh order."),
    expired: t("未在截止前就绪，请核对退款", "Timed out. Check refund."),
    missed: t("已错过锚定窗口，到期后核对退款", "Missed anchor. Check refund at expiry."),
  }[job.state];
  const key = String(id) + "/" + job.round + "/" + job.state;
  const mayRelay = job.canProve || (job.state === "pin" && job.blockNumber > job.target && job.remaining > 1n);
  return <div className="grid gap-2 text-sm" data-quicknet-job>
    <p>Quicknet #{String(job.round)} · {label}</p>
    {job.target !== 0n && <span>{t("锚定高度", "Anchor block")} {String(job.target)} · {t("链高", "Head")} {String(job.blockNumber)}</span>}
    {job.state === "pin" && <span className={job.remaining <= 32n ? "amber-text" : "quiet"}>{t("剩余可入块窗口", "Blocks left to land")} {String(job.remaining)}</span>}
    {mayRelay && <details><summary className="cursor-pointer">{t("无许可补交 · 生成未签名数据", "Permissionless relay · unsigned data")}</summary>
      <p className="quiet my-2">{t("仅生成经只读预演的调用数据，提交前须重新核对窗口。", "Simulation only. Recheck the window before any submission.")}</p>
      <button className="button button-secondary" disabled={busy} type="button" onClick={async()=>{
        setBusy(true);
        try { setProof({key,data: await prepareProof(id,expected,job.round)}); }
        catch { setProof({key}); } finally { setBusy(false); }
      }}>{job.canProve ? "proveRound" : "pinRoundAnchor"}</button>
      {proof?.key === key && (proof.data ? <div className="my-2 break-all font-mono text-xs">196 · {quicknet} · 0 OKB<br/>{proof.data}</div> :
        <span role="alert">{t("预演未通过，等待刷新。", "Simulation failed. Wait for refresh.")}</span>)}
    </details>}
  </div>;
}
