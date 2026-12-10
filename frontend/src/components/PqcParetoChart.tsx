import {
  BubbleController, Chart, LineController, LineElement, LinearScale, PointElement, Tooltip,
  type BubbleDataPoint, type ChartConfigurationCustomTypesPerDataset, type Plugin,
} from "chart.js";
import { memo, useEffect, useMemo, useRef } from "react";
import { useLocale } from "@/lib/locale";
import { dominates, type TrackId } from "@/lib/protocolMath";
import type { Point } from "@/lib/sandboxStore";
import styles from "./PqcParetoChart.module.css";

Chart.register(BubbleController, LineController, LineElement, LinearScale, PointElement, Tooltip);

type Metrics = Pick<Point, "gates" | "depth" | "area">;
type ChartDatum = BubbleDataPoint & { title: string; area: number };
type PlotType = "bubble" | "line";

// Illustrative comparison fixtures. They stay out of the sandbox ledger and scoring.
const BENCHMARKS = {
  pqc: [[86, 34, 125], [108, 27, 112], [131, 21, 144], [158, 17, 172], [178, 14, 201], [140, 32, 165], [192, 24, 238]],
  signer: [[65, 28, 95], [85, 22, 90], [105, 16, 124], [127, 14, 147], [145, 10, 168], [107, 30, 131], [161, 23, 195]],
  pod: [[75, 29, 101], [95, 25, 96], [113, 18, 126], [140, 14, 147], [166, 11, 175], [132, 28, 163], [184, 22, 209]],
  evm: [[103, 36, 132], [124, 28, 123], [149, 22, 152], [173, 18, 175], [192, 14, 208], [155, 34, 187], [210, 25, 236]],
} as const satisfies Record<TrackId, readonly (readonly [number, number, number])[]>;

const BENCHMARK_NAMES = [
  ["串行参考", "Serial reference"],
  ["面积优先", "Area-first"],
  ["均衡设计", "Balanced design"],
  ["交错执行", "Interleaved"],
  ["深度优先", "Depth-first"],
  ["早期基准", "Early baseline"],
  ["宽通道基准", "Wide-lane baseline"],
] as const;

function bubbleRadius(area: number) {
  return Math.max(4, Math.sqrt(area) * 0.82);
}

function datum({ gates, depth, area }: Metrics, title: string): ChartDatum {
  return { x: gates, y: depth, r: bubbleRadius(area), title, area };
}

function leadMarker(lead: Metrics, label: string): Plugin<PlotType> {
  return {
    id: "reference-lead",
    afterDatasetsDraw(chart) {
      const { ctx, chartArea: { left, right, top, bottom }, scales } = chart;
      const x = scales.x.getPixelForValue(lead.gates);
      const y = scales.y.getPixelForValue(lead.depth);
      ctx.save();
      ctx.font = '500 10px "IBM Plex Mono", system-ui, sans-serif';
      const width = ctx.measureText(label).width + 14;
      const height = 20;
      const labelX = Math.max(left + 4, Math.min(x + 15, right - width - 4));
      const labelY = y - top >= 33 ? y - 31 : Math.min(y + 15, bottom - height - 3);

      ctx.lineWidth = 1;
      ctx.strokeStyle = "#49ddf6";
      ctx.beginPath();
      ctx.moveTo(x + 3, y);
      ctx.lineTo(labelX, labelY + height / 2);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(x, y, bubbleRadius(lead.area) + 2.5, 0, Math.PI * 2);
      ctx.stroke();

      ctx.beginPath();
      ctx.roundRect(labelX, labelY, width, height, 4);
      ctx.fillStyle = "#103344";
      ctx.fill();
      ctx.strokeStyle = "#287c91";
      ctx.stroke();
      ctx.fillStyle = "#b8f5ff";
      ctx.textBaseline = "middle";
      ctx.fillText(label, labelX + 7, labelY + height / 2);
      ctx.restore();
    },
  };
}

interface ChartProps {
  points: readonly Point[];
  trackId?: TrackId;
  detailed?: boolean;
  referenceOnly?: boolean;
}

function sameChartData(previous: ChartProps, next: ChartProps) {
  if (previous.trackId !== next.trackId || previous.detailed !== next.detailed || previous.referenceOnly !== next.referenceOnly || previous.points.length !== next.points.length) {
    return false;
  }
  return previous.points.every((point, index) => {
    const other = next.points[index];
    return point.id === other.id && point.title === other.title && point.superseded === other.superseded
      && point.gates === other.gates && point.depth === other.depth && point.area === other.area;
  });
}

