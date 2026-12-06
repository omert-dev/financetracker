// Deterministic demo data so the UI can be designed before any account is connected.
// Everything here is made up; the app labels itself "Demo data" while this provider is active.

import type { Account, Category, Holding, NetWorthPoint, Transaction } from "./types";
export { categories, categoryById } from "./categories";

function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

export const TODAY = new Date();

export const accounts: Account[] = [
  { id: "chk", name: "Everyday Checking", institution: "Chase", kind: "checking", balance: 6842.17, mask: "4021", updatedAt: iso(TODAY) },
  { id: "sav", name: "High-Yield Savings", institution: "Marcus", kind: "savings", balance: 18250.0, mask: "8810", updatedAt: iso(TODAY) },
  { id: "amex", name: "Gold Card", institution: "American Express", kind: "credit", balance: -1284.55, mask: "1007", updatedAt: iso(TODAY) },
  { id: "csr", name: "Sapphire Preferred", institution: "Chase", kind: "credit", balance: -412.9, mask: "3392", updatedAt: iso(TODAY) },
  { id: "rh", name: "Individual", institution: "Robinhood", kind: "brokerage", balance: 0, updatedAt: iso(TODAY) },
  { id: "roth", name: "Roth IRA", institution: "Robinhood", kind: "brokerage", balance: 0, updatedAt: iso(TODAY) },
  { id: "rhc", name: "Crypto", institution: "Robinhood", kind: "crypto", balance: 0, updatedAt: iso(TODAY) },
];

export const holdings: Holding[] = [
  { accountId: "rh", symbol: "AAPL", name: "Apple", quantity: 30, costBasis: 4890, price: 238.15, prevClose: 240.02, kind: "stock" },
  { accountId: "rh", symbol: "NVDA", name: "NVIDIA", quantity: 42, costBasis: 3150, price: 141.8, prevClose: 138.6, kind: "stock" },
  { accountId: "rh", symbol: "MSFT", name: "Microsoft", quantity: 9, costBasis: 3020, price: 431.5, prevClose: 429.75, kind: "stock" },
  { accountId: "rh", symbol: "AMZN", name: "Amazon", quantity: 15, costBasis: 2410, price: 207.3, prevClose: 209.1, kind: "stock" },
  { accountId: "roth", symbol: "VOO", name: "Vanguard S&P 500 ETF", quantity: 18.5, costBasis: 8120, price: 562.4, prevClose: 558.9, kind: "etf" },
  { accountId: "roth", symbol: "SCHD", name: "Schwab US Dividend Equity ETF", quantity: 60, costBasis: 4380, price: 81.2, prevClose: 81.05, kind: "etf" },
  { accountId: "rhc", symbol: "BTC", name: "Bitcoin", quantity: 0.042, costBasis: 2600, price: 97250, prevClose: 95880, kind: "crypto" },
];

/** A year of made-up daily closes per demo holding, ending at yesterday's close. */
export const priceHistory: Record<string, NetWorthPoint[]> = Object.fromEntries(
  holdings.map((h, k) => {
    const r = rng(100 + k);
    const vol = h.kind === "crypto" ? 0.03 : 0.013;
    const walk: number[] = [];
    let x = 0;
    for (let i = 0; i < 365; i++) {
      x += 0.0006 + (r() - 0.5) * 2 * vol;
      walk.push(x);
    }
    const end = walk[walk.length - 1];
    const pts = walk.map((w, i) => {
      const d = new Date(TODAY);
      d.setDate(d.getDate() - (365 - i));
      return { date: iso(d), value: Math.round(h.prevClose * Math.exp(w - end) * 100) / 100 };
    });
    return [h.symbol, pts];
  }),
);

