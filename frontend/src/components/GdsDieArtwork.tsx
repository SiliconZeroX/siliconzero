import { type ReactNode, useId, useMemo } from "react";

export const GDS_DIE_SIZE = { width: 840, height: 460 } as const;
export const GDS_DIE_BOUNDS = { x: 82, y: 70, width: 676, height: 318 } as const;
export const GDS_DIE_ZONES = [
  { id: "alu", x: 119, y: 100, width: 161, height: 110 },
  { id: "tap", x: 119, y: 220, width: 161, height: 130 },
  { id: "nand", x: 296, y: 100, width: 320, height: 250 },
  { id: "sram", x: 632, y: 100, width: 91, height: 134 },
  { id: "io", x: 632, y: 245, width: 91, height: 105 },
] as const;

export type GdsZoneId = typeof GDS_DIE_ZONES[number]["id"];
type Zone = typeof GDS_DIE_ZONES[number];
type Metal = "metal1" | "metal2" | "metal3";

export interface GdsDieArtworkProps {
  mode: "open" | "infrared";
  layers: Readonly<Record<Metal, boolean>>;
  gates: number;
  blackbox: boolean;
  labels: Readonly<Record<GdsZoneId, string>>;
  className?: string;
}

const COLOR = {
  background: "var(--gds-bg, #09141d)",
  substrate: "var(--gds-substrate, #132b39)",
  border: "var(--gds-border, #457577)",
  teal: "var(--gds-teal, #67e0c8)",
  gold: "var(--gds-gold, #eac37e)",
  violet: "var(--gds-violet, #9997df)",
  label: "var(--gds-label, #d7ede9)",
};

const ZONE_ACCENTS: Record<GdsZoneId, string> = {
  alu: COLOR.teal, tap: COLOR.gold, nand: COLOR.teal, sram: COLOR.violet, io: COLOR.gold,
};

const DIE_OUTLINE = "M82 87 99 70H741L758 87V371L741 388H99L82 371Z";
const PERIMETER = "M55 72 76 51H764L785 72V389L764 410H76L55 389Z";
const INNER_RAIL = "M94 94 108 82H732L746 94V364L732 376H108L94 364Z";
const COLUMNS = 24;
const ROWS = 14;
const GATE_CELLS = COLUMNS * ROWS;

const SIGNALS = [
  { metal: "metal1", color: COLOR.teal, path: "M94 166H111L122 177H160L168 169H258L272 155H303L316 142H442" },
  { metal: "metal2", color: COLOR.gold, path: "M96 317H128L138 307H160L174 293H234L244 303H270L288 321H364L383 302H474" },
  { metal: "metal2", color: COLOR.gold, path: "M746 209H710L698 197H659L646 184H618L598 204H523L507 220H455" },
  { metal: "metal3", color: COLOR.violet, path: "M595 84V123L579 139V236L596 253V337L618 359H660L675 344H718L739 323" },
] as const;

function bankPath(index: number, x: number, y: number) {
  const span = 28 + index % 3 * 4;
  return `M${x} ${y} h${span} l5 -5 h12 l5 5 h19 l7 7 h15`;
}

function gateAccents(gates: number) {
  const count = Number.isFinite(gates) ? Math.max(0, Math.min(GATE_CELLS, Math.floor(gates))) : 0;
  const teal = [];
  const gold = [];
  for (let index = 0; index < count; index++) {
    // The stride visits each cell once and keeps the active banks spread over the die.
    const cell = (index * 73 + 29) % GATE_CELLS;
    const x = 311 + cell % COLUMNS * 12;
    const y = 134 + Math.floor(cell / COLUMNS) * 14;
    teal.push(`M${x} ${y}h7v6h-7z`);
    if (index % 6 === 0) gold.push(`M${x + 6} ${y + 8}h2v2h-2z`);
  }
  return { count, teal: teal.join(""), gold: gold.join("") };
}

function Fiducials() {
  return <g fill="none" stroke={COLOR.teal} strokeWidth="0.85" opacity="0.75">
    {[[47, 45], [793, 45], [47, 415], [793, 415]].map(([x, y]) => (
      <g key={`${x}-${y}`} transform={`translate(${x} ${y})`}>
        <path d="M-10 0h6m8 0h6M0 -10v6m0 8v6" />
        <circle r="4" opacity="0.55" />
        <circle r="0.8" fill={COLOR.teal} />
      </g>
    ))}
    <path d="M420 38v7m-4 -4h8M420 415v7m-4 -4h8M43 230h6m742 0h6" opacity="0.64" />
  </g>;
}

