"use client";

import { Activity, ArrowRight, ArrowUpRight, Binary, Check, Cpu, Download, FileUp, Grid3X3, Trophy, WandSparkles } from "lucide-react";
import { useRef, useState } from "react";
import { hexToBytes, toHex } from "viem";
import { xLayerClient } from "@/config/chains";
import board from "@/data/challenge.json";
import {
  buildEdaEntry, EDA_ROUTER, EDA_TRACKS, edaDesignsForTrack, edaOutputAt, localEdaDesign, passesEdaChallenge,
  type EdaDesign, type EdaTrack,
} from "@/lib/edaBounty";
import { EdaProofMismatch, verifyEdaMainnet } from "@/lib/edaMainnet";
import { useLocale } from "@/lib/locale";
import { routingMetrics, simplifyNetlist } from "@/lib/netlistMetrics";
import "./edaLab.css";

type Trial = { track?: EdaTrack; locked: boolean; useDesign(design: EdaDesign): void };
type Evidence = Awaited<ReturnType<typeof verifyEdaMainnet>>;
type Spec = typeof EDA_TRACKS[number];
type Translate = ReturnType<typeof useLocale>["t"];
const repository = "https://github.com/SiliconZeroX/siliconzero";
const designs = EDA_TRACKS.map(({ id }) => edaDesignsForTrack(id, board.entries));

function designLabel(design: EdaDesign, t: Translate) {
  if (design.kind === "local") return t("本机文件", "Your file");
  if (design.kind === "reference") return t("原始参考", "Reference");
  if (design.kind === "example") return design.name === "Trim" ? t("精简输出", "Trim outputs") : t("平衡路径", "Balance paths");
  return design.name;
}

function DepthChart({ design, reference }: { design: EdaDesign; reference: EdaDesign }) {
  const { t } = useLocale();
  const tick = Math.ceil(Math.max(design.metrics.depth, reference.metrics.depth) / 4);
  const max = tick * 4;
  return <figure className="lab-depth">
    <figcaption>
      <strong>{t("各输出位的逻辑深度", "Logic depth by output")}</strong>
      <span><i />{reference.kind === "reference" ? t("参考", "Reference") : t("原设计", "Original")}<i />{t("当前", "Selected")}</span>
    </figcaption>
    <div className="lab-bars">
      <div className="lab-axis" aria-hidden="true">
        {[4, 3, 2, 1, 0].map(n => <span key={n}>{n * tick}</span>)}
      </div>
      {design.outputDepths.map((d, i) => {
        const base = reference.outputDepths[i];
        const title = `Y${i}  ·  ${base} → ${d}`;
        return <div key={i} title={title} aria-label={title}>
          <div className="lab-pair" aria-hidden="true">
            <i style={{ height: `${100 * base / max}%` }} />
            <i style={{ height: `${100 * d / max}%` }}><b>{d}</b></i>
          </div>
          <span>Y{i}</span>
        </div>;
      })}
    </div>
  </figure>;
}

