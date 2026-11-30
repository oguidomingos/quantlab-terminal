// QuantLab Lab API client + types. Mirrors C:\QuantLab\docs\api_contract.md (v1).
// All calls go through the Next proxy /api/lab/* → FastAPI (LAB_API_URL, default :8000).
import { apiGet, apiPost } from "./api";

export const LAB = "/api/lab";
export const enc = encodeURIComponent;

export type LabHealth = { ok: boolean; kb: { videos: number; chunks: number; frames: number; rules: number }; data_symbols: number };
export type LabSymbol = { symbol: string; timeframes: string[] };
export type LabCandle = { time: number; open: number; high: number; low: number; close: number; volume: number };

export type KbCitation = { video_id: string; t_start: number; url: string; idx?: number; title?: string };
export type KbVideo = { id: string; idx: number; title: string; duration: number; n_segments: number; n_frames: number };
export type KbHit = {
  chunk_id: number; video_id: string; idx: number; title: string;
  t_start: number; t_end: number; text: string; topic: string | null; score: number; url: string;
};
export type KbFrame = { id: number; t_ms: number; url: string };
export type KbChunk = KbHit & {
  text_raw: string; text_clean: string | null;
  segments: { t_start: number; t_end: number; text: string }[];
  frames: KbFrame[]; prev_id: number | null; next_id: number | null;
};
export type KbRule = {
  id: number; name: string; concept: string | null; context: string | null; condition: string | null;
  entry: string | null; stop: string | null; target: string | null; management: string | null;
  session: string | null; market: string | null; timeframe: string | null; mechanicity: number | null;
  ambiguities: string[]; citations: KbCitation[];
};
export type KbConcept = { id: number; term: string; aliases: string[]; definition: string | null; citations: KbCitation[] };
export type KbAnswer = { answer: string; citations: KbCitation[]; hits: KbHit[] };

export type BacktestStatus = "pass" | "fail" | "pending" | "info";
export type BacktestSummary = {
  id: string; probe: number | null; title: string; report: string; results_json: string | null;
  status: BacktestStatus; date: string | null; symbols: string[]; timeframe: string | null;
  headline: string; has_trades: boolean;
};
export type BacktestDetail = BacktestSummary & { markdown: string; metrics: Record<string, number | string> };
export type LabTrade = {
  id: number; variant: string; symbol: string; side: "long" | "short";
  entry_time: number; entry_price: number; exit_time: number; exit_price: number;
  stop: number | null; target: number | null; pnl: number; r: number | null; reason: string | null;
};
export type EquityPoint = { time: number; equity: number; drawdown: number };

export type LabSignal = {
  id: number; strategy: string; symbol: string; tf: string; time: number; side: "long" | "short";
  entry: number; stop: number | null; target: number | null; context: string | null; citations: KbCitation[];
};
export type PaperPosition = {
  id: number; strategy: string; symbol: string; side: "long" | "short"; qty: number;
  entry_time: number; entry_price: number; stop: number | null; target: number | null;
  last_price: number | null; upnl: number | null;
};
export type PaperFill = {
  id: number; strategy: string; symbol: string; side: "long" | "short"; qty: number; time: number;
  price: number; kind: "entry" | "exit"; reason: string | null; pnl: number | null;
};
export type PaperForwardSleeve = {
  key: string; label: string; signal_date: string | null;
  forward: { n: number; ann?: number; sharpe?: number; maxdd?: number; total?: number };
  forward_brl: number; open_mtm_brl: number;
  burned: { n: number; ann?: number; sharpe?: number; maxdd?: number; total?: number };
  n_long: number; n_short: number; weights: [string, number][];
  periods: { time: number; sig: string; net: number; brl: number; complete: boolean }[];
};
export type PaperForward = {
  ok: boolean; run?: string; paper_start?: string; combined_forward_brl?: number;
  data?: { etf_last?: string; b3_last?: string; fallback?: boolean; lost?: string[]; snapshot?: string };
  sleeves: PaperForwardSleeve[]; equity: EquityPoint[];
};
export type PaperLiveAsset = {
  symbol: string; side: "long" | "short"; weight: number;
  entry: number | null; entry_date: string | null; last: number | null;
  pct: number | null; brl: number | null; status: "ok" | "missing_entry" | "missing_last" | string;
};
export type PaperLiveSleeve = {
  key: string; label: string; signal_date: string | null;
  share: number; notional_brl: number; n_long: number; n_short: number; n_missing: number;
  total_brl: number; assets: PaperLiveAsset[];
};
export type PaperLive = {
  ok: boolean; last_update?: string; cache_ttl_sec?: number; cached?: boolean;
  price_error?: string | null; entry_note?: string; capital?: number;
  run?: string; paper_start?: string; total_brl?: number; sleeves: PaperLiveSleeve[];
};
export type NewsTopic = "crypto" | "macro" | "indices";
export type NewsItem = {
  id: string; title: string; url: string; source: string; published_at: string | null;
  fetched_at: string; topic: NewsTopic; summary: string | null;
};

