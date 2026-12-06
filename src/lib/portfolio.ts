import type { Holding, NetWorthPoint } from "../data/types";

export type PriceHistory = Record<string, NetWorthPoint[]>;

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Close on or before `date`; falls back to the earliest close we have. */
function closeAt(points: NetWorthPoint[] | undefined, date: string): number | undefined {
  if (!points || points.length === 0) return undefined;
  let lo = 0;
  let hi = points.length - 1;
  if (points[0].date > date) return points[0].value;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (points[mid].date <= date) lo = mid;
    else hi = mid - 1;
  }
  return points[lo].value;
}

export const holdingsValue = (hs: Holding[]) => hs.reduce((s, h) => s + h.quantity * h.price, 0);

/**
 * What your current holdings were worth on a past date (today's shares × that day's close).
 * This is how much you gained or lost from price moves, ignoring deposits and withdrawals.
 */
export function valueOn(hs: Holding[], history: PriceHistory, date: string) {
  return hs.reduce((s, h) => s + h.quantity * (closeAt(history[h.symbol], date) ?? h.price), 0);
}

export interface Change {
  amount: number;
  pct: number;
  /** False when some holdings have no price history, so the number may be incomplete. */
  complete: boolean;
}

export function changeOver(hs: Holding[], history: PriceHistory, days: number | "today", today = new Date()): Change {
  const now = holdingsValue(hs);
  let then: number;
  if (days === "today") {
    then = hs.reduce((s, h) => s + h.quantity * h.prevClose, 0);
  } else {
    const d = new Date(today);
    d.setDate(d.getDate() - days);
    then = valueOn(hs, history, iso(d));
  }
  const complete = days === "today" ? hs.every((h) => h.live !== false) : hs.every((h) => (history[h.symbol]?.length ?? 0) > 1);
  return { amount: now - then, pct: then ? (now - then) / then : 0, complete };
}

/** Daily portfolio value for the chart; the last point is the live value. `cash` is added flat. */
export function series(hs: Holding[], history: PriceHistory, days: number, cash = 0, today = new Date()) {
  const start = new Date(today);
  start.setDate(start.getDate() - days);
  const startIso = iso(start);
  const dates = new Set<string>();
  for (const h of hs) for (const p of history[h.symbol] ?? []) if (p.date >= startIso) dates.add(p.date);
  const sorted = [...dates].sort();
  const pts = sorted.map((date) => ({ date, value: valueOn(hs, history, date) + cash }));
  const todayIso = iso(today);
  const live = holdingsValue(hs) + cash;
  if (pts.length && pts[pts.length - 1].date === todayIso) pts[pts.length - 1].value = live;
  else pts.push({ date: todayIso, value: live });
  if (pts.length === 1) pts.unshift({ date: startIso, value: live });
  return pts;
}
