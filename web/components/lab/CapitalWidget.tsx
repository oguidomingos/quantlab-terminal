"use client";

// Paper 90 capital-progress panel: model curve (dev window only) + live paper overlay
// + client-side breakeven calculator. No orders are sent.
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { fmt, pctClass } from "../../lib/api";
import {
  CAPITAL_MODEL,
  DEFAULT_FEE_BRL,
  DEFAULT_IR,
  FEE_PRESETS,
  PAPER_START_CAPITAL,
  SAMPLE_CAPITALS,
  annualFeeDrag,
  equityFromMonthly,
  project,
  sleeve,
  type StrategyKey,
} from "../../lib/capital";
import { lab, type PaperForward, type PaperLive } from "../../lib/lab";

const POLL = 30_000;
const LIVE_POLL = 300_000;

type ChartMode = "brl" | "pct" | "dd";

function brl(n: number | null | undefined, digits = 0): string {
  if (n === null || n === undefined || !isFinite(n)) return "—";
  return `R$ ${fmt(n, digits)}`;
}

function pct(n: number | null | undefined, digits = 1): string {
  if (n === null || n === undefined || !isFinite(n)) return "—";
  return `${n >= 0 ? "+" : ""}${(n * 100).toFixed(digits)}%`;
}

function isoDay(sec: number): string {
  if (!isFinite(sec)) return "—";
  return new Date(sec * 1000).toISOString().slice(0, 10);
}

function liveEquity(fw?: PaperForward, live?: PaperLive): { time: number; equity: number; drawdown: number }[] {
  const start = live?.capital ?? PAPER_START_CAPITAL;
  const closed = fw?.equity ?? [];
  const open = (fw?.sleeves ?? []).reduce((acc, s) => acc + (s.open_mtm_brl ?? 0), 0);
  const livePnl = live?.total_brl;
  const extra = livePnl !== undefined && isFinite(livePnl) ? livePnl : open;
  const lastClosed = closed.length ? closed[closed.length - 1].equity : start;
  const nowEq = lastClosed + extra;
  const peak = Math.max(start, ...closed.map((p) => p.equity), nowEq);
  const out = closed.length
    ? closed.map((p) => ({ ...p, drawdown: p.equity / peak - 1 }))
    : [{ time: Date.parse(`${fw?.paper_start ?? "2026-11-30"}T00:00:00Z`) / 1000, equity: start, drawdown: 0 }];
  if (extra !== 0 || !closed.length) {
    const t = live?.last_update ? Date.parse(live.last_update) / 1000 : Date.now() / 1000;
    if (isFinite(t)) out.push({ time: t, equity: nowEq, drawdown: nowEq / peak - 1 });
  }
  return out;
}

function monthlyFromForward(fw?: PaperForward): { year: number; month: number; r: number }[] {
  const rows = (fw?.sleeves ?? []).flatMap((s) => s.periods.filter((p) => p.complete));
  if (!rows.length) return [];
  const by = new Map<string, number>();
  for (const p of rows) {
    const d = new Date(p.time * 1000);
    const key = `${d.getUTCFullYear()}-${d.getUTCMonth()}`;
    by.set(key, (by.get(key) ?? 0) + p.net);
  }
  return [...by.entries()].map(([k, r]) => {
    const [y, m] = k.split("-").map(Number);
    return { year: y, month: m, r };
  });
}

