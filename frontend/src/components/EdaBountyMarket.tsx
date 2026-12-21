"use client";

import { ArrowRight, ArrowUpRight, Binary, Check, CircuitBoard, Clock3, Download, Fingerprint, Grid3X3, Layers3, Vault } from "lucide-react";
import dynamic from "next/dynamic";
import { useMemo, useRef, useState, type Dispatch, type FormEvent, type SetStateAction } from "react";
import { formatUnits, hexToBytes, toHex } from "viem";
import {
  buildReferenceNetlist, EDA_ROUTER, EDA_TRACKS, edaDecimals, parseEdaAmount, verifyEdaNetlist,
  type EdaAsset, type EdaDemoAction, type EdaDemoState, type EdaDesign, type EdaTrack,
} from "@/lib/edaBounty";
import { pilotHref } from "./ChipStudio";
import { useLocale } from "@/lib/locale";
import { SectionTitle } from "./ui";

const oklink = "https://www.oklink.com/x-layer/evm/address/";
const initialTrack = "PoD-Mul4x6";
const EdaLab = dynamic(() => import("./EdaLab"));

function referenceMetrics(track: EdaTrack) {
  return verifyEdaNetlist(track, buildReferenceNetlist(track))!;
}

export function EdaBountyEntry({ sandbox = false }: { sandbox?: boolean }) {
  const { t } = useLocale();
  const action = <a href="#eda" className={sandbox ? "button button-secondary" : "button button-primary"}>
    {sandbox ? t("试跑悬赏", "Try a bounty") : t("查看赛道与悬赏", "Explore bounty tracks")} <ArrowRight size={15} aria-hidden="true" />
  </a>;
  return <section className={sandbox ? "surface eda-entry" : "surface eda-entry eda-entry-preview"} aria-label={t("EDA 悬赏", "EDA Bounties")}>
    <SectionTitle icon={CircuitBoard} title={t("EDA 悬赏", "EDA Bounties")}
      description={t("两条主网验证赛道，首个达标的电路赢得赏金。", "Two mainnet verifier tracks. The first qualifying circuit wins the bounty.")} />
    {sandbox ? action : <>
      <ul className="eda-entry-tracks" aria-label={t("主网验证赛道", "Mainnet verifier tracks")}>
        {EDA_TRACKS.map(({ id, label }) => <li key={id} className="eda-entry-track">
          <span className="eda-entry-track-name">{label}</span>
          <span className="eda-entry-registered"><i className="status-dot green" aria-hidden="true" />{t("已注册", "Registered")}</span>
        </li>)}
      </ul>
      <div className="eda-entry-cta">
        <span className="eda-entry-split">
          <span>{t("85% 赏金", "85% bounty")}</span> / <span>{t("15% 飞轮", "15% flywheel")}</span>
        </span>
        {action}
      </div>
    </>}
  </section>;
}

function Tracks() {
  const { t } = useLocale();
  return <section className="view-stack" aria-labelledby="eda-tracks-title">
    <div className="eda-tracks-heading">
      <h2 id="eda-tracks-title">{t("主网不可变验证赛道", "Immutable mainnet verifier tracks")}</h2>
      <a className="eda-link" href={`${oklink}${EDA_ROUTER}/contract`} target="_blank" rel="noreferrer">
        {t("赛道路由 · OKLink", "Track router · OKLink")} <ArrowUpRight size={14} aria-hidden="true" />
      </a>
    </div>
    <div className="eda-track-grid">
      {EDA_TRACKS.map((track) => <article key={track.id} className="surface eda-track-card">
        <div className="eda-track-title">
          <span className="section-icon">
            {track.id === "PoD-Mul4x6" ? <Binary size={21} aria-hidden="true" /> : <Grid3X3 size={19} aria-hidden="true" />}
          </span>
          <h3>{track.label}</h3>
          <span className="eda-live"><i className="status-dot green" aria-hidden="true" />{t("已注册", "Registered")}</span>
        </div>
        <p>{track.id === "PoD-AES-SBox"
          ? t("256 位切片一次穷举全部 256 组输入，验证 AES S-Box 等价。", "256-bit bit slicing exhaustively checks all 256 AES S-Box inputs in parallel.")
          : t("对无符号 4×6 位乘法器穷举验证全部 1,024 组输入。", "Exhaustively verifies all 1,024 input pairs for an unsigned 4×6-bit multiplier.")}</p>
        <a className="eda-link eda-address" href={`${oklink}${track.address}/contract`} target="_blank" rel="noreferrer"
          aria-label={t(`${track.label} 的 OKLink 源码`, `${track.label} source on OKLink`)}>
          <code>{track.address}</code> <ArrowUpRight size={14} aria-hidden="true" />
        </a>
      </article>)}
    </div>
  </section>;
}