function PadRing({ metal }: { metal: Metal }) {
  if (metal === "metal3") return null;
  const gold = metal === "metal2";
  const paint = gold ? COLOR.gold : COLOR.teal;
  return <g fill={paint} stroke={paint} strokeWidth="0.75">
    {Array.from({ length: 41 }, (_, index) => {
      if ((index % 4 !== 1) !== gold) return null;
      const x = 102 + index * 15.9;
      const h = index % 5 === 0 ? 6.3 : 4.4;
      const w = index % 5 === 0 ? 8 : 5.2;
      return <g key={index} opacity={index % 5 === 0 ? .88 : .54}>
        <rect x={x} y={62 - h} width={w} height={h} rx=".8" /><rect x={x} y="398" width={w} height={h} rx=".8" />
        <path d={`M${x + w / 2} 62v5m0 326v5`} opacity=".46" />
      </g>;
    })}
    {Array.from({ length: 18 }, (_, index) => {
      if ((index % 3 !== 0) !== gold) return null;
      const y = 91 + index * 16;
      const w = index % 4 === 0 ? 7.2 : 5.2;
      return <g key={index} opacity={index % 4 === 0 ? .82 : .52}>
        <rect x={69 - w} y={y} width={w} height="4.5" rx=".7" />
        <rect x="771" y={y} width={w} height="4.5" rx=".7" />
        <path d={`M69 ${y + 2.25}h7m688 0h7`} opacity=".5" />
      </g>;
    })}
  </g>;
}

function ZoneFrame({ zone }: { zone: Zone }) {
  const { id, x, y, width, height } = zone;
  const tint = ZONE_ACCENTS[id];
  return <g className="gds-die-zone" data-zone={id}>
    <rect x={x} y={y} width={width} height={height} rx="3" fill="#0d1e2a" stroke={tint} strokeOpacity=".43" />
    <rect x={x + 1} y={y + 1} width={width - 2} height={height - 2} rx="2" fill={tint} opacity=".065" />
    <path d={`M${x + 1} ${y + 19}h${width - 2}m${2 - width} ${height - 24}h${width - 2}`} stroke={tint} opacity=".19" />
    <path d={`M${x + 1} ${y + 11}v-10h14M${x + width - 1} ${y + height - 11}v10h-14`} fill="none" stroke={tint} strokeOpacity=".76" />
  </g>;
}

function MetalGroup({ layer, active, children }: { layer: Metal; active: boolean; children: ReactNode }) {
  return <g className="gds-die-metal" data-layer={layer} data-active={active} opacity={active ? 1 : 0}>{children}</g>;
}

