import { ArrowUpRight, ChevronDown, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { type Address, zeroAddress } from "viem";
import { liveDeployment } from "@/config/prelaunch";
import { useLocale } from "@/lib/locale";
import { readBoardHistory, readBoardReport, readWalletEvents, type BoardReport } from "@/lib/registryIndex";
import type { LiveSnapshot, WalletTest1 } from "@/lib/prelaunchClient";
import type { RegistryAction } from "@/lib/prelaunchWallet";
import { shortAddress } from "./ui";
import { rarityNames } from "@/lib/test1Rules";
import { TCT1_ADDRESS } from "@/config/chains";
import { TEST1_COLLECTION } from "@/lib/tapeNetlist";

export function useBoardReport(snapshot?: LiveSnapshot) {
  const [latest, setLatest] = useState<BoardReport>();
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const blockNumber = snapshot?.blockNumber;
  const registeredCount = snapshot?.registeredCount;
  useEffect(() => {
    if (!liveDeployment || blockNumber === undefined || registeredCount === undefined) return;
    const controller = new AbortController();
    setFailed(false);
    void readBoardReport({ registry: liveDeployment.registry, blockNumber, registeredCount }, controller.signal)
      .then(value => {
        if (controller.signal.aborted) return;
        setLatest(value);
        setFailed(!value.complete);
      }, () => {
        if (controller.signal.aborted) return;
        setFailed(true);
        setLatest(undefined);
      });
    return () => controller.abort();
  }, [blockNumber, registeredCount, revision]);
  const report = latest?.complete && latest.registeredCount === registeredCount && snapshot ? latest : undefined;
  const verified = report && report.blockNumber === blockNumber ? {
    active: report.active, stale: report.stale.length,
    weight: TCT1_ADDRESS.toLowerCase() === TEST1_COLLECTION ? report.rulesPreview?.weight : undefined,
  } : undefined;
  return { report, verified, failed, retry: () => setRevision(n => n + 1) };
}

export function RegistryInsights({ report, failed, retry, connected, disabled, onSync, progress }: {
  report?: BoardReport; failed: boolean; retry: () => void; connected: boolean; disabled: boolean;
  onSync: (action: RegistryAction) => void; progress: ReactNode;
}) {
  const { t, locale } = useLocale();
  const [shown, setShown] = useState(8);
  const preview = TCT1_ADDRESS.toLowerCase() === TEST1_COLLECTION ? report?.rulesPreview : null;
  const metrics = [
    [t("有效母板", "Active boards"), report?.active],
    [t("转手待同步", "Pending sync"), report?.stale.length],
    [t("独立持有钱包", "Distinct wallets"), report?.wallets],
    [t("MPW 挂牌", "MPW listings"), report?.listings.length],
    [t("生产槽位", "Production slots"), preview?.slots],
  ] as const;
  return <section className="border-y border-slate-700/60 py-4" aria-label={t("主网登记核对", "Mainnet registration check")} data-board-stats>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-semibold text-slate-100">{t("有效登记与 MPW 供给", "Active registrations and MPW capacity")}</h2>
      {report && <span className="text-xs text-slate-400">{t("同区块复核", "Verified at block")} · {report.blockNumber.toLocaleString(locale === "zh" ? "zh-CN" : "en-US")}</span>}
      {failed && <button type="button" className="button button-secondary" onClick={retry}><RefreshCw size={14}/>{t("重新核对", "Retry")}</button>}
    </div>
    <dl className="mt-4 grid min-w-0 grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
      {metrics.map(([label, value], i) => <div key={i}>
        <dt className="text-sm text-slate-400">{label}</dt>
        <dd className={`mt-1 font-mono text-2xl font-semibold ${i === 0 ? "text-emerald-300" : i === 1 && value ? "text-amber-200" : "text-slate-100"}`}>{value ?? "—"}</dd>
      </div>)}
    </dl>
    {!report && <p className="quiet mt-3 text-sm" role="status">{failed
      ? t("本次核对不完整，暂不显示统计。登记与单卡查询仍可使用。", "Incomplete verification. Totals withheld. Registration and single-token lookup remain available.")
      : t("正在核对登记记录、当前持有人及 MPW 条款…", "Checking registrations, current owners and MPW terms…")}</p>}
    {preview && <details className="board-network">
      <summary>
        {t("官方稀有度分布", "Official rarity distribution")}
      </summary>
      <div>{rarityNames.map(([zh, en], i) => <span key={en}>{t(zh, en)} · {i + 1} {t("槽", "slots")} <b>× {preview.byRarity[i]}</b></span>)}</div>
      <p>{t("按原登记自动计算，转手待同步的卡不计入。生产槽位不代表当前 MPW 可租数量。", "Uses existing registrations and excludes stale transfers. Production slots are distinct from live MPW availability.")}</p>
    </details>}
    {report && <details className="mt-3 min-w-0 text-sm">
      <summary className="cursor-pointer text-cyan-200">{t("登记核对与转手记录", "Registration checks and transfers")}</summary>
      <p className="quiet my-3">{t("进度条显示 Registry 登记总数。创世前复核要求至少 1,000 张有效登记，并完成全部转手同步。", "The progress bar shows all Registry entries. The pre-launch check requires 1,000 active boards and no unsynced transfers.")}</p>
      {report.stale.length > 0 && !connected && <a href="#live-test1-activation" className="text-cyan-200">{t("连接钱包后可逐笔同步，需支付网络费。", "Connect a wallet to sync individual records. Network fees apply.")}</a>}
      {report.stale.slice(0, shown).map(row => <div key={String(row.tokenId)} className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 py-3">
        <span>Test1 #{String(row.tokenId)} · {t("登记钱包", "Registered")} <span title={row.registered}>{shortAddress(row.registered)}</span> → {t("持有人", "Owner")} <span title={row.owner}>{shortAddress(row.owner)}</span></span>
        <button type="button" className="button button-secondary" disabled={disabled}
          onClick={() => onSync({ type: "sync", tokenId: row.tokenId, owner: row.owner, version: row.version })}>
          {t(`同步 #${row.tokenId}`, `Sync #${row.tokenId}`)}
        </button>
      </div>)}
      {report.stale.length > shown && <button type="button" className="button button-secondary" onClick={() => setShown(n => n + 8)}><ChevronDown size={14} />{t("更多登记", "Show more")}</button>}
    </details>}
    {progress}
  </section>;
}

export function WalletActivity({ account, inventory }: { account: Address; inventory: WalletTest1 }) {
  const { t } = useLocale();
  const [page, setPage] = useState<Awaited<ReturnType<typeof readWalletEvents>>>();
  const [end, setEnd] = useState("");
  const [phase, setPhase] = useState<"ready" | "loading" | "failed">("ready");
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const labels = {
    incoming: t("转入", "Received"), outgoing: t("转出", "Sent"), self: t("转给自己", "Self-transfer"),
    registered: t("登记", "Registered"), removed: t("登记移除", "Removed"),
    opened: t("开放外租", "Listed for rent"), closed: t("关闭外租", "Rental closed"),
  };
  async function load(block: bigint) {
    if (!liveDeployment || phase === "loading" || block > inventory.blockNumber) return;
    const current = new AbortController();
    controller.current = current;
    setPhase("loading");
    try {
      const value = await readWalletEvents(liveDeployment.registry, account, inventory.tokens.map(item => item.tokenId), block, current.signal);
      if (!current.signal.aborted) { setPage(value); setPhase("ready"); }
    } catch {
      if (!current.signal.aborted) { setPage(undefined); setPhase("failed"); }
    }
  }
  const block = end === "" ? inventory.blockNumber : /^\d{1,20}$/.test(end) ? BigInt(end) : undefined;
  return <details className="mt-3 text-sm text-slate-300">
    <summary className="cursor-pointer text-cyan-200">{t("登记与资产变动", "Registration and transfer history")}</summary>
    <p className="quiet my-2">{t("每次读取 100 个区块，包含钱包收发、登记及当前持仓编号的链上事件。留空查询最近记录。", "Each page covers 100 blocks of wallet transfers, registrations and events for currently held IDs. Leave blank for the latest page.")}</p>
    <form className="flex min-w-0 flex-wrap items-end gap-2" onSubmit={e => { e.preventDefault(); if (block !== undefined) void load(block); }}>
      <label className="field min-w-0 flex-1">{t("截至区块", "End block")}
        <input inputMode="numeric" placeholder={String(inventory.blockNumber)} maxLength={20} value={end} onChange={e => setEnd(e.target.value)} />
      </label>
      <button type="submit" className="button button-secondary" disabled={phase === "loading" || block === undefined || block > inventory.blockNumber}>
        {phase === "loading" ? t("查询中…", "Loading…") : t("查记录", "Read events")}
      </button>
    </form>
    {phase === "failed" && <p role="alert">{t("读取链上记录失败，请重试。", "Unable to read on-chain events. Please retry.")}</p>}
    {page && phase === "ready" && <div className="mt-3 grid min-w-0 gap-2">
      <p>{String(page.fromBlock)} – {String(page.toBlock)} · {page.events.length} {t("条记录", "events")}</p>
      <div className="max-h-52 overflow-auto">{page.events.map(row => <a key={`${row.hash}:${row.index}`} href={`https://www.oklink.com/x-layer/evm/tx/${row.hash}`} target="_blank" rel="noopener noreferrer" className="block py-1 hover:text-white">
        {labels[row.kind]} #{String(row.tokenId)} · {String(row.block)} <ArrowUpRight className="inline-block" size={13} />
      </a>)}</div>
      {page.fromBlock > 0n && <button type="button" className="button button-secondary" onClick={() => { setEnd(String(page.fromBlock - 1n)); void load(page.fromBlock - 1n); }}>
        {t("更早 100 个区块", "Previous 100 blocks")}
      </button>}
    </div>}
  </details>;
}

export function BoardHistory({ tokenId, block }: { tokenId: bigint; block: bigint }) {
  const { t } = useLocale();
  const [events, setEvents] = useState<Awaited<ReturnType<typeof readBoardHistory>>>();
  const [phase, setPhase] = useState<"ready" | "loading" | "failed">("ready");
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  async function read() {
    if (!liveDeployment || phase === "loading") return;
    const current = new AbortController();
    controller.current = current;
    setPhase("loading");
    try {
      const rows = await readBoardHistory(liveDeployment.registry, tokenId, block, current.signal);
      if (!current.signal.aborted) { setEvents(rows); setPhase("ready"); }
    } catch {
      if (!current.signal.aborted) setPhase("failed");
    }
  }
  return <div className="mt-2 text-sm text-slate-300">
    {!events && <button type="button" className="cursor-pointer text-cyan-200 disabled:text-slate-400" disabled={phase === "loading"} onClick={() => void read()}>
      {phase === "loading" ? t("正在定位链上事件…", "Locating events…") : t("查看最近三次登记变更", "Last three registration changes")}
    </button>}
    {phase === "failed" && <p role="status">{t("暂时无法读取历史区块，请稍后重试。", "Historical blocks unavailable. Please retry later.")}</p>}
    {events?.length === 0 && <p>{t("未发现登记记录", "No registrations found")}</p>}
    {events?.map(event => <a className="mt-1 block break-words hover:text-white" key={event.version} href={`https://www.oklink.com/x-layer/evm/tx/${event.hash}`} target="_blank" rel="noopener noreferrer">
      {event.holder === zeroAddress ? t("登记移除", "Removed") : t(`登记 ${shortAddress(event.holder)}`, `Registered ${shortAddress(event.holder)}`)}
      {" · "}{String(event.blockNumber)} <ArrowUpRight className="inline-block" size={13} />
    </a>)}
  </div>;
}