function Metrics({ design, reference }: { design: EdaDesign; reference: EdaDesign }) {
  const { t } = useLocale();
  const current = routingMetrics(design.netlist);
  const base = routingMetrics(reference.netlist);
  return <>
    <dl className="lab-metrics">
      {([
        [t("NAND 门数", "NAND gates"), "gates"],
        [t("最大深度", "Max depth"), "depth"],
        [t("面积代理", "Area proxy"), "area"],
      ] as const).map(([label, id]) => {
        const from = reference.metrics[id];
        const to = design.metrics[id];
        const change = ((to / from) - 1) * 100;
        return <div key={id}>
          <dt>{label}</dt>
          <dd><span>{from} → </span>{to}</dd>
          <dd className={change < 0 ? "lab-better" : change > 0 ? "lab-increase" : ""}>
            {change ? `${change > 0 ? "+" : ""}${change.toFixed(2)}%` : t("同基准", "Unchanged")}
          </dd>
        </div>;
      })}
    </dl>
    <DepthChart design={design} reference={reference} />
    <div className="lab-routing">
      <span>{t("最大扇出", "Max fanout")} <strong>{base.maxFanout} → {current.maxFanout}</strong></span>
      <span>{t("虚拟线长", "Wire span")} <strong>{base.wireSpan} → {current.wireSpan}</strong></span>
    </div>
    <details className="lab-info">
      <summary>{t("面积与布线指标如何计算？", "How are area and routing measured?")}</summary>
      <p>{t("链上面积代理值为 NAND 门数 × 4。最大扇出统计同一信号驱动的输入引脚数，虚拟线长以信号编号排成 16 列单位网格，累加每条连线两端的横向和纵向距离。后两项仅作本地实验，不参与链上结算。所有数据均为逻辑层估算，不能直接推算实体面积或频率。",
        "The on-chain area proxy equals four times the gate count. Max fanout counts input pins driven by one signal. Wire span sums Manhattan distances on a 16-column unit grid ordered by signal ID. Both are experimental local metrics excluded from settlement. These estimates do not measure physical area or clock speed.")}</p>
    </details>
  </>;
}

function EvidenceActions({ design, spec, trial }: { design: EdaDesign; spec: Spec; trial?: Trial }) {
  const { t } = useLocale();
  const [status, setStatus] = useState<"local" | "consent" | "pending" | "unavailable" | "mismatch" | Evidence>("local");
  const chain = typeof status === "object" ? status : undefined;
  const report = {
    track: design.track, netlistHash: design.hash, inputsVerified: 2 ** spec.pins,
    metrics: design.metrics, outputDepths: design.outputDepths, layoutProxies: routingMetrics(design.netlist),
    areaFormula: "4 * NAND gates", challenge001: passesEdaChallenge(design), mainnetRead: chain ?? null,
  };
  const filename = `${design.track}-${design.hash.slice(2, 12)}`;
  const mismatch = trial?.track && trial.track !== design.track;
  async function prove() {
    setStatus("pending");
    try {
      setStatus(await verifyEdaMainnet(xLayerClient, EDA_ROUTER, spec, design));
    } catch (error) {
      setStatus(error instanceof EdaProofMismatch ? "mismatch" : "unavailable");
    }
  }
  return <div className="lab-evidence">
    <div className="lab-actions">
      <button className="button button-primary" type="button" data-eda-verify
        disabled={status === "pending" || status === "consent"} onClick={() => setStatus("consent")}>
        {status === "pending" ? t("正在核对…", "Checking…") : t("主网只读复核", "Verify on mainnet")}
      </button>
      {trial && <button type="button" data-eda-use className="button button-secondary" disabled={trial.locked || Boolean(mismatch)}
        onClick={() => trial.useDesign(design)}>{t("用于模拟悬赏", "Use in bounty")} <ArrowRight aria-hidden="true" size={15} /></button>}
      <a className="eda-link" download={`${filename}.tapnet`}
        href={`data:application/octet-stream;base64,${btoa(String.fromCharCode(...hexToBytes(design.netlist)))}`}>
        <Download size={15} aria-hidden="true" />{t("网表", "Netlist")}
      </a>
      <a className="eda-link" download={`${filename}.json`}
        href={`data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(report, null, 2))}`}>
        <Download size={15} aria-hidden="true" />{t("结果 JSON", "Report JSON")}
      </a>
    </div>
    {trial?.locked ? <p>{t("请先完成下方的模拟悬赏。", "Finish the current bounty below first.")}</p> :
      mismatch && <p>{t("请切换至下方模拟悬赏所选的赛道。", "Select the track of the pending bounty below.")}</p>}
    {status === "consent" && <div className="lab-consent">
      <p>{t("只读调用会把完整网表发送给 X Layer RPC 服务商。请勿发送保密设计。无需连接钱包，也不会签名、付费或公开投稿。",
        "A read-only call sends the entire netlist to the X Layer RPC provider. Keep confidential designs local. No wallet, signature, fee or public submission is involved.")}</p>
      <div className="lab-actions">
        <button className="button button-secondary" data-eda-confirm type="button" onClick={prove}>{t("确认向 RPC 发送", "Send to RPC")}</button>
        <button type="button" className="eda-link" onClick={() => setStatus("local")}>{t("仅本地验算", "Keep local")}</button>
      </div>
    </div>}
    {status === "unavailable" && <p role="alert">{t("主网读取失败，请稍后重试。本地结果已保留。", "Mainnet read failed. Local results are intact. Retry later.")}</p>}
    {status === "mismatch" && <p role="alert">{t("链 ID、路由或结果与本机预期不符，未通过复核。", "Network, router or result mismatch. Verification failed.")}</p>}
    {chain && <p className="lab-better" role="status" data-eda-verified>
      {t("X Layer 196 · 结构哈希与指标一致 · 区块", "X Layer 196 · Structural hash and metrics match · Block")} {chain.blockNumber}
    </p>}
    <details className="lab-info">
      <summary>{t("查看网表哈希与复核记录", "Netlist hash and verification record")}</summary>
      <p>{t("文件", "File")} · Keccak-256</p><code>{design.hash}</code>
      {chain && <><p>{t("结构哈希", "Structural hash")}</p><code>{chain.structuralHash}</code>
        <p>{t("验证器", "Verifier")}</p><code>{chain.verifier}</code></>}
    </details>
  </div>;
}

