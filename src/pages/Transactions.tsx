import { useMemo, useState } from "react";
import { Avatar, Card, Segmented } from "../components/ui";
import { categories, categoryById } from "../data/categories";
import { useStore } from "../data/store";
import type { CategoryId, Transaction } from "../data/types";
import { dayLabel, money, shortDate, signedMoney } from "../lib/format";
import { mccName } from "../lib/mcc";
import { detectRecurring, merchantKey } from "../lib/recurring";

type Filter = "All" | "To review" | "Income" | "Recurring";

export function Transactions() {
  const { transactions, accounts, recategorize, markReviewed, recurringOverrides, setRecurring } = useStore();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("All");
  const [selected, setSelected] = useState<string | null>(null);
  const [remember, setRemember] = useState(true);
  const [toast, setToast] = useState("");

  const pick = async (id: string, merchant: string, c: CategoryId) => {
    const others = await recategorize(id, c, remember);
    setToast(others > 0 ? `Also moved ${others} other ${merchant} transaction${others === 1 ? "" : "s"}` : remember ? `Future ${merchant} transactions will use this category` : "");
    setTimeout(() => setToast(""), 3500);
  };

  const acctName = (id: string) => accounts.find((a) => a.id === id)?.name ?? "";

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return transactions.filter((t) => {
      if (filter === "To review" && t.reviewed) return false;
      if (filter === "Income" && t.amount <= 0) return false;
      if (filter === "Recurring" && !t.recurring) return false;
      if (!needle) return true;
      return t.merchant.toLowerCase().includes(needle) || categoryById[t.category].name.toLowerCase().includes(needle);
    });
  }, [transactions, q, filter]);

  const byDay = useMemo(() => {
    const m = new Map<string, Transaction[]>();
    for (const t of filtered) m.set(t.date, [...(m.get(t.date) ?? []), t]);
    return [...m.entries()];
  }, [filtered]);

  const sel = transactions.find((t) => t.id === selected) ?? null;
  const recurringKeys = useMemo(() => new Set(detectRecurring(transactions, recurringOverrides).map((r) => r.key)), [transactions, recurringOverrides]);

  return (
    <div className={`page with-drawer ${sel ? "open" : ""}`}>
      <div className="toolbar">
        <input className="search" placeholder="Search merchants or categories" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search transactions" />
        <Segmented label="Filter" options={["All", "To review", "Income", "Recurring"] as Filter[]} value={filter} onChange={setFilter} />
      </div>

      <Card className="flush">
        {byDay.length === 0 && <div className="empty">No transactions match.</div>}
        {byDay.map(([day, list]) => (
          <div key={day} className="day-group">
            <div className="day-head">
              <span>{dayLabel(day)}</span>
              <span className="muted num">{money(list.reduce((s, t) => s + (t.amount < 0 ? -t.amount : 0), 0))}</span>
            </div>
            <ul className="tx-list">
              {list.map((t) => (
                <li key={t.id} className={t.id === selected ? "selected" : ""} onClick={() => setSelected(t.id === selected ? null : t.id)} tabIndex={0}
                  onKeyDown={(e) => e.key === "Enter" && setSelected(t.id)}>
                  <Avatar name={t.merchant} />
                  <div className="tx-main">
                    <div className="tx-merchant">
                      {t.merchant}
                      {t.pending && <span className="pill quiet">Pending</span>}
                      {!t.reviewed && <span className="pill">New</span>}
                      {t.recurring && <span className="pill quiet">Recurring</span>}
                    </div>
                    <div className="tx-cat">{acctName(t.accountId)}</div>
                  </div>
                  <span className="chip">{categoryById[t.category].emoji} {categoryById[t.category].name}</span>
                  <div className={`tx-amt ${t.amount > 0 ? "in" : ""}`}>{t.amount > 0 ? signedMoney(t.amount) : money(-t.amount)}</div>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </Card>

      {sel && (
        <aside className="drawer" aria-label="Transaction details">
          <button className="close" onClick={() => setSelected(null)} aria-label="Close">✕</button>
          <Avatar name={sel.merchant} size={52} />
          <h3>{sel.merchant}</h3>
          <div className={`drawer-amt ${sel.amount > 0 ? "in" : ""}`}>{signedMoney(sel.amount)}</div>
          <dl>
            <dt>Date</dt><dd>{shortDate(sel.date)}</dd>
            <dt>Account</dt><dd>{acctName(sel.accountId)}</dd>
            <dt>Status</dt><dd>{sel.pending ? "Pending" : sel.reviewed ? "Reviewed" : "Needs review"}</dd>
          </dl>
          <div className="eyebrow">Category</div>
          <div className="why">{whyText(sel)}</div>
          <div className="cat-grid">
            {categories.map((c) => (
              <button key={c.id} className={c.id === sel.category ? "on" : ""} onClick={() => pick(sel.id, sel.merchant, c.id as CategoryId)}>
                <span>{c.emoji}</span>{c.name}
              </button>
            ))}
          </div>
          <label className="check">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
            Always use this for {sel.merchant}
          </label>
          {sel.amount < 0 && (
            <label className="check">
              <input type="checkbox" checked={recurringKeys.has(merchantKey(sel.merchant))}
                onChange={(e) => setRecurring(merchantKey(sel.merchant), e.target.checked ? true : false)} />
              Recurring charge (show on the Recurring page)
            </label>
          )}
          {sel.description && sel.description !== sel.merchant && <div className="muted small">Bank description: {sel.description}</div>}
          {!sel.reviewed && <button className="primary" onClick={() => markReviewed([sel.id])}>Mark reviewed</button>}
        </aside>
      )}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}

/** Plain-English reason for a transaction's category. */
function whyText(t: Transaction) {
  const src = t.categorySource ?? "";
  if (src === "you") return <>You chose this category.</>;
  if (src === "rule") return <>Your saved rule for <b>{t.merchant}</b>.</>;
  if (src.startsWith("mcc:")) return <>Your bank tagged this merchant as <b>{mccName(src.slice(4))}</b> (card category code {src.slice(4)}).</>;
  if (src.startsWith("keyword:")) return <>The merchant name contains <b>“{src.slice(8)}”</b>.</>;
  if (src === "money-in") return <>Money coming in is counted as income unless it looks like a transfer.</>;
  if (src === "default") return <>Nothing identified this merchant, so it's in Other. Pick the right category below and the app will remember it.</>;
  return <>Demo data.</>;
}
