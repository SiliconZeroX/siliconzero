"use client";

import { ArrowRight, ArrowUpRight, Binary, CircuitBoard, Cpu, Crosshair, FileCheck2, FlaskConical, ScanLine, Search, ShieldCheck } from "lucide-react";
import { type FormEvent, useRef, useState } from "react";
import { zeroAddress } from "viem";
import { xLayer } from "@/config/chains";
import { liveDeployment } from "@/config/prelaunch";
import { useLocale } from "@/lib/locale";
import { parseTest1TokenId, readLiveToken, type LiveToken } from "@/lib/prelaunchClient";
import { NODES, photoMaskCost, standardCellsForGates } from "@/lib/protocolMath";
import type { NetlistProof } from "@/lib/tapeNetlist";
import { WalletButtons } from "./LiveRegistryPanel";
import { LiveFabricationPanel } from "./LiveFabricationPanel";
import { LiveIrisPanel } from "./LiveIrisPanel";
import { LiveLithoPreview } from "./LiveLithoPreview";
import { LiveMaterialsPanel } from "./LiveMaterialsPanel";
import { LiveParetoPanel, TapeSwarmEligibilityBadge } from "./LiveParetoPanel";
import { TapeNetlistProof } from "./TapeNetlistProof";
import { SectionTitle, shortAddress, Stat } from "./ui";
import type { usePrelaunchWallet } from "./usePrelaunchWallet";

export type MainnetModuleId = "litho" | "iris" | "pqc" | "ip";

type MainnetModuleProps = {
  module: MainnetModuleId;
  registryOnline?: boolean;
  blockNumber?: bigint;
  selectedBoardId?: string;
  genesisLive?: boolean;
  verifiedDesign?: NetlistProof;
  arena?: string;
  miningPool?: string;
  wallet?: ReturnType<typeof usePrelaunchWallet>;
};

const modules = {
  litho: {
    icon: Cpu,
    name: ["光刻工坊", "Litho Fab"],
    description: ["用已核验的 Test1 网表估算用料，或查看主网 MPW 挂牌的租赁条款。", "Use a verified Test1 netlist to size a fabrication design, or inspect rental terms from a mainnet MPW listing."],
    demoRoute: "litho",
  },
  iris: {
    icon: Crosshair,
    name: ["IRIS 审计", "IRIS Audit"],
    description: ["核对 Test1 的当前持有人和有效登记状态。IRIS 审计结算有独立的合约。", "Check the current owner and active registration of a Test1. Audit settlement uses a separate IRIS contract."],
    demoRoute: "iris",
  },
  pqc: {
    icon: Binary,
    name: ["PQC 量子优化", "PQC Swarm"],
    description: ["从 X Layer 和 TapeRelay 核验真实设计，读取门数与逻辑深度。", "Verify real designs through X Layer and TapeRelay and inspect their gate count and logic depth."],
    demoRoute: "pqc",
  },
  ip: {
    icon: FileCheck2,
    name: ["IP 蓝图市场", "IP Marketplace"],
    description: ["核验蓝图所引用的 Test1 网表指纹和持有人。", "Check the Test1 netlist fingerprint and owner referenced by a design."],
    demoRoute: "mpw",
  },
} as const;

const explorer = xLayer.blockExplorers.default.url;
const contentColumns = "grid gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] lg:items-start";

function RegistryStatus({ registryOnline, blockNumber }: Pick<MainnetModuleProps, "registryOnline" | "blockNumber">) {
  const { t, locale } = useLocale();
  return <div className="rounded-xl border border-cyan-300/15 bg-[#0a1724]/95 px-4 py-3 text-sm">
    <span className="block text-xs text-slate-400">{t("数据来源", "Data source")}</span>
    <strong className="mt-1 flex flex-wrap items-center gap-2 font-semibold text-slate-100"><i aria-hidden="true" className={`status-dot ${registryOnline ? "green" : "amber"}`} />
      {liveDeployment
        ? t(registryOnline ? "主网 Test1 登记已核验" : "主网 Test1 登记待核验", registryOnline ? "Mainnet Test1 Registry verified" : "Mainnet Test1 Registry awaiting verification")
        : t("主网 Test1 登记待配置", "Mainnet Test1 Registry not configured")}
    </strong>
    {registryOnline && blockNumber !== undefined && <span className="mt-1 block text-xs text-slate-400">{t("区块", "Block")} {blockNumber.toLocaleString(locale === "zh" ? "zh-CN" : "en-US")}</span>}
  </div>;
}

