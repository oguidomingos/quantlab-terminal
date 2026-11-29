"use client";

// Ask tab: grounded Q&A via the course Tutor. Answers cite [video_id@t]; those become reader chips.
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { hms, lab, type KbAnswer, type KbHit } from "../../../lib/lab";
import { useLab } from "../../../store/lab";
import { CiteChip, ErrorLine, Spinner, ep, type Cite } from "./shared";

export type AskEntry = { id: number; question: string; answer?: KbAnswer; error?: unknown; pending: boolean };

const MAX_HISTORY = 20;
let seq = 0;

// "[abc123XYZ_-@754]", "[abc@12:34]", "[a@1, b@2]"
const CITE_GROUP = /\[([^\[\]]*@[^\[\]]*)\]/g;
const CITE_ONE = /^\s*([A-Za-z0-9_-]{6,})\s*@\s*(\d+(?::\d{1,2}){0,2}(?:\.\d+)?)s?\s*$/;

function parseT(t: string): number {
  if (!t.includes(":")) return parseFloat(t);
  return t.split(":").reduce((acc, p) => acc * 60 + parseFloat(p), 0);
}

function renderAnswer(text: string, hits: KbHit[], hint: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let k = 0;
  for (const m of text.matchAll(CITE_GROUP)) {
    const parts = m[1].split(/[,;]/).map((p) => p.match(CITE_ONE));
    if (parts.some((p) => !p)) continue; // not a citation group; leave as text
    if (m.index! > last) out.push(text.slice(last, m.index));
    out.push(
      <Fragment key={`c${k++}`}>
        {parts.map((p, i) => {
          const c: Cite = { video_id: p![1], t_start: parseT(p![2]) };
          return <CiteChip key={i} c={c} hits={hits} hint={hint} />;
        })}
      </Fragment>
    );
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export default function AskTab({
  history, setHistory,
}: {
  history: AskEntry[];
  setHistory: (fn: (h: AskEntry[]) => AskEntry[]) => void;
}) {
  const [input, setInput] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const openChunk = useLab((s) => s.openChunk);
  const pending = history.some((h) => h.pending);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 1e9 });
  }, [history.length, pending]);

  const ask = async () => {
    const question = input.trim();
    if (!question || pending) return;
    const id = ++seq;
    setInput("");
    setHistory((h) => [...h, { id, question, pending: true }].slice(-MAX_HISTORY));
    try {
      const answer = await lab.ask(question);
      setHistory((h) => h.map((e) => (e.id === id ? { ...e, answer, pending: false } : e)));
    } catch (error) {
      setHistory((h) => h.map((e) => (e.id === id ? { ...e, error, pending: false } : e)));
    }
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      <div ref={scrollRef} className="flex-1 min-h-0 overflow-auto p-2 space-y-3">
        {history.length === 0 && (
          <div className="dim leading-relaxed">
            Ask the course Tutor. Answers are grounded only on retrieved transcript chunks and cite them as chips —
            click a chip to open the reader at that moment. Takes 5–20 s.
          </div>
        )}
        {history.map((e) => (
          <div key={e.id} className="space-y-1">
            <div>
              <span className="amber">Q ›</span> <span className="whitespace-pre-wrap">{e.question}</span>
            </div>
            {e.pending && <Spinner label="tutor thinking…" />}
            {e.error != null && <ErrorLine error={e.error} />}
            {e.answer && (
              <>
                <div className="leading-[1.55]">
                  <span className="up">A ›</span>{" "}
                  <span className="whitespace-pre-wrap">{renderAnswer(e.answer.answer, e.answer.hits, e.question)}</span>
                </div>
                {e.answer.hits.length > 0 && (
                  <details className="text-[11px]">
                    <summary className="dim cursor-pointer select-none">sources ({e.answer.hits.length})</summary>
                    <div className="mt-0.5">
                      {e.answer.hits.map((h) => (
                        <div
                          key={h.chunk_id}
                          onClick={() => openChunk(h.chunk_id)}
                          className="flex gap-1.5 px-1 py-[1px] cursor-pointer hover:bg-[#1a1a1a]"
                        >
                          <span className="amber shrink-0">{ep(h.idx)}</span>
                          <span className="dim shrink-0 tabular-nums">{hms(h.t_start)}</span>
                          <span className="truncate">{h.text}</span>
                        </div>
                      ))}
                    </div>
                  </details>
                )}
              </>
            )}
          </div>
        ))}
      </div>
      <div className="flex gap-1 p-1 border-t border-[var(--border)] shrink-0">
        <input
          className="flex-1 min-w-0"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              e.stopPropagation();
              ask();
            }
          }}
          placeholder="e.g. What is the 2022 model entry after a displacement?"
        />
        <button className="term-btn" onClick={ask} disabled={pending}>
          {pending ? "…" : "ASK"}
        </button>
        {history.length > 0 && !pending && (
          <button className="term-btn" onClick={() => setHistory(() => [])} title="clear history">
            CLR
          </button>
        )}
      </div>
    </div>
  );
}