function Mechanism() {
  const { t } = useLocale();
  const stages = [
    { icon: Vault, title: t("托管赏金", "Fund escrow"), copy: t("赞助方托管 OKB 或 BEM，设定赛道、阈值和截止时间。", "Sponsors escrow OKB or BEM and set the track, circuit limits, and deadline.") },
    { icon: Fingerprint, title: t("隔块提交与揭示", "Commit and reveal"), copy: t("解题者先提交钱包绑定的哈希，从下一块起揭示网表，防止复制提交。", "Solver-bound commitments require a later block to reveal the netlist, preventing copied submissions.") },
    {
      icon: Check, title: t("首个达标即时结算", "First valid design settles"), split: true,
      copy: <>
        <strong className="eda-share-solver">85%</strong>{t(" 给解题者，", " to the solver. ")}
        <strong className="eda-share-vault">15%</strong>{t(" 入外部金库走 50/30/20 飞轮。获胜网表在链上永久公开。", " enters the external vault’s 50/30/20 allocation. The winning netlist is published on-chain.")}
      </>,
    },
    { icon: Clock3, title: t("到期可退款", "Refund on expiry"), copy: t("到期仍无达标网表，赞助方可取回 100% 托管赏金。", "If no design qualifies by the deadline, the sponsor can reclaim 100% of the escrow.") },
  ];
  return <section className="surface eda-mechanism" aria-label={t("悬赏结算机制", "Bounty settlement rules")}>
    {stages.map(({ icon: Icon, title, copy, split }) => <article key={title} className={split ? "eda-split" : undefined}>
      <Icon size={16} aria-hidden="true" />
      <h3>{title}</h3>
      <p>{copy}</p>
      {split && <span className="eda-split-bar" aria-hidden="true" />}
    </article>)}
  </section>;
}

type DemoProps = { state: EdaDemoState; dispatch: Dispatch<EdaDemoAction> };
type Draft = { track: EdaTrack; limits: EdaDesign["metrics"]; design?: EdaDesign };

export function EdaBountyMarket({ demo }: { demo?: DemoProps }) {
  const { t } = useLocale();
  const [draft, setDraft] = useState<Draft>(() => ({ track: initialTrack, limits: referenceMetrics(initialTrack) }));
  const demoConsole = useRef<HTMLDivElement>(null);
  const open = demo?.state.outcome ? undefined : demo?.state.bounty;
  const trial = demo && {
    track: open?.track,
    locked: !!open && (demo.state.block >= open.deadline || (!!demo.state.commit && !demo.state.invalidSolution)),
    useDesign(design: EdaDesign) {
      setDraft({ track: design.track, limits: design.metrics, design });
      demoConsole.current?.focus({ preventScroll: true });
      demoConsole.current?.scrollIntoView({ block: "start" });
    },
  };
  return <div className="view-stack eda-market" data-eda-market={demo ? "demo" : "mainnet"}>
    <section className="page-heading eda-heading">
      <div>
        <div className="page-status"><span className="mode-tag">{demo ? t("免钱包沙盒", "WALLET-FREE SANDBOX") : t("X Layer 主网 · 196", "X LAYER MAINNET · 196")}</span></div>
        <h1>{t("EDA 悬赏", "EDA Bounties")}</h1>
        <p>{t("为可验证的电路优化设立悬赏。经验证的设计可供所有人复用。", "Fund verifiable circuit improvements and make the winning design available to everyone.")}</p>
      </div>
      {demo ? <button className="button button-secondary" type="button" onClick={() => demoConsole.current?.scrollIntoView()}>
        {t("前往模拟悬赏", "Open simulated bounty")} <ArrowRight size={16} aria-hidden="true" />
      </button> : <a className="button button-primary" href="?demo=1#eda">
        {t("进入悬赏沙盒", "Try the bounty sandbox")} <ArrowRight size={16} aria-hidden="true" />
      </a>}
    </section>
    <EdaLab trial={trial} />
    {demo ? <div tabIndex={-1} ref={demoConsole}><BountySimulation {...demo} draft={draft} setDraft={setDraft} /></div> : <section className="surface eda-open-soon">
      <SectionTitle icon={Clock3} title={t("主网悬赏托管待开放", "Mainnet bounty escrow opens with the core engine")}
        description={t("两条验证赛道及其路由已上链。悬赏托管与链上结算将在核心引擎上线时开放。", "Both verifiers and the track router are on-chain. Escrow and settlement will open with the core engine.")} />
      <a className="button button-secondary" href={pilotHref("eda")}>{t("先锋季 · 试玩设计交付", "Chip pilot · Try design delivery")}</a>
    </section>}
    <Tracks />
    <Mechanism />
  </div>;
}