const qs = (p: Record<string, string | number | undefined | null>) => {
  const s = Object.entries(p)
    .filter(([, v]) => v !== undefined && v !== null && v !== "")
    .map(([k, v]) => `${k}=${enc(String(v))}`)
    .join("&");
  return s ? `?${s}` : "";
};

export const lab = {
  health: () => apiGet<LabHealth>(`${LAB}/health`),
  symbols: () => apiGet<LabSymbol[]>(`${LAB}/symbols`),
  candles: (symbol: string, tf: string, p: { start?: string; end?: string; limit?: number } = {}) =>
    apiGet<LabCandle[]>(`${LAB}/candles/${enc(symbol)}/${enc(tf)}${qs(p)}`),

  videos: () => apiGet<KbVideo[]>(`${LAB}/kb/videos`),
  search: (q: string, k = 10, video_id?: string) => apiGet<KbHit[]>(`${LAB}/kb/search${qs({ q, k, video_id })}`),
  chunk: (id: number) => apiGet<KbChunk>(`${LAB}/kb/chunk/${id}`),
  rules: (concept?: string) => apiGet<KbRule[]>(`${LAB}/kb/rules${qs({ concept })}`),
  concepts: () => apiGet<KbConcept[]>(`${LAB}/kb/concepts`),
  ask: (question: string, k = 8) => apiPost<KbAnswer>(`${LAB}/kb/ask`, { question, k }),

  backtests: () => apiGet<BacktestSummary[]>(`${LAB}/backtests`),
  backtest: (id: string) => apiGet<BacktestDetail>(`${LAB}/backtests/${enc(id)}`),
  variants: (id: string) => apiGet<string[]>(`${LAB}/backtests/${enc(id)}/variants`),
  trades: (id: string, variant?: string) => apiGet<LabTrade[]>(`${LAB}/backtests/${enc(id)}/trades${qs({ variant })}`),
  equity: (id: string, variant?: string) => apiGet<EquityPoint[]>(`${LAB}/backtests/${enc(id)}/equity${qs({ variant })}`),

  signals: (symbol?: string, limit = 200) => apiGet<LabSignal[]>(`${LAB}/signals${qs({ symbol, limit })}`),
  paperPositions: () => apiGet<PaperPosition[]>(`${LAB}/paper/positions`),
  paperFills: (limit = 200) => apiGet<PaperFill[]>(`${LAB}/paper/fills${qs({ limit })}`),
  paperEquity: () => apiGet<EquityPoint[]>(`${LAB}/paper/equity`),
  paperForward: () => apiGet<PaperForward>(`${LAB}/paper/forward`),
  paperLive: () => apiGet<PaperLive>(`${LAB}/paper/live`),

  news: (p: { topic?: NewsTopic; q?: string; limit?: number; refresh?: 0 | 1 } = {}) =>
    apiGet<NewsItem[]>(`${LAB}/news${qs(p)}`),
};

/** "1:02:03" / "4:05" from seconds. */
export function hms(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const mm = h ? String(m).padStart(2, "0") : String(m);
  return (h ? `${h}:` : "") + `${mm}:${String(r).padStart(2, "0")}`;
}
