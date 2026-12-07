import { ArrowDownRight, ArrowRight, Boxes, ChevronDown, Clock3, Cpu, FlaskConical, Hammer, Layers3, PackageOpen, Pickaxe, Shield, ShieldCheck, ShoppingBasket, SlidersHorizontal, Timer, Vault } from "lucide-react";
import { useEffect, useState } from "react";
import { useLocale } from "@/lib/locale";
import { chipHashrate, DAY, estimateFabMining, getMpwBoardOptions, MATERIALS, materialQuote, NODES, quoteFabCheckout, SHIELD_CHARGE_SECONDS, SHIELD_MAX_SECONDS, STARTER_PRICES, type FabCheckoutProblem } from "@/lib/protocolMath";
import styles from "./LithoFabView.module.css";
import { LithoPresets, type LithoPreset, type VerifiedFabDesign } from "./LithoPresets";
import { NanometerLadder } from "./NanometerLadder";
import { ShieldCountdown } from "./ShieldCountdown";
import { Empty, fmt, type PanelProps, SectionTitle, Stat } from "./ui";

const OPEN_DESIGN = { gates: 100, depth: 18, area: 120 };
const OPEN_NODE = 3;
const BLACKBOX_NODE = 4;
const FAB_FEEDBACK_MS = 1_350;
const SHIELD_RIPPLE_MS = 800;
type FabAttempt = { chipIds: Set<string>; node: number; sequence: number };
type ShieldAttempt = { previousDeadline: number; sequence: number };

const CHECKOUT_PROBLEMS = {
  "invalid-node": ["选择一个有效的制程。", "Choose a valid process node."],
  "invalid-blueprint": ["该设计许可需要有效且只能用于开放制程。", "An active license is required and licensed designs need an open process."],
  "invalid-metrics": ["设计指标需为 1 至 10,000 的整数。", "Use whole numbers from 1 to 10,000 for the design metrics."],
  "mpw-unavailable": ["请选择可挂载的 Test1 母板，或在高级选项中取消 MPW。", "Choose an active Test1 motherboard or disable MPW in Advanced options."],
  "mpw-full": ["这张母板暂无空闲槽位，请重新选择。", "Choose a motherboard with an open slot."],
  "missing-calibration": ["请购买或合成 1 份 EDA 校准，或取消校准。", "Buy or craft one EDA calibration, or disable calibration."],
  "missing-materials": ["流片材料不足。", "Fabrication materials are missing."],
  "invalid-asset": ["请选择 OKB 或 BEM 支付外部费用。", "Choose OKB or BEM for external fees."],
  "insufficient-asset": ["沙盒外部费用币种余额不足。", "Demo balance is too low for the external fees."],
  "insufficient-sil": ["SIL 不足。先领取测试币。", "Insufficient SIL. Get test SIL first."],
} as const satisfies Record<FabCheckoutProblem, readonly [string, string]>;

function fromVerified(design: VerifiedFabDesign) {
  return { gates: design.gates, depth: design.depth ?? OPEN_DESIGN.depth, area: design.area ?? design.gates };
}