export const PqcParetoChart = memo(function PqcParetoChart({ points, trackId = "pqc", detailed = false, referenceOnly = false }: ChartProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { t } = useLocale();
  const { benchmarks, frontier, lead } = useMemo(() => {
    const benchmarks = BENCHMARKS[trackId].map(([gates, depth, area], index) => ({ gates, depth, area, index }));
    const frontier = benchmarks.filter((point) => !benchmarks.some((other) => dominates(other, point)))
      .sort((a, b) => a.gates - b.gates);
    const lead = frontier.reduce((best, point) => point.area < best.area ? point : best);
    return { benchmarks, frontier, lead };
  }, [trackId]);

  useEffect(() => {
    if (!canvas.current) return;
    const toDatum = (point: Point) => datum(point, point.title);
    const isBaseline = (point: Point) => point.id === `${trackId}-baseline`;
    const axis = {
      type: "linear" as const,
      grid: { color: "#7eabc924", tickColor: "#7eabc94d" },
      border: { color: "#7eabc95e" },
      ticks: { color: "#a2b3c9", maxTicksLimit: 6, precision: 0, font: { size: 10 } },
      grace: "12%",
    };
    const options: ChartConfigurationCustomTypesPerDataset<PlotType, ChartDatum[]> = {
      data: { datasets: [
        {
          type: "line", label: t("参考帕累托前沿", "Reference Pareto frontier"),
          data: frontier.map((point) => datum(point, "")),
          borderColor: "#50e4fa", borderWidth: 2, cubicInterpolationMode: "monotone", pointRadius: 0,
          pointHoverRadius: 0, pointHitRadius: 0, order: 10,
        },
        {
          type: "bubble", label: t("历史参考样例", "Historical benchmark fixture"),
          data: benchmarks.map((point) => {
            const [zh, en] = BENCHMARK_NAMES[point.index];
            return datum(point, t(zh, en));
          }),
          backgroundColor: "#4a98ba62", borderColor: "#70bfdc", borderWidth: 1, order: 5,
        },
        {
          type: "bubble", label: t("沙盒基准", "Sandbox baseline"),
          data: points.filter((point) => isBaseline(point) && !point.superseded).map(toDatum),
          backgroundColor: "#a3bbe44f", borderColor: "#c1d0f5", borderWidth: 1.5, order: 2,
        },
        {
          type: "bubble", label: t("已替代账本方案", "Superseded ledger design"),
          data: points.filter((point) => point.superseded).map(toDatum),
          backgroundColor: "#75839b36", borderColor: "#a2abc1", borderWidth: 1.5, order: 1,
        },
        {
          type: "bubble", label: t("有效账本提交", "Current ledger submission"),
          data: points.filter((point) => !isBaseline(point) && !point.superseded).map(toDatum),
          backgroundColor: "#6be6b65e", borderColor: "#9bfbd2", borderWidth: 2, order: 0,
        },
      ] },
      options: {
        animation: false,
        responsive: true,
        maintainAspectRatio: false,
        layout: { padding: { top: 5, right: 12, left: 0, bottom: 0 } },
        scales: {
          x: { ...axis, title: { display: true, text: t("逻辑门数", "Gate count"), color: "#a2b3c9" } },
          y: { ...axis, title: { display: true, text: t("深度", "Depth"), color: "#a2b3c9" } },
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            filter: ({ dataset }) => dataset.type === "bubble",
            displayColors: false,
            backgroundColor: "#0b1929",
            borderColor: "#4c718d",
            borderWidth: 1,
            callbacks: {
              title: ([item]) => (item.raw as ChartDatum).title,
              label: ({ dataset, raw }) => {
                const { x, y, area } = raw as ChartDatum;
                return [dataset.label ?? "", t(`${x} 门 · 深度 ${y} · 面积 ${area}`, `${x} gates · depth ${y} · area ${area}`)];
              },
            },
          },
        },
      },
      plugins: [leadMarker(lead, t("参考 · 最小面积", "LOWEST AREA · REF"))],
    };
    const chart = new Chart(canvas.current, options);
    return () => chart.destroy();
  }, [benchmarks, frontier, lead, points, t, trackId]);

  return (
    <figure className={styles.figure}>
      <div className={`pareto-chart ${styles.plot}`}>
        <canvas ref={canvas} role="img" aria-label={referenceOnly ? t(
          `帕累托图包含 ${benchmarks.length} 个参考样例，横轴为门数，纵轴为深度，气泡大小表示面积。`,
          `Pareto plot with ${benchmarks.length} reference fixtures. The horizontal axis is gate count, the vertical axis is depth, and bubble size represents area.`,
        ) : t(
          `帕累托图包含 ${benchmarks.length} 个参考样例和 ${points.length} 条沙盒账本记录，展示逻辑门数、深度和气泡面积。`,
          `Pareto plot with ${benchmarks.length} reference fixtures and ${points.length} sandbox ledger records. Bubble size represents circuit area.`,
        )} />
      </div>
      <figcaption className={styles.caption}>
        {detailed && <ul className={styles.legend} aria-label={t("图例", "Chart legend")}>
          <li><i className={styles.frontier} />{t("参考前沿", "Reference frontier")}</li>
          <li><i className={styles.benchmark} />{t("参考样例", "Reference fixture")}</li>
          {!referenceOnly && <>
            <li><i className={styles.baseline} />{t("沙盒基准", "Sandbox baseline")}</li>
            <li><i className={styles.submission} />{t("账本提交", "Ledger submission")}</li>
            <li><i className={styles.superseded} />{t("已替代", "Superseded")}</li>
          </>}
          <li>{t("气泡大小 · 面积", "Bubble size · area")}</li>
        </ul>}
        <span>{t(`${benchmarks.length} 个历史基准示意样例 · 仅供参考`, `${benchmarks.length} illustrative historical benchmarks · reference only`)}</span>
      </figcaption>
    </figure>
  );
}, sameChartData);