function InputProbe({ design }: { design: EdaDesign }) {
  const { t } = useLocale();
  const multiply = design.track === "PoD-Mul4x6";
  const [a, setA] = useState(multiply ? 9 : 0x53);
  const [b, setB] = useState(13);
  const output = edaOutputAt(design, multiply ? a + 16 * b : a);
  const hex = (n: number) => "0x" + n.toString(16).padStart(2, "0").toUpperCase();
  const binary = output.toString(2).padStart(design.outputMasks.length, "0");
  return <div className="lab-probe">
    <h4>{t("抽查一组输入", "Inspect an input")}<Activity size={18} aria-hidden="true" /></h4>
    <label>
      <span>{multiply ? "A" : t("输入", "Input")}</span>
      <input type="range" min={0} max={multiply ? 15 : 255} value={a} onChange={e => setA(Number(e.target.value))} />
      <b>{multiply ? a : hex(a)}</b>
    </label>
    {multiply && <label>
      <span>B</span>
      <input type="range" min={0} max={63} value={b} onChange={e => setB(Number(e.target.value))} />
      <b>{b}</b>
    </label>}
    <output><span>{multiply ? `${a} × ${b} = ${output}` : `S-Box(${hex(a)}) = ${hex(output)}`}</span>
      <span className="lab-bits" aria-label={binary}>
        <svg aria-hidden="true" viewBox={`0 0 ${binary.length * 20} 30`} preserveAspectRatio="none">
          <path d={binary.split("").map((bit, i) => `${i ? "V" : "M0 "}${bit === "1" ? 4 : 26}h20`).join(" ")}
            vectorEffect="non-scaling-stroke" />
        </svg>
        {binary.split("").map((bit, i) => <i key={i} data-bit={bit}>{bit}</i>)}
      </span>
    </output>
    <p>{t("拖动滑块，查看当前网表实际计算的输出位。", "Move the sliders to inspect the bits computed by this design.")}</p>
  </div>;
}

function EntryExport({ design }: { design: EdaDesign }) {
  const { t } = useLocale();
  const [author, setAuthor] = useState("");
  const [name, setName] = useState("");
  const entry = buildEdaEntry(design, name.trim(), author.trim());
  return <details className="lab-info">
    <summary>{t("准备公开投稿", "Prepare a public entry")}</summary>
    <p>{t("仅生成本地文件。提交到 GitHub 后，署名和完整网表将公开。请确认有权共享，勿提交尚未揭示的解答。",
      "Local export only. Posting the file to GitHub discloses your credit and full netlist. Only share authorized designs after any pending reveal.")}</p>
    <label className="field">{t("公开署名", "Public author")}
      <input maxLength={40} value={author} onChange={e => setAuthor(e.target.value)} autoComplete="off" /></label>
    <label className="field">{t("作品名称", "Design name")}
      <input maxLength={40} value={name} onChange={e => setName(e.target.value)} autoComplete="off" /></label>
    {entry ? <a className="eda-link" download={entry.filename} href={`data:application/json;charset=utf-8,${encodeURIComponent(entry.json)}`}>
      <Download size={15} aria-hidden="true" />{t("下载投稿 JSON", "Download entry JSON")}</a> :
      <p>{t("限 1–40 个字母、汉字、数字、空格、点或下划线和连字符。", "Use 1–40 letters, numbers, spaces, periods, underscores or hyphens.")}</p>}
  </details>;
}

