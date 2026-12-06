import { Card, Meter } from "../components/ui";
import { categories } from "../data/categories";
import { spendByCategory, useStore } from "../data/store";
import { money0 } from "../lib/format";

export function Budgets() {
  const { transactions } = useStore();
  const TODAY = new Date();
  const month = `${TODAY.getFullYear()}-${String(TODAY.getMonth() + 1).padStart(2, "0")}`;
  const byCat = spendByCategory(transactions, month);
  const rows = categories.filter((c) => c.budget).map((c) => ({ ...c, spent: byCat.get(c.id) ?? 0 }));
  const totalBudget = rows.reduce((s, r) => s + r.budget!, 0);
  const totalSpent = rows.reduce((s, r) => s + r.spent, 0);
  const daysInMonth = new Date(TODAY.getFullYear(), TODAY.getMonth() + 1, 0).getDate();
  const elapsed = TODAY.getDate() / daysInMonth;
  const left = totalBudget - totalSpent;

  return (
    <div className="page">
      <Card className="hero">
        <div className="eyebrow">{TODAY.toLocaleDateString("en-US", { month: "long" })} budget</div>
        <div className="hero-figure">{money0(Math.abs(left))} <span className="hero-unit">{left >= 0 ? "left" : "over"}</span></div>
        <div className="hero-sub"><span className="muted">{money0(totalSpent)} spent of {money0(totalBudget)} · {daysInMonth - TODAY.getDate()} days to go</span></div>
        <div className="pace-meter">
          <Meter spent={totalSpent} budget={totalBudget} />
          <div className="pace-mark" style={{ left: `${elapsed * 100}%` }} title="Where you'd be at an even pace"><span>Today</span></div>
        </div>
      </Card>
      <div className="budget-grid">
        {rows.map((r) => {
          const rem = r.budget! - r.spent;
          return (
            <Card key={r.id}>
              <div className="budget-card-head">
                <span className="emoji lg">{r.emoji}</span>
                <div><b>{r.name}</b><div className="muted small">{money0(r.budget!)} / month</div></div>
              </div>
              <div className="stat-value sm">{money0(r.spent)}</div>
              <Meter spent={r.spent} budget={r.budget!} />
              <div className={`small ${rem < 0 ? "neg" : "muted"}`}>{rem >= 0 ? `${money0(rem)} left` : `${money0(-rem)} over`}</div>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