export function LithoFabView({ state, dispatch, node: preferredNode, chooseNode, verifiedDesign, initialPreset, initialBoardId, focusSettlement }: PanelProps & { node: number; chooseNode: (id: number) => void; verifiedDesign?: VerifiedFabDesign; initialPreset?: "starter" | "netlist"; initialBoardId?: string; focusSettlement: boolean }) {
  const { t } = useLocale();
  const startWithNetlist = initialPreset === "netlist" && verifiedDesign;
  const [node, setNode] = useState(initialPreset === "starter" || startWithNetlist ? OPEN_NODE : preferredNode);
  const [preset, setPreset] = useState<LithoPreset | "custom">(startWithNetlist ? "verified" : node === OPEN_NODE ? "open" : "custom");
  const [metrics, setMetrics] = useState(() => startWithNetlist ? fromVerified(startWithNetlist) : OPEN_DESIGN);
  const [calibrationChoice, setCalibrationChoice] = useState<boolean | null>(null);
  const [mpw, setMpw] = useState(initialBoardId !== undefined || node === OPEN_NODE);
  const [boardSelection, setBoardSelection] = useState(initialBoardId);
  const [asset, setAsset] = useState<"OKB" | "BEM">("OKB");
  const [blueprintId, setBlueprintId] = useState("");
  const [fabAttempt, setFabAttempt] = useState<FabAttempt | null>(null);
  const calibrate = calibrationChoice ?? ((preset === "open" || preset === "verified") && state.materials.EDACalib > 0);
  const blueprint = state.blueprints.find((entry) => String(entry.id) === blueprintId && entry.owned);
  const design = blueprint ?? metrics;
  const boards = getMpwBoardOptions(state).filter((board) => board.rentable);
  const defaultBoard = boards.find((board) => board.isOwned && board.availableSlots > 0) ?? boards.find((board) => board.availableSlots > 0);
  const selectedBoard = boardSelection
    ? boards.find((board) => board.id === boardSelection || String(board.tokenId) === boardSelection)
    : defaultBoard;
  const mpwBoardId = selectedBoard?.id ?? boardSelection;
  const fabInput = { node, gates: design.gates, depth: design.depth, area: design.area, calibrate, mpw, mpwBoardId, asset, blueprintId: blueprint?.id };
  const checkout = quoteFabCheckout(state, fabInput);
  const quote = checkout.fabrication;
  const materialsQuote = checkout.materials;
  const estimate = estimateFabMining(state, fabInput, checkout);
  const shortage = materialsQuote.items.filter(({ missing }) => missing > 0).map(({ material, missing }) =>
    material === "StandardCell" ? t(`${missing} 个标准单元`, `${missing} standard cell(s)`) : t(`${missing} 张光掩模`, `${missing} photomask(s)`));
  const checkoutProblem = checkout.problem ? CHECKOUT_PROBLEMS[checkout.problem] : null;
  const sourceVerified = preset === "verified" && Boolean(verifiedDesign);
  const process = NODES[node] ?? NODES[OPEN_NODE];
  const sil = (value: number) => `${fmt(value, 6)} SIL`;
  const starterOpen = state.now < state.startedAt + 7 * DAY;
  const myChips = state.chips.filter((chip) => chip.owner === state.wallet);
  const newChip = fabAttempt && myChips.find((chip) => chip.node === fabAttempt.node &&
    chip.status === "active" && !fabAttempt.chipIds.has(chip.id));
  const materialNames = {
    StandardCell: "标准单元", PhotoMask: "光掩模", EDACalib: "EDA 校准", IRISPack: "IRIS 拆解包",
    HighVoltageProbe: "高压探针", MetalShield: "金属护盾", Scrap: "废料",
  };
  const chipStatuses = { active: "运行中", annealing: "退火中", melted: "已熔炼", slashed: "已扣罚" };

  function chooseProcessNode(next: number) {
    setNode(next);
    chooseNode(next);
  }

  function choosePreset(next: LithoPreset) {
    if (next === "verified" && !verifiedDesign) return;
    setPreset(next);
    setMetrics(next === "verified" && verifiedDesign ? fromVerified(verifiedDesign) : OPEN_DESIGN);
    setBlueprintId("");
    setCalibrationChoice(null);
    setMpw(next !== "blackbox");
    setBoardSelection(initialBoardId);
    chooseProcessNode(next === "blackbox" ? BLACKBOX_NODE : OPEN_NODE);
  }

  function setMetric(field: keyof typeof OPEN_DESIGN, value: number) {
    setMetrics((previous) => ({ ...previous, [field]: value }));
    if (field !== "area" || preset !== "verified") setPreset("custom");
  }

  function chooseAdvancedNode(next: number) {
    chooseProcessNode(next);
    if (preset === "verified" || next === node) return;
    setPreset(preset === "blackbox" && next >= BLACKBOX_NODE ? "blackbox" : "custom");
  }

  useEffect(() => {
    if (!focusSettlement) return;
    const frame = window.requestAnimationFrame(() => {
      const section = document.getElementById("tct1-settlement");
      section?.scrollIntoView({ block: "start" });
      section?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [focusSettlement]);

  useEffect(() => {
    if (!fabAttempt) return;
    const timeout = window.setTimeout(() => setFabAttempt(null), FAB_FEEDBACK_MS);
    return () => window.clearTimeout(timeout);
  }, [fabAttempt]);

  return <div className="view-stack">
    <LithoPresets active={preset} choose={choosePreset} verifiedDesign={verifiedDesign} />
    <div className={styles.workspace}>
    <section className="surface tool-panel">
      <SectionTitle icon={Hammer} title={t("流片报价", "Fabrication quote")} />
      <form className="stack" data-fab-exposure={fabAttempt ? "active" : undefined} onSubmit={(event) => {
        event.preventDefault();
        if (!checkout.ready) return;
        if (mpw && selectedBoard && boardSelection === undefined) setBoardSelection(selectedBoard.id);
        setFabAttempt((previous) => ({
          chipIds: new Set(state.chips.map(({ id }) => id)),
          node,
          sequence: (previous?.sequence ?? 0) + 1,
        }));
        dispatch({ type: "CHECKOUT_FAB", ...fabInput });
      }}>
        <div className={styles.checkout}>
          <div className={styles.design}>
            <div className={styles.designHeader}>
              <h3>{process.title} · {t(`${design.gates} 门`, `${design.gates} gates`)}</h3>
              <span className={styles.risk} data-open={quote.isOpen}>
                {quote.isOpen ? t("0 IRIS 扣罚风险", "0 IRIS slash risk") : t("黑盒 · 有 IRIS 扣罚风险", "Blackbox · IRIS slash risk")}
              </span>
            </div>
            <div className={styles.designSource}>
              <span>{t(`深度 ${design.depth} · 相对面积 ${design.area}`, `Depth ${design.depth} · Relative area ${design.area}`)}</span>
              {sourceVerified && <span className="green-text">{t(`TapeCode 已核验${verifiedDesign?.area === undefined ? " · 面积为沙盒估算" : ""}`, `TapeCode verified${verifiedDesign?.area === undefined ? " · Area estimated in sandbox" : ""}`)}</span>}
            </div>
            {preset === "blackbox" && <div className={styles.nodePicker} role="group" aria-label={t("选择黑盒制程", "Blackbox process node")}>
              {NODES.filter(({ id }) => id >= BLACKBOX_NODE).map((processOption) =>
                <button key={processOption.id} type="button" className="button button-secondary" aria-pressed={node === processOption.id} onClick={() => chooseProcessNode(processOption.id)}>
                  {processOption.title} · {processOption.multiplier}×
                </button>
              )}
            </div>}
            <div className="stat-grid four fab-quote-stats" data-mounted={mpw && quote.mpwAvailable} aria-live="polite">
              <Stat label={t("标准单元", "Standard cells")} value={quote.cells} />
              <Stat label={t("光掩模", "Photomasks")} value={quote.masks} />
              <Stat label={t("良率", "Yield")} value={mpw && !quote.mpwAvailable ? "—" : `${quote.yieldPct}%`} />
              <Stat label={t("含金率", "Locked backing")} value={mpw && !quote.mpwAvailable ? "—" : `${quote.lockedPct}%`} />
            </div>
            {mpw && <label className="field">{t("当前挂载母板", "Selected Test1 motherboard")}
              <select value={selectedBoard?.id ?? ""} onChange={(event) => setBoardSelection(event.target.value)}>
                {!selectedBoard && <option value="" disabled>{t("选择一张有空闲槽位的 Test1 母板", "Choose a Test1 with an open slot")}</option>}
                {boards.map((board) => <option key={board.id} value={board.id} disabled={board.availableSlots === 0}>
                  {`TCT1 #${String(board.tokenId).padStart(4, "0")} · ${board.title} · ${board.availableSlots}/${board.totalSlots} ${t("槽", "slots")}${board.isOwned ? t(" · 自有", " · Owned") : ""}`}
                </option>)}
              </select>
            </label>}
            {mpw && selectedBoard && quote.mpwAvailable && <p className={styles.designNote}>
              {t(`母板良率增益 +${selectedBoard.yieldBonus}% · 房东奖励分成 ${quote.mpwRoyaltyBps / 100}%`, `Board yield bonus +${selectedBoard.yieldBonus}% · Landlord mining share ${quote.mpwRoyaltyBps / 100}%`)}
            </p>}
          </div>
          <div className={styles.quote}>
            <dl className={styles.quoteLines} id="fab-checkout-totals">
              <div className={styles.quoteLine}><dt>{t("流片", "Fabrication")}</dt><dd>{sil(quote.silCost)}</dd></div>
              <div className={styles.quoteLine}><dt>{t("自动补齐材料", "Materials to buy")}</dt><dd>{sil(materialsQuote.totalSil)}</dd></div>
              {materialsQuote.hasMissing && <div className={styles.quoteLine}><dt>{t("按当前 VRGDA 价格补购", "Auto-buy at current VRGDA prices")}</dt><dd>{shortage.join(t("、", " · "))}</dd></div>}
              {quote.calibration > 0 && <div className={styles.quoteLine}><dt>{t("EDA 校准", "EDA calibration")}</dt><dd>
                {state.materials.EDACalib >= quote.calibration
                  ? t(`消耗 ${quote.calibration} 份库存`, `${quote.calibration} from inventory`)
                  : t(`需 ${quote.calibration} 份 · 库存不足`, `${quote.calibration} required · stock too low`)}
              </dd></div>}
              {checkout.creditUsed > 0 && <>
                <div className={styles.quoteLine}><dt>{t("SIL 小计", "SIL subtotal")}</dt><dd>{sil(checkout.totalSil)}</dd></div>
                <div className={styles.quoteLine}><dt>{t("重铸信用抵扣", "Reforge credit")}</dt><dd>−{sil(checkout.creditUsed)}</dd></div>
              </>}
              <div className={`${styles.quoteLine} ${styles.quoteLineTotal}`}><dt>{t("本次支付", "You pay")}</dt><dd>{sil(checkout.walletCost)}{checkout.assetCost > 0 && ` + ${fmt(checkout.assetCost, 6)} ${checkout.asset}`}</dd></div>
              {checkout.assetCost > 0 && <div className={styles.quoteLine}>
                <dt>{t("许可 / MPW 租金", "License / MPW rent")}</dt>
                <dd>{fmt(checkout.licenseFee, 6)} / {fmt(checkout.rentalFee, 6)} {checkout.asset}</dd>
              </div>}
            </dl>
            {checkout.assetCost > 0 && <label className="field">{t("外部费用币种", "External fee currency")}<select value={asset} onChange={(event) => setAsset(event.target.value as "OKB" | "BEM")}><option>OKB</option><option>BEM</option></select></label>}
            <button type="submit" id="fab-checkout" className="button button-primary" disabled={!checkout.ready} aria-describedby={checkout.problem ? "fab-checkout-problem" : "fab-checkout-totals"}>
              <Cpu size={17} aria-hidden="true" />{t(`一键流片（总计 ${sil(checkout.totalSil)}）`, `Fabricate in one click (total ${sil(checkout.totalSil)})`)}<ArrowRight size={15} aria-hidden="true" />
              {fabAttempt && <span key={fabAttempt.sequence} className="fab-wafer-exposure" aria-hidden="true" />}
            </button>
            {checkoutProblem && <p id="fab-checkout-problem" className="amber-text" role="status">{t(checkoutProblem[0], checkoutProblem[1])}</p>}
          </div>
        </div>
        <div className={styles.supporting}>
          <div className={styles.estimateCaption}>{t("收益估算", "Mining estimate")} · {mpw ? "MPW" : t("独立流片", "Standalone")}</div>
          <div className={`stat-grid two ${styles.estimateStats}`}>
            <Stat label={t("预计日收益", "Estimated daily mining")} value={estimate.paybackDays === null ? "—" : t(`${fmt(estimate.silPerDay, 1)} SIL / 天`, `${fmt(estimate.silPerDay, 1)} SIL / day`)} />
            <Stat label={t("SIL 回本周期", "SIL break-even")} value={estimate.paybackDays === null ? "—" : t(`${fmt(estimate.paybackDays, 2)} 天`, `${fmt(estimate.paybackDays, 2)} d`)} />
          </div>
          <p className={styles.estimateNote}>{t("沙盒估算，假设流片成功、按当前排放及竞争算力计算。MPW 已扣房东分成。回本含流片、补料和按面值计入的重铸信用，未计 OKB/BEM、未来算力衰减及一次性收入。", "Sandbox estimate for a successful chip at current emissions and competing hashrate. MPW is net of landlord share. Payback covers fabrication, shortages, and reforge credit at face value. It excludes OKB/BEM, future decay, and one-off rewards.")}</p>
        </div>
        <details className={styles.advanced}>
          <summary><SlidersHorizontal size={15} aria-hidden="true" />{t("高级电路参数（可选）", "Advanced circuit settings (optional)")}<ChevronDown size={15} aria-hidden="true" /></summary>
          <div className={styles.advancedBody}>
            <NanometerLadder selected={node} redline={state.redline} choose={chooseAdvancedNode} />
            <label className="field">{t("设计输入", "Design input")}
              <select value={blueprintId} onChange={(event) => { setBlueprintId(event.target.value); setPreset("custom"); }}>
                <option value="">{t("当前设计", "Current design")}</option>
                {state.blueprints.filter((entry) => entry.owned).map((entry) => <option key={entry.id} value={entry.id}>{entry.title}</option>)}
              </select>
            </label>
            <div className="fields-3">
              <label className="field">{t("电路门数", "Circuit gates")}<input type="number" min={1} max={10000} value={design.gates} disabled={Boolean(blueprint)} onChange={(event) => setMetric("gates", Number(event.target.value))} required /></label>
              <label className="field">{t("逻辑深度", "Logic depth")}<input type="number" min={1} max={10000} value={design.depth} disabled={Boolean(blueprint)} onChange={(event) => setMetric("depth", Number(event.target.value))} required /></label>
              <label className="field">{t("相对面积", "Relative area")}<input type="number" min={1} max={10000} value={design.area} disabled={Boolean(blueprint)} onChange={(event) => setMetric("area", Number(event.target.value))} required /></label>
            </div>
            <div className="check-grid">
              <label className="check-card"><input type="checkbox" checked={calibrate} aria-describedby={checkout.problem === "missing-calibration" ? "fab-checkout-problem" : undefined} onChange={(event) => setCalibrationChoice(event.target.checked)} /><span><strong>{t("EDA 校准", "EDA calibration")}</strong><small>{t(`消耗一份校准，良率提高至 100% · 库存 ${state.materials.EDACalib}`, `Use one calibration for 100% yield · ${state.materials.EDACalib} in stock`)}</small></span></label>
              <label className="check-card"><input type="checkbox" checked={mpw} onChange={(event) => setMpw(event.target.checked)} /><span><strong>{t("通过 MPW 挂载", "Mount via MPW")}</strong><small>{t("开放制程挂载可达 60% 含金率", "Open nodes reach 60% backing when mounted")}</small></span></label>
            </div>
          </div>
        </details>
      </form>
    </section>

    <details className={`surface tool-panel ${styles.exchange}`}>
      <summary><ShoppingBasket size={16} aria-hidden="true" />{t("材料现货市场（进阶交易）", "Materials exchange (advanced)")}<ChevronDown size={15} aria-hidden="true" /></summary>
      <div className="inventory-list">
        {MATERIALS.map((material) => <div className="inventory-row" key={material.id}>
          <div><strong>{t(materialNames[material.key], material.name)}</strong><small>{t(`库存 ${state.materials[material.key]}`, `${state.materials[material.key]} in inventory`)}</small></div>
          {material.key === "Scrap"
            ? <button type="button" className="button button-secondary" onClick={() => dispatch({ type: "CRAFT" })}>{t("合成 EDA", "Craft EDA")} <ArrowDownRight size={14} /></button>
            : <button type="button" className="button button-secondary" onClick={() => dispatch({ type: "BUY_MATERIAL", material: material.key })}>{t("购买", "Buy")} · {fmt(materialQuote(state, material.key))} SIL</button>}
        </div>)}
      </div>
    </details>
    </div>

    <section className="surface tool-panel"><SectionTitle icon={PackageOpen} title={t("创世入门包", "Genesis starter pack")} description={t("4 个标准单元和 1 张光掩模，沙盒实收进入模拟外部金库。", "Four standard cells and one photomask. Demo purchase deposits go to the simulated external vault.")} action={<span className={`tiny-caption ${starterOpen ? "" : "amber-text"}`}>{starterOpen ? t("7 天开放期", "7-DAY WINDOW") : t("开放期已结束", "WINDOW CLOSED")}</span>} /><div className="inline-actions"><button type="button" disabled={!starterOpen} className="button button-secondary" onClick={() => dispatch({ type: "STARTER_PACK", asset: "OKB" })}>{STARTER_PRICES.OKB} OKB</button><button type="button" disabled={!starterOpen} className="button button-secondary" onClick={() => dispatch({ type: "STARTER_PACK", asset: "BEM" })}>{STARTER_PRICES.BEM} BEM</button><span className="quiet">{t("沙盒余额", "Demo balances")} {fmt(state.okb, 4)} OKB · {fmt(state.bem)} BEM</span></div></section>

    <section className="surface tool-panel">
      <SectionTitle icon={Layers3} title={t("我的芯片", "My fabricated chips")} description={t("可选择重铸、72 小时退火或销毁 15% 后立即取回锁定的 SIL。", "Recover locked SIL through reforge, 72-hour annealing, or an instant exit with a 15% burn.")} action={<span className="mode-tag"><FlaskConical size={13} /> {fmt(state.reforgeCredit)} SIL {t("重铸信用", "reforge credit")}</span>} />
      {myChips.length === 0 && <Empty>{t("流片后可在这里查看芯片贡献和熔炼选项。", "Fabricate a chip to inspect its contribution and melt options.")}</Empty>}
      <div className="chip-grid">{myChips.map((chip) => <article
        className="inner-card chip-card"
        key={chip.id}
        data-chip-node={chip.node}
        data-fab-enter={newChip?.id === chip.id ? (chip.node >= BLACKBOX_NODE ? "blackbox" : "open") : undefined}
      >
        <div className="card-heading"><div><h3>{chip.title}</h3><span>{NODES[chip.node]?.nm}nm · {t(`${chip.gates} 门`, `${chip.gates} gates`)}</span></div><span className={`mode-tag ${chip.status === "slashed" ? "danger" : chip.status === "annealing" ? "amber-tag" : ""}`}>{t(chipStatuses[chip.status], chip.status)}</span></div>
        <div className="stat-grid two"><Stat label={t("锁定的 SIL", "Locked SIL")} value={fmt(chip.lockedSil)} /><Stat label={t("算力", "Hashrate")} value={`${fmt(chipHashrate(state, chip))} H/s`} /></div>
        {chip.status === "active" && chip.blackbox && <ChipShieldTools
          deadline={chip.shieldUntil}
          now={state.now}
          inventory={state.materials.MetalShield}
          auditable={chip.node > state.redline}
          onCharge={() => dispatch({ type: "CHARGE_METAL_SHIELD", chipId: chip.id })}
        />}
        {chip.status === "active" && <div className="inline-actions small-actions"><button className="button button-secondary" onClick={() => dispatch({ type: "MELT", chipId: chip.id, path: "reforge" })}>{t("重铸 · 0%", "Reforge · 0%")}</button><button className="button button-secondary" onClick={() => dispatch({ type: "MELT", chipId: chip.id, path: "anneal" })}><Timer size={14} /> {t("退火 · 72h", "Anneal · 72h")}</button><button className="button button-danger" onClick={() => dispatch({ type: "MELT", chipId: chip.id, path: "instant" })}>{t("立即熔炼 · 15%", "Instant · 15%")}</button></div>}
        {chip.status === "annealing" && <div className="inline-actions small-actions">{state.now < chip.unlockAt && <button className="button button-secondary" onClick={() => dispatch({ type: "ADVANCE", seconds: Math.ceil(chip.unlockAt - state.now) })}><Clock3 size={14} /> {t("推进至解锁", "Advance to unlock")}</button>}<button className="button button-primary" disabled={state.now < chip.unlockAt} onClick={() => dispatch({ type: "CLAIM_MELT", chipId: chip.id })}>{t("领取已解锁 SIL", "Claim unlocked SIL")}</button></div>}
      </article>)}</div>
    </section>

    <section className="surface tool-panel" id="tct1-settlement" tabIndex={-1}>
      <SectionTitle icon={Pickaxe} title={t("挖矿与分红结算", "Mining settlement")} description={t("分别查看普通挖矿池和 TCT1 分红余额。", "Inspect ordinary mining and TCT1 dividend balances.")} action={<Boxes size={20} className="quiet" />} />
      <div className="stat-grid four" aria-label={t("普通挖矿", "Ordinary mining")} role="group">
        <Stat label={t("活跃算力", "Active hashrate")} value={`${fmt(state.hashrate)} H/s`} />
        <Stat label={t("普通挖矿池", "Ordinary mining pool")} value={`${fmt(state.miningPool)} SIL`} />
        <Stat label={t("待领取母板挖矿奖励", "Pending board mining")} value={`${fmt(state.boardPending)} SIL`} />
        <Stat label={t("待领取 MPW 挖矿分成", "Pending MPW mining share")} value={`${fmt(state.mpwPending)} SIL`} />
      </div>
      <div className="form-separated" aria-labelledby="test1-dividend-heading" role="group">
        <h3 className="mb-2 text-sm font-semibold" id="test1-dividend-heading">{t("TCT1 SIL 分红", "TCT1 SIL dividends")}</h3>
        <div className="stat-grid two">
          <Stat label={t("TCT1 分红池", "TCT1 dividend pool")} value={`${fmt(state.tct1DividendPool)} SIL`} />
          <Stat label={t("待领取 TCT1 分红", "Pending TCT1 dividends")} value={`${fmt(state.tct1DividendPending)} SIL`} />
        </div>
      </div>
      <div className="inline-actions">
        <button type="button" className="button button-secondary" onClick={() => dispatch({ type: "ADVANCE", seconds: DAY })}><Clock3 size={15} /> {t("推进 24 小时", "Advance 24h")}</button>
        <button type="button" className="button button-primary" onClick={() => dispatch({ type: "CLAIM_MINING" })}><Vault size={15} /> {t("领取挖矿奖励与分红", "Claim mining and dividends")}</button>
      </div>
    </section>
  </div>;
}

function ChipShieldTools({ deadline, now, inventory, auditable, onCharge }: { deadline: number; now: number; inventory: number; auditable: boolean; onCharge: () => void }) {
  const { t } = useLocale();
  const [shieldAttempt, setShieldAttempt] = useState<ShieldAttempt | null>(null);
  const remaining = Math.min(SHIELD_MAX_SECONDS, Math.max(0, deadline - now));
  const active = remaining > 0;
  const atLimit = remaining >= SHIELD_MAX_SECONDS;
  const chargeConfirmed = shieldAttempt && deadline > shieldAttempt.previousDeadline;
  const limitHours = SHIELD_MAX_SECONDS / 3_600;
  const chargeHours = SHIELD_CHARGE_SECONDS / 3_600;
  const status = active
    ? t("护盾生效中 · 剩余", "Shield active · Time remaining")
    : auditable
      ? t("未防护 · 易受 IRIS 审计", "Unshielded · Exposed to IRIS audits")
      : t("未防护", "Unshielded");

  useEffect(() => {
    if (!shieldAttempt) return;
    const timeout = window.setTimeout(() => setShieldAttempt(null), SHIELD_RIPPLE_MS);
    return () => window.clearTimeout(timeout);
  }, [shieldAttempt]);

  return <div className="chip-shield-tools" data-shield-ripple={chargeConfirmed ? "active" : undefined}>
    {chargeConfirmed && <span key={shieldAttempt.sequence} className="chip-shield-ripple" aria-hidden="true" />}
    <div className="chip-shield-status">
      {active ? <ShieldCheck size={15} aria-hidden="true" /> : <Shield size={15} aria-hidden="true" />}
      <span>{status}</span>
      {active && <ShieldCountdown seconds={remaining} />}
    </div>
    <div
      className="chip-shield-meter"
      role="meter"
      aria-label={t("金属护盾剩余时间", "Metal Shield time remaining")}
      aria-valuemin={0}
      aria-valuemax={SHIELD_MAX_SECONDS}
      aria-valuenow={remaining}
      aria-valuetext={t(`剩余 ${fmt(remaining / 3_600, 1)} 小时，上限 ${limitHours} 小时`, `${fmt(remaining / 3_600, 1)} hours remaining of ${limitHours} hours`)}
    >
      <span className="chip-shield-meter-fill" style={{ width: `${100 * remaining / SHIELD_MAX_SECONDS}%` }} aria-hidden="true" />
    </div>
    <div className="inline-actions small-actions">
      <button type="button" className="button button-secondary" disabled={inventory < 1 || atLimit} onClick={() => {
        setShieldAttempt((previous) => ({ previousDeadline: deadline, sequence: (previous?.sequence ?? 0) + 1 }));
        onCharge();
      }}>
        {t(`充能金属护盾 (+${chargeHours}h)`, `Charge Metal Shield (+${chargeHours}h)`)}
      </button>
      <small className="quiet">{t(
        `每次 1 份 · 库存 ${inventory} · 防护上限 ${limitHours}h`,
        `1 per charge · ${inventory} in stock · ${limitHours}h cap`,
      )}</small>
    </div>
  </div>;
}