function RegistrationCheck({ blockNumber, registryOnline }: Pick<MainnetModuleProps, "blockNumber" | "registryOnline">) {
  const { t } = useLocale();
  const [id, setId] = useState("421");
  const [result, setResult] = useState<{ token: LiveToken; block: bigint }>();
  const [state, setState] = useState<"idle" | "reading" | "invalid" | "unavailable">("idle");
  const request = useRef(0);

  async function check(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!registryOnline || blockNumber === undefined) return;
    const serial = ++request.current;
    const block = blockNumber;
    setResult(undefined);
    let tokenId: bigint;
    try {
      tokenId = parseTest1TokenId(id.trim().replace(/^#/, ""));
    } catch {
      setState("invalid");
      return;
    }
    setState("reading");
    try {
      const token = await readLiveToken(tokenId, block);
      if (serial !== request.current) return;
      setResult({ token, block });
      setState("idle");
    } catch {
      if (serial === request.current) setState("unavailable");
    }
  }

  return <section className="surface tool-panel min-w-0">
    <SectionTitle icon={CircuitBoard} title={t("核对 Test1 登记", "Check Test1 registration")} description={t("在已核验的 X Layer 区块读取当前持有人和 Registry 状态。", "Read the owner and Registry status at a verified X Layer block.")} />
    <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => void check(event)}>
      <label className="field min-w-0 flex-1" htmlFor="mainnet-iris-test1-id">{t("Test1 编号", "Test1 token ID")}
        <input id="mainnet-iris-test1-id" inputMode="numeric" maxLength={79} required value={id} onChange={(event) => {
          ++request.current;
          setId(event.target.value);
          setResult(undefined);
          setState("idle");
        }} />
      </label>
      <button className="button button-primary" type="submit" disabled={!registryOnline || blockNumber === undefined || state === "reading"}><Search size={16} aria-hidden="true" />
        {state === "reading" ? t("正在读取…", "Reading…") : t("核对登记", "Check registration")}
      </button>
    </form>
    {state === "invalid" && <p className="inline-error mt-3" role="alert">{t("请输入有效的 Test1 编号。", "Enter a valid Test1 token ID.")}</p>}
    {state === "unavailable" && <p className="inline-error mt-3" role="alert">{t("暂时无法读取此 Test1。请检查编号后重试。", "Could not read this Test1. Check the ID and try again.")}</p>}
    {result && <div className="inner-card mt-3" aria-live="polite">
      <div className="stat-grid two">
        <Stat label={`Test1 #${result.token.tokenId}`} value={result.token.active ? t("登记有效", "Active registration") : t("未有效登记", "No active registration")} />
        <Stat label={t("当前持有人", "Current owner")} value={<a className="text-cyan-200" href={`${explorer}/address/${result.token.owner}`} target="_blank" rel="noreferrer" title={result.token.owner}>{shortAddress(result.token.owner)}</a>} />
      </div>
      <p className="quiet mt-2 text-xs">{t("核验区块", "Verified block")} {String(result.block)}</p>
    </div>}
  </section>;
}