function BountySimulation({ state, dispatch, draft, setDraft }: DemoProps & {
  draft: Draft; setDraft: Dispatch<SetStateAction<Draft>>;
}) {
  const { t } = useLocale();
  const { track, limits, design } = draft;
  const reference = useMemo(() => referenceMetrics(track), [track]);
  const [asset, setAsset] = useState<EdaAsset>("OKB");
  const [amount, setAmount] = useState("2");
  const { bounty, commit, outcome, block } = state;
  const finished = Boolean(outcome);
  const expired = bounty ? block >= bounty.deadline : false;
  const canReveal = Boolean(commit && block > commit.block && !expired && !finished && !state.invalidSolution);
  const canPublish = !bounty || finished;
  const currency = bounty?.asset ?? asset;
  const pay = (atomic: bigint) => `${formatUnits(atomic, edaDecimals(currency))} ${currency}`;
  const selected = !canPublish && design?.track === bounty.track ? design : undefined;
  const custom = commit?.fromLab;

  function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    dispatch({ type: "publish", form: {
      track, asset, amount: parseEdaAmount(amount, asset), maxGates: limits.gates,
      maxDepth: limits.depth, maxArea: limits.area,
    } });
  }

  function chooseTrack(next: EdaTrack) {
    setDraft({ track: next, limits: referenceMetrics(next) });
  }

  const inputs = [
    { key: "gates", label: t("最大门数", "Maximum gates") },
    { key: "depth", label: t("最大深度", "Maximum depth") },
    { key: "area", label: t("面积代理上限", "Max area proxy") },
  ] as const;

  return <div className="eda-demo-grid">
    <section className="surface eda-console">
      <SectionTitle icon={Vault} title={t("发布模拟悬赏", "Publish a simulated bounty")}
        description={t("用模拟资产演练托管与结算，悬赏在 12 个模拟区块后到期。", "Practice escrow and settlement with simulated funds. The bounty expires after 12 simulated blocks.")} />
      {canPublish ? <form className="eda-form" onSubmit={publish}>
        <label className="field">{t("验证赛道", "Verification track")}
          <select value={track} onChange={(event) => chooseTrack(event.target.value as EdaTrack)}>
            {EDA_TRACKS.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <div className="eda-fields">
          <label className="field">{t("资产", "Asset")}
            <select value={asset} onChange={(event) => setAsset(event.target.value as EdaAsset)}><option>OKB</option><option>BEM</option></select>
          </label>
          <label className="field">{t("托管金额", "Escrow amount")}
            <input type="text" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} required maxLength={31} />
            <span className="eda-note">{t(`最多 ${edaDecimals(asset)} 位小数`, `Up to ${edaDecimals(asset)} decimal places`)}</span>
          </label>
        </div>
        <div className="eda-fields eda-limits">
          {inputs.map(({ key, label }) => <label className="field" key={key}>{label}
            <input type="number" min={1} max={0xffffffff} step={1} value={limits[key] || ""}
              onChange={(event) => setDraft({ ...draft, limits: { ...limits, [key]: Number(event.target.value) } })} required />
          </label>)}
        </div>
        <p className="eda-note">{t(
          `参考网表 · ${reference.gates} 门 · 深度 ${reference.depth} · 面积代理 ${reference.area}`,
          `Reference · ${reference.gates} gates · depth ${reference.depth} · area proxy ${reference.area}`,
        )}</p>
        {!!amount && parseEdaAmount(amount, asset) === 0n && <p className="eda-note" role="alert">{t("请检查托管金额与小数位数。", "Check the amount and decimal places.")}</p>}
        <button className="button button-primary" type="submit" disabled={parseEdaAmount(amount, asset) === 0n}>
          {t("发布模拟悬赏", "Publish simulated bounty")} <ArrowRight size={15} aria-hidden="true" />
        </button>
      </form> : <dl className="eda-ledger">
        <div><dt>{t("赞助方已托管", "Sponsor escrow funded")}</dt><dd>{pay(bounty.amount)}</dd></div>
        <div><dt>{t("验证赛道", "Verification track")}</dt><dd>{EDA_TRACKS.find(({ id }) => id === bounty.track)?.label}</dd></div>
        <div><dt>{t("门数 / 深度 / 面积代理上限", "Gates / depth / area proxy limits")}</dt><dd>{bounty.maxGates} / {bounty.maxDepth} / {bounty.maxArea}</dd></div>
        <div><dt>{t("截止区块", "Expiry block")}</dt><dd>#{bounty.deadline}</dd></div>
      </dl>}
    </section>
    <section className="surface eda-console">
      <SectionTitle icon={Layers3} title={t("提交、揭示与结算", "Commit, reveal and settle")}
        action={<span className="mode-tag">{t("模拟区块", "SIM BLOCK")} #{block}</span>} />
      {design && (canPublish || (!expired && (!commit || state.invalidSolution))) && <div className="eda-commit">
        <span>{t("实验室网表 · 仅本机", "Lab design · local simulation")} · {design.metrics.gates} NAND · {t("深度", "Depth")} {design.metrics.depth}</span>
        <code>{design.hash}</code>
        <button type="button" className="eda-link block" onClick={() => setDraft({ track, limits })}>{t("改用参考网表", "Use reference instead")}</button>
      </div>}
      {!bounty ? <p className="eda-note">{t("发布后，可提交参考网表或实验室中选中的设计。", "Publish a bounty, then commit the reference or your selected Lab design.")}</p> :
        <div className="eda-flow" data-eda-stage={outcome?.kind ?? (expired ? "expired" : commit ? canReveal ? "reveal" : "committed" : "published")}>
          {commit && !finished && <div className="eda-commit">
            <span>{t("提交哈希", "Commitment digest")} · #{commit.block}</span><code>{commit.digest}</code>
          </div>}
          {bounty && !finished && <div className="eda-actions">
            {!expired && (!commit || state.invalidSolution) && <button className="button button-primary" type="button"
              onClick={() => dispatch({ type: "commit", salt: toHex(crypto.getRandomValues(new Uint8Array(32))), netlist: selected?.netlist })}>
              {selected ? t("提交实验室网表", "Commit Lab design") : t("提交 Commit", "Commit")}
            </button>}
            {!expired && commit && !canReveal && !state.invalidSolution && <button className="button button-secondary" type="button"
              onClick={() => dispatch({ type: "advance" })}>{t("推进模拟区块", "Advance block")}</button>}
            {!expired && commit && <button className="button button-primary" type="button" disabled={!canReveal}
              onClick={() => dispatch({ type: "reveal" })}>{custom ? t("揭示实验室网表", "Reveal Lab design") : t("揭示参考网表", "Reveal reference netlist")}</button>}
            {!expired && <button className="button button-secondary" type="button"
              onClick={() => dispatch({ type: "expire" })}>{t("快进至到期", "Skip to deadline")}</button>}
            {expired && <button className="button button-primary" type="button" onClick={() => dispatch({ type: "refund" })}>
              {t("退回 100% 赏金", "Refund 100%")}
            </button>}
          </div>}
          {!expired && commit && !canReveal && !finished && !state.invalidSolution &&
            <p className="eda-note">{t("揭示须在提交之后的区块进行。", "The reveal must take place in a later block than the commitment.")}</p>}
          {!expired && state.invalidSolution && <p className="eda-note" role="alert">{t("网表未达标，可在实验室更换设计后重新提交。托管金额保持不变。", "Design missed the limits. Select a new Lab design and commit again. Escrow remains funded.")}</p>}
          {expired && !finished && <p className="eda-note">{t("悬赏已到期，赞助方现在可取回全部托管资金。", "The bounty has expired. The sponsor can reclaim all escrowed funds.")}</p>}
          {outcome?.kind === "solved" && <div className="eda-payouts" aria-live="polite">
            <div><span>{t("解题者 · 85%", "Solver · 85%")}</span><strong>{pay(outcome.reward)}</strong></div>
            <div><span>{t("外部金库 · 15%", "External vault · 15%")}</span><strong>{pay(outcome.fee)}</strong><small>{t("进入 50/30/20 飞轮", "Enters the 50/30/20 allocation")}</small></div>
            <div className="eda-receipt">
              <span><Check size={15} aria-hidden="true" />{custom ? t("实验室网表已达标", "Lab design verified") : t("参考网表已达标", "Reference netlist verified")}</span>
              <p>{t(
                `${outcome.metrics.gates} 门 · 深度 ${outcome.metrics.depth} · 面积代理 ${outcome.metrics.area}`,
                `${outcome.metrics.gates} gates · depth ${outcome.metrics.depth} · area proxy ${outcome.metrics.area}`,
              )}</p>
              {outcome.fee * 100n !== bounty.amount * 15n && <p>{t(
                `金库份额按 ${currency} 最小单位向下取整，余量归解题者。`,
                `The vault fee rounds down to the smallest ${currency} unit. The solver receives the remainder.`,
              )}</p>}
              <code>{outcome.hash}</code>
              <a className="eda-link" download={`bounty-${bounty.id}.tapnet`}
                href={`data:application/octet-stream;base64,${btoa(String.fromCharCode(...hexToBytes(outcome.netlist)))}`}>
                <Download size={15} aria-hidden="true" />{t("下载获胜网表", "Download winning netlist")}
              </a>
            </div>
          </div>}
          {outcome?.kind === "refunded" && <p className="eda-refund" role="status"><Check size={16} aria-hidden="true" />
            {t(`已退回赞助方：${pay(outcome.amount)}`, `Refunded to sponsor: ${pay(outcome.amount)}`)}
          </p>}
        </div>}
    </section>
  </div>;
}
