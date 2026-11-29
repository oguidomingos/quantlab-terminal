"use client";

// Search tab: debounced FTS search over transcript chunks, optional episode filter, keyboard nav.
import { useQuery } from "@tanstack/react-query";
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { hms, lab } from "../../../lib/lab";
import { ErrorLine, Highlight, Spinner, ep, kbKey, queryTerms, useVideos } from "./shared";

export type SearchHandle = { focus: () => void; key: (e: KeyboardEvent) => boolean };

type Props = {
  input: string;
  setInput: (s: string) => void;
  video: string;
  setVideo: (v: string) => void;
  onOpen: (chunkId: number, terms: string[]) => void;
};

const SearchTab = forwardRef<SearchHandle, Props>(function SearchTab({ input, setInput, video, setVideo, onOpen }, ref) {
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState(input.trim()); // committed (debounced) query
  const [sel, setSel] = useState(-1);
  const videos = useVideos();

  useEffect(() => {
    const t = setTimeout(() => setQ(input.trim()), 300);
    return () => clearTimeout(t);
  }, [input]);

  const enabled = q.length >= 2;
  const res = useQuery({
    queryKey: kbKey.search(q, video),
    queryFn: () => lab.search(q, 40, video || undefined),
    enabled,
    staleTime: 60_000,
  });
  const hits = enabled ? res.data ?? [] : [];
  const terms = useMemo(() => queryTerms(q), [q]);

  useEffect(() => setSel(-1), [q, video]);
  useEffect(() => {
    if (sel < 0) return;
    listRef.current?.querySelector<HTMLElement>(`[data-i="${sel}"]`)?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  const move = (d: number) => {
    if (!hits.length) return;
    setSel((s) => (s < 0 ? (d > 0 ? 0 : hits.length - 1) : Math.max(0, Math.min(hits.length - 1, s + d))));
  };
  const openSel = () => {
    const h = hits[sel] ?? null;
    if (h) onOpen(h.chunk_id, terms);
  };

  /** Keys arriving at the widget root (focus outside the input). Returns true if handled. */
  const key = (e: KeyboardEvent): boolean => {
    if (e.key === "ArrowDown") move(1);
    else if (e.key === "ArrowUp") move(-1);
    else if (e.key === "Enter" && sel >= 0) openSel();
    else return false;
    return true;
  };

  useImperativeHandle(ref, () => ({
    focus: () => {
      inputRef.current?.focus();
      inputRef.current?.select();
    },
    key,
  }));

  const onInputKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      const now = input.trim();
      if (sel >= 0 && now === q) openSel();
      else setQ(now); // search immediately
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      move(e.key === "ArrowDown" ? 1 : -1);
    } else if (e.key === "Escape") {
      e.preventDefault();
      if (input) setInput("");
      else inputRef.current?.blur();
    } else return;
    e.stopPropagation();
  };

  const vSel = videos.data?.find((v) => v.id === video);

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex gap-1 p-1 border-b border-[var(--border)] shrink-0">
        <input
          ref={inputRef}
          className="flex-1 min-w-0"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={onInputKey}
          placeholder="search transcripts…  ( / )"
          spellCheck={false}
        />
        <select
          className="max-w-[45%]"
          value={video}
          onChange={(e) => setVideo(e.target.value)}
          title="filter by episode"
        >
          <option value="">all episodes</option>
          {/* keep a selected id visible even if the list failed to load */}
          {video && !vSel && <option value={video}>{video}</option>}
          {(videos.data ?? []).map((v) => (
            <option key={v.id} value={v.id}>
              {ep(v.idx)} · {v.title}
            </option>
          ))}
        </select>
      </div>

      <div ref={listRef} className="flex-1 min-h-0 overflow-auto">
        {videos.error && !enabled && <ErrorLine error={videos.error} />}
        {!enabled && !videos.error && (
          <div className="dim p-2 leading-relaxed">
            {vSel ? (
              <>
                Searching inside <span className="amber">{ep(vSel.idx)}</span> {vSel.title}. Type at least 2 characters.
              </>
            ) : (
              <>
                Full-text search over the 2022 ICT Mentorship transcripts{videos.data ? ` (${videos.data.length} episodes)` : ""}.
                <br />/ focus · ↑↓ select · Enter open · Esc clear
              </>
            )}
          </div>
        )}
        {enabled && res.isFetching && !res.data && (
          <div className="p-2">
            <Spinner label="searching…" />
          </div>
        )}
        {enabled && res.error && <ErrorLine error={res.error} />}
        {enabled && res.data && hits.length === 0 && <div className="dim p-2">No matches for “{q}”.</div>}
        {hits.map((h, i) => (
          <div
            key={h.chunk_id}
            data-i={i}
            onClick={() => onOpen(h.chunk_id, terms)}
            onMouseEnter={() => setSel(i)}
            className={`px-2 py-1 border-b border-[#161616] cursor-pointer ${
              i === sel ? "bg-[#1a1a1a] shadow-[inset_2px_0_0_var(--amber)]" : ""
            }`}
          >
            <div className="flex items-baseline gap-1.5 text-[11px]">
              <span className="amber shrink-0">{ep(h.idx)}</span>
              <span className="truncate min-w-0 flex-1" title={h.title}>{h.title}</span>
              {h.topic && <span className="dim shrink-0 truncate max-w-[30%]">#{h.topic}</span>}
              <span className="dim shrink-0 tabular-nums">{hms(h.t_start)}</span>
            </div>
            <div className="text-[11px] leading-snug text-[#bdbdbd] line-clamp-3">
              <Highlight text={h.text} terms={terms} />
            </div>
          </div>
        ))}
        {enabled && hits.length > 0 && (
          <div className="dim px-2 py-1 text-[10px]">
            {hits.length} results{res.isFetching ? " · updating…" : ""}
          </div>
        )}
      </div>
    </div>
  );
});

export default SearchTab;
