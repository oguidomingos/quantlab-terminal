"use client";

// Concepts tab: searchable glossary (term, aliases, definition, citations).
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { lab } from "../../../lib/lab";
import { CiteChip, ErrorLine, Highlight, Spinner, isNotFound, kbKey, queryTerms } from "./shared";
import { PENDING } from "./RulesTab";

export default function ConceptsTab() {
  const q = useQuery({ queryKey: kbKey.concepts, queryFn: lab.concepts, staleTime: 300_000 });
  const [filter, setFilter] = useState("");
  const [open, setOpen] = useState<number | null>(null);

  const terms = useMemo(() => queryTerms(filter), [filter]);
  const rows = useMemo(() => {
    const f = filter.trim().toLowerCase();
    const list = [...(q.data ?? [])].sort((a, b) => a.term.localeCompare(b.term));
    if (!f) return list;
    const score = (c: (typeof list)[number]) =>
      c.term.toLowerCase().includes(f) ? 0 : c.aliases.some((a) => a.toLowerCase().includes(f)) ? 1 : 2;
    return list
      .filter((c) => [c.term, ...c.aliases, c.definition ?? ""].some((s) => s.toLowerCase().includes(f)))
      .sort((a, b) => score(a) - score(b));
  }, [q.data, filter]);

  if (q.isLoading) return <div className="p-2"><Spinner label="loading concepts…" /></div>;
  if (q.error) return isNotFound(q.error) ? <div className="dim p-2">{PENDING}</div> : <ErrorLine error={q.error} />;
  if (!q.data?.length) return <div className="dim p-2">{PENDING}</div>;

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex gap-1 p-1 border-b border-[var(--border)] shrink-0 items-center">
        <input className="flex-1 min-w-0" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="search concepts…" />
        <span className="dim text-[10px] tabular-nums">
          {rows.length}/{q.data.length}
        </span>
      </div>
      <div className="flex-1 min-h-0 overflow-auto text-[11px]">
        {rows.length === 0 && <div className="dim p-2">No concepts match.</div>}
        {rows.map((c) => {
          const isOpen = open === c.id;
          return (
            <div
              key={c.id}
              className={`px-2 py-1 border-b border-[#161616] cursor-pointer ${isOpen ? "bg-[#141414]" : "hover:bg-[#1a1a1a]"}`}
              onClick={() => setOpen(isOpen ? null : c.id)}
            >
              <div className="flex items-baseline gap-1.5">
                <span className="amber font-bold">
                  <Highlight text={c.term} terms={terms} />
                </span>
                {c.aliases.length > 0 && (
                  <span className="dim truncate">
                    (<Highlight text={c.aliases.join(", ")} terms={terms} />)
                  </span>
                )}
                {c.citations.length > 0 && <span className="ml-auto dim text-[10px] shrink-0">{c.citations.length} cites</span>}
              </div>
              <div className={`leading-snug text-[#bdbdbd] ${isOpen ? "whitespace-pre-wrap" : "line-clamp-2"}`}>
                {c.definition ? <Highlight text={c.definition} terms={terms} /> : <span className="dim">no definition yet</span>}
              </div>
              {isOpen && c.citations.length > 0 && (
                <div className="flex flex-wrap gap-y-0.5 pt-1" onClick={(e) => e.stopPropagation()}>
                  {c.citations.map((ci, i) => <CiteChip key={i} c={ci} hint={c.term} />)}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
