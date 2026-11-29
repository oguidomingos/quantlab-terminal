"use client";

// ICT Course widget — study tool over the distilled "2022 ICT Mentorship" playlist.
// Tabs: Search · Ask · Rules · Concepts · Episodes. The reader overlays the tab content and is
// driven by the shared store's `chunkId` (so other widgets can open a chunk here too).
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useLab } from "../../store/lab";
import AskTab, { type AskEntry } from "./course/AskTab";
import ConceptsTab from "./course/ConceptsTab";
import EpisodesTab from "./course/EpisodesTab";
import Reader from "./course/Reader";
import RulesTab from "./course/RulesTab";
import SearchTab, { type SearchHandle } from "./course/SearchTab";

type Tab = "search" | "ask" | "rules" | "concepts" | "episodes";
const TABS: [Tab, string][] = [
  ["search", "SEARCH"],
  ["ask", "ASK"],
  ["rules", "RULES"],
  ["concepts", "CONCEPTS"],
  ["episodes", "EPISODES"],
];

export default function CourseWidget() {
  const chunkId = useLab((s) => s.chunkId);
  const openChunk = useLab((s) => s.openChunk);

  const [tab, setTab] = useState<Tab>("search");
  const [input, setInput] = useState("");
  const [video, setVideo] = useState("");
  const [terms, setTerms] = useState<string[]>([]);
  const [showPlayer, setShowPlayer] = useState(true);
  const [history, setHistory] = useState<AskEntry[]>([]);

  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<SearchHandle>(null);
  const openedHere = useRef<number | null>(null);

  // Chunk opened by another widget (or a citation chip): don't carry over stale search highlights.
  useEffect(() => {
    if (chunkId != null && chunkId !== openedHere.current) setTerms([]);
    openedHere.current = null;
  }, [chunkId]);

  const openFromSearch = (id: number, t: string[]) => {
    openedHere.current = id;
    setTerms(t);
    openChunk(id);
  };

  const closeReader = () => {
    openChunk(null);
    // return focus to the widget so keyboard nav keeps working
    setTimeout(() => rootRef.current?.focus({ preventScroll: true }), 0);
  };

  const focusSearch = () => {
    if (chunkId != null) openChunk(null);
    setTab("search");
    setTimeout(() => searchRef.current?.focus(), 0);
  };

  const pickEpisode = (id: string) => {
    setVideo(id);
    focusSearch();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const el = e.target as HTMLElement;
    const typing = el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable;
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "/") {
      e.preventDefault();
      focusSearch();
      return;
    }
    if (chunkId == null && tab === "search" && searchRef.current?.key(e)) e.preventDefault();
  };

  return (
    <div
      ref={rootRef}
      data-course-root
      tabIndex={0}
      onKeyDown={onKeyDown}
      className="relative flex flex-col h-full min-h-0 text-[11px] outline-none"
    >
      <div className="flex items-center gap-[2px] px-1 py-[2px] border-b border-[var(--border)] shrink-0">
        {TABS.map(([k, label]) => (
          <button
            key={k}
            className={`term-btn !px-1.5 !py-0 !text-[10px] ${tab === k && chunkId == null ? "active" : ""}`}
            onClick={() => {
              setTab(k);
              if (chunkId != null) openChunk(null);
            }}
          >
            {label}
            {k === "ask" && history.some((h) => h.pending) && <span className="amber"> •</span>}
          </button>
        ))}
        {video && (
          <button
            className="ml-auto term-btn !px-1 !py-0 !text-[10px]"
            title="clear episode filter"
            onClick={() => setVideo("")}
          >
            EP FILTER ✕
          </button>
        )}
      </div>

      <div className="relative flex-1 min-h-0">
        {tab === "search" && (
          <SearchTab
            ref={searchRef}
            input={input}
            setInput={setInput}
            video={video}
            setVideo={setVideo}
            onOpen={openFromSearch}
          />
        )}
        {tab === "ask" && <AskTab history={history} setHistory={setHistory} />}
        {tab === "rules" && <RulesTab />}
        {tab === "concepts" && <ConceptsTab />}
        {tab === "episodes" && <EpisodesTab active={video} onPick={pickEpisode} />}

        {chunkId != null && (
          <Reader
            chunkId={chunkId}
            terms={terms}
            showPlayer={showPlayer}
            setShowPlayer={setShowPlayer}
            onBack={closeReader}
          />
        )}
      </div>
    </div>
  );
}
