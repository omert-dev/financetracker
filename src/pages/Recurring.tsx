import { Avatar, Card } from "../components/ui";
import { categoryById } from "../data/categories";
import { useStore } from "../data/store";
import { money } from "../lib/format";
import { detectRecurring } from "../lib/recurring";

export function Recurring() {
  const { transactions } = useStore();
  const rows = detectRecurring(transactions);
  const total = rows.reduce((s, r) => s + r.amount, 0);
  const paid = rows.filter((r) => r.paidThisMonth).reduce((s, r) => s + r.amount, 0);

  return (
    <div className="page">
      <div className="grid-stats">
        <Card><div className="eyebrow">Monthly total</div><div className="stat-value sm">{money(total)}</div><span className="muted small">{rows.length} recurring charges</span></Card>
        <Card><div className="eyebrow">Paid this month</div><div className="stat-value sm">{money(paid)}</div></Card>
        <Card><div className="eyebrow">Still to come</div><div className="stat-value sm">{money(total - paid)}</div></Card>
      </div>
      <Card title="Upcoming charges" className="flush">
        {rows.length === 0 && <div className="empty">No recurring charges found yet. A charge shows up here once it has repeated in two different months.</div>}
        <ul className="tx-list">
          {rows.map((r) => (
            <li key={r.merchant}>
              <Avatar name={r.merchant} />
              <div className="tx-main">
                <div className="tx-merchant">{r.merchant}{r.paidThisMonth && <span className="pill quiet">Paid</span>}</div>
                <div className="tx-cat">{categoryById[r.category].emoji} {categoryById[r.category].name} · monthly, around the {ordinal(r.day)}</div>
              </div>
              <span className="chip">Next {r.next.toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span>
              <div className="tx-amt">{money(r.amount)}</div>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

function ordinal(n: number) {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}