function LithoMaterials({ verifiedDesign, wallet, selectedBoardId }: Pick<MainnetModuleProps, "verifiedDesign" | "wallet" | "selectedBoardId">) {
  const { t } = useLocale();
  const [proof, setProof] = useState(verifiedDesign);
  const [node, setNode] = useState(3);
  const gates = proof?.netlist.gates.length;

  return <div className={contentColumns}>
    <div className="grid min-w-0 gap-4">
    <TapeNetlistProof compact initialTokenId={verifiedDesign?.tokenId} onTokenChange={() => setProof(undefined)} onTokenSubmit={() => setProof(undefined)} onVerified={setProof} />
    <LiveFabricationPanel wallet={wallet} proof={proof} selectedBoardId={selectedBoardId} />
    </div>
    <div className="grid min-w-0 gap-4">
    <section className="surface tool-panel min-w-0">
      <SectionTitle icon={ScanLine} title={t("用料测算", "Material sizing")} description={t("门数来自已核验网表，光掩模数量按协议设计规则计算。", "Gate count comes from the verified netlist. Photomask quantities follow the protocol design.")} />
      <label className="field" htmlFor="mainnet-litho-node">{t("制程", "Process node")}
        <select id="mainnet-litho-node" value={node} onChange={(event) => setNode(Number(event.target.value))}>
          {NODES.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select>
      </label>
      <div className="stat-grid two mt-3" aria-live="polite">
        <Stat label={t("标准单元", "Standard cells")} value={gates === undefined ? "—" : standardCellsForGates(gates)} />
        <Stat label={t("光掩模", "Photomasks")} value={photoMaskCost(node)} />
      </div>
      {proof && <p className="quiet mt-3 text-sm">{t(`网表来源 Test1 #${proof.tokenId} · ${gates} 门`, `Netlist source Test1 #${proof.tokenId} · ${gates} gates`)}</p>}
      <a className="button button-secondary mt-4" href="#mpw"><CircuitBoard size={16} aria-hidden="true" />{t("查看主网 MPW 挂牌", "Browse mainnet MPW listings")}<ArrowRight size={15} aria-hidden="true" /></a>
    </section>
    <LiveMaterialsPanel wallet={wallet} />
    </div>
  </div>;
}

function ProofModules({ module, wallet }: { module: "pqc" | "ip"; wallet?: MainnetModuleProps["wallet"] }) {
  const { t } = useLocale();
  return <div className={contentColumns}>
    <TapeNetlistProof compact title={module === "pqc" ? t("核验电路输入", "Verify circuit input") : t("核验蓝图来源", "Verify design provenance")} />
    <LiveParetoPanel mode={module} wallet={wallet} />
  </div>;
}

export function MainnetModule({ module, registryOnline = false, blockNumber, selectedBoardId, genesisLive = false, verifiedDesign, arena, miningPool, wallet }: MainnetModuleProps) {
  const { t } = useLocale();
  const { icon: Icon, name, description, demoRoute } = modules[module];
  const hasMpwSelection = module === "litho" && Boolean(selectedBoardId);
  const unavailable = module === "litho"
    ? !genesisLive || !miningPool || miningPool === zeroAddress
      ? t("主网流片尚未开放", "Mainnet fabrication has yet to open")
      : t("主网流片 · 订单需链上核验", "Mainnet fabrication · Orders require validation")
    : module === "iris"
      ? !arena || arena === zeroAddress ? t("主网登记尚未接入 IRIS", "IRIS is not linked to the mainnet Registry") : t("IRIS · 目标和费用需链上核验", "IRIS · Targets and costs require validation")
      : module === "pqc" ? t("仅已核验赛道可提交", "Submissions require a verified track")
        : genesisLive ? t("购买须核验挂牌及余额", "Purchases require verified listings and SIL")
          : t("创世启动后开放 SIL 许可购买", "SIL license purchases open after Genesis");

  return <div className="view-stack" data-mainnet-module={module}>
    <section className="surface proof-panel relative overflow-hidden p-4 sm:p-6 lg:p-8" aria-labelledby="mainnet-module-title">
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(210px,0.42fr)] sm:items-end">
        <div className="min-w-0 space-y-3">
          <span className="mode-tag live-tag"><i className="status-dot" />{t("X Layer 主网 · 196", "X Layer Mainnet · 196")}</span>
          <h1 id="mainnet-module-title" className="flex items-center gap-3 text-3xl font-semibold tracking-tight text-slate-100 sm:text-5xl"><Icon size={31} aria-hidden="true" className="shrink-0 text-cyan-300" />{t(name[0], name[1])}</h1>
          <p className="max-w-xl text-sm leading-relaxed text-slate-300 sm:text-base">{hasMpwSelection
            ? t("租赁条款读取主网登记。良率与 SIL 含金率为协议设计参考。", "Rental terms come from the mainnet Registry. Yield and SIL backing figures are protocol design references.")
            : t(description[0], description[1])}</p>
          <div className="flex flex-wrap items-center gap-2"><span className="mode-tag amber-tag">{unavailable}</span>
            {module === "pqc" && <TapeSwarmEligibilityBadge />}
            {!hasMpwSelection && <a className="button button-secondary" href={`?demo=1#${demoRoute}`}><FlaskConical size={15} aria-hidden="true" />{t("在评委沙盒体验", "Try in the Judge Sandbox")}<ArrowUpRight size={14} aria-hidden="true" /></a>}
          </div>
          {wallet && (module === "litho" || module === "iris") && <WalletButtons wallet={wallet} live={false} />}
        </div>
        <RegistryStatus registryOnline={registryOnline} blockNumber={blockNumber} />
      </div>
    </section>

    {module === "litho" && hasMpwSelection && <LiveLithoPreview blockNumber={blockNumber} selectedBoardId={selectedBoardId} genesisLive={genesisLive} />}
    {module === "litho" && <LithoMaterials verifiedDesign={verifiedDesign} wallet={wallet} selectedBoardId={selectedBoardId} />}
    {module === "iris" && <div className={contentColumns}>
      <RegistrationCheck blockNumber={blockNumber} registryOnline={registryOnline} />
      <section className="surface tool-panel min-w-0">
        <SectionTitle icon={ShieldCheck} title={t("审计权限与结算", "Audit permissions and settlement")} description={t("此处的 Test1 读取使用主网 Registry。提交审计、使用门票和结算赏金需要项目部署并接入 IRIS 合约。", "This page reads Test1 status from the mainnet Registry. Audit submissions, tickets and bounty settlements require the linked IRIS arena.")} />
        {arena && arena !== zeroAddress && <a className="text-sm text-cyan-200" href={`${explorer}/address/${arena}`} target="_blank" rel="noreferrer">{t("查看登记合约记录的 IRIS 地址", "View the arena listed by the Registry")} <ArrowUpRight size={14} className="inline-block" aria-hidden="true" /></a>}
      </section>
    </div>}
    {module === "iris" && <LiveIrisPanel wallet={wallet} />}
    {(module === "pqc" || module === "ip") && <ProofModules module={module} wallet={wallet} />}
  </div>;
}
