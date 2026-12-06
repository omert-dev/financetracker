import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { Account, CategoryId, CategoryRule, Holding, NetWorthPoint, Transaction } from "../data/types";

/** True inside the Tauri desktop shell; false when the UI runs in a plain browser (npm run dev). */
export const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export interface Snapshot {
  accounts: Account[];
  transactions: Transaction[];
  holdings: Holding[];
  netWorthHistory: NetWorthPoint[];
  lastSync: number | null;
  /** Daily closes per held symbol, oldest first. */
  priceHistory: Record<string, NetWorthPoint[]>;
  settings: Record<string, string>;
  rules: CategoryRule[];
}

export interface SyncReport {
  ok: boolean;
  newTransactions: number;
  messages: string[];
  skipped: boolean;
}

export const api = {
  snapshot: () => invoke<Snapshot>("get_snapshot"),
  status: () => invoke<{ simplefin: boolean }>("connection_status"),
  connectSimplefin: (token: string) => invoke<SyncReport>("connect_simplefin", { token }),
  disconnectSimplefin: (deleteData: boolean) => invoke<void>("disconnect_simplefin", { deleteData }),
  syncNow: () => invoke<SyncReport>("sync_now"),
  setCategory: (id: string, category: CategoryId, remember: boolean) => invoke<number>("set_category", { id, category, remember }),
  markReviewed: (ids: string[]) => invoke<void>("mark_reviewed", { ids }),
  setAccountKind: (id: string, kind: Account["kind"]) => invoke<void>("set_account_kind", { id, kind }),
  setSetting: (key: string, value: string | null) => invoke<void>("set_setting", { key, value }),
  aiStatus: () => invoke<AiStatus>("ai_status"),
  aiCategorize: () => invoke<{ merchants: number; changed: number }>("ai_categorize"),
  aiClear: () => invoke<void>("ai_clear"),
  setExcluded: (ids: string[], excluded: boolean, wholeMerchant: boolean) => invoke<number>("set_excluded", { ids, excluded, wholeMerchant }),
  deleteRule: (merchantKey: string) => invoke<void>("delete_rule", { merchantKey }),
  setAccountFlags: (id: string, excluded: boolean, inverted: boolean) => invoke<void>("set_account_flags", { id, excluded, inverted }),
  onSync: (started: () => void, finished: (r: SyncReport) => void, pricesUpdated: () => void) => {
    const a = listen("sync-started", started);
    const b = listen<SyncReport>("sync-finished", (e) => finished(e.payload));
    const c = listen("prices-updated", pricesUpdated);
    return () => {
      [a, b, c].forEach((p) => p.then((u) => u()));
    };
  },
};

export interface AiStatus {
  hasKey: boolean;
  /** Merchants still in Other that Claude hasn't seen. */
  pending: number;
  /** Transactions currently categorized by Claude. */
  categorized: number;
}

export const secrets = {
  set: (name: string, value: string) => invoke<void>("set_secret", { name, value }),
  has: (name: string) => (isTauri ? invoke<boolean>("has_secret", { name }) : Promise.resolve(false)),
  remove: (name: string) => invoke<void>("delete_secret", { name }),
};

/** The public SimpleFIN demo account, for trying the app before paying for the Bridge. */
export const SIMPLEFIN_DEMO = "https://demo:demo@beta-bridge.simplefin.org/simplefin";
