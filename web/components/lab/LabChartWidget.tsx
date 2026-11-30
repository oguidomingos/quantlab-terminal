"use client";

// QuantLab Lab Chart: historical candles (XM + Paper 90 yfinance D1) + trade markers
// (backtest fills and Paper 90 open entries) + focus jump + FVG visual overlay.
// Times are unix seconds of the XM broker clock stored as UTC; lightweight-charts renders
// UTCTimestamps in UTC, so the displayed clock == broker clock (Europe/Athens).
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  createChart,
  createSeriesMarkers,
  CandlestickSeries,
  HistogramSeries,
  LineStyle,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import { fmt, fmtBig } from "../../lib/api";
import { lab, type LabCandle, type LabTrade } from "../../lib/lab";
import { barIndexAtOrBefore, detectFvgs, FvgPrimitive } from "../../lib/ict-overlays";
import { useLab, type LabFocus } from "../../store/lab";

const LIMITS = [2000, 5000, 20000] as const;
const DEFAULT_TFS = ["M5", "M15", "H1", "D1"];
/** bars loaded after the focus time when reloading around it */
const FOCUS_BARS_AFTER = 300;
const UP = "#00c853";
const DOWN = "#ff3d3d";
const AMBER = "#ff9900";

const ts = (t: number) => t as UTCTimestamp;

/** "M5" → 300, "H4" → 14400, "D1" → 86400, "W1", "MN1"; fallback 1h. */
function tfSeconds(tf: string): number {
  const m = /^(MN|[MHDW])(\d+)$/i.exec(tf.trim());
  if (!m) return 3600;
  const n = Number(m[2]) || 1;
  const unit = m[1].toUpperCase();
  const base = unit === "M" ? 60 : unit === "H" ? 3600 : unit === "D" ? 86400 : unit === "W" ? 604800 : 2592000;
  return n * base;
}

/** unix seconds (broker clock stored as UTC) → "YYYY-MM-DD HH:mm". */
function brokerTime(sec: number): string {
  if (!isFinite(sec)) return "—";
  return new Date(sec * 1000).toISOString().slice(0, 16).replace("T", " ");
}

/** unix seconds → naive ISO "YYYY-MM-DDTHH:mm:ss" (broker clock) for the `end` query param. */
function brokerIso(sec: number): string {
  return new Date(sec * 1000).toISOString().slice(0, 19);
}

function precisionFor(price: number): number {
  const a = Math.abs(price);
  return a >= 1000 ? 2 : a >= 10 ? 3 : 5;
}

function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err ?? "");
}

/** Backend down / proxy cannot reach FastAPI. */
function isOffline(err: unknown): boolean {
  return /unreachable|failed to fetch|networkerror|load failed|fetch failed|ECONNREFUSED|HTTP 50[0234]/i.test(errText(err));
}

function tradeLabel(t: LabTrade): string {
  if (t.r !== null && isFinite(t.r)) return `${t.r >= 0 ? "+" : ""}${t.r.toFixed(2)}R`;
  const n = t.upnl ?? t.pnl;
  if (t.open) return `${n >= 0 ? "+" : ""}R$ ${fmt(n, 2)}`;
  return `${n >= 0 ? "+" : ""}${fmt(n, 2)}`;
}

