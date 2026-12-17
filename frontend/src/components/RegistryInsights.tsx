import { ArrowUpRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { type Address, zeroAddress } from "viem";
import { liveDeployment } from "@/config/prelaunch";
import { useLocale } from "@/lib/locale";
import { readBoardHistory, readBoardReport, readWalletEvents } from "@/lib/registryIndex";
import type { LiveSnapshot, WalletTest1 } from "@/lib/prelaunchClient";
import { shortAddress } from "./ui";
import { TCT1_ADDRESS } from "@/config/chains";
import { TEST1_COLLECTION } from "@/lib/tapeNetlist";

// Keep only the same-block aggregate in overview state. Wallet details belong to the connected account.
export function useVerifiedBoardWeight(snapshot?: LiveSnapshot) {
  const [latest, setLatest] = useState<{ blockNumber: bigint; registeredCount: bigint; weight: number }>();
  const blockNumber = snapshot?.blockNumber;
  const registeredCount = snapshot?.registeredCount;
  useEffect(() => {
    if (!liveDeployment || blockNumber === undefined || registeredCount === undefined ||
        TCT1_ADDRESS.toLowerCase() !== TEST1_COLLECTION) return;
    const controller = new AbortController();
    void readBoardReport({ registry: liveDeployment.registry, blockNumber, registeredCount }, controller.signal)
      .then(report => {
        if (controller.signal.aborted) return;
        const weight = report.complete ? report.rulesPreview?.weight : undefined;
        setLatest(weight == null ? undefined : { blockNumber: report.blockNumber, registeredCount: report.registeredCount, weight });
      }, () => {
        if (!controller.signal.aborted) setLatest(undefined);
      });
    return () => controller.abort();
  }, [blockNumber, registeredCount]);
  return latest && latest.blockNumber === blockNumber && latest.registeredCount === registeredCount
    ? latest.weight : undefined;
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
