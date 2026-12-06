import type { Category } from "./types";

// Budgets are fixed here for now; editing them in the app comes later.
export const categories: Category[] = [
  { id: "groceries", name: "Groceries", emoji: "🛒", budget: 450 },
  { id: "dining", name: "Dining", emoji: "🍜", budget: 300 },
  { id: "transport", name: "Transport", emoji: "🚇", budget: 150 },
  { id: "shopping", name: "Shopping", emoji: "🛍️", budget: 250 },
  { id: "subscriptions", name: "Subscriptions", emoji: "🔁", budget: 80 },
  { id: "rent", name: "Rent", emoji: "🏠", budget: 1650 },
  { id: "utilities", name: "Utilities", emoji: "💡", budget: 160 },
  { id: "entertainment", name: "Entertainment", emoji: "🎬", budget: 120 },
  { id: "health", name: "Health", emoji: "🩺", budget: 60 },
  { id: "travel", name: "Travel", emoji: "✈️" },
  { id: "income", name: "Income", emoji: "💼" },
  { id: "transfer", name: "Transfer", emoji: "↔️" },
  { id: "other", name: "Other", emoji: "📦" },
];

export const categoryById = Object.fromEntries(categories.map((c) => [c.id, c])) as Record<
  Category["id"],
  Category
>;