export default function LabChartWidget() {
  const symbol = useLab((s) => s.symbol);
  const tf = useLab((s) => s.tf);
  const backtestId = useLab((s) => s.backtestId);
  const variant = useLab((s) => s.variant);
  const focus = useLab((s) => s.focus);
  const setSymbol = useLab((s) => s.setSymbol);
  const setTf = useLab((s) => s.setTf);

  const [limit, setLimit] = useState<number>(5000);
  const [showTrades, setShowTrades] = useState(true);
  const [showFvg, setShowFvg] = useState(false);
  const [legend, setLegend] = useState<LabCandle | null>(null);
  /** explicit window end (set by focus jumps); only valid for the symbol|tf it was set for */
  const [win, setWin] = useState<{ key: string; end: string } | null>(null);

  const dataKey = `${symbol}|${tf}`;
  const end = win && win.key === dataKey ? win.end : undefined;
  const tfSec = tfSeconds(tf);

  // ---- data ---------------------------------------------------------------------------------
  const symbolsQ = useQuery({
    queryKey: ["lab", "symbols"],
    queryFn: () => lab.symbols(),
    refetchInterval: false,
    staleTime: 5 * 60_000,
    retry: 1,
  });

  const candlesQ = useQuery({
    queryKey: ["lab", "candles", symbol, tf, limit, end ?? null],
    queryFn: () => lab.candles(symbol, tf, { limit, end }),
    refetchInterval: false,
    refetchOnWindowFocus: false,
    staleTime: Infinity,
    retry: 1,
    placeholderData: keepPreviousData,
  });
  const candles = candlesQ.data;
  const candlesReady = !!candles && !candlesQ.isPlaceholderData && !candlesQ.isFetching;

  const tradesQ = useQuery({
    queryKey: ["lab", "trades", backtestId, variant],
    queryFn: () => lab.trades(backtestId as string, variant ?? undefined),
    enabled: !!backtestId,
    refetchInterval: false,
    refetchOnWindowFocus: false,
    staleTime: Infinity,
    retry: 1,
  });
  const paperTradesQ = useQuery({
    queryKey: ["lab", "paper-trades"],
    queryFn: lab.paperTrades,
    refetchInterval: 5 * 60_000,
    retry: 1,
  });
  const allTrades = useMemo(() => {
    const bt = backtestId ? tradesQ.data ?? [] : [];
    const paper = paperTradesQ.data ?? [];
    return bt.length && paper.length ? [...bt, ...paper] : bt.length ? bt : paper;
  }, [backtestId, tradesQ.data, paperTradesQ.data]);
  const symTrades = useMemo(() => allTrades.filter((t) => t.symbol === symbol), [allTrades, symbol]);
  const otherSymbols = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of allTrades) if (t.symbol !== symbol) m.set(t.symbol, (m.get(t.symbol) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [allTrades, symbol]);

  const symbolList = symbolsQ.data ?? [];
  const symInfo = symbolList.find((s) => s.symbol === symbol);
  const tfs = symInfo?.timeframes?.length ? symInfo.timeframes : DEFAULT_TFS;

  // keep tf valid for the selected symbol
  useEffect(() => {
    if (!symInfo || !symInfo.timeframes.length || symInfo.timeframes.includes(tf)) return;
    setTf(symInfo.timeframes.includes("M15") ? "M15" : symInfo.timeframes[0]);
  }, [symInfo, tf, setTf]);

  const times = useMemo(() => (candles ?? []).map((c) => c.time), [candles]);
  const byTime = useMemo(() => {
    const m = new Map<number, LabCandle>();
    for (const c of candles ?? []) m.set(c.time, c);
    return m;
  }, [candles]);
  const fvgZones = useMemo(() => (showFvg && candles ? detectFvgs(candles, 50) : []), [showFvg, candles]);
  const precision = candles && candles.length ? precisionFor(candles[candles.length - 1].close) : 2;

  // ---- chart lifecycle (created once; data pushed by the effects below) -----------------------
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const markersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const fvgRef = useRef<FvgPrimitive | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);
  const byTimeRef = useRef(byTime);
  const lastRef = useRef<LabCandle | null>(null);
  byTimeRef.current = byTime;
  lastRef.current = candles && candles.length ? candles[candles.length - 1] : null;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const chart = createChart(el, {
      layout: { background: { color: "#0a0a0a" }, textColor: "#808080", fontSize: 10, attributionLogo: false },
      grid: { vertLines: { color: "#1a1a1a" }, horzLines: { color: "#1a1a1a" } },
      crosshair: { mode: 0 },
      timeScale: { borderColor: "#262626", timeVisible: true, secondsVisible: false },
      rightPriceScale: { borderColor: "#262626" },
      localization: { timeFormatter: (t: Time) => (typeof t === "number" ? brokerTime(t) : String(t)) },
      // autoSize = internal ResizeObserver: follows react-grid panel resizes.
      autoSize: true,
      // Mouse-wheel is left free for page scrolling (same as ChartWidget).
      handleScroll: { mouseWheel: false, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: true },
      handleScale: { mouseWheel: false, pinch: true, axisPressedMouseMove: true },
    });
    const candle = chart.addSeries(CandlestickSeries, {
      upColor: UP, downColor: DOWN, borderUpColor: UP, borderDownColor: DOWN, wickUpColor: UP, wickDownColor: DOWN,
    });
    const vol = chart.addSeries(HistogramSeries, {
      priceScaleId: "vol", priceFormat: { type: "volume" }, priceLineVisible: false, lastValueVisible: false,
    });
    vol.priceScale().applyOptions({ scaleMargins: { top: 0.85, bottom: 0 } });
    const fvg = new FvgPrimitive();
    candle.attachPrimitive(fvg);
    const markers = createSeriesMarkers(candle, []);

    chart.subscribeCrosshairMove((param) => {
      const hit = param.time !== undefined ? byTimeRef.current.get(param.time as number) : undefined;
      setLegend(hit ?? lastRef.current);
    });

    chartRef.current = chart;
    candleRef.current = candle;
    volRef.current = vol;
    fvgRef.current = fvg;
    markersRef.current = markers;
    return () => {
      markers.detach();
      chart.remove();
      chartRef.current = null;
      candleRef.current = null;
      volRef.current = null;
      fvgRef.current = null;
      markersRef.current = null;
      priceLinesRef.current = [];
    };
  }, []);

  // candles → series (no polling: runs only when the loaded window changes)
  useEffect(() => {
    const chart = chartRef.current, candle = candleRef.current, vol = volRef.current;
    if (!chart || !candle || !vol) return;
    const data = candles ?? [];
    candle.setData(data.map((c) => ({ time: ts(c.time), open: c.open, high: c.high, low: c.low, close: c.close })));
    vol.setData(
      data.map((c) => ({ time: ts(c.time), value: c.volume, color: c.close >= c.open ? "rgba(0,200,83,0.35)" : "rgba(255,61,61,0.35)" }))
    );
    setLegend(data.length ? data[data.length - 1] : null);
    if (data.length) {
      // default view: the last ~200 bars (the focus effect below overrides this when jumping)
      chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, data.length - 200), to: data.length + 5 });
    }
  }, [candles]);

  useEffect(() => {
    candleRef.current?.applyOptions({ priceFormat: { type: "price", precision, minMove: Math.pow(10, -precision) } });
  }, [precision]);

  useEffect(() => {
    chartRef.current?.applyOptions({ timeScale: { timeVisible: tfSec < 86400 } });
  }, [tfSec]);

  // FVG overlay (primitive draws only zones intersecting the visible range)
  useEffect(() => {
    fvgRef.current?.setZones(fvgZones);
  }, [fvgZones]);

  // trade markers, snapped to the bar containing each entry/exit; trades outside the window are skipped
  useEffect(() => {
    const plugin = markersRef.current;
    if (!plugin) return;
    if (!showTrades || !symTrades.length || !times.length) {
      plugin.setMarkers([]);
      return;
    }
    const first = times[0], lastEnd = times[times.length - 1] + tfSec;
    const snap = (t: number) => {
      if (t < first || t >= lastEnd) return null;
      const i = barIndexAtOrBefore(times, t);
      return i < 0 ? null : times[i];
    };
    const out: SeriesMarker<Time>[] = [];
    for (const t of symTrades) {
      const et = snap(t.entry_time);
      if (et !== null) {
        const long = t.side === "long";
        const open = t.open || !t.exit_time;
        out.push({
          time: ts(et), position: long ? "atPriceBottom" : "atPriceTop", price: t.entry_price,
          shape: long ? "arrowUp" : "arrowDown", color: long ? UP : DOWN,
          text: open ? `${long ? "L" : "S"} ${tradeLabel(t)}` : (long ? "L" : "S"),
          id: `e${t.id}`,
        });
      }
      const xt = snap(t.exit_time);
      if (xt !== null) {
        out.push({
          time: ts(xt), position: "atPriceMiddle", price: t.exit_price, shape: "circle",
          color: t.pnl > 0 ? UP : DOWN, text: tradeLabel(t), size: 0.7, id: `x${t.id}`,
        });
      }
    }
    out.sort((a, b) => (a.time as number) - (b.time as number));
    plugin.setMarkers(out);
  }, [showTrades, symTrades, times, tfSec]);

  // ---- focus: reload around it if needed, then scroll there -----------------------------------
  const handledFocus = useRef<LabFocus | null>(null);
  const requestedFocus = useRef<LabFocus | null>(null);
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !focus || handledFocus.current === focus) return;
    if ((focus.symbol && focus.symbol !== symbol) || (focus.tf && focus.tf !== tf)) return;
    if (!candlesReady || !candles) return;
    const n = candles.length;
    const inside = n > 0 && focus.time >= candles[0].time && focus.time <= candles[n - 1].time + tfSec;
    if (!inside && requestedFocus.current !== focus) {
      requestedFocus.current = focus;
      const newEnd = brokerIso(focus.time + FOCUS_BARS_AFTER * tfSec);
      if (newEnd !== end) {
        setWin({ key: dataKey, end: newEnd });
        return; // wait for the reload
      }
    }
    handledFocus.current = focus;
    if (!n) return;
    const idx = Math.max(0, barIndexAtOrBefore(times, focus.time));
    chart.timeScale().setVisibleLogicalRange({ from: idx - 90, to: idx + 60 });
  }, [focus, symbol, tf, candles, candlesReady, times, tfSec, dataKey, end]);

  // trade matching the focus time → entry / stop / target price lines
  const focusTrade = useMemo(() => {
    if (!focus) return null;
    if (focus.symbol && focus.symbol !== symbol) return null;
    return (
      symTrades.find((t) => t.entry_time === focus.time) ??
      symTrades.find((t) => Math.abs(t.entry_time - focus.time) < tfSec) ??
      null
    );
  }, [focus, symTrades, symbol, tfSec]);

  useEffect(() => {
    const candle = candleRef.current;
    if (!candle) return;
    for (const pl of priceLinesRef.current) candle.removePriceLine(pl);
    priceLinesRef.current = [];
    if (!focusTrade) return;
    const t = focusTrade;
    const add = (price: number | null, color: string, title: string, lineStyle: LineStyle) => {
      if (price === null || !isFinite(price)) return;
      priceLinesRef.current.push(
        candle.createPriceLine({ price, color, lineWidth: 1, lineStyle, axisLabelVisible: true, title })
      );
    };
    add(t.entry_price, AMBER, `entry ${t.side}`, LineStyle.Solid);
    add(t.stop, DOWN, "stop", LineStyle.Dashed);
    add(t.target, UP, "target", LineStyle.Dashed);
  }, [focusTrade, candles]);

  // ---- render -------------------------------------------------------------------------------
  const offline = (candlesQ.isError && isOffline(candlesQ.error)) || (symbolsQ.isError && isOffline(symbolsQ.error) && !candles);
  const symbolOptions = symbolList.some((s) => s.symbol === symbol)
    ? symbolList.map((s) => s.symbol)
    : [symbol, ...symbolList.map((s) => s.symbol)];
  const paperOpen = new Set((paperTradesQ.data ?? []).map((tr) => tr.symbol));
  const isPaperSymbol = (symInfo?.source === "yfinance") || paperOpen.has(symbol);
  const symbolGroups = (() => {
    const book: string[] = [];
    const paper: string[] = [];
    const xm: string[] = [];
    const seen = new Set<string>();
    const push = (arr: string[], s: string) => {
      if (seen.has(s)) return;
      seen.add(s);
      arr.push(s);
    };
    for (const s of symbolOptions) {
      const info = symbolList.find((x) => x.symbol === s);
      if (paperOpen.has(s)) push(book, s);
      else if (info?.source === "yfinance") push(paper, s);
      else push(xm, s);
    }
    return [
      book.length ? { label: "Paper 90 · open book", symbols: book } : null,
      paper.length ? { label: "Paper 90 · universe", symbols: paper } : null,
      xm.length ? { label: "XM", symbols: xm } : null,
    ].filter((g): g is { label: string; symbols: string[] } => g !== null);
  })();

  let status: ReactNode = null;
  if (offline) status = <div className="dim">QuantLab API offline</div>;
  else if (candlesQ.isError) status = <div className="down break-words">Error: {errText(candlesQ.error)}</div>;
  else if (candlesQ.isPending) status = <div className="dim">loading {symbol} {tf}…</div>;
  else if (candles && candles.length === 0) status = <div className="dim">no candles for {symbol} {tf}{end ? ` up to ${end.replace("T", " ")}` : ""}</div>;

  return (
    <div className="flex flex-col h-full">
      <div className="flex gap-1 p-1 flex-wrap items-center shrink-0 text-[11px]">
        <select value={symbol} onChange={(e) => setSymbol(e.target.value)} title="symbol">
          {symbolGroups.map((g) => (
            <optgroup key={g.label} label={g.label}>
              {g.symbols.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </optgroup>
          ))}
        </select>
        {isPaperSymbol && (
          <span className="dim text-[10px]" title="Paper 90 D1 from yfinance. Entry markers use the signal-date close (the runner does not store fills).">
            PAPER D1
          </span>
        )}
        {tfs.map((t) => (
          <button key={t} className={`term-btn ${tf === t ? "active" : ""}`} onClick={() => setTf(t)}>
            {t}
          </button>
        ))}
        <span className="w-2" />
        <select value={limit} onChange={(e) => setLimit(Number(e.target.value))} title="bars loaded">
          {LIMITS.map((l) => (
            <option key={l} value={l}>{l} bars</option>
          ))}
        </select>
        <span className="w-2" />
        <button
          className={`term-btn ${showTrades ? "active" : ""}`}
          onClick={() => setShowTrades((v) => !v)}
          title={backtestId ? `backtest ${backtestId}${variant ? ` / ${variant}` : ""} + Paper 90 entries` : "Paper 90 open entries (and backtest trades when a backtest is selected)"}
        >
          Trades{symTrades.length ? ` (${symTrades.length})` : ""}
        </button>
        <button
          className={`term-btn ${showFvg ? "active" : ""}`}
          onClick={() => setShowFvg((v) => !v)}
          title="FVG (3-candle gap, visual): bull when low[i] > high[i-2], bear when high[i] < low[i-2]; drawn until mitigated or 50 bars. Visual aid only, not a tested signal."
        >
          FVG
        </button>
        {end && (
          <button className="term-btn" onClick={() => setWin(null)} title="window ends at the focus; click to load the latest bars">
            ≤ {end.slice(0, 16).replace("T", " ")} ×
          </button>
        )}
        <span className="flex-1" />
        <span className="dim text-[10px]">{isPaperSymbol ? "D1 session date (yfinance)" : "broker time (Athens)"}</span>
      </div>

      {(tradesQ.isError || paperTradesQ.isError || otherSymbols.length > 0) && (
        <div className="flex gap-1 px-1 pb-1 flex-wrap items-center shrink-0 text-[10px]">
          {tradesQ.isError && backtestId && (
            <span className="dim">trades: {isOffline(tradesQ.error) ? "QuantLab API offline" : errText(tradesQ.error)}</span>
          )}
          {paperTradesQ.isError && (
            <span className="dim">paper entries: {isOffline(paperTradesQ.error) ? "QuantLab API offline" : errText(paperTradesQ.error)}</span>
          )}
          {otherSymbols.length > 0 && <span className="dim">entries also on:</span>}
          {otherSymbols.map(([s, n]) => (
            <button key={s} className="term-btn" style={{ fontSize: 10, padding: "0 6px" }} onClick={() => setSymbol(s)}>
              {s} ({n})
            </button>
          ))}
        </div>
      )}

      <div className="relative flex-1 min-h-0">
        {legend && !status && (
          <div className="absolute top-1 left-2 z-10 flex flex-col gap-0.5 text-[11px] pointer-events-none bg-[rgba(10,10,10,0.7)] px-2 py-1 rounded max-w-[95%]">
            <div className="flex gap-3 flex-wrap">
              <span className="amber">{symbol} {tf}</span>
              <span className="dim">{brokerTime(legend.time)}</span>
              <span className="dim">O <span className="text-[var(--text)]">{fmt(legend.open, precision)}</span></span>
              <span className="dim">H <span className="up">{fmt(legend.high, precision)}</span></span>
              <span className="dim">L <span className="down">{fmt(legend.low, precision)}</span></span>
              <span className="dim">C <span className={legend.close >= legend.open ? "up" : "down"}>{fmt(legend.close, precision)}</span></span>
              <span className="dim">Vol <span className="text-[var(--text)]">{fmtBig(legend.volume)}</span></span>
            </div>
            {(showFvg || focusTrade) && (
              <div className="flex gap-3 flex-wrap text-[10px]">
                {showFvg && <span className="dim">FVG (3-candle gap, visual): {fvgZones.length}</span>}
                {focusTrade && (
                  <span className="dim">
                    trade #{focusTrade.id} <span className={focusTrade.side === "long" ? "up" : "down"}>{focusTrade.side}</span>{" "}
                    @ {fmt(focusTrade.entry_price, precision)}
                    {focusTrade.open ? " · parcial " : " → "}
                    <span className={(focusTrade.upnl ?? focusTrade.pnl) > 0 ? "up" : "down"}>{tradeLabel(focusTrade)}</span>
                    {focusTrade.reason ? ` (${focusTrade.reason})` : ""}
                  </span>
                )}
              </div>
            )}
          </div>
        )}
        {status && <div className="absolute inset-0 z-10 p-2 text-[11px] bg-[#0a0a0a]">{status}</div>}
        <div ref={containerRef} className="w-full h-full" />
      </div>
    </div>
  );
}
