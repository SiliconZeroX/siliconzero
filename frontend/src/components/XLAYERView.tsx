"use client";

import { ArrowRight, ArrowUpRight, ChevronDown, CircuitBoard, Layers3, Search, ShieldCheck, Wallet } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Address } from "viem";
import { xLayer, xLayerClient as client, TCT1_ADDRESS } from "@/config/chains";
import { liveDeployment, liveDeploymentConfigured } from "@/config/prelaunch";
import { tapeCodeTest1Abi } from "@/lib/abis";
import { useLocale } from "@/lib/locale";
import { parseTest1TokenId } from "@/lib/prelaunchClient";
import { transactionMessage } from "@/lib/prelaunchWallet";
import type { NetlistProof } from "@/lib/tapeNetlist";
import { GdsMicroscopeCanvas } from "./GdsMicroscopeCanvas";
import type { ActivationSource } from "./LaunchBanner";
import { LiveRegistryPanel, WalletButtons, type useRegistrySnapshot } from "./LiveRegistryPanel";
import { MainnetOverview } from "./MainnetOverview";
import { TapeNetlistProof } from "./TapeNetlistProof";
import type { usePrelaunchWallet } from "./usePrelaunchWallet";
import { SectionTitle, shortAddress, Stat } from "./ui";

type OwnerProof = { owner: Address; blockNumber: bigint; tokenId: bigint; name: string; symbol: string };
const explorer = xLayer.blockExplorers.default.url;

function Test1OwnershipLookup() {
  const { t } = useLocale();
  const [input, setInput] = useState("421");
  const [result, setResult] = useState<OwnerProof>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const request = useRef(0);

  async function read() {
    const serial = ++request.current;
    setResult(undefined);
    setError("");
    setLoading(true);
    try {
      const tokenId = parseTest1TokenId(input);
      const [actualChain, blockNumber] = await Promise.all([client.getChainId(), client.getBlockNumber()]);
      if (actualChain !== xLayer.id) throw new Error("Unexpected RPC chain");
      const contract = { address: TCT1_ADDRESS, abi: tapeCodeTest1Abi, blockNumber } as const;
      const [owner, name, symbol] = await Promise.all([
        client.readContract({ ...contract, functionName: "ownerOf", args: [tokenId] }),
        client.readContract({ ...contract, functionName: "name" }),
        client.readContract({ ...contract, functionName: "symbol" }),
      ]);
      if (request.current === serial) setResult({ owner, blockNumber, tokenId, name, symbol });
    } catch (fault) {
      if (request.current === serial) setError(transactionMessage(fault, t("X Layer 未返回持有人。请检查 Test1 编号后重试。", "X Layer could not return an owner. Check the Test1 token ID and retry.")));
    } finally {
      if (request.current === serial) setLoading(false);
    }
  }

  return <section className="surface tool-panel">
    <SectionTitle icon={CircuitBoard} title={t("只读查询所有权", "Read ownership")} description={t("可查询暂未公开网表的 Test1。", "Look up Test1 tokens whose netlist may not be published.")} />
    <div className="live-address"><span>{t("ERC-721 合约", "ERC-721 contract")}</span><a href={`${explorer}/address/${TCT1_ADDRESS}`} target="_blank" rel="noreferrer">{TCT1_ADDRESS} <ArrowUpRight size={14} /></a></div>
    <form className="listing-form lookup-form" onSubmit={(event) => { event.preventDefault(); void read(); }}>
      <label className="field">{t("Test1 编号", "Test1 token ID")}<input type="text" inputMode="numeric" value={input} onChange={(event) => setInput(event.target.value)} required /></label>
      <button type="submit" className="button button-primary" disabled={loading}><Search size={16} />{loading ? t("正在读取…", "Reading X Layer…") : t("查询持有人", "Read owner")}</button>
    </form>
    {error && <p role="alert" className="inline-error">{error}</p>}
    {result && <div className="live-result" aria-live="polite">
      <div className="stat-grid two"><Stat label={t("系列", "Collection")} value={`${result.name} (${result.symbol})`} /><Stat label={t("已核验区块", "Verified at block")} value={String(result.blockNumber)} /></div>
      <div className="live-address"><span>{t(`#${result.tokenId} 持有人`, `Owner of #${result.tokenId}`)}</span><a href={`${explorer}/address/${result.owner}`} target="_blank" rel="noreferrer">{result.owner} <ArrowUpRight size={14} /></a></div>
    </div>}
  </section>;
}

