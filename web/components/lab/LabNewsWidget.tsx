"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { isSafeHttpUrl } from "../../lib/links";
import { lab, type NewsItem, type NewsTopic } from "../../lib/lab";

const TOPICS: NewsTopic[] = ["crypto", "macro", "indices"];
const POLL = 5 * 60_000;

function ts(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return isNaN(t) ? null : t;
}

function ago(ms: number | null, now: number): string {
  if (ms === null) return "—";
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

const itemTime = (n: NewsItem) => ts(n.published_at) ?? ts(n.fetched_at);

export default function LabNewsWidget() {
  const qc = useQueryClient();
  const [topic, setTopic] = useState<NewsTopic>("crypto");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshErr, setRefreshErr] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  const key = ["lab-news", topic];
  const { data = [], isLoading, isError } = useQuery({
    queryKey: key,
    queryFn: () => lab.news({ topic, limit: 100 }),
    refetchInterval: POLL,
  });

  const refresh = async () => {
    setRefreshing(true);
    setRefreshErr(false);
    try {
      const fresh = await lab.news({ topic, limit: 100, refresh: 1 });
      qc.setQueryData(key, fresh);
    } catch {
      setRefreshErr(true);
    } finally {
      setRefreshing(false);
      setNow(Date.now());
    }
  };

  const rows = useMemo(() => {
    const f = q.trim().toLowerCase();
    const list = f
      ? data.filter((n) => n.title.toLowerCase().includes(f) || (n.summary ?? "").toLowerCase().includes(f))
      : data;
    return [...list].sort((a, b) => (itemTime(b) ?? 0) - (itemTime(a) ?? 0));
  }, [data, q]);

  const asOf = useMemo(() => {
    let best: number | null = null;
    for (const n of data) {
      const t = ts(n.fetched_at);
      if (t !== null && (best === null || t > best)) best = t;
    }
    return best;
  }, [data]);

  return (
    <div>
      <div className="flex gap-1 p-1 items-center flex-wrap">
        {TOPICS.map((t) => (
          <button
            key={t}
            className={`term-btn ${topic === t ? "active" : ""}`}
            onClick={() => {
              setTopic(t);
              setOpen(null);
            }}
          >
            {t.toUpperCase()}
          </button>
        ))}
        <input className="flex-1 min-w-[80px]" placeholder="Search title/summary…" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="term-btn" onClick={refresh} disabled={refreshing} title="Fetch feeds now">
          {refreshing ? "…" : "↻"}
        </button>
      </div>
      <div className="px-2 pb-1 dim text-[10px] flex gap-2">
        <span>
          {asOf !== null ? `as of ${new Date(asOf).toLocaleString()} (${ago(asOf, now)})` : "as of —"}
        </span>
        {refreshErr && <span className="down">refresh failed</span>}
        <span className="ml-auto">
          {rows.length}/{data.length}
        </span>
      </div>

      {isLoading && <div className="p-2 dim">Loading news…</div>}
      {isError && <div className="p-2 dim">QuantLab API offline</div>}
      {!isLoading && !isError && data.length === 0 && (
        <div className="p-2 dim">No {topic} news cached yet. Press ↻ to fetch.</div>
      )}
      {!isLoading && !isError && data.length > 0 && rows.length === 0 && (
        <div className="p-2 dim">No items match “{q}”.</div>
      )}

      {!isError &&
        rows.map((n) => {
          const isOpen = open === n.id;
          const t = itemTime(n);
          return (
            <div
              key={n.id}
              className="px-2 py-1 border-b border-[#161616] hover:bg-[#161616] cursor-pointer"
              title={n.summary ?? undefined}
              onClick={() => setOpen(isOpen ? null : n.id)}
            >
              <div className="flex gap-2 text-[10px] dim">
                <span className="truncate max-w-[50%] text-[var(--amber-dim)]">
                  {n.source}
                </span>
                <span title={t !== null ? new Date(t).toLocaleString() : undefined}>{ago(t, now)}</span>
                {!n.published_at && <span title="No publish date; showing fetch time">(fetched)</span>}
                {n.summary && <span className="ml-auto">{isOpen ? "▾" : "▸"}</span>}
              </div>
              {isSafeHttpUrl(n.url) ? (
                <a
                  href={n.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  className={`block hover:text-[var(--amber)] ${isOpen ? "" : "truncate"}`}
                >
                  {n.title}
                </a>
              ) : (
                <div className={isOpen ? "" : "truncate"}>{n.title}</div>
              )}
              {isOpen && n.summary && <div className="dim text-[11px] leading-snug pt-0.5 whitespace-pre-line">{n.summary}</div>}
            </div>
          );
        })}
    </div>
  );
}