function Challenge({ spec, rows, selected, onChoose }: {
  spec: Spec; rows: EdaDesign[]; selected: EdaDesign; onChoose(design: EdaDesign): void;
}) {
  const { t } = useLocale();
  const competition = spec.id === "PoD-Mul4x6";
  const entrants = rows.filter(d => d.kind === "submission" && passesEdaChallenge(d));
  const gates = selected.metrics.gates - 193;
  const levels = selected.metrics.depth - 27;
  const remaining = [
    gates > 0 && t(`${gates} 门`, `${gates} gate${gates > 1 ? "s" : ""}`),
    levels > 0 && t(`${levels} 层`, `${levels} level${levels > 1 ? "s" : ""}`),
  ].filter(Boolean).join(t("、", " and "));
  return <aside className="lab-challenge">
    <h3><Trophy size={17} aria-hidden="true" />{competition ? t("公开挑战 #001", "Open challenge #001") : t("AES S-Box 练习", "AES S-Box practice")}</h3>
    <strong>{competition ? t("少于 194 门，深度 ≤ 27", "Under 194 gates, depth ≤ 27") : t("穷举全部 256 组输入", "Check all 256 inputs")}</strong>
    <p>{competition
      ? t("让 4×6 位乘法器的全部 1,024 组输入保持正确。自由练习，无资金托管或奖金。", "Preserve all 1,024 products of the 4×6-bit multiplier. Practice round without escrow or prizes.")
      : t("对照 AES 正向替换盒的标准真值表，在本机测试自己的电路。本赛道不参加挑战 #001。", "Test your design against the AES forward S-box truth table. This track is separate from challenge #001.")}</p>
    {competition && <>
      <p className={passesEdaChallenge(selected) ? "lab-better" : "lab-target"}>
        {passesEdaChallenge(selected) ? t("当前设计已达标", "Selected design meets the target")
          : t(`还需减少 ${remaining}`, `To qualify, remove ${remaining}.`)}
      </p>
      {selected.kind === "local" && passesEdaChallenge(selected) && <EntryExport key={selected.hash} design={selected} />}
      <h4>{t("公开投稿榜", "Public leaderboard")} <span>{entrants.length}</span></h4>
      {entrants.length > 0 ? <>
        <p>{t("按门数、深度升序。选择作品查看本机复验结果。", "Fewer gates first, then lower depth. Select a design to inspect the local check.")}</p>
        <ol>{entrants.map((entry, i) => <li key={entry.hash}>
          <button type="button" onClick={() => onChoose(entry)} aria-pressed={selected === entry}>
            <span>#{i + 1}</span><span>{entry.name}<small>{entry.author}</small></span>
            <span>{entry.metrics.gates} / {entry.metrics.depth}</span>
          </button>
        </li>)}</ol>
      </> : <p>{t("当前版本没有达标的公开投稿。", "No qualifying entries in this release yet.")}</p>}
      <p>{t("仅收录仓库经评审并随版本发布的投稿，浏览器会逐一复验。参考、示例与本机文件均不计入排名。", "Reviewed repository submissions ship with releases and are rechecked locally. References, examples and local files are unranked.")}</p>
    </>}
    <details className="lab-info lab-guide">
      <summary>{t("投稿与 AI Agent 指南", "Submission and AI agent guide")}</summary>
      <p>{t("下载参考网表，用自己的程序或 AI Agent 优化，再导入 .tapnet 文件。可在本地使用 examples/eda-sdk.mjs 的 score 函数批量验算。",
        "Download a reference, optimize it with your own code or AI agent, then import a .tapnet file. For batch checks use score in examples/eda-sdk.mjs locally.")}</p>
      <p>{t("挑战 #001 仅接收 Mul4×6。全部 1,024 组正确、门数少于 194 且深度不超过 27 时，展开「准备公开投稿」，填写署名与作品名，下载投稿 JSON。",
        "Challenge #001 accepts Mul4×6 only. Pass all 1,024 cases with fewer than 194 gates and depth ≤ 27. Open “Prepare a public entry”, add a name and author, then download the entry JSON.")}</p>
      <p>{t("待仓库开放挑战目录后，保留文件名，将文件放入 challenges/submissions/ 并手动提交拉取请求。网表将公开，未揭示的解答请勿投稿。",
        "Once the repository accepts entries, keep the filename and submit the file under challenges/submissions/ via pull request. This makes the design public. Do not post a solution before revealing it.")}</p>
      <a className="eda-link" href={repository} target="_blank" rel="noopener noreferrer">
        {t("打开项目仓库", "Open repository")} <ArrowUpRight size={15} aria-hidden="true" />
      </a>
    </details>
    <InputProbe design={selected} />
  </aside>;
}

