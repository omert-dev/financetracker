import { useEffect, useMemo, useState } from "react";
import { CategoryChip } from "../components/CategoryPicker";
import { Avatar, Card, Meter } from "../components/ui";
import { categories, categoryById } from "../data/categories";
import { spendByCategory, useStore } from "../data/store";
import type { CategoryId, Transaction } from "../data/types";
import { dayLabel, money, money0 } from "../lib/format";

const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
const NOT_SPENDING: CategoryId[] = ["income", "transfer"];

export function Budgets({ focus, onFocusHandled }: { focus?: CategoryId | null; onFocusHandled?: () => void }) {
  const { transactions, budgets, rules, deleteRule } = useStore();
  const today = new Date();
  const [editingAll, setEditingAll] = useState(false);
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
  const budgeted = categories.filter((c) => budgets[c.id]).map((c) => ({ ...c, budget: budgets[c.id], spent: byCat.get(c.id) ?? 0 }));
  const unbudgeted = categories
    .filter((c) => !budgets[c.id] && !NOT_SPENDING.includes(c.id))
    .map((c) => ({ ...c, spent: byCat.get(c.id) ?? 0 }))
    .filter((c) => c.spent > 0)
    .sort((a, b) => b.spent - a.spent);

  const totalBudget = budgeted.reduce((s, r) => s + r.budget!, 0);
  const totalSpent = budgeted.reduce((s, r) => s + r.spent, 0);
  const daysInMonth = new Date(viewDate.getFullYear(), viewDate.getMonth() + 1, 0).getDate();
  const left = totalBudget - totalSpent;
  const monthName = viewDate.toLocaleDateString("en-US", { month: "long", year: viewDate.getFullYear() === today.getFullYear() ? undefined : "numeric" });

  return (
    <div className={`page with-drawer ${open || editingAll ? "open" : ""}`}>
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
          <div className="hero-actions">
            <button className="pill-btn" onClick={() => { setEditingAll(true); setOpen(null); }}>Edit budgets</button>
            <div className="month-nav">
              <button onClick={() => setOffset(offset - 1)} disabled={!canGoBack} aria-label="Previous month">‹</button>
              <button onClick={() => setOffset(offset + 1)} disabled={isCurrent} aria-label="Next month">›</button>
            </div>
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
                <div className="tx-main"><div className="tx-merchant">{c.name}</div><div className="tx-cat">No budget set · click to add one</div></div>
                <div className="tx-amt">{money(c.spent)}</div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {rules.length > 0 && (
        <Card title="Your category rules" className="flush">
          <p className="footnote pad">Created when you recategorize a transaction with "Always use this" checked. New transactions from these merchants get your category automatically.</p>
          <ul className="tx-list">
            {rules.map((r) => (
              <li key={r.merchantKey}>
                <span className="emoji lg">{categoryById[r.category]?.emoji ?? "📦"}</span>
                <div className="tx-main">
                  <div className="tx-merchant">Merchants starting with “{r.merchantKey}”</div>
                  <div className="tx-cat">→ {categoryById[r.category]?.name ?? r.category} · {r.matches} transaction{r.matches === 1 ? "" : "s"}</div>
                </div>
                <button className="icon-btn" aria-label={`Delete rule for ${r.merchantKey}`} title="Delete rule" onClick={() => deleteRule(r.merchantKey)}>✕</button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {editingAll && <EditAllBudgets onClose={() => setEditingAll(false)} />}

      {open && !editingAll && (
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
  const { recategorize, accounts, budgets, setExcluded } = useStore();
  const c = { ...categoryById[category], budget: budgets[category] };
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
      <BudgetEditor category={category} />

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
              <div className="tx-actions">
                <CategoryChip value={t.category} onPick={(c) => c !== t.category && recategorize(t.id, c, false)} />
                <button className="icon-btn" title="Exclude from spending & budgets" aria-label={`Exclude ${t.merchant} from spending`} onClick={() => setExcluded([t.id], true)}>⊘</button>
              </div>
            </div>
          </li>
        ))}
      </ul>
    </aside>
  );
}

function BudgetEditor({ category }: { category: CategoryId }) {
  const { budgets, setBudget } = useStore();
  const current = budgets[category];
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(current ? String(current) : "");
  useEffect(() => {
    setValue(current ? String(current) : "");
    setEditing(false);
  }, [category, current]);
  const save = () => {
    const n = Number(value.replace(/[$,\s]/g, ""));
    if (value.trim() === "" || n === 0) setBudget(category, null);
    else if (Number.isFinite(n) && n > 0) setBudget(category, n);
    setEditing(false);
  };
  if (!editing) {
    return (
      <button className="link small" onClick={() => setEditing(true)}>
        {current ? `Edit ${money0(current)} monthly budget` : "Set a monthly budget"}
      </button>
    );
  }
  return (
    <div className="budget-edit">
      <span className="dollar">$</span>
      <input autoFocus inputMode="decimal" value={value} placeholder="0" aria-label="Monthly budget"
        onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") save(); if (e.key === "Escape") setEditing(false); }} />
      <span className="muted small">/ month</span>
      <button className="primary" onClick={save}>Save</button>
      {current && <button className="link small" onClick={() => { setBudget(category, null); setEditing(false); }}>Remove budget</button>}
    </div>
  );
}

/** All categories at once. Empty or 0 = no budget. */
function EditAllBudgets({ onClose }: { onClose: () => void }) {
  const { budgets, setBudget } = useStore();
  const editable = categories.filter((c) => !NOT_SPENDING.includes(c.id));
  const [draft, setDraft] = useState<Record<string, string>>(() =>
    Object.fromEntries(editable.map((c) => [c.id, budgets[c.id] ? String(budgets[c.id]) : ""])),
  );
  const parsed = (v: string) => Number(v.replace(/[$,\s]/g, ""));
  const total = Object.values(draft).reduce((s, v) => s + (parsed(v) > 0 ? parsed(v) : 0), 0);
  const save = () => {
    for (const c of editable) {
      const n = parsed(draft[c.id] ?? "");
      const next = draft[c.id].trim() === "" || !(n > 0) ? null : n;
      if ((budgets[c.id] ?? null) !== next) setBudget(c.id, next);
    }
    onClose();
  };
  return (
    <aside className="drawer wide" aria-label="Edit budgets">
      <button className="close" onClick={onClose} aria-label="Close">✕</button>
      <h3>Monthly budgets</h3>
      <p className="muted small">Leave a category empty for no budget. Its spending still shows under “Other spending”.</p>
      <ul className="budget-form">
        {editable.map((c) => (
          <li key={c.id}>
            <span className="cat"><span className="emoji">{c.emoji}</span>{c.name}</span>
            <span className="budget-edit compact">
              <span className="dollar">$</span>
              <input inputMode="decimal" value={draft[c.id]} placeholder="—" aria-label={`${c.name} budget`}
                onChange={(e) => setDraft({ ...draft, [c.id]: e.target.value })} />
            </span>
          </li>
        ))}
      </ul>
      <div className="budget-total"><span>Total</span><b className="num">{money0(total)} / month</b></div>
      <button className="primary" onClick={save}>Save budgets</button>
    </aside>
  );
}
