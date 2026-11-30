"use client";

// Paper trade = LOCAL SIMULATION ONLY. This widget is read-only and nothing in the Lab API sends orders.
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { fmt, pctClass } from "../../lib/api";
import { lab } from "../../lib/lab";
import { useLab } from "../../store/lab";

type Tab = "forward" | "positions" | "fills" | "equity";

/** unix seconds (XM broker clock stored as UTC) → "YYYY-MM-DD HH:mm" in broker clock. */
function brokerTime(sec: number): string {
  if (!isFinite(sec)) return "—";
  return new Date(sec * 1000).toISOString().slice(0, 16).replace("T", " ");
}

function px(n: number | null | undefined): string {
  if (n === null || n === undefined || !isFinite(n)) return "—";
  const a = Math.abs(n);
  return fmt(n, a >= 1000 ? 2 : a >= 10 ? 3 : 5);
}

const POLL = 30_000;
const LIVE_POLL = 300_000;
const OFFLINE = <div className="p-2 dim">QuantLab API offline</div>;
const EMPTY = "No paper trades yet: the simulator starts after strategies are approved.";

export default function PaperWidget() {
  const focusAt = useLab((s) => s.focusAt);
  const setSymbol = useLab((s) => s.setSymbol);
  const [tab, setTab] = useState<Tab>("forward");

  const pos = useQuery({ queryKey: ["lab-paper-positions"], queryFn: lab.paperPositions, refetchInterval: POLL });
  const fills = useQuery({ queryKey: ["lab-paper-fills"], queryFn: () => lab.paperFills(500), refetchInterval: POLL });
  const eq = useQuery({ queryKey: ["lab-paper-equity"], queryFn: lab.paperEquity, refetchInterval: POLL });
  const fw = useQuery({ queryKey: ["lab-paper-forward"], queryFn: lab.paperForward, refetchInterval: POLL });

  const positions = pos.data ?? [];
  const fillRows = [...(fills.data ?? [])].sort((a, b) => b.time - a.time);
  const equity = eq.data ?? [];

  const realized = fillRows.reduce((acc, f) => acc + (f.pnl ?? 0), 0);
  const unrealized = positions.reduce((acc, p) => acc + (p.upnl ?? 0), 0);
  const lastEq = equity.length ? equity[equity.length - 1] : null;
  const offline = pos.isError && fills.isError && eq.isError;

  return (
    <div className="flex flex-col h-full">
      <div className="flex gap-1 p-1 items-center flex-wrap border-b border-[var(--border)]">
        {(["forward", "positions", "fills", "equity"] as Tab[]).map((t) => (
          <button key={t} className={`term-btn ${tab === t ? "active" : ""}`} onClick={() => setTab(t)}>
            {t.toUpperCase()}
          </button>
        ))}
        <span
          className="ml-auto text-[10px] px-1 border border-[var(--amber-dim)] amber"
          title="Paper trading is a local simulation. No orders are ever sent to any broker."
        >
          SIMULATED: no orders sent
        </span>
      </div>

      <div className="flex gap-3 px-2 py-1 text-[11px] flex-wrap border-b border-[#161616]">
        <span>
          <span className="dim">Open</span> <span className="amber">{pos.isError ? "—" : positions.length}</span>
        </span>
        <span>
          <span className="dim">Rlzd</span>{" "}
          <span className={fills.isError ? "dim" : pctClass(realized)}>{fills.isError ? "—" : fmt(realized)}</span>
        </span>
        <span>
          <span className="dim">Unrl</span>{" "}
          <span className={pos.isError ? "dim" : pctClass(unrealized)}>{pos.isError ? "—" : fmt(unrealized)}</span>
        </span>
        <span>
          <span className="dim">Equity</span> <span className="amber">{lastEq ? fmt(lastEq.equity) : "—"}</span>
        </span>
        {lastEq && (
          <span>
            <span className="dim">DD</span> <span className={lastEq.drawdown < 0 ? "down" : "dim"}>{fmt(lastEq.drawdown)}</span>
          </span>
        )}
      </div>

      <div className="flex-1 min-h-0 overflow-auto">
        {offline && OFFLINE}

        {!offline && tab === "forward" &&
          (fw.isLoading ? (
            <div className="p-2 dim">Loading forward paper…</div>
          ) : fw.isError ? (
            <div className="p-2 dim">
              Could not load Paper 90 ({fw.error instanceof Error ? fw.error.message : "request failed"}).
            </div>
          ) : !fw.data?.ok ? (
            <div className="p-2 dim">Paper 90 not started yet (data/paper90/status.json missing).</div>
          ) : (
            <ForwardTab d={fw.data} />
          ))}

        {!offline && tab === "positions" &&
          (pos.isLoading ? (
            <div className="p-2 dim">Loading positions…</div>
          ) : pos.isError ? (
            OFFLINE
          ) : positions.length === 0 ? (
            <div className="p-2 dim">{fillRows.length ? "No open positions." : EMPTY}</div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Sym</th><th>Strategy</th><th>Side</th><th>Qty</th><th>Opened</th><th>Entry</th>
                  <th>Stop</th><th>Target</th><th>Last</th><th>Unrl</th>
                </tr>
              </thead>
              <tbody>
                {positions.map((p) => (
                  <tr key={p.id} onClick={() => focusAt({ time: p.entry_time, symbol: p.symbol })} title="Show entry on Lab chart">
                    <td className="font-bold">{p.symbol}</td>
                    <td className="!text-left truncate max-w-[120px]" title={p.strategy}>{p.strategy}</td>
                    <td className={p.side === "long" ? "up" : "down"}>{p.side.toUpperCase()}</td>
                    <td>{fmt(p.qty, 2)}</td>
                    <td className="dim">{brokerTime(p.entry_time)}</td>
                    <td>{px(p.entry_price)}</td>
                    <td className="down">{px(p.stop)}</td>
                    <td className="up">{px(p.target)}</td>
                    <td>{px(p.last_price)}</td>
                    <td className={pctClass(p.upnl)}>{fmt(p.upnl)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ))}

        {!offline && tab === "fills" &&
          (fills.isLoading ? (
            <div className="p-2 dim">Loading fills…</div>
          ) : fills.isError ? (
            OFFLINE
          ) : fillRows.length === 0 ? (
            <div className="p-2 dim">{EMPTY}</div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Time</th><th>Sym</th><th>Strategy</th><th>Kind</th><th>Side</th><th>Qty</th>
                  <th>Price</th><th>PnL</th><th>Reason</th>
                </tr>
              </thead>
              <tbody>
                {fillRows.map((f) => (
                  <tr key={f.id} onClick={() => focusAt({ time: f.time, symbol: f.symbol })} title="Show on Lab chart">
                    <td className="dim">{brokerTime(f.time)}</td>
                    <td className="font-bold">{f.symbol}</td>
                    <td className="!text-left truncate max-w-[120px]" title={f.strategy}>{f.strategy}</td>
                    <td className={f.kind === "entry" ? "amber" : "dim"}>{f.kind.toUpperCase()}</td>
                    <td className={f.side === "long" ? "up" : "down"}>{f.side.toUpperCase()}</td>
                    <td>{fmt(f.qty, 2)}</td>
                    <td>{px(f.price)}</td>
                    <td className={pctClass(f.pnl)}>{fmt(f.pnl)}</td>
                    <td className="!text-left dim truncate max-w-[140px]" title={f.reason ?? ""}>{f.reason ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ))}

        {!offline && tab === "equity" &&
          (eq.isLoading ? (
            <div className="p-2 dim">Loading equity…</div>
          ) : eq.isError ? (
            OFFLINE
          ) : equity.length < 2 ? (
            <div className="p-2 dim">{equity.length ? "Not enough equity points to chart yet." : EMPTY}</div>
          ) : (
            <div className="h-full min-h-[140px] p-1">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={equity} margin={{ top: 4, right: 8, bottom: 0, left: -10 }}>
                  <defs>
                    <linearGradient id="paperEqFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#ff9900" stopOpacity={0.35} />
                      <stop offset="100%" stopColor="#ff9900" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <XAxis
                    dataKey="time"
                    type="number"
                    domain={["dataMin", "dataMax"]}
                    stroke="#808080"
                    fontSize={9}
                    tickFormatter={(t: number) => brokerTime(t).slice(5, 10)}
                  />
                  <YAxis stroke="#808080" fontSize={9} domain={["auto", "auto"]} tickFormatter={(v: number) => fmt(v, 0)} />
                  <Tooltip
                    contentStyle={{ background: "#111", border: "1px solid #262626", fontSize: 10 }}
                    labelStyle={{ color: "#808080" }}
                    labelFormatter={(t) => brokerTime(Number(t))}
                    formatter={(v) => [fmt(Number(v)), "equity"]}
                  />
                  <Area
                    type="monotone"
                    dataKey="equity"
                    stroke="#ff9900"
                    strokeWidth={1.5}
                    fill="url(#paperEqFill)"
                    isAnimationActive={false}
                    dot={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          ))}
      </div>
    </div>
  );
}

/** Paper 90 (reports/prereg/90_paper_forward.md): forward paper of 82A ETF TSMOM + 88A B3 momentum, R$50k notional. */
function ForwardTab({ d }: { d: import("../../lib/lab").PaperForward }) {
  const setSymbol = useLab((s) => s.setSymbol);
  const brl = (n: number | undefined) => (n === undefined || !isFinite(n) ? "—" : `R$ ${fmt(n, 0)}`);
  const pct = (n: number | undefined) => (n === undefined || !isFinite(n) ? "—" : `${(n * 100).toFixed(1)}%`);
  const eq = d.equity ?? [];
  return (
    <div className="flex flex-col gap-1 p-1 text-[11px]">
      <div className="flex gap-3 flex-wrap border-b border-[#161616] pb-1">
        <span><span className="dim">Run</span> <span className="amber">{d.run ?? "—"}</span></span>
        <span><span className="dim">Start</span> <span className="amber">{d.paper_start ?? "—"}</span></span>
        <span><span className="dim">Fwd PnL</span> <span className={pctClass(d.combined_forward_brl ?? 0)}>{brl(d.combined_forward_brl)}</span></span>
        <span className={d.data?.fallback ? "down" : "dim"} title={`data: ETF ${d.data?.etf_last ?? "—"}, B3 ${d.data?.b3_last ?? "—"}, snapshot ${d.data?.snapshot ?? "—"}${d.data?.lost?.length ? ", lost " + d.data.lost.join(" ") : ""}`}>
          {d.data?.fallback ? "DATA FALLBACK" : `data ${d.data?.b3_last ?? "—"}`}
        </span>
        <span className="dim" title="Gate 2027-05-31: combined net &gt; 0, Sharpe &gt; 0.3, DD within 1.5x dev worst. No retune.">gate 2027-05-31</span>
      </div>
      {d.sleeves.map((s) => (
        <div key={s.key} className="border border-[#262626] p-1">
          <div className="flex gap-3 flex-wrap">
            <span className="font-bold amber">{s.label}</span>
            <span><span className="dim">signal</span> {s.signal_date ?? "—"}</span>
            <span><span className="up">{s.n_long}L</span> / <span className="down">{s.n_short}S</span></span>
            <span><span className="dim">closed periods</span> {s.forward?.n ?? 0}</span>
            <span><span className="dim">fwd</span> <span className={pctClass(s.forward_brl)}>{brl(s.forward_brl)}</span></span>
            <span><span className="dim">open MTM</span> <span className={pctClass(s.open_mtm_brl)}>{brl(s.open_mtm_brl)}</span></span>
            <span><span className="dim">Sharpe</span> {s.forward?.sharpe === undefined ? "—" : fmt(s.forward.sharpe, 2)}</span>
            <span className="dim" title="2026-05..11 bars were burned by lab rules: shown for context only, NOT evidence.">
              burned {pct(s.burned?.total)}
            </span>
          </div>
          <div className="dim truncate" title={s.weights.map(([k, v]) => `${k} ${(v * 100).toFixed(1)}%`).join("  ")}>
            {s.weights.map(([k, v]) => (
              <span
                key={k}
                className={`${v > 0 ? "up" : "down"} mr-1 cursor-pointer`}
                title={`Open ${k} on Lab chart`}
                onClick={() => setSymbol(k)}
              >
                {k}
              </span>
            ))}
          </div>
        </div>
      ))}
      <LivePartials />
      {eq.length >= 2 ? (
        <div className="h-[120px]">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={eq} margin={{ top: 4, right: 8, bottom: 0, left: -10 }}>
              <XAxis dataKey="time" type="number" domain={["dataMin", "dataMax"]} stroke="#808080" fontSize={9} tickFormatter={(t: number) => brokerTime(t).slice(5, 10)} />
              <YAxis stroke="#808080" fontSize={9} domain={["auto", "auto"]} tickFormatter={(v: number) => fmt(v, 0)} />
              <Tooltip contentStyle={{ background: "#111", border: "1px solid #262626", fontSize: 10 }} labelFormatter={(t) => brokerTime(Number(t))} formatter={(v) => [fmt(Number(v)), "equity R$"]} />
              <Area type="monotone" dataKey="equity" stroke="#ff9900" strokeWidth={1.5} fill="url(#paperEqFill)" isAnimationActive={false} dot={false} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="dim p-1">Equity curve appears after the first closed forward period (first weekly close after 2026-11-30).</div>
      )}
    </div>
  );
}

/** Intraday marked-to-market of the current Paper 90 books. Refreshes every 5 min. */
function dayUnix(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const t = Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(t) ? t / 1000 : null;
}

function LivePartials() {
  const focusAt = useLab((s) => s.focusAt);
  const setSymbol = useLab((s) => s.setSymbol);

  const q = useQuery({ queryKey: ["lab-paper-live"], queryFn: lab.paperLive, refetchInterval: LIVE_POLL });
  const money = (n: number | null | undefined, d = 2) =>
    n === null || n === undefined || !isFinite(n) ? "—" : `R$ ${fmt(n, d)}`;
  const fmtPct = (n: number | null | undefined) =>
    n === null || n === undefined || !isFinite(n) ? "—" : `${n >= 0 ? "+" : ""}${(n * 100).toFixed(2)}%`;
  if (q.isLoading) return <div className="p-1 dim">Loading parciais…</div>;
  if (q.isError) {
    return (
      <div className="p-1 dim">
        Could not load parciais ({q.error instanceof Error ? q.error.message : "request failed"}).
      </div>
    );
  }
  const d = q.data;
  if (!d?.ok) return <div className="p-1 dim">Paper 90 not started yet.</div>;
  const clock = d.last_update ? d.last_update.slice(11, 16) : "—";
  return (
    <div className="flex flex-col gap-1">
      <div className="flex gap-3 flex-wrap items-baseline border-t border-[#161616] pt-1">
        <span
          className="font-bold amber"
          title={d.entry_note ?? "Entry = close on the signal date (the runner does not store a fill price)."}
        >
          PARCIAIS
        </span>
        <span>
          <span className="dim">total</span>{" "}
          <span className={pctClass(d.total_brl ?? 0)}>{money(d.total_brl)}</span>
        </span>
        <span className="dim" title={d.last_update ?? ""}>
          atualizado {clock}
          {d.cached ? " (cache)" : ""}
        </span>
        {d.price_error ? (
          <span className="down" title={d.price_error}>
            price feed error
          </span>
        ) : null}
        <span className="dim" title={d.entry_note ?? "Entry = close on the signal date (the runner does not store a fill price)."}>
          entrada = fechamento da data do sinal
        </span>
      </div>
      {(d.sleeves ?? []).map((s) => (
        <div key={s.key} className="border border-[#262626]">
          <div className="flex gap-3 flex-wrap p-1">
            <span className="font-bold">{s.label}</span>
            <span>
              <span className="up">{s.n_long}L</span> / <span className="down">{s.n_short}S</span>
            </span>
            {s.n_missing ? <span className="down">{s.n_missing} missing</span> : null}
            <span>
              <span className="dim">parcial</span>{" "}
              <span className={pctClass(s.total_brl)}>{money(s.total_brl)}</span>
            </span>
          </div>
          {s.assets.length === 0 ? (
            <div className="dim p-1">No open book this period (flat / no target weights).</div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Ticker</th>
                  <th>Side</th>
                  <th title={d.entry_note ?? "Entry = close on the signal date"}>Entry</th>
                  <th>Last</th>
                  <th>%</th>
                  <th>R$</th>
                </tr>
              </thead>
              <tbody>
                {s.assets.map((a) => (
                  <tr
                    key={a.symbol}
                    className={a.status !== "ok" ? "dim" : undefined}
                    title={a.status !== "ok" ? a.status : `Show ${a.symbol} entry ${a.entry_date ?? ""} on Lab chart`}
                    onClick={() => {
                      const time = dayUnix(a.entry_date);
                      if (time != null) focusAt({ time, symbol: a.symbol, tf: "D1" });
                      else setSymbol(a.symbol);
                    }}
                    style={{ cursor: "pointer" }}
                  >
                    <td className="font-bold">{a.symbol}</td>
                    <td className={a.side === "long" ? "up" : "down"}>{a.side === "long" ? "L" : "S"}</td>
                    <td>{px(a.entry)}</td>
                    <td>{px(a.last)}</td>
                    <td className={a.pct == null ? "dim" : pctClass(a.pct)}>{fmtPct(a.pct)}</td>
                    <td className={a.brl == null ? "dim" : pctClass(a.brl)}>{a.brl == null ? "—" : fmt(a.brl, 2)}</td>
                  </tr>
                ))}
                <tr>
                  <td className="font-bold" colSpan={5}>
                    Total
                  </td>
                  <td className={pctClass(s.total_brl)}>{fmt(s.total_brl, 2)}</td>
                </tr>
              </tbody>
            </table>
          )}
        </div>
      ))}
    </div>
  );
}
