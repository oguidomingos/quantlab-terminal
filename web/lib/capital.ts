// Capital-progress model and breakeven calculator for Paper 90.
// Constants come from the dev-window study (≤ 2023-12-31). The 2024-01-01..2026-04-30
// holdout was never opened and is not in this file.
import model from "./capital-model.json";

export type StrategyKey = "S1" | "S2" | "COMB";

export const CAPITAL_MODEL = model;
export const PAPER_START_CAPITAL = model.paperStartCapital;
export const DEFAULT_FEE_BRL = model.defaultFeeBrl;
export const DEFAULT_IR = model.defaultIr;

export type CalcInput = {
  capital: number;
  /** Per-order fee for the selected sleeve; for 50/50 this is the S1 fee. */
  feePerOrder: number;
  /** Per-order fee applied to S2 when strategy is COMB. Defaults to 0. */
  feePerOrderS2?: number;
  ir: number;
  strategy: StrategyKey;
  /** Optional conservative add-on: 1%/yr × (S1 leverage − 1). Off by default. */
  financingS1?: boolean;
};

export type CalcResult = {
  strategy: StrategyKey;
  label: string;
  window: string;
  ann: number;
  vol: number;
  sharpe: number;
  maxdd: number;
  negYears: number;
  ordersPerYear: number;
  preTax: number;
  afterTax: number;
  afterTaxPct: number;
  breakeven: number | null;
  /** capital / breakeven; null if there is no finite breakeven; Infinity if fee is 0 and edge > 0 */
  pctToBreakeven: number | null;
};

export function sleeve(strategy: StrategyKey) {
  return model.sleeves[strategy];
}

export function effectiveAnn(strategy: StrategyKey, financingS1 = false): number {
  const s1drag = financingS1 ? 0.01 * ((model.sleeves.S1.lev ?? 1) - 1) : 0;
  if (strategy === "S1") return model.sleeves.S1.ann - s1drag;
  if (strategy === "S2") return model.sleeves.S2.ann;
  return 0.5 * (model.sleeves.S1.ann - s1drag) + 0.5 * model.sleeves.S2.ann;
}

export function ordersPerYear(strategy: StrategyKey): number {
  if (strategy === "S1") return model.sleeves.S1.ordersPerYear;
  if (strategy === "S2") return model.sleeves.S2.ordersPerYear;
  return model.sleeves.S1.ordersPerYear + model.sleeves.S2.ordersPerYear;
}

export function project(input: CalcInput): CalcResult {
  const s = sleeve(input.strategy);
  const ann = effectiveAnn(input.strategy, !!input.financingS1);
  const orders = ordersPerYear(input.strategy);
  const K = Math.max(0, input.capital);
  const fee = Math.max(0, input.feePerOrder);
  const fee2 = Math.max(0, input.feePerOrderS2 ?? 0);
  const ir = Math.min(1, Math.max(0, input.ir));
  const feeTotal =
    input.strategy === "COMB"
      ? model.sleeves.S1.ordersPerYear * fee + model.sleeves.S2.ordersPerYear * fee2
      : orders * fee;
  const preTax = K * ann - feeTotal;
  const afterTax = preTax - Math.max(preTax, 0) * ir;
  let breakeven: number | null = null;
  if (ann > 0) breakeven = feeTotal <= 0 ? 0 : feeTotal / ann;
  const pctToBreakeven =
    breakeven === null ? null : breakeven === 0 ? Number.POSITIVE_INFINITY : K / breakeven;
  return {
    strategy: input.strategy,
    label: s.label,
    window: s.window,
    ann,
    vol: s.vol,
    sharpe: s.sharpe,
    maxdd: s.maxdd,
    negYears: s.negYears,
    ordersPerYear: orders,
    preTax,
    afterTax,
    afterTaxPct: K > 0 ? afterTax / K : 0,
    breakeven,
    pctToBreakeven,
  };
}

export type EquityPoint = {
  time: number;
  equity: number;
  pct: number;
  drawdown: number;
  ret: number;
};

/** Model equity path. `feeDrag` applies a uniform monthly fee drag (orders×fee/K / 12). */
export function equityFromMonthly(
  monthly: { t: number; r: number }[],
  capital: number,
  feeDragPerYear = 0,
): EquityPoint[] {
  const K = Math.max(0, capital);
  if (!monthly.length || K <= 0) return [];
  const drag = feeDragPerYear / 12;
  let eq = K;
  let peak = K;
  const out: EquityPoint[] = [];
  for (const p of monthly) {
    eq *= 1 + p.r - drag;
    peak = Math.max(peak, eq);
    out.push({
      time: p.t,
      equity: eq,
      pct: eq / K - 1,
      drawdown: eq / peak - 1,
      ret: p.r - drag,
    });
  }
  return out;
}

export const FEE_PRESETS: { label: string; fee: number }[] = [
  { label: "R$ 0", fee: 0 },
  { label: "US$ 1", fee: model.defaultFeeBrl },
  { label: "R$ 5", fee: 5 },
];

export const SAMPLE_CAPITALS = [5_000, 10_000, 25_000, 50_000, 100_000];

export function annualFeeDrag(strategy: StrategyKey, feePerOrder: number, feePerOrderS2 = 0): number {
  const fee = Math.max(0, feePerOrder);
  const fee2 = Math.max(0, feePerOrderS2);
  if (strategy === "COMB") return model.sleeves.S1.ordersPerYear * fee + model.sleeves.S2.ordersPerYear * fee2;
  return ordersPerYear(strategy) * fee;
}
