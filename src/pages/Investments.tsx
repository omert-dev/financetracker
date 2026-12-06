import { useMemo, useState } from "react";
import { AreaChart, type Point } from "../charts/AreaChart";
import { AnimatedMoney, Avatar, Card, Delta, LiveDot, Segmented } from "../components/ui";
import { useStore } from "../data/store";
import { money, shortDate, signedMoney, signedPct } from "../lib/format";

type Range = "1D" | "1W" | "1M" | "1Y";

/** Fixed categorical order (validated palette): color follows the holding, never its rank. */
const SLOT = ["var(--series-1)", "var(--series-2)", "var(--series-3)", "var(--series-4)", "var(--series-5)", "var(--series-6)"];

export function Investments() {
  const { holdings, investmentsValue, lastTick, demoPrices, source } = useStore();
  const TODAY = new Date();
  const [range, setRange] = useState<Range>("1M");
  const [hover, setHover] = useState<Point | null>(null);

  const prevValue = holdings.reduce((s, h) => s + h.quantity * h.prevClose, 0);
  const dayChange = investmentsValue - prevValue;
  const cost = holdings.reduce((s, h) => s + h.costBasis, 0);
  const holdingsValue = holdings.reduce((s, h) => s + h.quantity * h.price, 0);
  // Account balances can include uninvested cash, which isn't part of any holding's return.
  const cash = Math.max(0, investmentsValue - holdingsValue);
  const totalReturn = holdingsValue - cost;

  // Demo history: deterministic walk ending at the live value.
  const base = useMemo(() => {
    const n = 365;
    let v = 0;
    let seed = 11;
    const pts: number[] = [];
    for (let i = 0; i < n; i++) {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      v += 0.0009 + (seed / 4294967296 - 0.5) * 0.024;
      pts.push(v);
    }
    return pts;
  }, []);

  const series = useMemo<Point[]>(() => {
    if (range === "1D") {
      const steps = 78; // 5-minute bars in a session
      return Array.from({ length: steps }, (_, i) => {
        const t = new Date(TODAY);
        t.setHours(9, 30 + i * 5, 0, 0);
        const p = i / (steps - 1);
        const wiggle = Math.sin(i * 0.7) * 0.0015 * investmentsValue * (1 - p);
        return { label: t.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }), value: prevValue + (investmentsValue - prevValue) * p + wiggle };
      });
    }
    const days = { "1W": 7, "1M": 30, "1Y": 365 }[range];
    const slice = base.slice(-days);
    const end = slice[slice.length - 1];
    return slice.map((x, i) => {
      const d = new Date(TODAY);
      d.setDate(d.getDate() - (days - 1 - i));
      return { label: shortDate(d.toISOString().slice(0, 10)), value: investmentsValue * Math.exp(x - end) };
    });
  }, [range, base, investmentsValue, prevValue]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = hover?.value ?? investmentsValue;
  const rangeChange = shown - series[0].value;
  const up = series[series.length - 1].value >= series[0].value;

  const rows = holdings
    .map((h, i) => ({ ...h, slot: SLOT[i % SLOT.length], value: h.quantity * h.price }))
    .sort((a, b) => b.value - a.value);

  if (holdings.length === 0) {
    return (
      <div className="page">
        <Card className="hero">
          <div className="eyebrow">Investments</div>
          <div className="hero-figure">{money(investmentsValue)}</div>
          <p className="muted">
            {source === "live"
              ? "Your bank connection doesn't include individual holdings. Robinhood holdings and live prices arrive with the SnapTrade connection, which is the next step."
              : "No holdings yet."}
          </p>
        </Card>
      </div>
    );
  }

  return (
    <div className="page">
      {!demoPrices && (
        <Card className="hero">
          <div className="eyebrow">Investments <span className="live">Prices as of last sync</span></div>
          <div className="hero-figure">{money(Math.max(investmentsValue, holdingsValue))}</div>
          <p className="muted small">Live prices and a portfolio chart arrive with the SnapTrade and Finnhub connections.</p>
        </Card>
      )}
      {demoPrices && <Card className="hero">
        <div className="hero-head">
          <div>
            <div className="eyebrow">Investments <span className="live"><LiveDot tick={lastTick} /> Live · demo prices</span></div>
            <div className="hero-figure">{hover ? money(shown) : <AnimatedMoney value={investmentsValue} />}</div>
            <div className="hero-sub">
              <Delta value={rangeChange} text={`${signedMoney(rangeChange)} (${signedPct(rangeChange / series[0].value)})`} />
              <span className="muted">{hover ? hover.label : range === "1D" ? "today" : `past ${range}`}</span>
            </div>
          </div>
          <Segmented label="Time range" options={["1D", "1W", "1M", "1Y"] as Range[]} value={range} onChange={setRange} />
        </div>
        <AreaChart data={series} onHover={setHover} height={240} color={up ? "var(--good)" : "var(--critical)"} ariaLabel={`Portfolio value over ${range}`} />
      </Card>}

      <div className="grid-stats">
        {demoPrices && <Card><div className="eyebrow">Today</div><div className="stat-value sm">{signedMoney(dayChange)}</div><Delta value={dayChange} text={signedPct(dayChange / prevValue)} /></Card>}
        <Card><div className="eyebrow">Total return</div><div className="stat-value sm">{signedMoney(totalReturn)}</div><Delta value={totalReturn} text={signedPct(totalReturn / cost)} /></Card>
        <Card><div className="eyebrow">Cost basis</div><div className="stat-value sm">{money(cost)}</div><span className="muted small">{holdings.length} holding{holdings.length === 1 ? "" : "s"}{cash >= 1 ? ` · ${money(cash)} cash` : ""}</span></Card>
      </div>

      <Card title="Allocation">
        <div className="seg-bar" role="img" aria-label="Portfolio allocation by holding">
          {rows.map((r) => {
            const share = r.value / Math.max(investmentsValue, holdingsValue);
            return (
              <div key={r.symbol} style={{ flexGrow: share, background: r.slot }} title={`${r.symbol} · ${money(r.value)} · ${(share * 100).toFixed(1)}%`}>
                {share > 0.09 && <span>{(share * 100).toFixed(0)}%</span>}
              </div>
            );
          })}
          {cash >= 1 && (
            <div style={{ flexGrow: cash / Math.max(investmentsValue, holdingsValue), background: "var(--series-muted)" }} title={`Cash · ${money(cash)}`}>
              {cash / Math.max(investmentsValue, holdingsValue) > 0.09 && <span>{((cash / Math.max(investmentsValue, holdingsValue)) * 100).toFixed(0)}%</span>}
            </div>
          )}
        </div>
        <div className="legend">
          {rows.map((r) => <span key={r.symbol}><span className="key" style={{ background: r.slot }} />{r.symbol}</span>)}
          {cash >= 1 && <span><span className="key key-muted" />Cash</span>}
        </div>
      </Card>

      <Card title="Holdings" className="flush">
        <table className="holdings">
          <thead>
            <tr><th>Name</th><th className="r">Price</th>{demoPrices && <th className="r">Today</th>}<th className="r">Shares</th><th className="r">Value</th><th className="r">Total return</th></tr>
          </thead>
          <tbody>
            {rows.map((h) => {
              const day = (h.price - h.prevClose) / h.prevClose;
              const ret = h.value - h.costBasis;
              return (
                <tr key={h.symbol}>
                  <td><div className="name-cell"><Avatar name={h.symbol} size={30} /><div><b>{h.symbol}</b><div className="muted small">{h.name}</div></div></div></td>
                  <td className="r num">{money(h.price)}</td>
                  {demoPrices && <td className="r"><Delta value={day} text={signedPct(day)} /></td>}
                  <td className="r num">{h.quantity.toLocaleString("en-US", { maximumFractionDigits: 4 })}</td>
                  <td className="r num"><b>{money(h.value)}</b></td>
                  <td className="r"><Delta value={ret} text={signedMoney(ret)} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
