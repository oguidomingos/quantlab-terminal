"use client";

// Backtests browser: probe list (left) + Report / Equity / Trades tabs (right).
// Reads only from the QuantLab API (reports/ + precomputed trade exports); never recomputes a backtest.

import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { lab, type BacktestStatus, type BacktestSummary, type LabTrade } from "../../lib/lab";
import { useLab } from "../../store/lab";
import Markdown from "./Markdown";

// ---------------------------------------------------------------- helpers

const Q = { refetchInterval: false as const, refetchOnWindowFocus: false, retry: 1, staleTime: 300_000 };

const STATUS_CLS: Record<BacktestStatus, string> = {
  pass: "up border-[var(--up)]",
  fail: "down border-[var(--down)]",
  pending: "amber border-[var(--amber)]",
  info: "dim border-[var(--border)]",
};
const STATUSES: BacktestStatus[] = ["pass", "fail", "pending", "info"];

function Badge({ status }: { status: BacktestStatus }) {
  return (
    <span className={`inline-block border px-1 text-[9px] leading-[13px] uppercase tracking-wider ${STATUS_CLS[status] ?? STATUS_CLS.info}`}>
      {status}
    </span>
  );
}

const pad = (n: number) => String(n).padStart(2, "0");
/** unix seconds of broker clock → "YYYY-MM-DD HH:MM" (rendered as-is, no local tz shift) */
function fmtTime(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec)) return "—";
  const d = new Date(sec * 1000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}
function fmtDate(sec: number): string {
  const d = new Date(sec * 1000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}
function fmtPx(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  const a = Math.abs(v);
  const dp = a >= 1000 ? 2 : a >= 100 ? 3 : a >= 1 ? 4 : 5;
  return v.toFixed(dp);
}
function fmtNum(v: number | null | undefined, dp = 2): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return v.toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });
}
const signCls = (v: number | null | undefined) => (v == null || v === 0 ? "" : v > 0 ? "up" : "down");

const TF_RE = /\b(M1|M5|M15|M30|H1|H4|D1|W1)\b/i;
function guessTf(timeframe: string | null | undefined): string {
  const m = timeframe?.match(TF_RE);
  return m ? m[1].toUpperCase() : "H1";
}

type Stats = {
  n: number; winPct: number | null; pf: number | null; total: number; avgR: number | null;
  maxDD: number; best: number | null; worst: number | null;
};
type EqPt = { time: number; equity: number; drawdown: number };

/** equity (cumulative pnl by exit time, starting at 0) + drawdown from running peak */
function buildEquity(trades: LabTrade[]): EqPt[] {
  const sorted = [...trades].sort((a, b) => a.exit_time - b.exit_time || a.id - b.id);
  let eq = 0, peak = 0;
  const out: EqPt[] = [];
  if (sorted.length) out.push({ time: sorted[0].entry_time, equity: 0, drawdown: 0 });
  for (const t of sorted) {
    eq += t.pnl;
    peak = Math.max(peak, eq);
    out.push({ time: t.exit_time, equity: eq, drawdown: eq - peak });
  }
  return out;
}

function computeStats(trades: LabTrade[], eq: EqPt[]): Stats {
  let wins = 0, gw = 0, gl = 0, total = 0, rSum = 0, rN = 0;
  let best: number | null = null, worst: number | null = null;
  for (const t of trades) {
    total += t.pnl;
    if (t.pnl > 0) { wins++; gw += t.pnl; } else gl += -t.pnl;
    if (t.r != null && Number.isFinite(t.r)) { rSum += t.r; rN++; }
    best = best == null ? t.pnl : Math.max(best, t.pnl);
    worst = worst == null ? t.pnl : Math.min(worst, t.pnl);
  }
  const n = trades.length;
  return {
    n,
    winPct: n ? (wins / n) * 100 : null,
    pf: gl > 0 ? gw / gl : gw > 0 ? Infinity : null,
    total,
    avgR: rN ? rSum / rN : null,
    maxDD: eq.reduce((m, p) => Math.min(m, p.drawdown), 0),
    best, worst,
  };
}

