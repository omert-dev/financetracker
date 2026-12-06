import { Avatar, Card } from "../components/ui";
import { categoryById, recurringCharges, TODAY } from "../data/demo";
import { money } from "../lib/format";

export function Recurring() {
  const y = TODAY.getFullYear();
  const m = TODAY.getMonth();
  const total = recurringCharges.reduce((s, r) => s + r.amount, 0);
  const rows = recurringCharges
    .map((r) => {
      const next = new Date(y, TODAY.getDate() <= r.day ? m : m + 1, r.day);
      return { ...r, next, paid: TODAY.getDate() > r.day };
    })
    .sort((a, b) => +a.next - +b.next);
  const paid = rows.filter((r) => r.paid).reduce((s, r) => s + r.amount, 0);

  return (
    <div className="page">
      <div className="grid-stats">
        <Card><div className="eyebrow">Monthly total</div><div className="stat-value sm">{money(total)}</div><span className="muted small">{rows.length} recurring charges</span></Card>
        <Card><div className="eyebrow">Paid this month</div><div className="stat-value sm">{money(paid)}</div></Card>
        <Card><div className="eyebrow">Still to come</div><div className="stat-value sm">{money(total - paid)}</div></Card>
      </div>
      <Card title="Upcoming charges" className="flush">
        <ul className="tx-list">
          {rows.map((r) => (
            <li key={r.name}>
              <Avatar name={r.name} />
              <div className="tx-main">
                <div className="tx-merchant">{r.name}{r.paid && <span className="pill quiet">Paid</span>}</div>
                <div className="tx-cat">{categoryById[r.category].emoji} {categoryById[r.category].name} · every month on the {ordinal(r.day)}</div>
              </div>
              <span className="chip">{r.next.toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span>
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