function DesignReview({ spec, rows, trial }: { spec: Spec; rows: EdaDesign[]; trial?: Trial }) {
  const { t } = useLocale();
  const reference = rows.find(d => d.kind === "reference")!;
  const examples = rows.filter(d => d.kind === "example");
  const [uploaded, setUploaded] = useState<EdaDesign>();
  const [selected, setSelected] = useState(examples[0] ?? reference);
  const [optimized, setOptimized] = useState<{ source: EdaDesign; candidate: EdaDesign }>();
  const [note, setNote] = useState<"same" | "failed">();
  const [error, setError] = useState<"invalid" | "size" | "file">();
  const [reading, setReading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const samples = [reference, ...examples.slice().reverse(), ...(uploaded ? [uploaded] : []), ...(optimized ? [optimized.candidate] : [])];
  const isOptimized = selected === optimized?.candidate;
  const total = (2 ** spec.pins).toLocaleString("en-US");
  const source = {
    reference: t("项目参考", "Reference"),
    example: t("优化示例", "Example"),
    submission: t("公开投稿", "Public submission"),
    local: t("本机文件", "Local only"),
  }[selected.kind];

  function choose(entry: EdaDesign) {
    setError(undefined);
    setNote(undefined);
    setSelected(entry);
  }

  function optimize() {
    setError(undefined);
    try {
      const bytes = simplifyNetlist(selected.netlist);
      const candidate = localEdaDesign(spec.id, spec.id + "-optimized.tapnet", bytes);
      if (!candidate) { setNote("failed"); return; }
      const from = selected.metrics;
      const to = candidate.metrics;
      if (to.gates >= from.gates && to.depth >= from.depth) { setNote("same"); return; }
      setOptimized({ source: selected, candidate });
      choose(candidate);
    } catch {
      setNote("failed");
    }
  }

  async function loadFile(file: File) {
    setNote(undefined);
    if (file.size > 16 + 7 * spec.maxGates) { setError("size"); return; }
    setReading(true);
    try {
      const design = localEdaDesign(spec.id, file.name, toHex(new Uint8Array(await file.arrayBuffer())));
      if (!design) { setError("invalid"); return; }
      setOptimized(undefined);
      setUploaded(design);
      choose(design);
    } catch {
      setError("file");
    } finally {
      setReading(false);
    }
  }

  return <div className="lab-grid">
    <div className="lab-design">
      <div className="lab-picker">
        <div className="lab-samples">{samples.map(entry => <button type="button" aria-pressed={selected === entry}
          key={(entry === optimized?.candidate ? "candidate" : entry.kind) + entry.hash} disabled={reading} onClick={() => choose(entry)}>
          {entry === optimized?.candidate ? t("优化候选", "Candidate") : designLabel(entry, t)}
        </button>)}</div>
        <input ref={fileInput} type="file" hidden accept=".tapnet,application/octet-stream" data-eda-file
          aria-label={t("选择电路网表", "Select a netlist")} disabled={reading}
          onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void loadFile(file);
          }} />
        <div className="lab-tools">
          <button className="button button-secondary" type="button" disabled={reading} onClick={() => fileInput.current?.click()}>
            <FileUp size={16} aria-hidden="true" />{t("导入 .tapnet", "Import .tapnet")}
          </button>
          <button className="button button-secondary" type="button" data-eda-optimize disabled={reading || isOptimized} onClick={optimize}>
            <WandSparkles size={16} aria-hidden="true" />{t("试优化", "Try optimization")}
          </button>
        </div>
      </div>
      <p className="lab-hint">{t(
        `请选择 ${spec.label} 网表，最多 ${spec.maxGates} 个 NAND 门。导入时仅在本机验算。`,
        `Choose a ${spec.label} design with up to ${spec.maxGates} NAND gates. Import runs locally.`,
      )}</p>
      {error && <p role="alert">{({
        invalid: t("当前赛道的格式或真值表校验失败。", "Invalid format or truth table for the selected track."),
        size: t("文件超过当前赛道大小限制。", "File exceeds the selected track limit."),
        file: t("无法读取该文件。", "Cannot read the selected file."),
      })[error]} {t("仍显示上次通过的结果。", "Still showing the last valid design.")}</p>}
      {note === "same" && <p className="lab-hint" role="status" data-eda-unchanged>
        {t("本次没有进一步减少门数或深度。可切回原始参考，试验本地去冗余优化。", "This pass did not reduce gates or depth. Select the reference to try local simplification.")}
      </p>}
      {note === "failed" && <p role="alert">{t("未生成通过复验的候选，已保留原设计。", "No validated candidate was produced. Your design is unchanged.")}</p>}
      {isOptimized && <p className="lab-hint" role="status" data-eda-optimized>
        {t("候选已通过本地穷举复验。下方与优化前的设计对比，原设计仍可选择。", "Candidate passed exhaustive local checks. Compare it with your original below or select the original again.")}
      </p>}
      <div className="lab-verdict" role="status" data-eda-source={selected.kind}>
        <span><Check size={15} aria-hidden="true" />{t(`本机通过 ${total} / ${total}`, `Passed locally · ${total} / ${total}`)}</span>
        <span>{source} · <bdi>{selected.kind === "local" ? selected.name : designLabel(selected, t)}</bdi></span>
      </div>
      <Metrics design={selected} reference={isOptimized && optimized ? optimized.source : reference} />
      <EvidenceActions key={selected.kind + selected.hash} design={selected} spec={spec} trial={trial} />
    </div>
    <Challenge spec={spec} rows={rows} selected={selected} onChoose={choose} />
  </div>;
}

export default function EdaLab({ trial }: { trial?: Trial }) {
  const { t } = useLocale();
  const [index, setIndex] = useState(0);
  return <section className="lab-panel" aria-labelledby="eda-lab-title">
    <div className="lab-top">
      <h2 id="eda-lab-title"><Cpu size={22} aria-hidden="true" />{t("EDA 电路实验室", "EDA Lab")}</h2>
      <div className="lab-tabs" role="group" aria-label={t("实验室赛道", "Lab track")}>
        {EDA_TRACKS.map((spec, i) => <button key={spec.id} data-eda-track={spec.id} type="button"
          aria-pressed={index === i} onClick={() => setIndex(i)}>
          {spec.id === "PoD-Mul4x6" ? <Binary size={16} aria-hidden="true" /> : <Grid3X3 size={15} aria-hidden="true" />}
          {spec.label}
        </button>)}
      </div>
    </div>
    <DesignReview key={index} spec={EDA_TRACKS[index]} rows={designs[index]} trial={trial} />
  </section>;
}
