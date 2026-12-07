import { Crosshair, Layers3, ScanLine } from "lucide-react";
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { useLocale } from "@/lib/locale";
import { GDS_DIE_BOUNDS, GDS_DIE_SIZE, GDS_DIE_ZONES, GdsDieArtwork } from "./GdsDieArtwork";
import styles from "./GdsMicroscopeCanvas.module.css";

export type GdsMicroscopeProof = { tokenId: string; nand: number; depth: number };

const METALS = [
  { id: "metal1", label: "Metal1" },
  { id: "metal2", label: "Metal2" },
  { id: "metal3", label: "Metal3" },
] as const;
const ALL_ON = { metal1: true, metal2: true, metal3: true };
const SAMPLE_NAND = 96;
const MICRONS_PER_UNIT = 0.1;
const PROBE_HUD_SIZE = { width: 153, height: 52 };
const CENTER = { x: GDS_DIE_SIZE.width / 2, y: GDS_DIE_SIZE.height / 2 };
type Point = typeof CENTER;
type LensMode = "open" | "infrared";

function inside(point: Point, box: Point & { width: number; height: number }) {
  return point.x >= box.x && point.x <= box.x + box.width &&
    point.y >= box.y && point.y <= box.y + box.height;
}

function areaAt(point: Point) {
  return GDS_DIE_ZONES.find((zone) => inside(point, zone))?.id ??
    (inside(point, GDS_DIE_BOUNDS) ? "die" : "stage");
}

function coordinates(point: Point) {
  return `X ${(point.x * MICRONS_PER_UNIT).toFixed(1)} μm · Y ${(point.y * MICRONS_PER_UNIT).toFixed(1)} μm`;
}

function withinBoard(point: Point) {
  return {
    x: Math.max(0, Math.min(GDS_DIE_SIZE.width, point.x)),
    y: Math.max(0, Math.min(GDS_DIE_SIZE.height, point.y)),
  };
}

