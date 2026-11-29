"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";

// Shared state between QuantLab widgets (chart ↔ backtests ↔ signals ↔ course).
export type LabFocus = {
  /** jump the lab chart to this unix-seconds time (broker clock) */
  time: number;
  symbol?: string;
  tf?: string;
};

type LabState = {
  symbol: string; // XM symbol, e.g. "US100Cash#"
  tf: string; // "M5" | "M15" | "H1" | "D1"
  backtestId: string | null;
  variant: string | null;
  focus: LabFocus | null;
  /** course chunk opened in the course reader */
  chunkId: number | null;
  setSymbol: (s: string) => void;
  setTf: (tf: string) => void;
  setBacktest: (id: string | null, variant?: string | null) => void;
  setVariant: (v: string | null) => void;
  focusAt: (f: LabFocus) => void;
  openChunk: (id: number | null) => void;
};

export const useLab = create<LabState>()(
  persist(
    (set) => ({
      symbol: "US100Cash#",
      tf: "M15",
      backtestId: null,
      variant: null,
      focus: null,
      chunkId: null,
      setSymbol: (symbol) => set({ symbol }),
      setTf: (tf) => set({ tf }),
      setBacktest: (backtestId, variant = null) => set({ backtestId, variant }),
      setVariant: (variant) => set({ variant }),
      focusAt: (focus) =>
        set((st) => ({ focus, symbol: focus.symbol ?? st.symbol, tf: focus.tf ?? st.tf })),
      openChunk: (chunkId) => set({ chunkId }),
    }),
    { name: "quantlab-lab", partialize: (s) => ({ symbol: s.symbol, tf: s.tf, backtestId: s.backtestId, variant: s.variant }) }
  )
);
