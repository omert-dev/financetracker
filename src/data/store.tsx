import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, isTauri, type Snapshot, type SyncReport } from "../lib/native";
import * as demo from "./demo";
import { merchantKey } from "../lib/recurring";
import { categories } from "./categories";
import type { Account, CategoryId, CategoryRule, Holding, NetWorthPoint, Transaction } from "./types";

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
  /** Everything that counts: excluded transactions are already removed. */
  transactions: Transaction[];
  /** Including excluded ones (for the Transactions page). */
  allTransactions: Transaction[];
  /** Leave transactions out of spending and budgets; `wholeMerchant` also covers past and future ones. */
  setExcluded: (ids: string[], excluded: boolean, wholeMerchant?: boolean) => Promise<void>;
  /** Average price you paid per share; null goes back to the broker's number. */
  setAvgCost: (accountId: string, symbol: string, avg: number | null) => void;
  netWorthHistory: NetWorthPoint[];
  /** Daily closes per symbol, for 1W/1M/1Y gains and the portfolio chart. */
  priceHistory: Record<string, NetWorthPoint[]>;
  netWorth: number;
  investmentsValue: number;
  lastTick: number;
  sync: SyncState;
  /** Re-read everything from the local database. */
  refresh: () => Promise<void>;
  syncNow: () => Promise<void>;
  connectSimplefin: (token: string) => Promise<SyncReport>;
  disconnectSimplefin: (deleteData: boolean) => Promise<void>;
  recategorize: (id: string, category: CategoryId, remember?: boolean) => Promise<number>;
  markReviewed: (ids: string[]) => void;
  setAccountKind: (id: string, kind: Account["kind"]) => void;
  setAccountFlags: (id: string, excluded: boolean, inverted: boolean) => void;
  /** Monthly budget per category (your edits over the defaults). Missing = no budget. */
  budgets: Partial<Record<CategoryId, number>>;
  setBudget: (category: CategoryId, amount: number | null | "default") => void;
  /** Your recurring overrides by merchant key: true = always recurring, false = never. */
  recurringOverrides: Record<string, boolean>;
  setRecurring: (merchantKey: string, value: boolean | null) => void;
  rules: CategoryRule[];
  deleteRule: (merchantKey: string) => void;
}

/** Defaults from categories.ts, then your saved settings on top. */
function readSettings(settings: Record<string, string>) {
  const budgets: Partial<Record<CategoryId, number>> = {};
  for (const c of categories) if (c.budget) budgets[c.id] = c.budget;
  const recurringOverrides: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(settings)) {
    if (k.startsWith("budget:")) {
      const cat = k.slice(7) as CategoryId;
      if (v === "none") delete budgets[cat];
      else budgets[cat] = Number(v);
    } else if (k.startsWith("recurring:")) {
      recurringOverrides[k.slice(10)] = v === "yes";
    }
  }
  return { budgets, recurringOverrides };
}

const budgetValue = (amount: number | null | "default") => (amount === "default" ? null : amount === null ? "none" : String(Math.round(amount * 100) / 100));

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
  const [demoSettings, setDemoSettings] = useState<Record<string, string>>({});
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
      () => reload(),
    );
  }, [reload]);

  const report = (r: SyncReport) => setSync((s) => ({ ...s, syncing: false, ok: r.ok, messages: r.messages }));

  const value = useMemo<Store>(() => {
    const common = {
      ready,
      sync,
      refresh: reload,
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

    const setLocal = (key: string, value: string | null) =>
      setDemoSettings((s) => {
        const n = { ...s };
        if (value === null) delete n[key];
        else n[key] = value;
        return n;
      });

    if (live) {
      const settings = live.settings ?? {};
      const save = (key: string, value: string | null) => {
        api.setSetting(key, value).then(reload);
      };
      const counted = live.accounts.filter((a) => !a.excluded);
      const investmentsValue = counted.filter((a) => a.kind === "brokerage" || a.kind === "crypto").reduce((s, a) => s + a.balance, 0);
      return {
        ...common,
        source: "live",
        demoPrices: false,
        accounts: live.accounts,
        holdings: live.holdings,
        transactions: live.transactions.filter((t) => !t.excluded),
        allTransactions: live.transactions,
        setExcluded: async (ids, excluded, wholeMerchant = false) => {
          await api.setExcluded(ids, excluded, wholeMerchant);
          await reload();
        },
        setAvgCost: (accountId, symbol, avg) => save(`avgcost:${accountId}|${symbol}`, avg == null ? null : String(avg)),
        netWorthHistory: live.netWorthHistory,
        priceHistory: live.priceHistory ?? {},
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
        ...readSettings(settings),
        setBudget: (cat, amount) => save(`budget:${cat}`, budgetValue(amount)),
        setRecurring: (key, v) => save(`recurring:${key}`, v === null ? null : v ? "yes" : "no"),
        rules: live.rules ?? [],
        deleteRule: (key) => {
          api.deleteRule(key).then(reload);
        },
      };
    }

    const { holdings, lastTick } = demoFeed;
    const byAccount = (id: string) => holdings.filter((h) => h.accountId === id).reduce((s, h) => s + h.quantity * h.price, 0);
    const accounts = demo.accounts.map((a) => (a.kind === "brokerage" || a.kind === "crypto" ? { ...a, balance: byAccount(a.id) } : a));
    const invested = holdings.reduce((s, h) => s + h.quantity * h.price, 0);
    const netWorth = accounts.reduce((s, a) => s + a.balance, 0);
    return {
      ...common,
      source: "demo",
      demoPrices: true,
      accounts,
      holdings,
      transactions: demoTx.filter((t) => !t.excluded),
      allTransactions: demoTx,
      setExcluded: async (ids, excluded, wholeMerchant = false) => {
        setDemoTx((ts) => {
          const keys = new Set(wholeMerchant ? ts.filter((t) => ids.includes(t.id)).map((t) => merchantKey(t.merchant)) : []);
          return ts.map((t) => (ids.includes(t.id) || keys.has(merchantKey(t.merchant)) ? { ...t, excluded } : t));
        });
      },
      setAvgCost: () => {},
      netWorthHistory: [...demoHistory.slice(0, -1), { date: demoHistory[demoHistory.length - 1].date, value: netWorth }],
      priceHistory: demo.priceHistory,
      netWorth,
      investmentsValue: invested,
      lastTick,
      recategorize: async (id, category) => {
        setDemoTx((ts) => ts.map((t) => (t.id === id ? { ...t, category, reviewed: true } : t)));
        return 0;
      },
      markReviewed: (ids) => setDemoTx((ts) => ts.map((t) => (ids.includes(t.id) ? { ...t, reviewed: true } : t))),
      setAccountKind: () => {},
      setAccountFlags: () => {},
      ...readSettings(demoSettings),
      setBudget: (cat, amount) => setLocal(`budget:${cat}`, budgetValue(amount)),
      setRecurring: (key, v) => setLocal(`recurring:${key}`, v === null ? null : v ? "yes" : "no"),
      rules: [],
      deleteRule: () => {},
    };
  }, [live, ready, sync, demoFeed, demoTx, demoSettings, reload]);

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
