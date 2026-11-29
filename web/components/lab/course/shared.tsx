"use client";

// Shared helpers for the ICT Course widget: error/offline lines, highlighting, citation chips.
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type MouseEvent } from "react";
import { hms, lab, type KbCitation, type KbHit, type KbVideo } from "../../../lib/lab";
import { useLab } from "../../../store/lab";

export const kbKey = {
  videos: ["lab", "kb", "videos"] as const,
  chunk: (id: number) => ["lab", "kb", "chunk", id] as const,
  search: (q: string, video: string) => ["lab", "kb", "search", q, video] as const,
  rules: ["lab", "kb", "rules"] as const,
  concepts: ["lab", "kb", "concepts"] as const,
};

const errMsg = (err: unknown) => (err instanceof Error ? err.message : String(err ?? ""));

/** Backend down / proxy can't reach FastAPI. */
export function isOffline(err: unknown): boolean {
  return /unreachable|failed to fetch|networkerror|load failed|HTTP 50[234]/i.test(errMsg(err));
}
/** Endpoint not there yet (e.g. rules before distillation phase 2). */
export function isNotFound(err: unknown): boolean {
  return /HTTP 404|not found/i.test(errMsg(err));
}

export function ErrorLine({ error }: { error: unknown }) {
  if (isOffline(error)) return <div className="dim p-2">QuantLab API offline</div>;
  return <div className="down p-2 break-words">{errMsg(error) || "error"}</div>;
}

export function Spinner({ label }: { label?: string }) {
  const [sec, setSec] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setSec((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <span className="inline-flex items-center gap-1.5 dim">
      <span className="inline-block w-3 h-3 rounded-full border border-[var(--amber)] border-t-transparent animate-spin" />
      {label ?? "working…"} {sec > 0 && <span>{sec}s</span>}
    </span>
  );
}

export function useVideos() {
  return useQuery({ queryKey: kbKey.videos, queryFn: lab.videos, staleTime: Infinity });
}

export function useVideoMap(): Map<string, KbVideo> {
  const { data } = useVideos();
  return useMemo(() => new Map((data ?? []).map((v) => [v.id, v])), [data]);
}

export const ep = (idx: number | null | undefined) => (idx == null ? "Ep ?" : `Ep ${String(idx).padStart(2, "0")}`);

export const ytUrl = (video_id: string, t: number) => `https://youtu.be/${encodeURIComponent(video_id)}?t=${Math.floor(t)}`;

/** Lower-case unique search terms, longest first (so the regex prefers longer matches). */
export function queryTerms(q: string): string[] {
  const words = q.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'_-]*/gu) ?? [];
  return [...new Set(words.filter((w) => w.length >= 2))].sort((a, b) => b.length - a.length);
}

const reEsc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Plain text with query terms wrapped in <mark>. React escapes every piece; no HTML injection. */
export function Highlight({ text, terms }: { text: string; terms: string[] }) {
  const key = terms.join("\u0000");
  const parts = useMemo(() => {
    if (!terms.length) return [text];
    return text.split(new RegExp(`(${terms.map(reEsc).join("|")})`, "gi"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, key]);
  return (
    <>
      {parts.map((p, i) =>
        i % 2 ? (
          <mark key={i} className="bg-[#ff990033] text-[var(--amber)] rounded-[1px]">
            {p}
          </mark>
        ) : (
          p
        )
      )}
    </>
  );
}

/** Mechanicity 0–3 as dots. */
export function Dots({ value }: { value: number | null }) {
  if (value == null) return <span className="dim" title="mechanicity n/a">···</span>;
  const v = Math.max(0, Math.min(3, Math.round(value)));
  return (
    <span title={`mechanicity ${v}/3`} className="tracking-[-1px]">
      {[0, 1, 2].map((i) => (
        <span key={i} className={i < v ? "amber" : "dim"}>
          {i < v ? "●" : "○"}
        </span>
      ))}
    </span>
  );
}

function nearestHit(hits: KbHit[], video_id: string, t: number, maxGap = 90): KbHit | null {
  let best: KbHit | null = null;
  let bd = Infinity;
  for (const h of hits) {
    if (h.video_id !== video_id) continue;
    const d = t >= h.t_start && t <= h.t_end ? 0 : Math.min(Math.abs(t - h.t_start), Math.abs(t - h.t_end));
    if (d < bd) {
      bd = d;
      best = h;
    }
  }
  return best && bd <= maxGap ? best : null;
}

export type Cite = Pick<KbCitation, "video_id" | "t_start"> & Partial<KbCitation>;

/**
 * Chip for a `[video_id@t]` citation. Resolution order:
 *  1. a known hit (e.g. Ask's retrieval hits) covering t → open reader on that chunk;
 *  2. a search for `hint` filtered to the video, nearest t_start → open reader;
 *  3. otherwise it behaves as a plain link to YouTube at t.
 */
export function CiteChip({ c, hits, hint }: { c: Cite; hits?: KbHit[]; hint?: string }) {
  const vmap = useVideoMap();
  const openChunk = useLab((s) => s.openChunk);
  const [state, setState] = useState<"idle" | "busy" | "yt">("idle");
  const v = vmap.get(c.video_id);
  const idx = c.idx ?? v?.idx;
  const title = c.title ?? v?.title ?? c.video_id;
  const href = c.url || ytUrl(c.video_id, c.t_start);
  const local = hits ? nearestHit(hits, c.video_id, c.t_start) : null;

  const onClick = async (e: MouseEvent<HTMLAnchorElement>) => {
    e.stopPropagation();
    if (state === "yt") return; // fall through to the link
    if (local) {
      e.preventDefault();
      openChunk(local.chunk_id);
      return;
    }
    if (!hint?.trim()) return; // plain link
    e.preventDefault();
    if (state === "busy") return;
    setState("busy");
    try {
      const res = await lab.search(hint, 50, c.video_id);
      const h = nearestHit(res, c.video_id, c.t_start, 600);
      if (h) {
        openChunk(h.chunk_id);
        setState("idle");
        return;
      }
    } catch {
      /* fall back to the link */
    }
    setState("yt");
  };

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={onClick}
      title={state === "yt" ? `chunk not found — click again to open on YouTube (${title})` : `${title} @ ${hms(c.t_start)}`}
      className="inline-flex items-center px-1 mx-[1px] border border-[var(--border)] hover:border-[var(--amber)] hover:text-[var(--amber)] bg-[var(--panel-2)] text-[10px] leading-[14px] whitespace-nowrap no-underline align-baseline cursor-pointer"
    >
      <span className="amber">{idx != null ? ep(idx) : c.video_id}</span>
      <span className="dim">&nbsp;{hms(c.t_start)}</span>
      {state === "busy" && <span className="dim">&nbsp;…</span>}
      {state === "yt" && <span className="dim">&nbsp;↗</span>}
    </a>
  );
}
