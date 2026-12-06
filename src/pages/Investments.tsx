import { useMemo, useState } from "react";
import { AreaChart, type Point } from "../charts/AreaChart";
import { AnimatedMoney, Avatar, Card, Delta, LiveDot, Segmented } from "../components/ui";
import { useStore } from "../data/store";
import type { Account, Holding } from "../data/types";
import { money, shortDate, signedMoney, signedPct } from "../lib/format";
import { changeOver, holdingsValue, series, type Change, type PriceHistory } from "../lib/portfolio";

type Range = "1W" | "1M" | "3M" | "1Y";
const RANGE_DAYS: Record<Range, number> = { "1W": 7, "1M": 30, "3M": 91, "1Y": 365 };

/** Fixed categorical order (validated palette): color follows the holding, never its rank. */
const SLOT = ["var(--series-1)", "var(--series-2)", "var(--series-3)", "var(--series-4)", "var(--series-5)", "var(--series-6)"];

export function Investments() {
  const { holdings, accounts, priceHistory, lastTick, demoPrices, source } = useStore();
  const invAccounts = accounts.filter((a) => (a.kind === "brokerage" || a.kind === "crypto") && !a.excluded);
  const [tab, setTab] = useState<string>("all");
  const [range, setRange] = useState<Range>("1M");
  const [hover, setHover] = useState<Point | null>(null);

  const selAccounts = tab === "all" ? invAccounts : invAccounts.filter((a) => a.id === tab);
  const selIds = new Set(selAccounts.map((a) => a.id));
  const sel = holdings.filter((h) => selIds.has(h.accountId));
  const total = selAccounts.reduce((s, a) => s + a.balance, 0);
  const cash = Math.max(0, total - holdingsValue(sel));

  // Stable colors per symbol across tabs.
  const slotOf = useMemo(() => {
    const syms = [...new Set(holdings.map((h) => h.symbol))];
    return (sym: string) => SLOT[syms.indexOf(sym) % SLOT.length];
  }, [holdings]);

  const chart = useMemo<Point[]>(
    () => series(sel, priceHistory, RANGE_DAYS[range], cash).map((p) => ({ label: shortDate(p.date), value: p.value })),
    [sel, priceHistory, range, cash], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const periods: { label: string; c: Change }[] = [
    { label: "Today", c: changeOver(sel, priceHistory, "today") },
    { label: "Past week", c: changeOver(sel, priceHistory, 7) },
    { label: "Past month", c: changeOver(sel, priceHistory, 30) },
    { label: "Past year", c: changeOver(sel, priceHistory, 365) },
  ];

  const shown = hover?.value ?? total;
  const rangeChange = shown - chart[0].value;
  const up = chart[chart.length - 1].value >= chart[0].value;
  const liveAsOf = sel.find((h) => h.priceAsOf)?.priceAsOf;

  if (invAccounts.length === 0) {
    return (
      <div className="page">
        <Card className="hero">
          <div className="eyebrow">Investments</div>
          <div className="hero-figure">{money(0)}</div>
          <p className="muted">
            {source === "live" ? "None of your connected accounts are investment accounts. If one is, set its type to Investment on the Accounts page." : "No investment accounts yet."}
          </p>
        </Card>
      </div>
    );
  }

  return (
    <div className="page">
      {invAccounts.length > 1 && (
        <div className="acct-tabs" role="tablist" aria-label="Investment account">
          {[{ id: "all", name: "All accounts", balance: invAccounts.reduce((s, a) => s + a.balance, 0) }, ...invAccounts].map((a) => (
            <button key={a.id} role="tab" aria-selected={tab === a.id} className={tab === a.id ? "on" : ""} onClick={() => setTab(a.id)}>
              <span>{a.name}</span>
              <b className="num">{money(a.balance)}</b>
            </button>
          ))}
        </div>
      )}

      <Card className="hero">
        <div className="hero-head">
          <div>
            <div className="eyebrow">
              {tab === "all" ? "All investments" : selAccounts[0]?.name}
              <span className="live">
                {demoPrices ? (<><LiveDot tick={lastTick} /> Demo prices</>) : liveAsOf ? (<><LiveDot tick={liveAsOf} /> Prices as of {new Date(liveAsOf * 1000).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}</>) : "Prices from last bank sync"}
              </span>
            </div>
            <div className="hero-figure">{hover ? money(shown) : <AnimatedMoney value={total} />}</div>
            <div className="hero-sub">
              <Delta value={rangeChange} text={`${signedMoney(rangeChange)} (${signedPct(chart[0].value ? rangeChange / chart[0].value : 0)})`} />
              <span className="muted">{hover ? hover.label : `past ${range === "1W" ? "week" : range === "1M" ? "month" : range === "3M" ? "3 months" : "year"}`}</span>
            </div>
          </div>
          <Segmented label="Time range" options={["1W", "1M", "3M", "1Y"] as Range[]} value={range} onChange={setRange} />
        </div>
        <AreaChart data={chart} onHover={setHover} height={240} color={up ? "var(--good)" : "var(--critical)"} ariaLabel={`Value over ${range}`} />
      </Card>

      <div className="grid-4">
        {periods.map(({ label, c }) => (
          <Card key={label}>
            <div className="eyebrow">{label}</div>
            <div className="stat-value sm">{signedMoney(c.amount)}</div>
            <Delta value={c.amount} text={signedPct(c.pct)} />
            {!c.complete && <div className="muted small">Some prices unavailable</div>}
          </Card>
        ))}
      </div>
      <p className="footnote tight">Gains and losses from price moves on what you hold now. Deposits and withdrawals don't count.</p>

      {sel.length > 0 && (
        <Card title="Allocation">
          <div className="seg-bar" role="img" aria-label="Allocation by holding">
            {[...sel].sort((a, b) => b.quantity * b.price - a.quantity * a.price).map((h) => {
              const share = (h.quantity * h.price) / total;
              return (
                <div key={h.accountId + h.symbol} style={{ flexGrow: share, background: slotOf(h.symbol) }} title={`${h.symbol} · ${money(h.quantity * h.price)} · ${(share * 100).toFixed(1)}%`}>
                  {share > 0.09 && <span>{(share * 100).toFixed(0)}%</span>}
                </div>
              );
            })}
            {cash >= 1 && (
              <div style={{ flexGrow: cash / total, background: "var(--series-muted)" }} title={`Cash · ${money(cash)}`}>
                {cash / total > 0.09 && <span>{((cash / total) * 100).toFixed(0)}%</span>}
              </div>
            )}
          </div>
          <div className="legend">
            {[...new Set(sel.map((h) => h.symbol))].map((s) => <span key={s}><span className="key" style={{ background: slotOf(s) }} />{s}</span>)}
            {cash >= 1 && <span><span className="key key-muted" />Cash</span>}
          </div>
        </Card>
      )}

      {selAccounts.map((a) => (
        <HoldingsTable key={a.id} account={a} holdings={holdings.filter((h) => h.accountId === a.id)} history={priceHistory} />
      ))}
    </div>
  );
}

function HoldingsTable({ account, holdings, history }: { account: Account; holdings: Holding[]; history: PriceHistory }) {
  const rows = [...holdings].sort((a, b) => b.quantity * b.price - a.quantity * a.price);
  const cash = Math.max(0, account.balance - holdingsValue(holdings));
  const today = changeOver(holdings, history, "today");
  return (
    <Card
      title={<>{account.name} <span className="muted title-sub">{account.institution}</span></>}
      action={<span className="num"><b>{money(account.balance)}</b> <Delta value={today.amount} text={`${signedMoney(today.amount)} today`} /></span>}
      className="flush"
    >
      {rows.length === 0 ? (
        <div className="empty">Your bank doesn't report individual holdings for this account.</div>
      ) : (
        <table className="holdings">
          <thead>
            <tr><th>Name</th><th className="r">Price</th><th className="r">Today</th><th className="r">Shares</th><th className="r" title="Average price you paid per share. Click to correct it.">Avg cost</th><th className="r">Value</th><th className="r">Total return</th></tr>
          </thead>
          <tbody>
            {rows.map((h) => {
              const value = h.quantity * h.price;
              const day = h.prevClose ? (h.price - h.prevClose) / h.prevClose : 0;
              const ret = h.costBasis != null ? value - h.costBasis : null;
              return (
                <tr key={h.symbol}>
                  <td><div className="name-cell"><Avatar name={h.symbol} size={30} /><div><b>{h.symbol}</b><div className="muted small">{h.name}</div></div></div></td>
                  <td className="r num">{money(h.price)}</td>
                  <td className="r"><Delta value={day} text={`${signedMoney(h.quantity * (h.price - h.prevClose))} (${signedPct(day)})`} /></td>
                  <td className="r num">{h.quantity.toLocaleString("en-US", { maximumFractionDigits: 4 })}</td>
                  <td className="r"><AvgCost h={h} /></td>
                  <td className="r num"><b>{money(value)}</b></td>
                  <td className="r">
                    {ret != null ? (
                      <>
                        <Delta value={ret} text={`${signedMoney(ret)} (${signedPct(h.costBasis ? ret / h.costBasis : 0)})`} />
                        {h.costSource !== "you" && h.costBasis != null && (h.costBasis <= 0 || ret / h.costBasis > 5) && (
                          <div className="muted small" title="Your broker's cost basis looks off. Click the average cost to enter what you really paid per share.">Looks wrong? Fix avg cost</div>
                        )}
                      </>
                    ) : <span className="muted small" title="Your broker didn't report what you paid. Enter your average cost to see your return.">Add avg cost</span>}
                  </td>
                </tr>
              );
            })}
            {cash >= 1 && (
              <tr><td><div className="name-cell"><span className="avatar" style={{ width: 30, height: 30, ["--h" as string]: 140, fontSize: 11 }}>$</span><b>Cash</b></div></td><td /><td /><td /><td /><td className="r num"><b>{money(cash)}</b></td><td /></tr>
            )}
          </tbody>
        </table>
      )}
    </Card>
  );
}

/** Average cost per share, editable: banks sometimes report it wrong, which flips gains and losses. */
function AvgCost({ h }: { h: Holding }) {
  const { setAvgCost, source } = useStore();
  const avg = h.costBasis != null && h.quantity ? h.costBasis / h.quantity : null;
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const start = () => { setText(avg != null ? avg.toFixed(2) : ""); setEditing(true); };
  const save = () => {
    const v = Number(text.replace(/[$,\s]/g, ""));
    if (text.trim() === "") setAvgCost(h.accountId, h.symbol, null);
    else if (Number.isFinite(v) && v > 0) setAvgCost(h.accountId, h.symbol, v);
    setEditing(false);
  };
  if (editing) {
    return (
      <span className="avg-edit">
        <input autoFocus inputMode="decimal" value={text} placeholder="per share" aria-label={`Average cost per share of ${h.symbol}`}
          onChange={(e) => setText(e.target.value)} onBlur={save}
          onKeyDown={(e) => { if (e.key === "Enter") save(); if (e.key === "Escape") setEditing(false); }} />
        {h.costSource === "you" && <button className="link-btn" onMouseDown={(e) => e.preventDefault()} onClick={() => { setAvgCost(h.accountId, h.symbol, null); setEditing(false); }} title="Use your broker's number again">Reset</button>}
      </span>
    );
  }
  return (
    <button className="avg-btn num" onClick={start} disabled={source !== "live"} title={source !== "live" ? "Editable once your accounts are connected" : h.costSource === "you" ? "You set this. Click to change." : "From your broker. Click to correct it."}>
      {avg != null ? money(avg) : <span className="muted">Set</span>}
      {h.costSource === "you" && <span className="pill quiet">You</span>}
    </button>
  );
}
