import type { CategoryId, Transaction } from "../data/types";
import { parseDay } from "./format";

export interface RecurringCharge {
  merchant: string;
  category: CategoryId;
  amount: number; // latest charge, positive dollars
  day: number; // typical day of month
  next: Date;
  paidThisMonth: boolean;
  count: number;
}

const key = (m: string) => m.toLowerCase().replace(/[^a-z ]/g, "").trim().split(/\s+/).slice(0, 2).join(" ");

/**
 * Finds monthly charges: same merchant, in at least 2 different months, amounts within 15%
 * of each other and on roughly the same day of the month. Transfers and income are ignored.
 */
export function detectRecurring(ts: Transaction[], today = new Date()): RecurringCharge[] {
  const groups = new Map<string, Transaction[]>();
  for (const t of ts) {
    if (t.amount >= 0 || t.pending || t.category === "transfer" || t.category === "income") continue;
    const k = key(t.merchant);
    if (!k) continue;
    groups.set(k, [...(groups.get(k) ?? []), t]);
  }
  const thisMonth = today.toISOString().slice(0, 7);
  const out: RecurringCharge[] = [];
  for (const list of groups.values()) {
    const byMonth = new Map<string, Transaction>();
    for (const t of list) {
      const m = t.date.slice(0, 7);
      const prev = byMonth.get(m);
      if (!prev || t.date > prev.date) byMonth.set(m, t);
    }
    // A merchant you visit many times a month (coffee, groceries) isn't a subscription.
    if (byMonth.size < 2 || list.length > byMonth.size * 1.5) continue;
    const monthly = [...byMonth.values()].sort((a, b) => (a.date < b.date ? 1 : -1));
    const amounts = monthly.map((t) => -t.amount);
    const days = monthly.map((t) => parseDay(t.date).getDate());
    const amtOk = Math.max(...amounts) <= Math.min(...amounts) * 1.15;
    const dayOk = Math.max(...days) - Math.min(...days) <= 5;
    if (!amtOk || !dayOk) continue;
    const latest = monthly[0];
    const day = days.sort((a, b) => a - b)[Math.floor(days.length / 2)];
    const paidThisMonth = latest.date.startsWith(thisMonth);
    const y = today.getFullYear();
    const m = today.getMonth();
    const next = paidThisMonth || today.getDate() > day ? new Date(y, m + 1, day) : new Date(y, m, day);
    out.push({ merchant: latest.merchant, category: latest.category, amount: -latest.amount, day, next, paidThisMonth, count: monthly.length });
  }
  return out.sort((a, b) => +a.next - +b.next);
}
