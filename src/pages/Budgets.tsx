import { useEffect, useMemo, useState } from "react";
import { Avatar, Card, Meter } from "../components/ui";
import { categories, categoryById } from "../data/categories";
import { spendByCategory, useStore } from "../data/store";
import type { CategoryId, Transaction } from "../data/types";
import { dayLabel, money, money0 } from "../lib/format";

const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
const NOT_SPENDING: CategoryId[] = ["income", "transfer"];

export function Budgets({ focus, onFocusHandled }: { focus?: CategoryId | null; onFocusHandled?: () => void }) {
  const { transactions } = useStore();
  const today = new Date();
  const [offset, setOffset] = useState(0); // 0 = this month, -1 = last month…
  const [open, setOpen] = useState<CategoryId | null>(null);

  // Opened from the dashboard with a category already chosen.
  useEffect(() => {
    if (focus) {
      setOpen(focus);
      setOffset(0);
      onFocusHandled?.();
    }
  }, [focus, onFocusHandled]);

  const viewDate = new Date(today.getFullYear(), today.getMonth() + offset, 1);
  const month = monthKey(viewDate);
  const prevMonth = monthKey(new Date(viewDate.getFullYear(), viewDate.getMonth() - 1, 1));
  const isCurrent = offset === 0;
  const earliest = transactions.reduce((m, t) => (t.date < m ? t.date : m), month);
  const canGoBack = earliest.slice(0, 7) < month;

  const byCat = spendByCategory(transactions, month);
  const byCatPrev = spendByCategory(transactions, prevMonth);
  const budgeted = categories.filter((c) => c.budget).map((c) => ({ ...c, spent: byCat.get(c.id) ?? 0 }));
  const unbudgeted = categories
    .filter((c) => !c.budget && !NOT_SPENDING.includes(c.id))
    .map((c) => ({ ...c, spent: byCat.get(c.id) ?? 0 }))
    .filter((c) => c.spent > 0)
    .sort((a, b) => b.spent - a.spent);

  const totalBudget = budgeted.reduce((s, r) => s + r.budget!, 0);
  const totalSpent = budgeted.reduce((s, r) => s + r.spent, 0);
  const daysInMonth = new Date(viewDate.getFullYear(), viewDate.getMonth() + 1, 0).getDate();
  const left = totalBudget - totalSpent;
  const monthName = viewDate.toLocaleDateString("en-US", { month: "long", year: viewDate.getFullYear() === today.getFullYear() ? undefined : "numeric" });

  return (
    <div className={`page with-drawer ${open ? "open" : ""}`}>
      <Card className="hero">
        <div className="hero-head">
          <div>
            <div className="eyebrow">{monthName} budget</div>
            <div className="hero-figure">{money0(Math.abs(left))} <span className="hero-unit">{left >= 0 ? "left" : "over"}</span></div>
            <div className="hero-sub">
              <span className="muted">
                {money0(totalSpent)} spent of {money0(totalBudget)}
                {isCurrent ? ` · ${daysInMonth - today.getDate()} days to go` : ""}
              </span>
            </div>
          </div>
          <div className="month-nav">
            <button onClick={() => setOffset(offset - 1)} disabled={!canGoBack} aria-label="Previous month">‹</button>
            <button onClick={() => setOffset(offset + 1)} disabled={isCurrent} aria-label="Next month">›</button>
          </div>
        </div>
        <div className="pace-meter">
          <Meter spent={totalSpent} budget={totalBudget} />
          {isCurrent && (
            <div className="pace-mark" style={{ left: `${(today.getDate() / daysInMonth) * 100}%` }} title="Where you'd be at an even pace">
              <span>Today</span>
            </div>
          )}
        </div>
      </Card>

      <div className="budget-grid">
        {budgeted.map((r) => {
          const rem = r.budget! - r.spent;
          return (
            <button key={r.id} className={`card budget-card ${open === r.id ? "selected" : ""}`} onClick={() => setOpen(open === r.id ? null : r.id)}>
              <div className="budget-card-head">
                <span className="emoji lg">{r.emoji}</span>
                <div><b>{r.name}</b><div className="muted small">{money0(r.budget!)} / month</div></div>
                <span className="chev" aria-hidden>›</span>
              </div>
              <div className="stat-value sm">{money0(r.spent)}</div>
              <Meter spent={r.spent} budget={r.budget!} />
              <div className={`small ${rem < 0 ? "neg" : "muted"}`}>{rem >= 0 ? `${money0(rem)} left` : `${money0(-rem)} over`}</div>
            </button>
          );
        })}
      </div>

      {unbudgeted.length > 0 && (
        <Card title="Other spending" className="flush">
          <ul className="tx-list">
            {unbudgeted.map((c) => (
              <li key={c.id} tabIndex={0} className={open === c.id ? "selected" : ""} onClick={() => setOpen(open === c.id ? null : c.id)} onKeyDown={(e) => e.key === "Enter" && setOpen(c.id)}>
                <span className="emoji lg">{c.emoji}</span>
                <div className="tx-main"><div className="tx-merchant">{c.name}</div><div className="tx-cat">No budget set</div></div>
                <div className="tx-amt">{money(c.spent)}</div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {open && (
        <CategoryDrawer
          category={open}
          month={month}
          monthName={monthName}
          spent={byCat.get(open) ?? 0}
          spentPrev={byCatPrev.get(open) ?? 0}
          transactions={transactions}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}

function CategoryDrawer({ category, month, monthName, spent, spentPrev, transactions, onClose }: {
  category: CategoryId; month: string; monthName: string; spent: number; spentPrev: number; transactions: Transaction[]; onClose: () => void;
}) {
  const { recategorize, accounts } = useStore();
  const c = categoryById[category];
  const [sort, setSort] = useState<"date" | "amount">("date");

  const list = useMemo(() => {
    const l = transactions.filter((t) => t.category === category && t.date.startsWith(month) && t.amount < 0);
    return sort === "amount" ? [...l].sort((a, b) => a.amount - b.amount) : l;
  }, [transactions, category, month, sort]);

  const merchants = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of list) m.set(t.merchant, (m.get(t.merchant) ?? 0) - t.amount);
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
  }, [list]);

  const diff = spent - spentPrev;
  const acct = (id: string) => accounts.find((a) => a.id === id)?.name ?? "";

  return (
    <aside className="drawer wide" aria-label={`${c.name} spending`}>
      <button className="close" onClick={onClose} aria-label="Close">✕</button>
      <span className="emoji lg">{c.emoji}</span>
      <h3>{c.name}</h3>
      <div className="drawer-amt">{money(spent)}</div>
      <div className="muted small">
        Spent in {monthName}
        {c.budget ? ` · ${money0(c.budget)} budget` : ""}
        {spentPrev > 0 || spent > 0 ? ` · ${Math.abs(diff) < 1 ? "same as" : `${money0(Math.abs(diff))} ${diff > 0 ? "more than" : "less than"}`} the month before` : ""}
      </div>
      {c.budget && <div className="drawer-meter"><Meter spent={spent} budget={c.budget} /></div>}

      {merchants.length > 0 && (
        <>
          <div className="eyebrow">Top merchants</div>
          <ul className="merchant-bars">
            {merchants.map(([name, amt]) => (
              <li key={name}>
                <div className="budget-line"><span>{name}</span><b className="num">{money(amt)}</b></div>
                <div className="bar"><div style={{ width: `${(amt / merchants[0][1]) * 100}%` }} /></div>
              </li>
            ))}
          </ul>
        </>
      )}

      <div className="drawer-list-head">
        <div className="eyebrow">{list.length} transaction{list.length === 1 ? "" : "s"}</div>
        <div className="segmented small-seg">
          <button className={sort === "date" ? "on" : ""} onClick={() => setSort("date")}>Newest</button>
          <button className={sort === "amount" ? "on" : ""} onClick={() => setSort("amount")}>Largest</button>
        </div>
      </div>
      {list.length === 0 && <div className="empty">Nothing spent on {c.name.toLowerCase()} in {monthName}.</div>}
      <ul className="tx-list drawer-tx">
        {list.map((t) => (
          <li key={t.id}>
            <Avatar name={t.merchant} size={30} />
            <div className="tx-main">
              <div className="tx-merchant">{t.merchant}</div>
              <div className="tx-cat">{dayLabel(t.date)} · {acct(t.accountId)}</div>
            </div>
            <div className="tx-side">
              <div className="tx-amt">{money(-t.amount)}</div>
              <select className="move" value="" aria-label={`Move ${t.merchant} to another category`}
                onChange={(e) => e.target.value && recategorize(t.id, e.target.value as CategoryId, false)}>
                <option value="">Move to…</option>
                {categories.filter((x) => x.id !== category).map((x) => <option key={x.id} value={x.id}>{x.emoji} {x.name}</option>)}
              </select>
            </div>
          </li>
        ))}
      </ul>
    </aside>
  );
}
