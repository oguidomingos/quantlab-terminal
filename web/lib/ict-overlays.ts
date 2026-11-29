// Client-side ICT visual overlays for the Lab chart. Pure functions + one lightweight-charts
// series primitive. VISUAL AID ONLY: nothing here is a tested strategy or a signal.
import type {
  IChartApiBase,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  Logical,
  PrimitivePaneViewZOrder,
  SeriesAttachedParameter,
  SeriesType,
  Time,
} from "lightweight-charts";

// fancy-canvas is only a transitive dep: derive the canvas target type from the renderer signature.
type CanvasRenderingTarget2D = Parameters<IPrimitivePaneRenderer["draw"]>[0];

export type OhlcBar = { time: number; open: number; high: number; low: number; close: number };

/** A 3-candle fair value gap. Indexes refer to the candle array passed to detectFvgs. */
export type FvgZone = {
  kind: "bull" | "bear";
  /** index of the middle candle (i-1): where the zone is drawn from */
  startIdx: number;
  /** last bar index the zone is drawn to (mitigation bar, or startIdx+maxBars, or last bar) */
  endIdx: number;
  top: number;
  bottom: number;
  mitigated: boolean;
};

/**
 * 3-candle FVG detection.
 * - bullish when low[i] > high[i-2]: zone [high[i-2], low[i]]
 * - bearish when high[i] < low[i-2]: zone [high[i], low[i-2]]
 * The zone extends from bar i-1 until price trades back through it (bull: a later low <= bottom;
 * bear: a later high >= top) or for at most `maxBars` bars.
 */
export function detectFvgs(c: readonly OhlcBar[], maxBars = 50): FvgZone[] {
  const out: FvgZone[] = [];
  const n = c.length;
  for (let i = 2; i < n; i++) {
    let kind: "bull" | "bear" | null = null;
    let top = 0, bottom = 0;
    if (c[i].low > c[i - 2].high) {
      kind = "bull"; bottom = c[i - 2].high; top = c[i].low;
    } else if (c[i].high < c[i - 2].low) {
      kind = "bear"; bottom = c[i].high; top = c[i - 2].low;
    }
    if (!kind) continue;
    const startIdx = i - 1;
    const limit = Math.min(n - 1, startIdx + maxBars);
    let endIdx = limit;
    let mitigated = false;
    for (let j = i + 1; j <= limit; j++) {
      if (kind === "bull" ? c[j].low <= bottom : c[j].high >= top) {
        endIdx = j; mitigated = true; break;
      }
    }
    out.push({ kind, startIdx, endIdx, top, bottom, mitigated });
  }
  return out;
}

/** Index of the last bar with time <= t (binary search over ascending times); -1 if t < first. */
export function barIndexAtOrBefore(times: readonly number[], t: number): number {
  let lo = 0, hi = times.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

/** Zones overlapping the logical bar range [from, to]. Zones are ordered by startIdx. */
export function zonesInRange(zones: readonly FvgZone[], from: number, to: number, cap = 400): FvgZone[] {
  const out: FvgZone[] = [];
  for (const z of zones) {
    if (z.startIdx > to) break;
    if (z.endIdx < from) continue;
    out.push(z);
  }
  // keep the most recent ones if a very zoomed-out view has too many
  return out.length > cap ? out.slice(out.length - cap) : out;
}

const FVG_COLORS = {
  bull: { fill: "rgba(0,200,83,0.13)", edge: "rgba(0,200,83,0.45)" },
  bear: { fill: "rgba(255,61,61,0.13)", edge: "rgba(255,61,61,0.45)" },
};

/**
 * Series primitive that paints FVG rectangles behind the candles. Only zones intersecting the
 * visible logical range are drawn, so cost is bounded by what is on screen.
 * Assumes the host series' data index == logical index (contiguous data set via setData).
 */
export class FvgPrimitive implements ISeriesPrimitive<Time> {
  private zones: FvgZone[] = [];
  private chart: IChartApiBase<Time> | null = null;
  private series: ISeriesApi<SeriesType, Time> | null = null;
  private requestUpdate: (() => void) | null = null;
  private readonly views: readonly IPrimitivePaneView[];

  constructor() {
    const renderer: IPrimitivePaneRenderer = {
      draw: () => {},
      drawBackground: (target: CanvasRenderingTarget2D) => this.paint(target),
    };
    const view: IPrimitivePaneView = {
      zOrder: (): PrimitivePaneViewZOrder => "bottom",
      renderer: () => (this.zones.length ? renderer : null),
    };
    this.views = [view];
  }

  attached(p: SeriesAttachedParameter<Time, SeriesType>): void {
    this.chart = p.chart;
    this.series = p.series;
    this.requestUpdate = p.requestUpdate;
  }

  detached(): void {
    this.chart = null;
    this.series = null;
    this.requestUpdate = null;
  }

  setZones(zones: FvgZone[]): void {
    this.zones = zones;
    this.requestUpdate?.();
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return this.views;
  }

  private paint(target: CanvasRenderingTarget2D): void {
    const chart = this.chart, series = this.series;
    if (!chart || !series || !this.zones.length) return;
    const ts = chart.timeScale();
    const vr = ts.getVisibleLogicalRange();
    if (!vr) return;
    const visible = zonesInRange(this.zones, Math.floor(vr.from) - 1, Math.ceil(vr.to) + 1);
    if (!visible.length) return;
    const barSpacing = ts.options().barSpacing;
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      ctx.save();
      ctx.lineWidth = 1;
      ctx.font = "9px monospace";
      ctx.textBaseline = "top";
      for (const z of visible) {
        const x1c = ts.logicalToCoordinate(z.startIdx as Logical);
        const x2c = ts.logicalToCoordinate(z.endIdx as Logical);
        const y1 = series.priceToCoordinate(z.top);
        const y2 = series.priceToCoordinate(z.bottom);
        if (x1c === null || x2c === null || y1 === null || y2 === null) continue;
        const x1 = Math.max(-2, x1c - barSpacing / 2);
        const x2 = Math.min(mediaSize.width + 2, x2c + barSpacing / 2);
        if (x2 <= x1) continue;
        const top = Math.min(y1, y2);
        const h = Math.max(1, Math.abs(y2 - y1));
        const col = FVG_COLORS[z.kind];
        ctx.fillStyle = col.fill;
        ctx.fillRect(x1, top, x2 - x1, h);
        ctx.strokeStyle = col.edge;
        ctx.strokeRect(x1 + 0.5, top + 0.5, x2 - x1 - 1, h - 1);
        if (h >= 10 && x2 - x1 >= 24) {
          ctx.fillStyle = col.edge;
          ctx.fillText("FVG", x1 + 2, top + 1);
        }
      }
      ctx.restore();
    });
  }
}
