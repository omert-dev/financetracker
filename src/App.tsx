import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { CategoryId } from "./data/types";
import { useStore } from "./data/store";
import { Accounts, relative } from "./pages/Accounts";
import { Budgets } from "./pages/Budgets";
import { Dashboard } from "./pages/Dashboard";
import { Investments } from "./pages/Investments";
import { Recurring } from "./pages/Recurring";
import { Transactions } from "./pages/Transactions";

export type Page = "Dashboard" | "Transactions" | "Budgets" | "Recurring" | "Investments" | "Accounts";

const I = (d: string) => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
);

const NAV: { page: Page; icon: ReactNode; key: string }[] = [
  { page: "Dashboard", key: "1", icon: I("M3 12l9-8 9 8M5 10v10h5v-6h4v6h5V10") },
  { page: "Transactions", key: "2", icon: I("M4 6h16M4 12h16M4 18h10") },
  { page: "Budgets", key: "3", icon: I("M12 3a9 9 0 1 0 9 9h-9z M14 3.5A9 9 0 0 1 20.5 10H14z") },
  { page: "Recurring", key: "4", icon: I("M17 2l4 4-4 4 M3 11V9a3 3 0 0 1 3-3h15 M7 22l-4-4 4-4 M21 13v2a3 3 0 0 1-3 3H3") },
  { page: "Investments", key: "5", icon: I("M3 17l6-6 4 4 8-8 M15 7h6v6") },
  { page: "Accounts", key: "6", icon: I("M3 10h18M5 10v8M9 10v8M15 10v8M19 10v8M2 21h20M12 3l9 5H3z") },
];

export function App() {
  const [page, setPage] = useState<Page>("Dashboard");
  const [budgetFocus, setBudgetFocus] = useState<CategoryId | null>(null);
  const clearFocus = useCallback(() => setBudgetFocus(null), []);
  const { source, transactions, sync, syncNow } = useStore();
  const toReview = transactions.filter((t) => !t.reviewed).length;

  // Ctrl+1…6 switches pages, like a native Windows app.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey) return;
      const n = NAV.find((x) => x.key === e.key);
      if (n) { e.preventDefault(); setPage(n.page); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="shell">
      <nav className="sidebar" aria-label="Main">
        <div className="brand"><span className="brand-mark" />Ledger</div>
        <ul>
          {NAV.map((n) => (
            <li key={n.page}>
              <button className={page === n.page ? "on" : ""} onClick={() => setPage(n.page)} aria-current={page === n.page ? "page" : undefined}>
                {n.icon}<span>{n.page}</span>
                {n.page === "Transactions" && toReview > 0 && <span className="badge">{toReview}</span>}
              </button>
            </li>
          ))}
        </ul>
        <div className="sidebar-foot">
          {source === "demo" && (
            <button className="demo-tag" onClick={() => setPage("Accounts")}>Demo data<span>Connect your bank in Accounts</span></button>
          )}
        </div>
      </nav>
      <main className="main">
        <header className="topbar">
          <h1>{page === "Dashboard" ? greeting() : page}</h1>
          {source === "live" ? (
            <button className={`sync-btn ${sync.ok ? "" : "bad"}`} onClick={syncNow} disabled={sync.syncing} title="Sync now">
              <span className={sync.syncing ? "spin" : ""} aria-hidden>↻</span>
              {sync.syncing ? "Syncing…" : !sync.ok ? "Sync failed · retry" : sync.lastSync ? `Synced ${relative(sync.lastSync)}` : "Sync now"}
            </button>
          ) : (
            <span className="sync muted">Demo data</span>
          )}
        </header>
        {page === "Dashboard" && <Dashboard go={setPage} openBudget={(c) => { setBudgetFocus(c); setPage("Budgets"); }} />}
        {page === "Transactions" && <Transactions />}
        {page === "Budgets" && <Budgets focus={budgetFocus} onFocusHandled={clearFocus} />}
        {page === "Recurring" && <Recurring />}
        {page === "Investments" && <Investments />}
        {page === "Accounts" && <Accounts />}
      </main>
    </div>
  );
}

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}
