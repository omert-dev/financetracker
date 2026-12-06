import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import * as demo from "./demo";
import type { Account, CategoryId, Holding, Transaction } from "./types";

interface Store {
  source: "demo";
  accounts: Account[];
  holdings: Holding[];
  transactions: Transaction[];
  netWorth: number;
  investmentsValue: number;
  /** Timestamp of the last price tick, for the "live" indicator. */
  lastTick: number;
  recategorize: (id: string, category: CategoryId) => void;
  markReviewed: (ids: string[]) => void;
}

const Ctx = createContext<Store | null>(null);

/**
 * Demo price feed: a small random walk every 2s. The real feed replaces this with
 * Finnhub/Coinbase WebSocket quotes streamed from the Rust side; the UI contract is the same.
 */
function useDemoPrices(initial: Holding[]) {
  const [holdings, setHoldings] = useState(initial);
  const [lastTick, setLastTick] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => {
      setHoldings((hs) =>
        hs.map((h) => {
          const vol = h.kind === "crypto" ? 0.0016 : 0.0007;
          const drift = (Math.random() - 0.5) * 2 * vol;
          return { ...h, price: Math.round(h.price * (1 + drift) * 100) / 100 };
        }),
      );
      setLastTick(Date.now());
    }, 2000);
    return () => clearInterval(t);
  }, []);
  return { holdings, lastTick };
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const { holdings, lastTick } = useDemoPrices(demo.holdings);
  const [transactions, setTransactions] = useState(demo.transactions);

  const value = useMemo<Store>(() => {
    const stockValue = holdings.filter((h) => h.kind !== "crypto").reduce((s, h) => s + h.quantity * h.price, 0);
    const cryptoValue = holdings.filter((h) => h.kind === "crypto").reduce((s, h) => s + h.quantity * h.price, 0);
    const accounts = demo.accounts.map((a) =>
      a.kind === "brokerage" ? { ...a, balance: stockValue } : a.kind === "crypto" ? { ...a, balance: cryptoValue } : a,
    );
    return {
      source: "demo",
      accounts,
      holdings,
      transactions,
      netWorth: accounts.reduce((s, a) => s + a.balance, 0),
      investmentsValue: stockValue + cryptoValue,
      lastTick,
      recategorize: (id, category) =>
        setTransactions((ts) => ts.map((t) => (t.id === id ? { ...t, category, reviewed: true } : t))),
      markReviewed: (ids) =>
        setTransactions((ts) => ts.map((t) => (ids.includes(t.id) ? { ...t, reviewed: true } : t))),
    };
  }, [holdings, transactions, lastTick]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore() {
  const s = useContext(Ctx);
  if (!s) throw new Error("useStore outside StoreProvider");
  return s;
}

/** Spending (money out, excluding transfers) by category for a given YYYY-MM. */
export function spendByCategory(ts: Transaction[], month: string) {
  const out = new Map<CategoryId, number>();
  for (const t of ts) {
    if (!t.date.startsWith(month) || t.amount >= 0 || t.category === "transfer") continue;
    out.set(t.category, (out.get(t.category) ?? 0) - t.amount);
  }
  return out;
}

/** Cumulative spend by day for a month; `upToDay` truncates (for the current month). */
export function cumulativeSpend(ts: Transaction[], year: number, monthIdx: number, upToDay?: number) {
  const days = new Date(year, monthIdx + 1, 0).getDate();
  const daily = new Array(days).fill(0);
  const prefix = `${year}-${String(monthIdx + 1).padStart(2, "0")}`;
  for (const t of ts) {
    if (!t.date.startsWith(prefix) || t.amount >= 0 || t.category === "transfer" || t.category === "rent") continue;
    daily[Number(t.date.slice(8, 10)) - 1] += -t.amount;
  }
  const cum: number[] = [];
  daily.reduce((s, v, i) => (cum[i] = s + v), 0);
  return upToDay ? cum.slice(0, upToDay) : cum;
}