export function GdsDieArtwork({ mode, layers, gates, blackbox, labels, className }: GdsDieArtworkProps) {
  const id = useId();
  const url = (name: string) => `url(#${id}-${name})`;
  const { count, teal, gold } = useMemo(() => gateAccents(gates), [gates]);

  return <svg
    className={className ? `gds-die-artwork ${className}` : "gds-die-artwork"}
    viewBox={`0 0 ${GDS_DIE_SIZE.width} ${GDS_DIE_SIZE.height}`}
    width="100%" height="100%" preserveAspectRatio="xMidYMid meet"
    data-mode={mode} data-blackbox={blackbox} aria-hidden="true" focusable="false"
  >
    <defs>
      <linearGradient id={`${id}-stage`} x2="1" y2="1" gradientUnits="objectBoundingBox">
        <stop stopColor={COLOR.background} /><stop offset="1" stopColor="#050c13" />
      </linearGradient>
      <linearGradient id={`${id}-die`} x2="1" y2="1" gradientUnits="objectBoundingBox">
        <stop stopColor={COLOR.substrate} /><stop offset=".7" stopColor={COLOR.background} /><stop offset="1" stopColor={COLOR.substrate} />
      </linearGradient>
      <pattern id={`${id}-grid`} width="20" height="20" patternUnits="userSpaceOnUse">
        <path d="M20 0H0V20" fill="none" stroke={COLOR.border} strokeWidth=".55" opacity=".24" />
        <circle cx="0.8" cy="0.8" r=".7" fill={COLOR.border} opacity=".38" />
      </pattern>
      <pattern id={`${id}-logic`} width="17" height="16" patternUnits="userSpaceOnUse" x="128" y="124">
        <path d="M0 6h5l3 -3h4l4 4M0 13h4l5 -5h8M2 16V9m11 7v-4" fill="none" stroke={COLOR.teal} strokeWidth=".6" strokeOpacity=".58" />
        <path d="M6 9h3v3H6zM12 1h2v2h-2z" fill={COLOR.teal} opacity=".41" />
      </pattern>
      <pattern id={`${id}-register`} width="10" height="8" patternUnits="userSpaceOnUse">
        <path d="M0 1h10M2 3h5v3H2zM8 2v6" fill="none" stroke={COLOR.gold} strokeWidth=".55" opacity=".48" />
      </pattern>
      <pattern id={`${id}-nand`} width="12" height="14" patternUnits="userSpaceOnUse" x="309" y="132">
        <path d="M1 1h9v10H1zM3 3h5v5H3zM0 12h12m-2 0v2" fill="none" stroke={COLOR.teal} strokeWidth=".55" opacity=".43" />
        <path d="M3 8h2v2H3zM9 3h1v3H9z" fill={COLOR.teal} opacity=".28" />
      </pattern>
      <pattern id={`${id}-memory`} width="8" height="6" patternUnits="userSpaceOnUse" x="642" y="128">
        <path d="M1 1h5v3H1zM0 5h8m0 -5v5" fill="none" stroke={COLOR.violet} strokeWidth=".45" opacity=".64" />
      </pattern>
      <pattern id={`${id}-hex`} width="27" height="31.2" patternUnits="userSpaceOnUse">
        <path d="M4.5 7.8 9 0h9l4.5 7.8-4.5 7.8H9Zm13.5 7.8 4.5-7.8h9l4.5 7.8-4.5 7.8h-9ZM-9 15.6l4.5-7.8h9L9 15.6l-4.5 7.8h-9Zm13.5 7.8 4.5-7.8h9l4.5 7.8-4.5 7.8H9Z" fill="none" stroke={COLOR.violet} strokeWidth=".72" />
      </pattern>
      <clipPath id={`${id}-die-clip`}><path d={DIE_OUTLINE} /></clipPath>
    </defs>

    <path d="M0 0h840v460H0z" fill={url("stage")} />
    <path d="M21 24h798v412H21z" fill={url("grid")} />
    <path d={PERIMETER} fill="#102431" fillOpacity=".54" stroke={COLOR.border} strokeOpacity=".52" />
    <path d="M62 75 80 57h680l18 18v311l-18 18H80l-18-18Z" fill="none" stroke={COLOR.border} strokeOpacity=".32" />
    <path d={DIE_OUTLINE} fill={url("die")} stroke={COLOR.border} strokeWidth="1.4" />
    <path d={INNER_RAIL} fill="none" stroke={COLOR.teal} strokeOpacity=".44" strokeWidth=".85" />
    <path d="M102 91h16m602 0h18M102 368h16m602 0h18" fill="none" stroke={COLOR.gold} strokeOpacity=".58" />
    <Fiducials />
    {GDS_DIE_ZONES.map((zone) => <ZoneFrame key={zone.id} zone={zone} />)}

    <MetalGroup layer="metal1" active={layers.metal1}>
      <PadRing metal="metal1" />
      <rect x="128" y="124" width="143" height="76" fill={url("logic")} />
      <path d="M128 196h30l17-17h37l14-14h36M128 148h20l16-16h23l13 13h41l19-19" fill="none" stroke={COLOR.teal} strokeWidth="1.1" opacity=".79" />
      <path d="M131 188h26l9-9m43-15h20l7-7h32" fill="none" stroke={COLOR.gold} strokeWidth=".75" opacity=".39" />
      <rect x="308" y="131" width="291" height="197" fill={url("nand")} />
      <g data-gate-accents={count}>
        <path d={teal} fill={COLOR.teal} opacity=".47" />
        <path d={gold} fill={COLOR.gold} opacity=".88" />
      </g>
      <path d="M305 128h297v203m-297-203v203h297m-222-199v194m72-194v194m72-194v194" fill="none" stroke={COLOR.teal} strokeWidth=".7" opacity=".46" />
      <path d="M302 204h303m-303 54h303" stroke={COLOR.teal} strokeWidth=".6" opacity=".29" />
      <path d="M133 239h116l16 16v72l-11 11H135l-7-7v-86Z" fill="none" stroke={COLOR.teal} opacity=".23" strokeWidth=".7" />
    </MetalGroup>

    <MetalGroup layer="metal2" active={layers.metal2}>
      <PadRing metal="metal2" />
      {[135, 181, 229].map((x, index) => <g key={x} transform={`translate(${x} 252)`}>
        <rect width={index === 1 ? 32 : 28} height={index === 1 ? 48 : 38} rx="1" fill={url("register")} stroke={COLOR.gold} strokeOpacity=".52" strokeWidth=".65" />
        <path d="M2 -5h24m-24 50h24M11 0v-5m7 0v5" fill="none" stroke={COLOR.gold} strokeWidth=".8" opacity=".66" />
        <path d="M0 16h-6m6 8h-6m34-8h6m-6 8h6" fill="none" stroke={COLOR.teal} strokeWidth=".7" opacity=".62" />
      </g>)}
      {[302, 309, 317, 325, 331].map((y, index) => (
        <path key={y} d={bankPath(index, 132, y)} stroke={COLOR.gold} strokeWidth=".75" strokeOpacity=".61" fill="none" />
      ))}
      <path d="M642 264h18l6 6v48l9 9h37m-70-44h15l8 8h45m-68 11h14l8 8h47m-69 10h14l8 8h45" stroke={COLOR.gold} strokeWidth=".95" opacity=".6" fill="none" />
      {[269, 280, 291, 302, 313, 324, 335].map((y, index) => (
        <rect key={y} x={index % 2 ? 699 : 704} y={y} width={index % 2 ? 13 : 8} height="3" rx=".6" fill={COLOR.gold} opacity=".55" />
      ))}
      <path d="M114 92H715M115 360h603M287 104v244m337-244v245" stroke={COLOR.gold} strokeWidth=".63" opacity=".44" fill="none" />
    </MetalGroup>

    <MetalGroup layer="metal3" active={layers.metal3}>
      <rect x="642" y="126" width="71" height="94" fill={url("memory")} />
      <path d="M642 125h71m-71 31h71m-71 17h71m-71 17h71m-71 17h71m-71 15h71m-35-97v97" stroke={COLOR.violet} strokeWidth=".7" opacity=".68" fill="none" />
      <path d="M643 228h65l10 10v110m-116-218 24-24v247m-340-232 9-9v-17m-9 98 9 9v151m328-7-8 8H288" fill="none" stroke={COLOR.violet} strokeWidth=".85" opacity=".53" />
      <path d="M98 224h12l11-11H264l16-16m-186 149h27l12 12h123l26-26m460-211h-13l-6 6m18 118h-14l-6 6h-92" fill="none" stroke={COLOR.violet} strokeWidth=".7" opacity=".61" />
      {[[109, 224], [124, 213], [268, 213], [284, 196], [295, 202], [288, 353], [625, 106], [626, 345], [642, 126], [675, 173], [713, 191], [718, 237], [730, 245]].map(([x, y]) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} r="1.7" fill={COLOR.background} stroke={COLOR.violet} strokeWidth=".8" opacity=".86" />
      ))}
    </MetalGroup>

    {SIGNALS.map(({ metal, color, path }, index) => (
      <g key={path} className="gds-die-metal" data-layer={metal} data-active={layers[metal]} opacity={layers[metal] ? 1 : 0}>
        <path d={path} fill="none" stroke={color} strokeWidth=".95" strokeOpacity=".54" strokeLinejoin="round" />
        <path d={path} className="gds-die-signal" data-signal={index + 1} pathLength="100" strokeDasharray="6 94" stroke={color} strokeWidth="1.65" strokeLinecap="round" fill="none" opacity=".84" />
      </g>
    ))}

    {blackbox && <g clipPath={url("die-clip")} className="gds-die-blackbox">
      <path d={DIE_OUTLINE} fill={url("hex")} opacity=".15" />
      <path d="M613 91h109l10 10v126m-599 115-11-11v-51" fill="none" stroke={COLOR.violet} strokeWidth="1.1" strokeOpacity=".58" strokeDasharray="4 4" />
    </g>}

    <g fill={COLOR.label} fontFamily="IBM Plex Mono, ui-monospace, monospace" fontSize="10" fontWeight="600" letterSpacing=".45">
      {GDS_DIE_ZONES.map(({ id: zoneId, x, y }) => <text key={zoneId} x={x + 8} y={y + 13}>{labels[zoneId]}</text>)}
    </g>
  </svg>;
}
