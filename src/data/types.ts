// Domain model. Providers (SimpleFIN, SnapTrade, demo) all normalize into these shapes,
// so the UI never knows where data came from.

export type AccountKind = "checking" | "savings" | "credit" | "brokerage" | "crypto";

export interface Account {
  id: string;
  name: string;
  institution: string;
  kind: AccountKind;
  /** Positive = asset, negative = liability. */
  balance: number;
  mask?: string;
  updatedAt: string;
  /** For credit cards: remaining credit, as the bank reports it. */
  available?: number | null;
  /** Left out of net worth and totals. */
  excluded?: boolean;
  /** Bank reports this balance with the opposite sign; already applied to `balance`. */
  inverted?: boolean;
}

export type CategoryId =
  | "groceries" | "dining" | "transport" | "shopping" | "subscriptions"
  | "rent" | "utilities" | "entertainment" | "health" | "travel"
  | "income" | "transfer" | "other";

export interface Category {
  id: CategoryId;
  name: string;
  emoji: string;
  /** Monthly budget in dollars; undefined = not budgeted. */
  budget?: number;
}

export interface Transaction {
  id: string;
  accountId: string;
  date: string; // YYYY-MM-DD
  merchant: string;
  /** Negative = money out. */
  amount: number;
  category: CategoryId;
  reviewed: boolean;
  pending?: boolean;
  recurring?: boolean;
  /** Merchant category code from the card network (e.g. 5411 = grocery stores). */
  mcc?: string | null;
  /** Why it has this category: "you", "rule", "mcc:5411", "keyword:netflix", "money-in", "default". */
  categorySource?: string | null;
  /** Raw bank description. */
  description?: string;
  /** Left out of spending, budgets and recurring. */
  excluded?: boolean;
}

export interface Holding {
  accountId: string;
  symbol: string;
  name: string;
  quantity: number;
  /** Total paid, dollars. null when the broker doesn't report it. */
  costBasis: number | null;
  /** "you" when you typed the average cost, otherwise the broker's number. */
  costSource?: "bank" | "you";
  /** Price comes from the market feed (false = last bank sync). */
  live?: boolean;
  priceAsOf?: number | null;
  price: number; // latest
  prevClose: number;
  kind: "stock" | "etf" | "crypto";
}

export interface NetWorthPoint {
  date: string; // YYYY-MM-DD
  value: number;
}

export interface CategoryRule {
  merchantKey: string;
  category: CategoryId;
  matches: number;
}
