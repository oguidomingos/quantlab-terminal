"use client";

// Rules tab: distilled rulebook grouped by concept, mechanicity dots, expandable detail.
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { lab, type KbRule } from "../../../lib/lab";
import { CiteChip, Dots, ErrorLine, Spinner, isNotFound, kbKey } from "./shared";

export const PENDING = "Rulebook pending (distillation phase 2)";

const FIELDS: [keyof KbRule, string][] = [
  ["context", "Context"],
  ["condition", "Condition"],
  ["entry", "Entry"],
  ["stop", "Stop"],
  ["target", "Target"],
  ["management", "Mgmt"],
  ["session", "Session"],
  ["market", "Market"],
  ["timeframe", "TF"],
];

export default function RulesTab() {
  const q = useQuery({ queryKey: kbKey.rules, queryFn: () => lab.rules(), staleTime: 300_000 });
  const [filter, setFilter] = useState("");
  const [minMech, setMinMech] = useState(0);
  const [open, setOpen] = useState<Set<number>>(new Set());

  const groups = useMemo(() => {
    const f = filter.trim().toLowerCase();
    const rows = (q.data ?? []).filter(
      (r) =>
        (r.mechanicity ?? 0) >= minMech &&
        (!f || [r.name, r.concept, r.condition, r.entry, r.context].some((s) => s?.toLowerCase().includes(f)))
    );
    const m = new Map<string, KbRule[]>();
    for (const r of rows) {
      const k = r.concept || "(no concept)";
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(r);
    }
    for (const list of m.values()) list.sort((a, b) => (b.mechanicity ?? -1) - (a.mechanicity ?? -1) || a.name.localeCompare(b.name));
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [q.data, filter, minMech]);

  const toggle = (id: number) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  if (q.isLoading) return <div className="p-2"><Spinner label="loading rules…" /></div>;
  if (q.error) return isNotFound(q.error) ? <div className="dim p-2">{PENDING}</div> : <ErrorLine error={q.error} />;
  if (!q.data?.length) return <div className="dim p-2">{PENDING}</div>;

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex gap-1 p-1 border-b border-[var(--border)] shrink-0 items-center">
        <input className="flex-1 min-w-0" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="filter rules…" />
        <span className="dim text-[10px]">mech ≥</span>
        {[0, 1, 2, 3].map((n) => (
          <button key={n} className={`term-btn !px-1.5 ${minMech === n ? "active" : ""}`} onClick={() => setMinMech(n)}>
            {n}
          </button>
        ))}
      </div>
      <div className="flex-1 min-h-0 overflow-auto text-[11px]">
        {groups.length === 0 && <div className="dim p-2">No rules match.</div>}
        {groups.map(([concept, rules]) => (
          <div key={concept}>
            <div className="sticky top-0 z-[1] bg-[var(--panel-2)] px-2 py-[2px] text-[10px] uppercase tracking-wider amber border-b border-[var(--border)]">
              {concept} <span className="dim">({rules.length})</span>
            </div>
            {rules.map((r) => {
              const isOpen = open.has(r.id);
              return (
                <div key={r.id} className="border-b border-[#161616]">
                  <div className="flex items-center gap-2 px-2 py-[3px] cursor-pointer hover:bg-[#1a1a1a]" onClick={() => toggle(r.id)}>
                    <span className="dim w-2">{isOpen ? "▾" : "▸"}</span>
                    <span className="flex-1 truncate" title={r.name}>{r.name}</span>
                    {r.ambiguities.length > 0 && <span className="dim text-[10px]" title="ambiguities">?{r.ambiguities.length}</span>}
                    {r.timeframe && <span className="dim text-[10px]">{r.timeframe}</span>}
                    <Dots value={r.mechanicity} />
                  </div>
                  {isOpen && (
                    <div className="px-2 pb-2 pl-6 space-y-[2px]">
                      {FIELDS.map(([k, label]) => {
                        const v = r[k] as string | null;
                        return v ? (
                          <div key={k} className="grid grid-cols-[64px_1fr] gap-2">
                            <span className="dim">{label}</span>
                            <span className="whitespace-pre-wrap">{v}</span>
                          </div>
                        ) : null;
                      })}
                      {r.ambiguities.length > 0 && (
                        <div className="grid grid-cols-[64px_1fr] gap-2">
                          <span className="down">Ambig.</span>
                          <ul className="list-disc pl-4">
                            {r.ambiguities.map((a, i) => <li key={i}>{a}</li>)}
                          </ul>
                        </div>
                      )}
                      {r.citations.length > 0 && (
                        <div className="grid grid-cols-[64px_1fr] gap-2 pt-0.5">
                          <span className="dim">Cites</span>
                          <span className="flex flex-wrap gap-y-0.5">
                            {r.citations.map((c, i) => <CiteChip key={i} c={c} hint={r.concept ?? r.name} />)}
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