export default function CapitalWidget() {
  const [strategy, setStrategy] = useState<StrategyKey>("COMB");
  const [capital, setCapital] = useState(PAPER_START_CAPITAL);
  const [fee, setFee] = useState(DEFAULT_FEE_BRL);
  const [feeS2, setFeeS2] = useState(0);
  const [irPct, setIrPct] = useState(DEFAULT_IR * 100);
  const [financingS1, setFinancingS1] = useState(false);
  const [chart, setChart] = useState<ChartMode>("brl");

  const fw = useQuery({ queryKey: ["lab-paper-forward"], queryFn: lab.paperForward, refetchInterval: POLL });
  const live = useQuery({ queryKey: ["lab-paper-live"], queryFn: lab.paperLive, refetchInterval: LIVE_POLL });

  const calc = useMemo(
    () => project({ capital, feePerOrder: fee, feePerOrderS2: feeS2, ir: irPct / 100, strategy, financingS1 }),
    [capital, fee, feeS2, irPct, strategy, financingS1],
  );
  const s = sleeve(strategy);
  const modelEq = useMemo(
    () => equityFromMonthly(s.monthly, capital, capital > 0 ? annualFeeDrag(strategy, fee, feeS2) / capital : 0),
    [s.monthly, capital, strategy, fee, feeS2],
  );
  const paperEq = useMemo(() => liveEquity(fw.data, live.data), [fw.data, live.data]);
  const paperNow = paperEq.length ? paperEq[paperEq.length - 1] : null;
  const paperStart = live.data?.capital ?? PAPER_START_CAPITAL;
  const paperPct = paperNow && paperStart ? paperNow.equity / paperStart - 1 : null;
  const liveMonths = useMemo(() => monthlyFromForward(fw.data), [fw.data]);

  const table = SAMPLE_CAPITALS.map((K) =>
    project({ capital: K, feePerOrder: fee, feePerOrderS2: feeS2, ir: irPct / 100, strategy, financingS1 }),
  );

  const be = calc.breakeven;
  const toward = calc.pctToBreakeven;
  const towardPct = toward === null ? null : toward === Number.POSITIVE_INFINITY ? 1 : Math.max(0, toward);
  const towardLabel =
    toward === null
      ? "sem equilíbrio (edge ≤ 0)"
      : toward === Number.POSITIVE_INFINITY
        ? "já no lucro esperado (custo/ordem = 0)"
        : toward >= 1
          ? `${(toward * 100).toFixed(0)}% do equilíbrio`
          : `${(toward * 100).toFixed(0)}% do caminho até o equilíbrio`;

  const chartData = modelEq.map((p) => ({
    time: p.time,
    equity: p.equity,
    pct: p.pct * 100,
    drawdown: p.drawdown * 100,
  }));
  const yKey = chart === "brl" ? "equity" : chart === "pct" ? "pct" : "drawdown";
  const yFmt = (v: number) => (chart === "brl" ? fmt(v, 0) : `${v.toFixed(0)}%`);
  const yStroke = chart === "dd" ? "#ff3d3d" : "#ff9900";

  return (
    <div className="flex flex-col h-full text-[11px]">
      <div className="flex gap-1 p-1 items-center flex-wrap border-b border-[var(--border)]">
        {(["S1", "S2", "COMB"] as StrategyKey[]).map((k) => (
          <button key={k} className={`term-btn ${strategy === k ? "active" : ""}`} onClick={() => setStrategy(k)}>
            {k === "COMB" ? "50/50" : k}
          </button>
        ))}
        <span className="ml-auto dim" title={CAPITAL_MODEL.source}>
          modelo dev {s.window}
        </span>
      </div>

      <div className="flex gap-2 p-1 items-end flex-wrap border-b border-[#161616]">
        <Field label="Capital (R$)">
          <input
            type="number"
            min={0}
            step={1000}
            value={capital}
            onChange={(e) => setCapital(Number(e.target.value) || 0)}
            className="w-24 bg-transparent border-b border-[var(--amber-dim)] text-[var(--text)] px-0 py-0 text-[11px]"
          />
        </Field>
        <Field label={strategy === "COMB" ? "Custo/ordem S1 (R$)" : "Custo/ordem (R$)"}>
          <input
            type="number"
            min={0}
            step={0.5}
            value={fee}
            onChange={(e) => setFee(Number(e.target.value) || 0)}
            className="w-16 bg-transparent border-b border-[var(--amber-dim)] text-[var(--text)] px-0 py-0 text-[11px]"
          />
        </Field>
        <div className="flex gap-1 items-center">
          {FEE_PRESETS.map((p) => (
            <button key={p.label} className={`term-btn ${fee === p.fee ? "active" : ""}`} onClick={() => setFee(p.fee)}>
              {p.label}
            </button>
          ))}
        </div>
        {strategy === "COMB" && (
          <Field label="Custo/ordem S2 (R$)">
            <input
              type="number"
              min={0}
              step={0.5}
              value={feeS2}
              onChange={(e) => setFeeS2(Number(e.target.value) || 0)}
              className="w-16 bg-transparent border-b border-[var(--amber-dim)] text-[var(--text)] px-0 py-0 text-[11px]"
            />
          </Field>
        )}
        <Field label="IR %">
          <input
            type="number"
            min={0}
            max={100}
            step={1}
            value={irPct}
            onChange={(e) => setIrPct(Number(e.target.value) || 0)}
            className="w-12 bg-transparent border-b border-[var(--amber-dim)] text-[var(--text)] px-0 py-0 text-[11px]"
          />
        </Field>
        <label className="flex items-center gap-1 dim cursor-pointer" title="1% a.a. sobre (alavancagem média do S1 − 1). Não está no backtest; cenário conservador.">
          <input type="checkbox" checked={financingS1} onChange={(e) => setFinancingS1(e.target.checked)} />
          fin. S1 1%
        </label>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-x-3 gap-y-1 px-2 py-1 border-b border-[#161616]">
        <Stat label="Excesso a.a." value={pct(calc.ann)} title="Já líquido de custos proporcionais do backtest. Não é retorno vs CDI." />
        <Stat label="Sharpe / max DD" value={`${fmt(calc.sharpe, 2)} / ${pct(calc.maxdd, 0)}`} />
        <Stat label="Ordens/ano" value={fmt(calc.ordersPerYear, 0)} />
        <Stat label="Anos negativos" value={`${(calc.negYears * 100).toFixed(0)}%`} />
        <Stat label="Líquido esperado / ano" value={brl(calc.afterTax)} className={pctClass(calc.afterTax)} title={`Pré-IR ${brl(calc.preTax)}; IR só incide sobre ganho positivo.`} />
        <Stat label="Líquido %" value={pct(calc.afterTaxPct)} className={pctClass(calc.afterTaxPct)} />
        <Stat label="Equilíbrio" value={be === null ? "—" : be === 0 ? "R$ 0" : brl(be)} title="Capital em que o excesso esperado cobre a corretagem fixa, depois do IR de ganho zero." />
        <Stat label="Paper agora" value={paperNow ? brl(paperNow.equity) : "—"} className={pctClass(paperPct)} title="R$50k inicial + períodos fechados + MTM aberto." />
      </div>

      <div className="px-2 py-1 border-b border-[#161616]">
        <div className="flex justify-between dim mb-0.5">
          <span>{towardLabel}</span>
          <span>{be === null || be === 0 ? "" : `${brl(capital)} / ${brl(be)}`}</span>
        </div>
        <div className="h-2 bg-[#1a1a1a] border border-[#262626]">
          <div
            className="h-full"
            style={{
              width: `${Math.min(100, (towardPct ?? 0) * 100)}%`,
              background: toward !== null && toward >= 1 ? "var(--up)" : "var(--amber)",
            }}
          />
        </div>
      </div>

      <div className="flex gap-1 px-1 pt-1 items-center">
        {([
          ["brl", "R$"],
          ["pct", "%"],
          ["dd", "Drawdown"],
        ] as [ChartMode, string][]).map(([k, label]) => (
          <button key={k} className={`term-btn ${chart === k ? "active" : ""}`} onClick={() => setChart(k)}>
            {label}
          </button>
        ))}
        <span className="dim ml-auto" title="Curva do modelo já inclui uma estimativa uniforme da corretagem fixa (ordens × custo / capital).">
          curva do modelo{fee > 0 ? " (c/ custo fixo)" : ""}
        </span>
      </div>
      <div className="h-[150px] min-h-[120px] p-1">
        {chartData.length < 2 ? (
          <div className="p-2 dim">Sem pontos de equity no modelo.</div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chartData} margin={{ top: 4, right: 8, bottom: 0, left: -10 }}>
              <defs>
                <linearGradient id="capFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={yStroke} stopOpacity={0.35} />
                  <stop offset="100%" stopColor={yStroke} stopOpacity={0} />
                </linearGradient>
              </defs>
              <XAxis
                dataKey="time"
                type="number"
                domain={["dataMin", "dataMax"]}
                stroke="#808080"
                fontSize={9}
                tickFormatter={(t: number) => isoDay(t).slice(0, 4)}
              />
              <YAxis stroke="#808080" fontSize={9} domain={["auto", "auto"]} tickFormatter={yFmt} />
              <Tooltip
                contentStyle={{ background: "#111", border: "1px solid #262626", fontSize: 10 }}
                labelStyle={{ color: "#808080" }}
                labelFormatter={(t) => isoDay(Number(t))}
                formatter={(v) => [chart === "brl" ? brl(Number(v)) : `${Number(v).toFixed(1)}%`, chart === "dd" ? "DD" : "equity"]}
              />
              <Area
                type="monotone"
                dataKey={yKey}
                stroke={yStroke}
                strokeWidth={1.5}
                fill="url(#capFill)"
                isAnimationActive={false}
                dot={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>

      <Heatmap monthly={s.monthly} title="Retornos mensais do modelo (excesso, antes da corretagem fixa)" />

      <div className="px-2 py-1 border-t border-[#161616]">
        <div className="dim mb-1">Líquido esperado / ano depois do IR, nestes capitais</div>
        <table className="data-table">
          <thead>
            <tr>
              {SAMPLE_CAPITALS.map((K) => (
                <th key={K}>{brl(K, 0)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              {table.map((row, i) => (
                <td key={SAMPLE_CAPITALS[i]} className={pctClass(row.afterTax)}>
                  {brl(row.afterTax)}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>

      <div className="px-2 py-1 border-t border-[#161616] flex gap-3 flex-wrap">
        <span className="font-bold amber">PAPER 90</span>
        {fw.isError || live.isError ? (
          <span className="dim">API offline — calculadora segue no modelo.</span>
        ) : (
          <>
            <span>
              <span className="dim">equity</span>{" "}
              <span className={pctClass(paperPct)}>{paperNow ? `${brl(paperNow.equity)} (${pct(paperPct, 2)})` : "—"}</span>
            </span>
            <span>
              <span className="dim">DD</span>{" "}
              <span className={paperNow && paperNow.drawdown < 0 ? "down" : "dim"}>
                {paperNow ? pct(paperNow.drawdown, 2) : "—"}
              </span>
            </span>
            <span className="dim">
              {fw.data?.paper_start ?? "—"} · períodos fechados{" "}
              {(fw.data?.sleeves ?? []).reduce((n, s) => n + (s.forward?.n ?? 0), 0)}
            </span>
            {liveMonths.length > 0 && (
              <span className="dim">meses live: {liveMonths.map((m) => `${m.year}-${String(m.month + 1).padStart(2, "0")} ${pct(m.r, 1)}`).join(" · ")}</span>
            )}
          </>
        )}
      </div>

      <p className="px-2 py-1 dim leading-snug border-t border-[#161616]">
        O retorno do modelo é excesso sobre o caixa, já descontados os custos proporcionais do backtest. Corretagem
        fixa e IR entram só na calculadora. Holdout 2024–abr/2026 não foi aberto. Em cerca de 1 em 3 anos o resultado
        é negativo. Não é lucro acima do CDI. No 50/50 o custo/ordem principal vale para o S1; o do S2 começa em R$ 0 (corretagem típica B3).
      </p>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-0.5">
      <span className="dim text-[10px]">{label}</span>
      {children}
    </label>
  );
}

function Stat({ label, value, className, title }: { label: string; value: string; className?: string; title?: string }) {
  return (
    <span title={title}>
      <span className="dim">{label}</span> <span className={className ?? "amber"}>{value}</span>
    </span>
  );
}

function Heatmap({ monthly, title }: { monthly: { t: number; r: number }[]; title: string }) {
  const years = useMemo(() => {
    const map = new Map<number, (number | null)[]>();
    for (const p of monthly) {
      const d = new Date(p.t * 1000);
      const y = d.getUTCFullYear();
      const m = d.getUTCMonth();
      if (!map.has(y)) map.set(y, Array(12).fill(null));
      map.get(y)![m] = p.r;
    }
    return [...map.entries()].sort((a, b) => a[0] - b[0]);
  }, [monthly]);
  if (!years.length) return null;
  const months = ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"];
  return (
    <div className="px-2 py-1 overflow-auto">
      <div className="dim mb-1">{title}</div>
      <table className="data-table text-[10px]">
        <thead>
          <tr>
            <th></th>
            {months.map((m) => (
              <th key={m}>{m}</th>
            ))}
            <th>Ano</th>
          </tr>
        </thead>
        <tbody>
          {years.map(([y, row]) => {
            const present = row.filter((v): v is number => v !== null);
            const yr = present.length ? present.reduce((a, b) => (1 + a) * (1 + b) - 1, 0) : null;
            return (
              <tr key={y}>
                <td className="dim">{y}</td>
                {row.map((v, i) => (
                  <td key={i} style={cellStyle(v)} title={v === null ? "" : `${y}-${String(i + 1).padStart(2, "0")} ${pct(v, 2)}`}>
                    {v === null ? "" : (v * 100).toFixed(0)}
                  </td>
                ))}
                <td className={yr === null ? "dim" : pctClass(yr)}>{yr === null ? "" : (yr * 100).toFixed(0)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function cellStyle(v: number | null): CSSProperties | undefined {
  if (v === null) return undefined;
  const a = Math.min(0.7, Math.abs(v) / 0.08);
  return { background: v >= 0 ? `rgba(0,200,83,${a})` : `rgba(255,61,61,${a})`, textAlign: "center" };
}