/** keep charts responsive on big exports: bucket to ≤ max points, preserving each bucket's deepest drawdown */
function downsample(pts: EqPt[], max = 1500): EqPt[] {
  if (pts.length <= max) return pts;
  const size = Math.ceil(pts.length / max);
  const out: EqPt[] = [];
  for (let i = 0; i < pts.length; i += size) {
    const chunk = pts.slice(i, i + size);
    const last = chunk[chunk.length - 1];
    out.push({ time: last.time, equity: last.equity, drawdown: Math.min(...chunk.map((p) => p.drawdown)) });
  }
  return out;
}

function Msg({ children, cls = "dim" }: { children: ReactNode; cls?: string }) {
  return <div className={`p-2 text-[11px] ${cls}`}>{children}</div>;
}

// ---------------------------------------------------------------- list

function BacktestList({ items, selected, onSelect }: { items: BacktestSummary[]; selected: string | null; onSelect: (id: string) => void }) {
  const [q, setQ] = useState("");
  const [st, setSt] = useState<BacktestStatus | "all">("all");

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const sorted = [...items].sort((a, b) => {
      const da = a.date ?? "", db = b.date ?? "";
      if (da !== db) return da < db ? 1 : -1;
      return (b.probe ?? -1) - (a.probe ?? -1);
    });
    return sorted.filter((b) => {
      if (st !== "all" && b.status !== st) return false;
      if (!needle) return true;
      const hay = [b.id, b.title, b.headline, b.timeframe ?? "", b.symbols.join(" "), b.probe != null ? `#${b.probe} ${b.probe}` : ""]
        .join(" ").toLowerCase();
      return needle.split(/\s+/).every((w) => hay.includes(w));
    });
  }, [items, q, st]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: items.length };
    for (const b of items) c[b.status] = (c[b.status] ?? 0) + 1;
    return c;
  }, [items]);

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="p-1 flex flex-col gap-1 border-b border-[var(--border)]">
        <input className="w-full" placeholder="filter: title, symbol, #probe…" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="flex gap-1 flex-wrap">
          {(["all", ...STATUSES] as const).map((s) => (
            <button key={s} className={`term-btn !px-1.5 !text-[10px] ${st === s ? "active" : ""}`} onClick={() => setSt(s)}>
              {s} <span className="dim">{counts[s] ?? 0}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="flex-1 overflow-auto min-h-0">
        {rows.length === 0 && <Msg>no matching backtests</Msg>}
        {rows.map((b) => (
          <div
            key={b.id}
            onClick={() => onSelect(b.id)}
            title={b.headline || b.title}
            className={`px-1.5 py-1 border-b border-[#161616] cursor-pointer text-[11px] leading-[1.3] ${
              selected === b.id ? "bg-[#1f1608] border-l-2 border-l-[var(--amber)]" : "hover:bg-[#1a1a1a] border-l-2 border-l-transparent"
            }`}
          >
            <div className="flex items-center gap-1.5">
              <span className="amber font-bold tabular-nums w-7 shrink-0">{b.probe != null ? `#${b.probe}` : "—"}</span>
              <span className="truncate flex-1">{b.title}</span>
              <Badge status={b.status} />
            </div>
            <div className="flex gap-1.5 text-[10px] dim pl-[34px]">
              <span className="tabular-nums shrink-0">{b.date ?? "—"}</span>
              {b.timeframe && <span className="shrink-0">{b.timeframe}</span>}
              <span className="truncate">{b.symbols.join(", ")}</span>
              {b.has_trades && <span className="ml-auto shrink-0 amber" title="trade export available">▤</span>}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- report

function ReportTab({ id }: { id: string }) {
  const { data, isLoading, error } = useQuery({ queryKey: ["lab-backtest", id], queryFn: () => lab.backtest(id), ...Q });
  if (isLoading) return <Msg>loading report…</Msg>;
  if (error) return <Msg cls="down">report error: {(error as Error).message}</Msg>;
  if (!data) return null;
  const metrics = Object.entries(data.metrics ?? {});
  return (
    <div className="p-2 pr-3">
      {data.headline && <div className="mb-2 text-[11px] amber border-l-2 border-[var(--amber-dim)] pl-2">{data.headline}</div>}
      {metrics.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-x-3 gap-y-0.5 text-[10.5px]">
          {metrics.map(([k, v]) => (
            <span key={k}>
              <span className="dim">{k}</span>{" "}
              <span className="tabular-nums">{typeof v === "number" ? fmtNum(v, Number.isInteger(v) ? 0 : 2) : v}</span>
            </span>
          ))}
        </div>
      )}
      <Markdown source={data.markdown} />
      <div className="mt-3 text-[10px] dim">{data.report}{data.results_json ? ` · ${data.results_json}` : ""}</div>
    </div>
  );
}

// ---------------------------------------------------------------- trade data hook

function useTradeData(bt: BacktestSummary) {
  const tradesQ = useQuery({ queryKey: ["lab-trades", bt.id], queryFn: () => lab.trades(bt.id), enabled: bt.has_trades, ...Q });
  const variantsQ = useQuery({ queryKey: ["lab-variants", bt.id], queryFn: () => lab.variants(bt.id), enabled: bt.has_trades, ...Q });
  const trades = tradesQ.data ?? [];
  const variants = useMemo(() => {
    if (variantsQ.data?.length) return variantsQ.data;
    return Array.from(new Set(trades.map((t) => t.variant))).sort();
  }, [variantsQ.data, trades]);
  return { trades, variants, isLoading: tradesQ.isLoading, error: tradesQ.error as Error | null };
}

function VariantSelect({ variants, value, onChange, allowAll }: { variants: string[]; value: string | null; onChange: (v: string | null) => void; allowAll?: boolean }) {
  if (!variants.length) return null;
  return (
    <select value={value ?? ""} onChange={(e) => onChange(e.target.value || null)} className="max-w-[220px]">
      {allowAll && <option value="">all variants ({variants.length})</option>}
      {variants.map((v) => (
        <option key={v} value={v}>{v}</option>
      ))}
    </select>
  );
}

// ---------------------------------------------------------------- equity

const AXIS = { stroke: "#4a4a4a", fontSize: 9, tick: { fill: "#808080" }, tickLine: false } as const;
const TOOLTIP_STYLE = { background: "#0a0a0a", border: "1px solid #262626", fontSize: 10, padding: "3px 6px" };

function StatCell({ label, value, cls = "" }: { label: string; value: string; cls?: string }) {
  return (
    <div className="flex flex-col px-2 border-r border-[var(--border)] last:border-r-0">
      <span className="dim text-[9px] uppercase tracking-wider">{label}</span>
      <span className={`tabular-nums text-[12px] ${cls}`}>{value}</span>
    </div>
  );
}

function StatsRow({ s }: { s: Stats }) {
  const pf = s.pf == null ? "—" : s.pf === Infinity ? "∞" : fmtNum(s.pf);
  return (
    <div className="flex flex-wrap py-1 border-b border-[var(--border)]">
      <StatCell label="trades" value={String(s.n)} />
      <StatCell label="win%" value={s.winPct == null ? "—" : `${fmtNum(s.winPct, 1)}%`} />
      <StatCell label="PF" value={pf} cls={s.pf == null ? "" : s.pf >= 1 ? "up" : "down"} />
      <StatCell label="total pnl" value={fmtNum(s.total)} cls={signCls(s.total)} />
      <StatCell label="avg R" value={s.avgR == null ? "—" : fmtNum(s.avgR, 3)} cls={signCls(s.avgR)} />
      <StatCell label="max DD" value={fmtNum(s.maxDD)} cls={s.maxDD < 0 ? "down" : ""} />
      <StatCell label="best" value={fmtNum(s.best)} cls={signCls(s.best)} />
      <StatCell label="worst" value={fmtNum(s.worst)} cls={signCls(s.worst)} />
    </div>
  );
}

function EquityTab({ bt }: { bt: BacktestSummary }) {
  const variant = useLab((s) => s.variant);
  const setVariant = useLab((s) => s.setVariant);
  const { trades, variants, isLoading, error } = useTradeData(bt);

  // equity of mixed variants is meaningless → fall back to the first variant
  const eff = variant && variants.includes(variant) ? variant : variants[0] ?? null;
  const vTrades = useMemo(() => (eff ? trades.filter((t) => t.variant === eff) : trades), [trades, eff]);
  const eq = useMemo(() => buildEquity(vTrades), [vTrades]);
  const stats = useMemo(() => computeStats(vTrades, eq), [vTrades, eq]);
  const chart = useMemo(() => downsample(eq), [eq]);

  const perVariant = useMemo(() => {
    if (variants.length < 2) return [];
    return variants.map((v) => {
      const tr = trades.filter((t) => t.variant === v);
      return { v, s: computeStats(tr, buildEquity(tr)) };
    });
  }, [trades, variants]);

  if (!bt.has_trades) return <Msg>no trade export for this probe</Msg>;
  if (isLoading) return <Msg>loading trades…</Msg>;
  if (error) return <Msg cls="down">trades error: {error.message}</Msg>;
  if (!trades.length) return <Msg>no trade export for this probe</Msg>;

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex items-center gap-2 p-1 border-b border-[var(--border)]">
        <span className="dim text-[10px] uppercase">variant</span>
        <VariantSelect variants={variants} value={eff} onChange={(v) => setVariant(v)} />
        <span className="dim text-[10px] ml-auto">cum. pnl by exit time · broker clock{chart.length < eq.length ? ` · ${chart.length}/${eq.length} pts` : ""}</span>
      </div>
      <StatsRow s={stats} />
      <div className="flex-[3] min-h-[110px]">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={chart} syncId={`bt-${bt.id}`} margin={{ top: 6, right: 10, bottom: 0, left: 0 }}>
            <defs>
              <linearGradient id="bt-eq-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#ff9900" stopOpacity={0.25} />
                <stop offset="100%" stopColor="#ff9900" stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke="#1a1a1a" vertical={false} />
            <XAxis dataKey="time" type="number" domain={["dataMin", "dataMax"]} tickFormatter={fmtDate} hide />
            <YAxis {...AXIS} width={58} domain={["auto", "auto"]} tickFormatter={(v: number) => fmtNum(v, 0)} />
            <ReferenceLine y={0} stroke="#333" />
            <Tooltip
              contentStyle={TOOLTIP_STYLE}
              labelStyle={{ color: "#808080" }}
              itemStyle={{ color: "#d9d9d9", padding: 0 }}
              labelFormatter={(l) => fmtTime(Number(l))}
              formatter={(v) => [fmtNum(Number(v)), "equity"]}
              cursor={{ stroke: "#555" }}
            />
            <Area type="linear" dataKey="equity" stroke="#ff9900" strokeWidth={1.5} fill="url(#bt-eq-fill)" isAnimationActive={false} dot={false} />
          </AreaChart>
        </ResponsiveContainer>
      </div>
      <div className="flex-[1] min-h-[60px] border-t border-[#161616]">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={chart} syncId={`bt-${bt.id}`} margin={{ top: 2, right: 10, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="#1a1a1a" vertical={false} />
            <XAxis {...AXIS} dataKey="time" type="number" domain={["dataMin", "dataMax"]} tickFormatter={fmtDate} minTickGap={40} />
            <YAxis {...AXIS} width={58} domain={["dataMin", 0]} tickFormatter={(v: number) => fmtNum(v, 0)} />
            <Tooltip
              contentStyle={TOOLTIP_STYLE}
              labelStyle={{ color: "#808080" }}
              itemStyle={{ color: "#d9d9d9", padding: 0 }}
              labelFormatter={(l) => fmtTime(Number(l))}
              formatter={(v) => [fmtNum(Number(v)), "drawdown"]}
              cursor={{ stroke: "#555" }}
            />
            <Area type="stepAfter" dataKey="drawdown" stroke="#ff3d3d" strokeWidth={1} fill="#ff3d3d" fillOpacity={0.18} isAnimationActive={false} dot={false} />
          </AreaChart>
        </ResponsiveContainer>
      </div>
      {perVariant.length > 0 && (
        <div className="max-h-[35%] overflow-auto border-t border-[var(--border)]">
          <table className="data-table">
            <thead>
              <tr>
                <th>variant</th><th>n</th><th>win%</th><th>PF</th><th>total</th><th>avg R</th><th>max DD</th>
              </tr>
            </thead>
            <tbody>
              {perVariant.map(({ v, s }) => (
                <tr key={v} onClick={() => setVariant(v)} className={v === eff ? "bg-[#1f1608]" : ""}>
                  <td className={v === eff ? "amber" : ""}>{v}</td>
                  <td>{s.n}</td>
                  <td>{s.winPct == null ? "—" : fmtNum(s.winPct, 1)}</td>
                  <td className={s.pf == null ? "" : s.pf >= 1 ? "up" : "down"}>{s.pf == null ? "—" : s.pf === Infinity ? "∞" : fmtNum(s.pf)}</td>
                  <td className={signCls(s.total)}>{fmtNum(s.total)}</td>
                  <td className={signCls(s.avgR)}>{s.avgR == null ? "—" : fmtNum(s.avgR, 3)}</td>
                  <td className="down">{fmtNum(s.maxDD)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- trades

type SortKey = "entry_time" | "symbol" | "side" | "entry_price" | "exit_price" | "stop" | "target" | "pnl" | "r" | "reason" | "variant";
const PAGE = 1000;
const PAGINATE_ABOVE = 2000;

function TradesTab({ bt }: { bt: BacktestSummary }) {
  const variant = useLab((s) => s.variant);
  const setVariant = useLab((s) => s.setVariant);
  const focusAt = useLab((s) => s.focusAt);
  const { trades, variants, isLoading, error } = useTradeData(bt);
  const [sort, setSort] = useState<SortKey>("entry_time");
  const [dir, setDir] = useState<"asc" | "desc">("asc");
  const [page, setPage] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const tf = guessTf(bt.timeframe);

  const eff = variant && variants.includes(variant) ? variant : null;
  const rows = useMemo(() => {
    const f = eff ? trades.filter((t) => t.variant === eff) : trades;
    const sgn = dir === "asc" ? 1 : -1;
    return [...f].sort((a, b) => {
      const x = a[sort], y = b[sort];
      if (x == null && y == null) return 0;
      if (x == null) return 1; // nulls last regardless of direction
      if (y == null) return -1;
      if (typeof x === "number" && typeof y === "number") return (x - y) * sgn;
      return String(x).localeCompare(String(y)) * sgn;
    });
  }, [trades, eff, sort, dir]);

  useEffect(() => setPage(0), [eff, sort, dir, bt.id]);

  if (!bt.has_trades) return <Msg>no trade export for this probe</Msg>;
  if (isLoading) return <Msg>loading trades…</Msg>;
  if (error) return <Msg cls="down">trades error: {error.message}</Msg>;
  if (!trades.length) return <Msg>no trade export for this probe</Msg>;

  const paged = rows.length > PAGINATE_ABOVE;
  const pages = paged ? Math.ceil(rows.length / PAGE) : 1;
  const pg = Math.min(page, pages - 1);
  const view = paged ? rows.slice(pg * PAGE, (pg + 1) * PAGE) : rows;
  const showVariant = !eff && variants.length > 1;

  const th = (key: SortKey, label: string) => (
    <th
      onClick={() => {
        if (sort === key) setDir(dir === "asc" ? "desc" : "asc");
        else { setSort(key); setDir(key === "entry_time" || key === "symbol" ? "asc" : "desc"); }
      }}
      className={`sticky top-0 bg-[var(--panel-2)] ${sort === key ? "!text-[var(--amber)]" : ""}`}
    >
      {label}{sort === key ? (dir === "desc" ? " ▼" : " ▲") : ""}
    </th>
  );

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex items-center gap-2 p-1 border-b border-[var(--border)] text-[11px]">
        <span className="dim text-[10px] uppercase">variant</span>
        <VariantSelect variants={variants} value={eff} onChange={(v) => setVariant(v)} allowAll />
        <span className="dim text-[10px]">click a row → Lab Chart @ {tf}</span>
        <span className="ml-auto flex items-center gap-1 dim">
          {paged && (
            <>
              <button className="term-btn !px-1.5" disabled={pg === 0} onClick={() => setPage(pg - 1)}>‹</button>
              <span className="tabular-nums">{pg + 1}/{pages}</span>
              <button className="term-btn !px-1.5" disabled={pg >= pages - 1} onClick={() => setPage(pg + 1)}>›</button>
            </>
          )}
          <span className="tabular-nums">{rows.length} trades</span>
        </span>
      </div>
      <div className="flex-1 overflow-auto min-h-0">
        <table className="data-table">
          <thead>
            <tr>
              {th("entry_time", "entry time")}
              {showVariant && th("variant", "variant")}
              {th("symbol", "sym")}
              {th("side", "side")}
              {th("entry_price", "entry")}
              {th("exit_price", "exit")}
              {th("stop", "stop")}
              {th("target", "target")}
              {th("pnl", "pnl")}
              {th("r", "R")}
              {th("reason", "reason")}
            </tr>
          </thead>
          <tbody>
            {view.map((t) => (
              <tr
                key={t.id}
                title={`exit ${fmtTime(t.exit_time)}`}
                className={picked === t.id ? "bg-[#1f1608]" : ""}
                onClick={() => {
                  setPicked(t.id);
                  focusAt({ time: t.entry_time, symbol: t.symbol, tf });
                }}
              >
                <td className="tabular-nums">{fmtTime(t.entry_time)}</td>
                {showVariant && <td className="!text-left dim max-w-[140px] truncate">{t.variant}</td>}
                <td className="!text-left">{t.symbol}</td>
                <td className={`!text-left ${t.side === "long" ? "up" : "down"}`}>{t.side === "long" ? "LONG" : "SHORT"}</td>
                <td className="tabular-nums">{fmtPx(t.entry_price)}</td>
                <td className="tabular-nums">{fmtPx(t.exit_price)}</td>
                <td className="tabular-nums dim">{fmtPx(t.stop)}</td>
                <td className="tabular-nums dim">{fmtPx(t.target)}</td>
                <td className={`tabular-nums ${signCls(t.pnl)}`}>{fmtNum(t.pnl)}</td>
                <td className={`tabular-nums ${signCls(t.r)}`}>{t.r == null ? "—" : fmtNum(t.r, 2)}</td>
                <td className="!text-left dim">{t.reason ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- root

type Tab = "report" | "equity" | "trades";

export default function BacktestsWidget() {
  const backtestId = useLab((s) => s.backtestId);
  const setBacktest = useLab((s) => s.setBacktest);
  const [tab, setTab] = useState<Tab>("report");

  const { data, isLoading, error } = useQuery({ queryKey: ["lab-backtests"], queryFn: () => lab.backtests(), ...Q });

  if (isLoading) return <Msg>loading backtests…</Msg>;
  if (error) {
    return (
      <div className="p-2 text-[11px]">
        <div className="dim">QuantLab API offline</div>
        <div className="dim text-[10px] mt-0.5">{(error as Error).message}</div>
      </div>
    );
  }
  const items = data ?? [];
  const bt = items.find((b) => b.id === backtestId) ?? null;

  return (
    <div className="flex h-full min-h-0 text-[11px]">
      <div className="w-[34%] min-w-[200px] max-w-[320px] border-r border-[var(--border)] min-h-0">
        <BacktestList items={items} selected={bt?.id ?? null} onSelect={(id) => id !== backtestId && setBacktest(id)} />
      </div>
      <div className="flex-1 min-w-0 flex flex-col min-h-0">
        {!bt ? (
          <Msg>{items.length ? "select a backtest" : "no reports found"}</Msg>
        ) : (
          <>
            <div className="flex items-center gap-1 px-1 py-[3px] border-b border-[var(--border)] bg-[var(--panel-2)]">
              {(["report", "equity", "trades"] as const).map((t) => (
                <button key={t} className={`term-btn !text-[10px] uppercase ${tab === t ? "active" : ""}`} onClick={() => setTab(t)}>
                  {t}
                </button>
              ))}
              <span className="ml-2 truncate">
                <span className="amber font-bold">{bt.probe != null ? `#${bt.probe} ` : ""}</span>
                <span>{bt.title}</span>
              </span>
              <span className="ml-auto shrink-0"><Badge status={bt.status} /></span>
            </div>
            <div className={`flex-1 min-h-0 ${tab === "report" ? "overflow-auto" : "overflow-hidden"}`}>
              {tab === "report" && <ReportTab id={bt.id} />}
              {tab === "equity" && <EquityTab bt={bt} />}
              {tab === "trades" && <TradesTab bt={bt} />}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