export const GdsMicroscopeCanvas = memo(function GdsMicroscopeCanvas({ proof }: { proof?: GdsMicroscopeProof }) {
  const { t } = useLocale();
  const titleId = useId();
  const instructionsId = useId();
  const [mode, setMode] = useState<LensMode>("open");
  const [layers, setLayers] = useState(ALL_ON);
  const visibleLayers = METALS.filter(({ id }) => layers[id]);
  const infrared = mode === "infrared";
  const areaLabels = useMemo(() => ({
    alu: t("PQC 格密码算术单元", "PQC-LATTICE ALU"),
    tap: t("TAP-721 网表校验", "TAP-721 VERIFIER"),
    nand: t("NAND 核心阵列", "NAND CORE ARRAY"),
    sram: "SRAM",
    io: t("I/O 总线", "I/O BUS"),
    die: t("芯片基底", "Die substrate"),
    stage: t("载物台", "Stage"),
  }), [t]);

  const board = useRef<HTMLDivElement>(null);
  const reticle = useRef<HTMLDivElement>(null);
  const position = useRef<HTMLSpanElement>(null);
  const area = useRef<HTMLSpanElement>(null);
  const floatingHud = useRef<HTMLDivElement>(null);
  const floatingPosition = useRef<HTMLSpanElement>(null);
  const floatingArea = useRef<HTMLSpanElement>(null);
  const keyboardReading = useRef<HTMLSpanElement>(null);
  const probe = useRef<Point>(CENTER);
  const latestPointer = useRef<Point>(CENTER);
  const frame = useRef<number | null>(null);

  const writeProbe = useCallback((next: Point, announce = false, bounds = board.current?.getBoundingClientRect()) => {
    if (!bounds?.width || !bounds.height) return;
    probe.current = next;
    const x = next.x / GDS_DIE_SIZE.width * bounds.width;
    const y = next.y / GDS_DIE_SIZE.height * bounds.height;
    if (reticle.current) reticle.current.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    if (floatingHud.current) {
      const gap = 13;
      const right = x + gap;
      const lower = y + gap;
      const left = right + PROBE_HUD_SIZE.width + 4 > bounds.width ? x - PROBE_HUD_SIZE.width - gap : right;
      const top = lower + PROBE_HUD_SIZE.height + 4 > bounds.height ? y - PROBE_HUD_SIZE.height - gap : lower;
      floatingHud.current.style.transform = `translate3d(${Math.max(4, left)}px, ${Math.max(4, top)}px, 0)`;
    }
    const reading = coordinates(next);
    const currentArea = areaAt(next);
    const areaText = areaLabels[currentArea];
    if (position.current) position.current.textContent = reading;
    if (floatingPosition.current) floatingPosition.current.textContent = reading;
    if (floatingArea.current) floatingArea.current.textContent = areaText;
    if (area.current) {
      area.current.textContent = areaText;
      area.current.dataset.zone = currentArea;
    }
    if (announce && keyboardReading.current) keyboardReading.current.textContent = `${reading} · ${areaText}`;
  }, [areaLabels]);

  useEffect(() => {
    const element = board.current;
    if (!element) return;
    writeProbe(probe.current);
    const observer = new ResizeObserver(() => writeProbe(probe.current));
    observer.observe(element);
    return () => {
      observer.disconnect();
      if (frame.current !== null) window.cancelAnimationFrame(frame.current);
      frame.current = null;
    };
  }, [writeProbe]);

  function moveWithPointer(event: PointerEvent<HTMLDivElement>) {
    latestPointer.current = { x: event.clientX, y: event.clientY };
    if (frame.current !== null) return;
    frame.current = window.requestAnimationFrame(() => {
      frame.current = null;
      const bounds = board.current?.getBoundingClientRect();
      if (!bounds?.width || !bounds.height) return;
      const next = withinBoard({
        x: (latestPointer.current.x - bounds.left) / bounds.width * GDS_DIE_SIZE.width,
        y: (latestPointer.current.y - bounds.top) / bounds.height * GDS_DIE_SIZE.height,
      });
      writeProbe(next, false, bounds);
    });
  }

  function moveWithKeyboard(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.shiftKey ? 40 : 10;
    const { x, y } = probe.current;
    let next: Point;
    switch (event.key) {
      case "ArrowLeft": next = { x: x - step, y }; break;
      case "ArrowRight": next = { x: x + step, y }; break;
      case "ArrowUp": next = { x, y: y - step }; break;
      case "ArrowDown": next = { x, y: y + step }; break;
      case "Home": next = CENTER; break;
      default: return;
    }
    event.preventDefault();
    if (frame.current !== null) window.cancelAnimationFrame(frame.current);
    frame.current = null;
    writeProbe(withinBoard(next), true);
  }

  return <section className={styles.panel} data-gds-microscope data-gds-mode={mode} aria-labelledby={titleId}>
    <header className={styles.header}>
      <div className={styles.titleRow}>
        <div className={styles.emblem}><ScanLine size={18} aria-hidden="true" /></div>
        <div>
          <h2 id={titleId}>{t("GDSII 显微镜", "GDSII Microscope")}</h2>
          <p>{t("切换镜头与金属层，检查芯片示意布局", "Inspect a schematic die with two lenses and three metal layers")}</p>
        </div>
      </div>
      <div className={styles.modes} role="group" aria-label={t("显微镜模式", "Microscope mode")}>
        <button type="button" aria-pressed={!infrared} onClick={() => setMode("open")}>{t("25nm 开源透视", "25nm Open Silicon")}</button>
        <button type="button" aria-pressed={infrared} onClick={() => setMode("infrared")}>{t("7nm / 2nm 黑盒红外", "7nm / 2nm Infrared")}</button>
      </div>
    </header>
    <div className={styles.viewer}>
      <div className={styles.topHud}>
        <span className={styles.modeStatus}><i aria-hidden="true" />{infrared ? t("红外示意", "Infrared schematic") : t("可见光示意", "Visible-light schematic")}</span>
        <span className={styles.risk} data-gds-risk>
          {infrared ? t("黑盒 · 可接受 IRIS 审计", "Blackbox · Eligible for IRIS audit") : t("开放制程 · 无 IRIS 开盖风险", "Open process · No IRIS decap risk")}
        </span>
        <span className={styles.proof} data-gds-proof={proof ? "verified" : "sample"}>
          {proof
            ? t(`SHA-256 已核验 · Test1 #${proof.tokenId} · ${proof.nand} NAND · 深度 ${proof.depth}`, `SHA-256 VERIFIED · Test1 #${proof.tokenId} · ${proof.nand} NAND · Depth ${proof.depth}`)
            : t("示例布局 · 等待 Test1 核验", "Sample layout · Awaiting Test1 verification")}
        </span>
      </div>
      <div
        className={styles.board}
        data-gds-board
        ref={board}
        tabIndex={0}
        role="group"
        aria-label={t("芯片示意布局探针", "Schematic die probe")}
        aria-describedby={instructionsId}
        style={{ aspectRatio: `${GDS_DIE_SIZE.width} / ${GDS_DIE_SIZE.height}` }}
        onPointerMove={moveWithPointer}
        onPointerDown={(event) => {
          if (event.pointerType === "touch") event.currentTarget.dataset.touchProbe = "true";
          moveWithPointer(event);
        }}
        onKeyDown={moveWithKeyboard}
      >
        <GdsDieArtwork mode={mode} layers={layers} gates={proof?.nand ?? SAMPLE_NAND} blackbox={infrared} labels={areaLabels} />
        <div className={styles.scanAperture} aria-hidden="true"><div className={styles.scan} data-gds-scan /></div>
        <div className={styles.reticle} data-gds-reticle ref={reticle} aria-hidden="true"><Crosshair size={27} /></div>
        <div className={styles.probeHud} data-gds-floating-hud ref={floatingHud} aria-hidden="true">
          <span className={styles.coordinate} ref={floatingPosition}>{coordinates(CENTER)}</span>
          <span className={styles.zone} ref={floatingArea}>{areaLabels[areaAt(CENTER)]}</span>
          <span>{visibleLayers.map(({ label }) => label.replace("Metal", "M")).join(" · ") || t("金属层已隐藏", "No metal layers")}</span>
        </div>
      </div>
      <div className={styles.readout}>
        <span className={styles.coordinate} data-gds-coordinates ref={position}>{coordinates(CENTER)}</span>
        <span className={styles.zone} data-gds-zone ref={area}>{areaLabels[areaAt(CENTER)]}</span>
        <span className={styles.layerCount} data-gds-visible-layers={visibleLayers.length}>
          {t(`可见层 ${visibleLayers.length}/${METALS.length}`, `Layers ${visibleLayers.length}/${METALS.length}`)}
        </span>
        <span className="sr-only" role="status" ref={keyboardReading} />
      </div>
    </div>
    <div className={styles.tools}>
      <div className={styles.layerControls} role="group" aria-label={t("金属层可见性", "Metal layer visibility")}>
        <span className={styles.layerTitle}><Layers3 size={15} aria-hidden="true" />{t("金属层", "Metal layers")}</span>
        {METALS.map(({ id, label }) => <button
          key={id}
          type="button"
          data-metal-select={id}
          aria-pressed={layers[id]}
          onClick={() => setLayers((previous) => ({ ...previous, [id]: !previous[id] }))}
        ><i aria-hidden="true" />{label}</button>)}
        <button type="button" data-metal-select="all" aria-pressed={visibleLayers.length === METALS.length} onClick={() => setLayers(ALL_ON)}>
          {t("全层叠加", "All layers")}
        </button>
      </div>
      <p id={instructionsId}>{t("移动或点按定位，方向键微调。μm 坐标为示意。", "Move or tap to place the probe. Use arrow keys to adjust. μm coordinates are illustrative.")}</p>
    </div>
  </section>;
});
