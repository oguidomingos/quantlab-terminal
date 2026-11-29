"use client";

import { useQuery } from "@tanstack/react-query";
import { Fragment, useId, useMemo, useState } from "react";
import { fmt } from "../../lib/api";
import { isSafeHttpUrl } from "../../lib/links";
import { hms, lab, type KbCitation, type LabSignal } from "../../lib/lab";
import { useLab } from "../../store/lab";

/** unix seconds (XM broker clock stored as UTC) → "YYYY-MM-DD HH:mm" in broker clock. */
function brokerTime(sec: number): string {
  if (!isFinite(sec)) return "—";
  return new Date(sec * 1000).toISOString().slice(0, 16).replace("T", " ");
}

/** Price digits: enough to show FX (5) without bloating index/crypto prices. */
function px(n: number | null | undefined): string {
  if (n === null || n === undefined || !isFinite(n)) return "—";
  const a = Math.abs(n);
  return fmt(n, a >= 1000 ? 2 : a >= 10 ? 3 : 5);
}

function rr(s: LabSignal): number | null {
  if (s.stop === null || s.target === null) return null;
  const risk = Math.abs(s.entry - s.stop);
  if (!risk) return null;
  return Math.abs(s.target - s.entry) / risk;
}

function CitationChip({ c }: { c: KbCitation }) {
  const label = `${c.idx !== undefined ? `#${c.idx} ` : ""}${c.title ?? c.video_id} @${hms(c.t_start)}`;
  const cls = "border border-[var(--border)] px-1 text-[10px] truncate max-w-[260px]";
  return isSafeHttpUrl(c.url) ? (
    <a
      href={c.url}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => e.stopPropagation()}
      className={`${cls} hover:border-[var(--amber)] hover:text-[var(--amber)]`}
      title={c.title ?? c.url}
    >
      ▶ {label}
    </a>
  ) : (
    <span className={`${cls} dim`}>{label}</span>
  );
}

export default function SignalsWidget() {
  const focusAt = useLab((s) => s.focusAt);
  const listId = useId();
  const [filter, setFilter] = useState("");
  const [open, setOpen] = useState<number | null>(null);

  const { data = [], isLoading, isError, dataUpdatedAt } = useQuery({
    queryKey: ["lab-signals"],
    queryFn: () => lab.signals(undefined, 500),
    refetchInterval: 60_000,
  });

  const symbols = useMemo(() => Array.from(new Set(data.map((s) => s.symbol))).sort(), [data]);
  const rows = useMemo(() => {
    const f = filter.trim().toUpperCase();
    const list = f ? data.filter((s) => s.symbol.toUpperCase().includes(f)) : data;
    return [...list].sort((a, b) => b.time - a.time);
  }, [data, filter]);

  return (
    <div>
      <div className="flex gap-1 p-1 items-center">
        <input
          className="w-28"
          placeholder="Filter symbol…"
          value={filter}
          list={listId}
          onChange={(e) => setFilter(e.target.value)}
        />
        <datalist id={listId}>
          {symbols.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
        {filter && (
          <button className="term-btn" onClick={() => setFilter("")}>
            ✕
          </button>
        )}
        <span className="ml-auto dim text-[10px]">
          {rows.length}/{data.length} signals · broker clock
          {dataUpdatedAt ? ` · upd ${new Date(dataUpdatedAt).toLocaleTimeString()}` : ""}
        </span>
      </div>

      {isLoading && <div className="p-2 dim">Loading signals…</div>}
      {isError && <div className="p-2 dim">QuantLab API offline</div>}
      {!isLoading && !isError && data.length === 0 && (
        <div className="p-2 dim">No signals yet: scanner runs after strategies are approved.</div>
      )}
      {!isLoading && !isError && data.length > 0 && rows.length === 0 && (
        <div className="p-2 dim">No signals match “{filter}”.</div>
      )}

      {!isError && rows.length > 0 && (
        <table className="data-table">
          <thead>
            <tr>
              <th></th>
              <th>Time</th>
              <th>Strategy</th>
              <th>Sym</th>
              <th>TF</th>
              <th>Side</th>
              <th>Entry</th>
              <th>Stop</th>
              <th>Target</th>
              <th>R:R</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => {
              const ratio = rr(s);
              const isOpen = open === s.id;
              const expandable = !!s.context || s.citations.length > 0;
              return (
                <Fragment key={s.id}>
                  <tr onClick={() => focusAt({ time: s.time, symbol: s.symbol, tf: s.tf })} title="Show on Lab chart">
                    <td>
                      <button
                        className={expandable ? "amber" : "dim"}
                        disabled={!expandable}
                        title={expandable ? "Context / citations" : "No context"}
                        onClick={(e) => {
                          e.stopPropagation();
                          setOpen(isOpen ? null : s.id);
                        }}
                      >
                        {isOpen ? "▾" : "▸"}
                      </button>
                    </td>
                    <td className="dim">{brokerTime(s.time)}</td>
                    <td className="!text-left truncate max-w-[140px]" title={s.strategy}>
                      {s.strategy}
                    </td>
                    <td className="font-bold !text-left">{s.symbol}</td>
                    <td className="!text-left dim">{s.tf}</td>
                    <td className={s.side === "long" ? "up" : "down"}>{s.side.toUpperCase()}</td>
                    <td>{px(s.entry)}</td>
                    <td className="down">{px(s.stop)}</td>
                    <td className="up">{px(s.target)}</td>
                    <td className="amber">{ratio === null ? "—" : ratio.toFixed(2)}</td>
                  </tr>
                  {isOpen && (
                    <tr className="!cursor-default">
                      <td colSpan={10} className="!text-left !whitespace-normal bg-[#0d0d0d]">
                        <div className={`py-1 leading-snug ${s.context ? "" : "dim"}`}>{s.context || "No context."}</div>
                        {s.citations.length > 0 && (
                          <div className="flex flex-wrap gap-1 pb-1">
                            {s.citations.map((c, i) => (
                              <CitationChip key={i} c={c} />
                            ))}
                          </div>
                        )}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