const merchants: { name: string; category: Category["id"]; min: number; max: number; weight: number }[] = [
  { name: "Whole Foods", category: "groceries", min: 18, max: 120, weight: 5 },
  { name: "Trader Joe's", category: "groceries", min: 15, max: 80, weight: 4 },
  { name: "Sweetgreen", category: "dining", min: 12, max: 22, weight: 4 },
  { name: "Joe's Pizza", category: "dining", min: 8, max: 35, weight: 3 },
  { name: "Blue Bottle Coffee", category: "dining", min: 5, max: 9, weight: 6 },
  { name: "Uber", category: "transport", min: 9, max: 42, weight: 4 },
  { name: "MTA", category: "transport", min: 2.9, max: 2.9, weight: 5 },
  { name: "Amazon", category: "shopping", min: 11, max: 140, weight: 4 },
  { name: "Uniqlo", category: "shopping", min: 30, max: 110, weight: 1 },
  { name: "AMC Theatres", category: "entertainment", min: 16, max: 38, weight: 1 },
  { name: "CVS Pharmacy", category: "health", min: 6, max: 40, weight: 1 },
];

const recurring: { name: string; category: Category["id"]; amount: number; day: number; account: string }[] = [
  { name: "Rent — Greystar", category: "rent", amount: 1650, day: 1, account: "chk" },
  { name: "Con Edison", category: "utilities", amount: 94.2, day: 12, account: "chk" },
  { name: "Verizon", category: "utilities", amount: 65, day: 18, account: "amex" },
  { name: "Spotify", category: "subscriptions", amount: 11.99, day: 4, account: "amex" },
  { name: "Netflix", category: "subscriptions", amount: 15.49, day: 9, account: "amex" },
  { name: "iCloud+", category: "subscriptions", amount: 2.99, day: 14, account: "csr" },
  { name: "Equinox", category: "health", amount: 40, day: 3, account: "csr" },
];

function buildTransactions(): Transaction[] {
  const r = rng(42);
  const out: Transaction[] = [];
  const totalWeight = merchants.reduce((s, m) => s + m.weight, 0);
  let n = 0;
  for (let back = 0; back < 75; back++) {
    const d = new Date(TODAY);
    d.setDate(d.getDate() - back);
    const date = iso(d);
    const perDay = Math.floor(r() * 3) + (r() > 0.6 ? 1 : 0);
    for (let i = 0; i < perDay; i++) {
      let pick = r() * totalWeight;
      const m = merchants.find((x) => (pick -= x.weight) < 0) ?? merchants[0];
      const amount = Math.round((m.min + r() * (m.max - m.min)) * 100) / 100;
      out.push({
        id: `t${n++}`,
        accountId: r() > 0.45 ? "amex" : r() > 0.5 ? "csr" : "chk",
        date,
        merchant: m.name,
        amount: -amount,
        category: m.category,
        reviewed: back > 3 || r() > 0.5,
      });
    }
    for (const rc of recurring) {
      if (d.getDate() === rc.day) {
        out.push({ id: `t${n++}`, accountId: rc.account, date, merchant: rc.name, amount: -rc.amount, category: rc.category, reviewed: back > 3, recurring: true });
      }
    }
    if (d.getDate() === 1 || d.getDate() === 15) {
      out.push({ id: `t${n++}`, accountId: "chk", date, merchant: "Payroll — Acme Corp", amount: 3412.5, category: "income", reviewed: back > 3 });
    }
  }
  return out.sort((a, b) => (a.date < b.date ? 1 : -1));
}

export const transactions = buildTransactions();

export const recurringCharges = recurring;

/** One year of daily net worth, ending at today's computed total. */
export function buildNetWorthHistory(current: number): NetWorthPoint[] {
  const r = rng(7);
  const days = 365;
  const raw: number[] = [];
  let v = 0;
  for (let i = 0; i < days; i++) {
    v += 38 + (r() - 0.47) * 420 + (i % 15 === 0 ? 900 : 0);
    raw.push(v);
  }
  const shift = current - raw[raw.length - 1];
  return raw.map((x, i) => {
    const d = new Date(TODAY);
    d.setDate(d.getDate() - (days - 1 - i));
    return { date: iso(d), value: Math.round((x + shift) * 100) / 100 };
  });
}
