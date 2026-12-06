import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, isTauri, type Snapshot, type SyncReport } from "../lib/native";
import * as demo from "./demo";
import type { Account, CategoryId, Holding, NetWorthPoint, Transaction } from "./types";

export interface SyncState {
  syncing: boolean;
  lastSync: number | null;
  /** Problems from the last sync, in plain words. */
  messages: string[];
  ok: boolean;
}

interface Store {
  /** "demo" until a real provider is connected; then everything shown is real. */
  source: "demo" | "live";
  /** True when holdings come from the random-walk demo feed. */
  demoPrices: boolean;
  ready: boolean;
  accounts: Account[];
  holdings: Holding[];
  transactions: Transaction[];
  netWorthHistory: NetWorthPoint[];
  netWorth: number;
  investmentsValue: number;
  lastTick: number;
  sync: SyncState;
  syncNow: () => Promise<void>;
  connectSimplefin: (token: string) => Promise<SyncReport>;
  disconnectSimplefin: (deleteData: boolean) => Promise<void>;
  recategorize: (id: string, category: CategoryId, remember?: boolean) => Promise<number>;
  markReviewed: (ids: string[]) => void;
  setAccountKind: (id: string, kind: Account["kind"]) => void;
  setAccountFlags: (id: string, excluded: boolean, inverted: boolean) => void;
}

const Ctx = createContext<Store | null>(null);

/**
 * Demo price feed: a small random walk every 2s. The real feed replaces this with
 * Finnhub/Coinbase WebSocket quotes streamed from the Rust side; the UI contract is the same.
 */
function useDemoPrices(initial: Holding[], enabled: boolean) {
  const [holdings, setHoldings] = useState(initial);
  const [lastTick, setLastTick] = useState(Date.now());
  useEffect(() => {
    if (!enabled) return;
    const t = setInterval(() => {
      setHoldings((hs) =>
        hs.map((h) => {
          const vol = h.kind === "crypto" ? 0.0016 : 0.0007;
          return { ...h, price: Math.round(h.price * (1 + (Math.random() - 0.5) * 2 * vol) * 100) / 100 };
        }),
      );
      setLastTick(Date.now());
    }, 2000);
    return () => clearInterval(t);
  }, [enabled]);
  return { holdings, lastTick };
}

const demoHistory = demo.buildNetWorthHistory(
  demo.accounts.filter((a) => a.kind !== "brokerage" && a.kind !== "crypto").reduce((s, a) => s + a.balance, 0) +
    demo.holdings.reduce((s, h) => s + h.quantity * h.price, 0),
);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [live, setLive] = useState<Snapshot | null>(null);
  const [ready, setReady] = useState(!isTauri);
  const [demoTx, setDemoTx] = useState(demo.transactions);
  const [sync, setSync] = useState<SyncState>({ syncing: false, lastSync: null, messages: [], ok: true });
  const demoFeed = useDemoPrices(demo.holdings, !live);

  const reload = useCallback(async () => {
    if (!isTauri) return;
    try {
      const [status, snap] = await Promise.all([api.status(), api.snapshot()]);
      setLive(status.simplefin || snap.accounts.length > 0 ? snap : null);
      setSync((s) => ({ ...s, lastSync: snap.lastSync }));
    } finally {
      setReady(true);
    }
  }, []);

  useEffect(() => {
    reload();
    if (!isTauri) return;
    return api.onSync(
      () => setSync((s) => ({ ...s, syncing: true })),
      (r) => {
        setSync((s) => ({ ...s, syncing: false, ok: r.ok, messages: r.messages }));
        reload();
      },
    );
  }, [reload]);

  const report = (r: SyncReport) => setSync((s) => ({ ...s, syncing: false, ok: r.ok, messages: r.messages }));

  const value = useMemo<Store>(() => {
    const common = {
      ready,
      sync,
      syncNow: async () => {
        if (!isTauri) return;
        setSync((s) => ({ ...s, syncing: true }));
        report(await api.syncNow());
        await reload();
      },
      connectSimplefin: async (token: string) => {
        const r = await api.connectSimplefin(token);
        report(r);
        await reload();
        return r;
      },
      disconnectSimplefin: async (deleteData: boolean) => {
        await api.disconnectSimplefin(deleteData);
        await reload();
      },
    };

    if (live) {
      const counted = live.accounts.filter((a) => !a.excluded);
      const investmentsValue = counted.filter((a) => a.kind === "brokerage" || a.kind === "crypto").reduce((s, a) => s + a.balance, 0);
      return {
        ...common,
        source: "live",
        demoPrices: false,
        accounts: live.accounts,
        holdings: live.holdings,
        transactions: live.transactions,
        netWorthHistory: live.netWorthHistory,
        netWorth: counted.reduce((s, a) => s + a.balance, 0),
        investmentsValue,
        lastTick: live.lastSync ?? 0,
        recategorize: async (id, category, remember = true) => {
          const n = await api.setCategory(id, category, remember);
          await reload();
          return n;
        },
        markReviewed: (ids) => {
          api.markReviewed(ids).then(reload);
        },
        setAccountKind: (id, kind) => {
          api.setAccountKind(id, kind).then(reload);
        },
        setAccountFlags: (id, excluded, inverted) => {
          api.setAccountFlags(id, excluded, inverted).then(reload);
        },
      };
    }

    const { holdings, lastTick } = demoFeed;
    const stockValue = holdings.filter((h) => h.kind !== "crypto").reduce((s, h) => s + h.quantity * h.price, 0);
    const cryptoValue = holdings.filter((h) => h.kind === "crypto").reduce((s, h) => s + h.quantity * h.price, 0);
    const accounts = demo.accounts.map((a) =>
      a.kind === "brokerage" ? { ...a, balance: stockValue } : a.kind === "crypto" ? { ...a, balance: cryptoValue } : a,
    );
    const netWorth = accounts.reduce((s, a) => s + a.balance, 0);
    return {
      ...common,
      source: "demo",
      demoPrices: true,
      accounts,
      holdings,
      transactions: demoTx,
      netWorthHistory: [...demoHistory.slice(0, -1), { date: demoHistory[demoHistory.length - 1].date, value: netWorth }],
      netWorth,
      investmentsValue: stockValue + cryptoValue,
      lastTick,
      recategorize: async (id, category) => {
        setDemoTx((ts) => ts.map((t) => (t.id === id ? { ...t, category, reviewed: true } : t)));
        return 0;
      },
      markReviewed: (ids) => setDemoTx((ts) => ts.map((t) => (ids.includes(t.id) ? { ...t, reviewed: true } : t))),
      setAccountKind: () => {},
      setAccountFlags: () => {},
    };
  }, [live, ready, sync, demoFeed, demoTx, reload]);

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