function ReadOnlyWallet({ wallet }: { wallet: ReturnType<typeof usePrelaunchWallet> }) {
  const { t } = useLocale();
  const address = wallet.connection?.account;
  const [result, setResult] = useState<{ address: Address; balance?: bigint }>();
  useEffect(() => {
    if (!address) return;
    let canceled = false;
    void client.readContract({ address: TCT1_ADDRESS, abi: tapeCodeTest1Abi, functionName: "balanceOf", args: [address] }).then(
      (balance) => { if (!canceled) setResult({ address, balance }); },
      () => { if (!canceled) setResult({ address }); },
    );
    return () => { canceled = true; };
  }, [address]);
  const balance = result?.address === address ? result?.balance : undefined;
  const balanceLabel = balance !== undefined ? String(balance) : result?.address === address && address ? t("查询失败", "Unavailable") : "—";
  return <section className="surface tool-panel">
    <SectionTitle icon={Wallet} title={t("查看钱包持仓", "Check wallet holdings")} />
    <div className="stat-grid two"><Stat label={t("钱包地址", "Wallet address")} value={address ? shortAddress(address) : t("钱包未连接", "Wallet disconnected")} /><Stat label={t("Test1 持仓", "Test1 balance")} value={balanceLabel} /></div>
    <WalletButtons wallet={wallet} live={false} />
    <p className="read-only-callout"><ShieldCheck size={17} />{t("钱包公开地址仅用于只读查询。", "The public wallet address is used for read-only calls.")}</p>
  </section>;
}

function MainnetDetails({ children }: { children: ReactNode }) {
  const { t } = useLocale();
  return <details className="surface mainnet-details" data-mainnet-details>
    <summary>
      <span className="section-icon"><Layers3 size={16} aria-hidden="true" /></span>
      <span>{t("链上合约与创世／分红详情", "On-chain contracts, genesis and dividends")}</span>
      <ChevronDown className="mainnet-details-chevron" size={16} aria-hidden="true" />
    </summary>
    <div className="view-stack mainnet-details-content">{children}</div>
  </details>;
}

export function XLayerView({ registry, source, wallet, proof, onWalletProof, onVerifiedProof, rewards }: {
  registry: ReturnType<typeof useRegistrySnapshot>;
  source: ActivationSource;
  wallet: ReturnType<typeof usePrelaunchWallet>;
  proof?: NetlistProof;
  onWalletProof: (proof: NetlistProof | undefined) => void;
  onVerifiedProof: (proof: NetlistProof) => void;
  rewards?: ReactNode;
}) {
  const { t } = useLocale();
  const microscope = <div className="proof-anchor min-w-0" id="wallet-netlist-gds">
    <GdsMicroscopeCanvas proof={proof && { tokenId: proof.tokenId, nand: proof.netlist.nand, depth: proof.netlist.depth }} />
    {proof && <a className="button button-secondary mt-3" href="#litho">
      {t("用此网表测算流片用料", "Size fabrication materials for this design")} <ArrowRight size={15} aria-hidden="true" />
    </a>}
  </div>;

  const registryLink = liveDeployment && <div className="live-address">
      <span>{t("Test1 Registry 合约", "Test1 Registry contract")}</span>
      <a id="configured-registry-address" href={`${explorer}/address/${liveDeployment.registry}`} title={liveDeployment.registry} target="_blank" rel="noreferrer">
        {liveDeployment.registry} <ArrowUpRight size={14} aria-hidden="true" />
      </a>
    </div>;

  if (!liveDeploymentConfigured) return <>
    <MainnetOverview source={source} microscope={microscope} verification={<TapeNetlistProof compact onVerified={onVerifiedProof} />}>
      <div id="live-test1-activation" className="view-stack proof-anchor"><Test1OwnershipLookup /><ReadOnlyWallet wallet={wallet} /></div>
    </MainnetOverview>
    {rewards && <MainnetDetails>{rewards}</MainnetDetails>}
  </>;

  return <LiveRegistryPanel wallet={wallet} registry={registry} onVerifiedProof={onVerifiedProof} onWalletProof={onWalletProof}
    render={({ assets, verification, network, registryStats, verified }) => <>
      <MainnetOverview snapshot={registry.snapshot} source={source} connected={!!wallet.connection} verification={verification} microscope={microscope} registryStats={registryStats} verified={verified}>
        {assets}
      </MainnetOverview>
      <MainnetDetails>{registryLink}{network}{rewards}</MainnetDetails>
    </>} />;
}
