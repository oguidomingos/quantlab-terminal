"use client";

// Course reader: one transcript chunk with player, text (clean/raw), frames strip + lightbox, prev/next.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { hms, lab, type KbChunk } from "../../../lib/lab";
import { useLab } from "../../../store/lab";
import { ErrorLine, Highlight, Spinner, ep, kbKey } from "./shared";

type Props = {
  chunkId: number;
  terms: string[];
  showPlayer: boolean;
  setShowPlayer: (v: boolean) => void;
  onBack: () => void;
};

export default function Reader({ chunkId, terms, showPlayer, setShowPlayer, onBack }: Props) {
  const openChunk = useLab((s) => s.openChunk);
  const qc = useQueryClient();
  const rootRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const [raw, setRaw] = useState(false);
  const [seek, setSeek] = useState<number | null>(null); // player start override (segment click)
  const [lightbox, setLightbox] = useState<number | null>(null);

  const q = useQuery({ queryKey: kbKey.chunk(chunkId), queryFn: () => lab.chunk(chunkId), staleTime: Infinity });
  const c = q.data;

  // New chunk: reset per-chunk view state, scroll text to top.
  useEffect(() => {
    setSeek(null);
    setLightbox(null);
    textRef.current?.scrollTo({ top: 0 });
  }, [chunkId]);

  // Take keyboard focus only if the user was already interacting with this widget.
  useEffect(() => {
    const root = rootRef.current?.closest("[data-course-root]");
    if (root && root.contains(document.activeElement)) rootRef.current?.focus({ preventScroll: true });
  }, [chunkId]);

  // Prefetch neighbours so prev/next is instant.
  useEffect(() => {
    for (const id of [c?.prev_id, c?.next_id]) {
      if (id != null) qc.prefetchQuery({ queryKey: kbKey.chunk(id), queryFn: () => lab.chunk(id), staleTime: Infinity });
    }
  }, [c?.prev_id, c?.next_id, qc]);

  const go = (id: number | null | undefined) => id != null && openChunk(id);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const tag = (e.target as HTMLElement).tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    const frames = c?.frames ?? [];
    let handled = true;
    if (e.key === "Escape") {
      if (lightbox != null) setLightbox(null);
      else onBack();
    } else if (e.key === "ArrowLeft") {
      if (lightbox != null) setLightbox(Math.max(0, lightbox - 1));
      else go(c?.prev_id);
    } else if (e.key === "ArrowRight") {
      if (lightbox != null) setLightbox(Math.min(frames.length - 1, lightbox + 1));
      else go(c?.next_id);
    } else handled = false;
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className="absolute inset-0 z-10 flex flex-col bg-[var(--panel)] outline-none"
    >
      <Header c={c} onBack={onBack} showPlayer={showPlayer} setShowPlayer={setShowPlayer} go={go} />
      {q.isLoading && (
        <div className="p-2">
          <Spinner label="loading chunk…" />
        </div>
      )}
      {q.error && <ErrorLine error={q.error} />}
      {c && (
        <div className="flex-1 min-h-0 flex flex-col">
          {showPlayer && (
            <div className="shrink-0 border-b border-[var(--border)] bg-black flex justify-center">
              <div className="w-full max-w-[480px] aspect-video">
                <iframe
                  key={`${c.video_id}@${seek ?? c.t_start}`}
                  className="w-full h-full block"
                  src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(c.video_id)}?start=${Math.floor(
                    seek ?? c.t_start
                  )}${seek != null ? "&autoplay=1" : ""}`}
                  title={c.title}
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                />
              </div>
            </div>
          )}

          <div className="flex items-center gap-2 px-2 py-0.5 border-b border-[var(--border)] text-[10px] shrink-0">
            <span className="dim">{c.text_clean && !raw ? "CLEAN TEXT" : "RAW TRANSCRIPT"}</span>
            {c.text_clean && (
              <button className={`term-btn !text-[10px] !px-1 !py-0 ${raw ? "active" : ""}`} onClick={() => setRaw(!raw)}>
                {raw ? "SHOW CLEAN" : "SHOW RAW"}
              </button>
            )}
            {c.topic && <span className="amber truncate">#{c.topic}</span>}
            <span className="ml-auto dim">{c.frames.length} frames</span>
          </div>

          <div ref={textRef} className="flex-1 min-h-0 overflow-auto p-2 text-[12px] leading-[1.55]">
            {c.text_clean && !raw ? (
              <div className="whitespace-pre-wrap">
                <Highlight text={c.text_clean} terms={terms} />
              </div>
            ) : c.segments.length ? (
              <div className="space-y-0.5">
                {c.segments.map((s, i) => (
                  <div key={i} className="flex gap-2">
                    <button
                      className="dim hover:text-[var(--amber)] shrink-0 tabular-nums cursor-pointer text-[10px] pt-[2px]"
                      title="play from here"
                      onClick={() => {
                        setSeek(s.t_start);
                        setShowPlayer(true);
                      }}
                    >
                      {hms(s.t_start)}
                    </button>
                    <span>
                      <Highlight text={s.text} terms={terms} />
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="whitespace-pre-wrap">
                <Highlight text={c.text_raw || c.text} terms={terms} />
              </div>
            )}
          </div>

          {c.frames.length > 0 && (
            <div className="shrink-0 border-t border-[var(--border)] flex gap-1 overflow-x-auto p-1">
              {c.frames.map((f, i) => (
                <button
                  key={f.id}
                  className="shrink-0 relative border border-[var(--border)] hover:border-[var(--amber)] cursor-zoom-in"
                  onClick={() => setLightbox(i)}
                  title={`frame @ ${hms(f.t_ms / 1000)}`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={f.url} alt={`frame ${hms(f.t_ms / 1000)}`} loading="lazy" className="h-14 w-auto block" />
                  <span className="absolute bottom-0 right-0 bg-black/75 px-0.5 text-[9px] leading-[11px] tabular-nums">
                    {hms(f.t_ms / 1000)}
                  </span>
                </button>
              ))}
            </div>
          )}

          {lightbox != null && c.frames[lightbox] && (
            <Lightbox c={c} i={lightbox} setI={setLightbox} onSeek={(t) => { setSeek(t); setShowPlayer(true); setLightbox(null); }} />
          )}
        </div>
      )}
    </div>
  );
}

function Header({
  c, onBack, showPlayer, setShowPlayer, go,
}: {
  c: KbChunk | undefined;
  onBack: () => void;
  showPlayer: boolean;
  setShowPlayer: (v: boolean) => void;
  go: (id: number | null | undefined) => void;
}) {
  return (
    <div className="flex items-center gap-1 px-1 py-0.5 border-b border-[var(--border)] bg-[var(--panel-2)] shrink-0 text-[11px]">
      <button className="term-btn !px-1.5" onClick={onBack} title="back (Esc)">‹ BACK</button>
      {c ? (
        <>
          <span className="amber shrink-0">{ep(c.idx)}</span>
          <span className="truncate min-w-0" title={c.title}>{c.title}</span>
          <span className="dim shrink-0 tabular-nums">
            {hms(c.t_start)}–{hms(c.t_end)}
          </span>
          <span className="ml-auto" />
          <button
            className={`term-btn !px-1.5 ${showPlayer ? "active" : ""}`}
            onClick={() => setShowPlayer(!showPlayer)}
            title="toggle embedded player"
          >
            ▶ VIDEO
          </button>
          <button className="term-btn !px-1.5" disabled={c.prev_id == null} onClick={() => go(c.prev_id)} title="previous chunk (←)">
            ‹
          </button>
          <button className="term-btn !px-1.5" disabled={c.next_id == null} onClick={() => go(c.next_id)} title="next chunk (→)">
            ›
          </button>
          <a className="term-btn !px-1.5 no-underline" href={c.url} target="_blank" rel="noopener noreferrer" title="open on YouTube">
            YT ↗
          </a>
        </>
      ) : (
        <span className="dim">…</span>
      )}
    </div>
  );
}

function Lightbox({ c, i, setI, onSeek }: { c: KbChunk; i: number; setI: (i: number | null) => void; onSeek: (t: number) => void }) {
  const f = c.frames[i];
  const n = c.frames.length;
  return (
    <div className="absolute inset-0 z-20 bg-black/95 flex flex-col" onClick={() => setI(null)}>
      <div className="flex items-center gap-2 px-2 py-1 text-[11px] shrink-0" onClick={(e) => e.stopPropagation()}>
        <span className="amber">{ep(c.idx)}</span>
        <span className="tabular-nums">{hms(f.t_ms / 1000)}</span>
        <span className="dim">
          {i + 1}/{n}
        </span>
        <button className="term-btn !px-1.5" onClick={() => onSeek(f.t_ms / 1000)} title="play video from this frame">
          ▶ PLAY HERE
        </button>
        <span className="ml-auto" />
        <button className="term-btn !px-1.5" disabled={i === 0} onClick={() => setI(i - 1)}>‹</button>
        <button className="term-btn !px-1.5" disabled={i >= n - 1} onClick={() => setI(i + 1)}>›</button>
        <button className="term-btn !px-1.5" onClick={() => setI(null)} title="close (Esc)">✕</button>
      </div>
      <div className="flex-1 min-h-0 flex items-center justify-center p-1 cursor-zoom-out">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={f.url} alt={`frame ${hms(f.t_ms / 1000)}`} className="max-w-full max-h-full object-contain" />
      </div>
    </div>
  );
}
