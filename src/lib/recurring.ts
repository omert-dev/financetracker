import type { CategoryId, Transaction } from "../data/types";
import { parseDay } from "./format";

export interface RecurringCharge {
  key: string;
  merchant: string;
  category: CategoryId;
  amount: number; // latest charge, positive dollars
  day: number; // typical day of month
  next: Date;
  paidThisMonth: boolean;
  count: number;
  /** "auto" = detected, "you" = you marked it recurring. */
  source: "auto" | "you";
}

/**
 * Merchant identity that survives store numbers and reference codes:
 * "SPOTIFY P2B3C4 NY" and "Spotify 88812" → "spotify".
 */
// Same list as NOISE in src-tauri/src/categorize.rs, so keys match the app's rules.
const NOISE = new Set(("pos debit credit card purchase purchases checkcard check visa mastercard dda recurring ach online web pmt pymt " +
  "payment authorized on auth sq tst sp in py pp paypal withdrawal transaction trans xx xxxx ref id des indn co ppd ccd mobile " +
  "contactless intl int'l fee the").split(" "));

export function merchantKey(m: string) {
  return m
    .toLowerCase()
    .split(/[^a-z0-9&']+/)
    .filter((w) => w.length > 1 && !/\d/.test(w) && !NOISE.has(w))
    .slice(0, 2)
    .join(" ");
}

// Paying your own credit card or moving money between your accounts isn't a bill.
const INTERNAL = /\b(payment thank you|autopay|auto pay|credit card|card payment|epay|online transfer|transfer (to|from)|mobile payment)\b/i;
// Bills whose amount changes month to month.
const VARIABLE: CategoryId[] = ["utilities", "rent", "health"];

const daysBetween = (a: string, b: string) => Math.round((+parseDay(b) - +parseDay(a)) / 864e5);

/** Split one merchant's charges into amount clusters (Apple can bill several subscriptions). */
function clusters(list: Transaction[], variable: boolean): Transaction[][] {
  if (variable) return [list];
  const sorted = [...list].sort((a, b) => a.amount - b.amount);
  const out: Transaction[][] = [];
  for (const t of sorted) {
    const last = out[out.length - 1];
    if (last && Math.abs(t.amount) <= Math.abs(last[0].amount) * 1.2) last.push(t);
    else out.push([t]);
  }
  return out;
}

/**
 * Monthly charges: the same merchant and similar amount, 24–38 days apart, in at least two
 * months, and not more than ~once a month (so coffee shops and groceries never qualify).
 * Your overrides win: `true` always shows a merchant, `false` always hides it.
 */
export function detectRecurring(ts: Transaction[], overrides: Record<string, boolean> = {}, today = new Date()): RecurringCharge[] {
  const groups = new Map<string, Transaction[]>();
  for (const t of ts) {
    if (t.amount >= 0 || t.pending || t.category === "income") continue;
    const k = merchantKey(t.merchant);
    if (!k) continue;
    if (overrides[k] === false) continue;
    if (overrides[k] !== true && (INTERNAL.test(t.merchant) || INTERNAL.test(t.description ?? ""))) continue;
    groups.set(k, [...(groups.get(k) ?? []), t]);
  }
  const thisMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
  const out: RecurringCharge[] = [];
  for (const [key, list] of groups) {
    const forced = overrides[key] === true;
    const variable = VARIABLE.includes(list[0].category);
    const candidates = clusters(list, variable || forced)
      .map((cluster) => {
        const byMonth = new Map<string, Transaction>();
        for (const t of cluster) {
          const m = t.date.slice(0, 7);
          const prev = byMonth.get(m);
          if (!prev || t.date > prev.date) byMonth.set(m, t);
        }
        const monthly = [...byMonth.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
        const gaps = monthly.slice(1).map((t, i) => daysBetween(monthly[i].date, t.date));
        const regular = monthly.length >= 2 && gaps.every((g) => g >= 24 && g <= 38) && cluster.length <= monthly.length * 1.5;
        return { monthly, ok: forced || regular };
      })
      .filter((c) => c.ok && c.monthly.length > 0)
      .sort((a, b) => b.monthly.length - a.monthly.length);
    for (const { monthly } of forced ? candidates.slice(0, 1) : candidates) {
      const latest = monthly[monthly.length - 1];
      const days = monthly.map((t) => parseDay(t.date).getDate()).sort((a, b) => a - b);
      const day = days[Math.floor(days.length / 2)];
      const paidThisMonth = latest.date.startsWith(thisMonth);
      const y = today.getFullYear();
      const m = today.getMonth();
      const next = paidThisMonth || today.getDate() > day ? new Date(y, m + 1, day) : new Date(y, m, day);
      out.push({
        key,
        merchant: latest.merchant,
        category: latest.category,
        amount: -latest.amount,
        day,
        next,
        paidThisMonth,
        count: monthly.length,
        source: forced ? "you" : "auto",
      });
    }
  }
  return out.sort((a, b) => +a.next - +b.next);
}
