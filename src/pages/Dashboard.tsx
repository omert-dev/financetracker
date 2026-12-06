import { useMemo, useState } from "react";
import { AreaChart, type Point } from "../charts/AreaChart";
import { PaceChart } from "../charts/PaceChart";
import { AnimatedMoney, Avatar, Card, Delta, Meter, Segmented } from "../components/ui";
import { buildNetWorthHistory, categories, categoryById, recurringCharges, TODAY } from "../data/demo";
import { cumulativeSpend, spendByCategory, useStore } from "../data/store";
import { money, money0, shortDate, signedMoney, signedPct } from "../lib/format";
import type { Page } from "../App";

type Range = "1M" | "3M" | "YTD" | "1Y";
const RANGE_DAYS: Record<Range, number> = { "1M": 30, "3M": 91, YTD: 0, "1Y": 365 };

export function Dashboard({ go }: { go: (p: Page) => void }) {
  const { netWorth, transactions, accounts, markReviewed } = useStore();
  const [range, setRange] = useState<Range>("3M");
  const [hover, setHover] = useState<Point | null>(null);

  const history = useMemo(() => buildNetWorthHistory(netWorth), []); // eslint-disable-line react-hooks/exhaustive-deps

  const series: Point[] = useMemo(() => {
    const days = range === "YTD" ? Math.ceil((+TODAY - +new Date(TODAY.getFullYear(), 0, 1)) / 864e5) + 1 : RANGE_DAYS[range];
    const pts = history.slice(-days).map((p) => ({ label: shortDate(p.date), value: p.value }));
    pts[pts.length - 1] = { ...pts[pts.length - 1], value: netWorth }; // live end point
    return pts;
  }, [history, range, netWorth]);

  const shown = hover ?? series[series.length - 1];
  const change = shown.value - series[0].value;

  // Spending
  const y = TODAY.getFullYear();
  const m = TODAY.getMonth();
  const cur = cumulativeSpend(transactions, y, m, TODAY.getDate());
  const prevDate = new Date(y, m - 1, 1);
  const prev = cumulativeSpend(transactions, prevDate.getFullYear(), prevDate.getMonth());
  const spent = cur[cur.length - 1] ?? 0;
  const prevSameDay = prev[Math.min(cur.length, prev.length) - 1] ?? 0;
  const pace = spent - prevSameDay;

  const month = `${y}-${String(m + 1).padStart(2, "0")}`;
  const byCat = spendByCategory(transactions, month);
  const budgets = categories
    .filter((c) => c.budget && c.id !== "rent")
    .map((c) => ({ ...c, spent: byCat.get(c.id) ?? 0 }))
    .sort((a, b) => b.spent / b.budget! - a.spent / a.budget!)
    .slice(0, 5);

  const toReview = transactions.filter((t) => !t.reviewed).slice(0, 6);

  const upcoming = recurringCharges
    .map((r) => {
      const next = new Date(y, TODAY.getDate() <= r.day ? m : m + 1, r.day);
      return { ...r, next, inDays: Math.round((+next - +new Date(y, m, TODAY.getDate())) / 864e5) };
    })
    .sort((a, b) => a.inDays - b.inDays)
    .slice(0, 4);

  const groups = [
    { label: "Cash", kinds: ["checking", "savings"] },
    { label: "Credit cards", kinds: ["credit"] },
    { label: "Investments", kinds: ["brokerage", "crypto"] },
  ].map((g) => ({ ...g, total: accounts.filter((a) => g.kinds.includes(a.kind)).reduce((s, a) => s + a.balance, 0) }));

  return (
    <div className="page">
      <Card className="hero">
        <div className="hero-head">
          <div>
            <div className="eyebrow">Net worth</div>
            <div className="hero-figure">
              {hover ? <span>{money(shown.value)}</span> : <AnimatedMoney value={netWorth} />}
            </div>
            <div className="hero-sub">
              <Delta value={change} text={`${signedMoney(change)} (${signedPct(change / Math.abs(series[0].value))})`} />
              <span className="muted">{hover ? hover.label : `past ${range === "YTD" ? "year to date" : range}`}</span>
            </div>
          </div>
          <Segmented label="Time range" options={["1M", "3M", "YTD", "1Y"] as Range[]} value={range} onChange={setRange} />
        </div>
        <AreaChart data={series} onHover={setHover} height={240} ariaLabel={`Net worth over ${range}`} />
      </Card>

      <div className="grid-2">
        <Card title="Spending this month" action={<button className="link" onClick={() => go("Budgets")}>Budgets →</button>}>
          <div className="stat-row">
            <div className="stat-value">{money0(spent)}</div>
            <Delta value={pace} goodWhenUp={false} text={`${money0(Math.abs(pace))} ${pace > 0 ? "more" : "less"} than last month`} />
          </div>
          <p className="footnote">Excludes rent and transfers.</p>
          <PaceChart current={cur} previous={prev} />
        </Card>

        <Card title="Budgets" action={<button className="link" onClick={() => go("Budgets")}>See all →</button>}>
          <ul className="budget-list">
            {budgets.map((b) => (
              <li key={b.id}>
                <div className="budget-line">
                  <span className="cat"><span className="emoji">{b.emoji}</span>{b.name}</span>
                  <span className="num"><b>{money0(b.spent)}</b> <span className="muted">of {money0(b.budget!)}</span></span>
                </div>
                <Meter spent={b.spent} budget={b.budget!} />
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <div className="grid-3">
        <Card title="To review" action={toReview.length > 0 && <button className="link" onClick={() => markReviewed(toReview.map((t) => t.id))}>Mark all reviewed</button>}>
          {toReview.length === 0 ? (
            <div className="empty">🎉 You're all caught up.</div>
          ) : (
            <ul className="tx-list compact">
              {toReview.map((t) => (
                <li key={t.id}>
                  <Avatar name={t.merchant} size={30} />
                  <div className="tx-main">
                    <div className="tx-merchant">{t.merchant}</div>
                    <div className="tx-cat">{categoryById[t.category].emoji} {categoryById[t.category].name}</div>
                  </div>
                  <div className={`tx-amt ${t.amount > 0 ? "in" : ""}`}>{signedMoney(t.amount).replace("−", "")}</div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Accounts" action={<button className="link" onClick={() => go("Accounts")}>Manage →</button>}>
          <ul className="acct-summary">
            {groups.map((g) => (
              <li key={g.label}>
                <span>{g.label}</span>
                <b className={g.total < 0 ? "neg" : ""}>{money(g.total)}</b>
              </li>
            ))}
          </ul>
        </Card>

        <Card title="Upcoming" action={<button className="link" onClick={() => go("Recurring")}>Recurring →</button>}>
          <ul className="tx-list compact">
            {upcoming.map((u) => (
              <li key={u.name}>
                <Avatar name={u.name} size={30} />
                <div className="tx-main">
                  <div className="tx-merchant">{u.name}</div>
                  <div className="tx-cat">{u.inDays === 0 ? "Today" : u.inDays === 1 ? "Tomorrow" : `In ${u.inDays} days`}</div>
                </div>
                <div className="tx-amt">{money(u.amount)}</div>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}
