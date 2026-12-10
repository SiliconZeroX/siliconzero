"use client";

import { Layers3, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { type Hash, formatEther, formatUnits, zeroAddress } from "viem";
import { xLayer } from "@/config/chains";
import { liveMaterialsConfigured, type MaterialQuote, readMaterialQuote, sendMaterialAction } from "@/lib/liveMaterials";
import { useLocale } from "@/lib/locale";
import { hasErrorCode, waitForRegistryReceipt } from "@/lib/prelaunchWallet";
import { SectionTitle, Stat } from "./ui";
import type { usePrelaunchWallet } from "./usePrelaunchWallet";

const materials = [
  ["标准单元", "Standard cell"], ["光掩膜", "Photomask"], ["EDA 校准包", "EDA calibration"],
  ["IRIS 拆解包", "IRIS pack"], ["高压探针", "High-voltage probe"], ["金属护盾", "Metal Shield"],
] as const;
const explorer = xLayer.blockExplorers.default.url;

export function LiveMaterialsPanel({ wallet }: { wallet?: ReturnType<typeof usePrelaunchWallet> }) {
  const { t } = useLocale();
  const [id, setId] = useState(1n);
  const [refresh, setRefresh] = useState(0);
  const [state, setState] = useState<{ quote?: MaterialQuote; failed?: boolean }>({});
  const [tx, setTx] = useState<{ phase: "signing" | "pending" | "success" | "failed" | "unconfirmed"; hash?: Hash; declined?: boolean }>();
  const locking = useRef(false);
  const account = wallet?.connection?.account;
  const busy = tx?.phase === "signing" || tx?.phase === "pending";
  const quote = state.quote?.id === id && state.quote.account === (account ?? zeroAddress) ? state.quote : undefined;

  useEffect(() => {
    if (!liveMaterialsConfigured) return;
    let active = true;
    void readMaterialQuote(id, account).then(
      (result) => { if (active) setState({ quote: result }); },
      () => { if (active) setState({ failed: true }); },
    );
    return () => { active = false; };
  }, [account, id, refresh]);

  function reload() {
    setState({});
    setRefresh((previous) => previous + 1);
  }

  async function track(hash: Hash) {
    setTx({ phase: "pending", hash });
    try {
      const { receipt, replaced } = await waitForRegistryReceipt(hash);
      setTx({ phase: receipt.status === "success" && !replaced ? "success" : "failed", hash: receipt.transactionHash });
      reload();
    } catch {
      setTx({ phase: "unconfirmed", hash });
    }
  }

  async function act(action: Parameters<typeof sendMaterialAction>[0]) {
    const connection = wallet?.current.current;
    if (!wallet || !connection || !quote || locking.current || tx?.phase === "unconfirmed") return;
    locking.current = true;
    setTx({ phase: "signing" });
    try {
      await track(await sendMaterialAction(action, quote, connection, () => wallet.current.current));
    } catch (error) {
      setTx({ phase: "failed", declined: hasErrorCode(error, 4001) });
      reload();
    } finally {
      locking.current = false;
    }
  }

  const canPay = Boolean(quote && quote.genesisState === "live" && account && quote.balance !== null && quote.balance >= quote.price);
  const canBuy = Boolean(canPay && quote && quote.allowance !== null && quote.allowance >= quote.price);
  const bem = quote?.bem;
  const bemAuthorized = bem?.allowance != null && bem.allowance >= bem.price;
  const bemAvailable = bem?.balance != null && bem.balance >= bem.price;
  const blocked = busy || tx?.phase === "unconfirmed";
  const status = tx?.phase === "signing" ? t("等待钱包确认", "Waiting for wallet")
    : tx?.phase === "pending" ? t("等待 X Layer 打包", "Pending on X Layer")
    : tx?.phase === "success" ? t("交易已确认", "Transaction confirmed")
    : tx?.phase === "unconfirmed" ? t("暂未确认，请查阅链上回执", "Receipt pending. Check the explorer.")
    : tx?.phase === "failed" ? tx.declined ? t("已取消钱包请求", "Wallet request declined")
      : t("交易未完成，请刷新报价和余额", "Transaction did not complete. Refresh your quote and balance.") : "";

  return <section className="surface tool-panel min-w-0" id="live-materials">
    <SectionTitle icon={Layers3} title={t("主网材料市场", "Mainnet materials market")} />
    {!liveMaterialsConfigured ? <p className="quiet text-sm">{t("材料合约待部署。连接后可查看真实库存与价格。", "The materials contract is awaiting deployment. Wallet inventory and pricing will appear once it is linked.")}</p> : <>
      <div className="flex flex-wrap items-end gap-2">
        <label className="field min-w-0 flex-1">{t("材料", "Material")}
          <select value={String(id)} disabled={blocked} onChange={(event) => { setState({}); setId(BigInt(event.target.value)); }}>
            {materials.map(([zh, en], ix) => <option key={en} value={ix + 1}>{t(zh, en)}</option>)}
          </select>
        </label>
        <button className="button button-secondary" type="button" disabled={blocked} onClick={reload}><RefreshCw size={15} />{t("刷新报价", "Refresh quote")}</button>
      </div>
      {quote ? <>
        <div className="stat-grid two mt-3">
          <Stat label={t("链上单价", "On-chain unit price")} value={`${formatEther(quote.price)} SIL`} />
          <Stat label={t("钱包库存", "Wallet inventory")} value={quote.stock?.toString() ?? "—"} />
        </div>
        <p className="quiet mt-2 text-xs">{t("报价区块", "Quote block")} {quote.blockNumber.toString()}</p>
        {quote.genesisState !== "live" ? <p className="read-only-callout">{t("购买材料和铸造创世礼包会在创世启动后开放。", "Material purchases and the Genesis Starter Pack open at launch.")}</p> : <>
          {account && <div className="inline-actions mt-3">
            <button className="button button-primary" type="button" disabled={!canPay || blocked} onClick={() => void act(canBuy ? "buy" : "approve")}>{canBuy ? t("购买 1 份", "Buy 1") : t("授权本次 SIL 金额", "Approve this SIL amount")}</button>
            {quote.starterOpen && quote.starterPrice > 0n && <button className="button button-secondary" type="button" disabled={blocked} onClick={() => void act("starter")}>{t("铸造创世礼包", "Mint Genesis Starter Pack")} · {formatEther(quote.starterPrice)} OKB</button>}
            {quote.starterOpen && bem && <button className="button button-secondary" type="button" disabled={blocked || !bemAvailable} onClick={() => void act(bemAuthorized ? "starterBem" : "approveBem")}>
              {bemAuthorized ? t("铸造创世礼包", "Mint Genesis Starter Pack") : t("授权礼包金额", "Approve Starter Pack amount")} · {formatUnits(bem.price, 8)} BEM
            </button>}
          </div>}
          {account && !canPay && <p className="quiet mt-2 text-xs">{t("钱包 SIL 余额不足。", "The wallet has insufficient SIL.")}</p>}
          {quote.starterOpen && <p className="quiet mt-2 text-xs">{t("礼包包含 4 个标准单元与 1 张光掩膜，创世启动后 7 天内可铸造。", "The pack contains 4 cells and 1 photomask. It is available during the first 7 days.")}</p>}
        </>}
      </> : <p className={state.failed ? "inline-error" : "quiet mt-3 text-sm"}>{state.failed ? t("无法核验材料合约或报价。", "The materials contract or price could not be verified.") : t("正在读取链上报价…", "Reading the on-chain quote…")}</p>}
    </>}
    {status && <div className="read-only-callout mt-3" role="status">{status}{tx?.hash && <a className="text-cyan-200 underline" href={`${explorer}/tx/${tx.hash}`} target="_blank" rel="noreferrer">OKLink ↗</a>}
      {tx?.phase === "unconfirmed" && tx.hash && <button type="button" className="button button-secondary" onClick={() => void track(tx.hash!)}>{t("重查回执", "Check receipt again")}</button>}</div>}
  </section>;
}
