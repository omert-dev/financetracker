import { Avatar, Card } from "../components/ui";
import { categoryById } from "../data/categories";
import { useStore } from "../data/store";
import { money } from "../lib/format";
import { detectRecurring } from "../lib/recurring";

export function Recurring() {
  const { transactions, recurringOverrides, setRecurring } = useStore();
  const rows = detectRecurring(transactions, recurringOverrides);
  const hidden = Object.entries(recurringOverrides).filter(([, v]) => !v).map(([k]) => k);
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
        {rows.length === 0 && <div className="empty">No recurring charges found yet. A charge shows up here once it has repeated in two different months. You can also open any transaction and mark it as recurring.</div>}
        <ul className="tx-list">
          {rows.map((r) => (
            <li key={r.key + r.amount}>
              <Avatar name={r.merchant} />
              <div className="tx-main">
                <div className="tx-merchant">
                  {r.merchant}
                  {r.paidThisMonth && <span className="pill quiet">Paid</span>}
                  {r.source === "you" && <span className="pill quiet">Added by you</span>}
                </div>
                <div className="tx-cat">{categoryById[r.category].emoji} {categoryById[r.category].name} · monthly, around the {ordinal(r.day)}</div>
              </div>
              <span className="chip">Next {r.next.toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span>
              <div className="tx-amt">{money(r.amount)}</div>
              <button className="icon-btn" title={r.source === "you" ? "Remove" : "Not a recurring charge"} aria-label={`Remove ${r.merchant} from recurring`}
                onClick={() => setRecurring(r.key, r.source === "you" ? null : false)}>✕</button>
            </li>
          ))}
        </ul>
      </Card>
      {hidden.length > 0 && (
        <p className="footnote">
          Hidden by you: {hidden.map((k, i) => (
            <span key={k}>{i > 0 && ", "}<button className="link small" onClick={() => setRecurring(k, null)}>{k} (show again)</button></span>
          ))}
        </p>
      )}
    </div>
  );
}

function ordinal(n: number) {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}
