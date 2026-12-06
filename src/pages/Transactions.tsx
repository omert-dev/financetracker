import { useMemo, useState } from "react";
import { Avatar, Card, Segmented } from "../components/ui";
import { categoryById } from "../data/categories";
import { AiSortButton } from "../components/AiCategorize";
import { CategoryChip } from "../components/CategoryPicker";
import { useStore } from "../data/store";
import type { CategoryId, Transaction } from "../data/types";
import { dayLabel, money, shortDate, signedMoney } from "../lib/format";
import { mccName } from "../lib/mcc";
import { detectRecurring, merchantKey } from "../lib/recurring";

type Filter = "All" | "To review" | "Uncategorized" | "Income" | "Recurring" | "Excluded";

export function Transactions() {
  const { transactions, allTransactions, accounts, recategorize, markReviewed, recurringOverrides, setRecurring, setExcluded } = useStore();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("All");
  const [selected, setSelected] = useState<string | null>(null);
  const [remember, setRemember] = useState(true);
  const [toast, setToast] = useState<{ text: string; undo?: () => void } | null>(null);
  const [confirmExclude, setConfirmExclude] = useState(false);

  const say = (text: string, undo?: () => void) => {
    setToast(text ? { text, undo } : null);
    window.clearTimeout((say as unknown as { t?: number }).t);
    (say as unknown as { t?: number }).t = window.setTimeout(() => setToast(null), 5000);
  };

  const pick = async (id: string, merchant: string, c: CategoryId, rememberIt = remember) => {
    const others = await recategorize(id, c, rememberIt);
    say(others > 0 ? `Moved to ${categoryById[c].name}, plus ${others} other ${merchant} transaction${others === 1 ? "" : "s"}` : rememberIt ? `Moved to ${categoryById[c].name}. Future ${merchant} transactions will be too.` : `Moved to ${categoryById[c].name}`);
  };

  const exclude = async (t: Transaction, excluded: boolean, wholeMerchant: boolean) => {
    setConfirmExclude(false);
    await setExcluded([t.id], excluded, wholeMerchant);
    const what = wholeMerchant ? `All ${t.merchant} transactions` : "This transaction";
    say(excluded ? `${what} won't count toward spending or budgets` : `${what} count again`, () => setExcluded([t.id], !excluded, wholeMerchant));
  };

  const acctName = (id: string) => accounts.find((a) => a.id === id)?.name ?? "";

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return allTransactions.filter((t) => {
      if (filter === "Excluded" ? !t.excluded : t.excluded) return false;
      if (filter === "To review" && t.reviewed) return false;
      if (filter === "Uncategorized" && t.category !== "other") return false;
      if (filter === "Income" && t.amount <= 0) return false;
      if (filter === "Recurring" && !t.recurring) return false;
      if (!needle) return true;
      return t.merchant.toLowerCase().includes(needle) || categoryById[t.category].name.toLowerCase().includes(needle);
    });
  }, [allTransactions, q, filter]);

  // Merchants stuck in Other, biggest first: fix one and every transaction from it follows.
  const otherMerchants = useMemo(() => {
    const m = new Map<string, { merchant: string; id: string; count: number; total: number }>();
    for (const t of transactions) {
      if (t.category !== "other") continue;
      const k = merchantKey(t.merchant) || t.merchant;
      const e = m.get(k) ?? { merchant: t.merchant, id: t.id, count: 0, total: 0 };
      e.count++;
      e.total += Math.abs(t.amount);
      m.set(k, e);
    }
    return [...m.values()].sort((a, b) => b.total - a.total);
  }, [transactions]);
  const otherCount = otherMerchants.reduce((s, m) => s + m.count, 0);

  const byDay = useMemo(() => {
    const m = new Map<string, Transaction[]>();
    for (const t of filtered) m.set(t.date, [...(m.get(t.date) ?? []), t]);
    return [...m.entries()];
  }, [filtered]);

  const sel = allTransactions.find((t) => t.id === selected) ?? null;
  const recurringKeys = useMemo(() => new Set(detectRecurring(transactions, recurringOverrides).map((r) => r.key)), [transactions, recurringOverrides]);

  return (
    <div className={`page with-drawer ${sel ? "open" : ""}`}>
      <div className="toolbar">
        <input className="search" placeholder="Search merchants or categories" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search transactions" />
        <Segmented label="Filter" options={["All", "To review", "Uncategorized", "Income", "Recurring", "Excluded"] as Filter[]} value={filter} onChange={setFilter} />
      </div>

      {filter === "All" && otherCount > 0 && (
        <button className="banner" onClick={() => setFilter("Uncategorized")}>
          <span>📦</span>
          <span><b>{otherCount} transaction{otherCount === 1 ? "" : "s"} in Other</b> from {otherMerchants.length} merchant{otherMerchants.length === 1 ? "" : "s"}. Sort them by merchant in a few clicks.</span>
          <span className="banner-go">Sort them →</span>
        </button>
      )}

      {filter === "Uncategorized" && otherMerchants.length > 0 && (
        <Card title="Sort by merchant" action={<AiSortButton />} className="flush">
          <p className="footnote pad">Picking a category moves every transaction from that merchant, now and later.</p>
          <ul className="merchant-fix">
            {otherMerchants.slice(0, 25).map((m) => (
              <li key={m.id}>
                <Avatar name={m.merchant} />
                <div className="tx-main">
                  <div className="tx-merchant">{m.merchant}</div>
                  <div className="tx-cat">{m.count} transaction{m.count === 1 ? "" : "s"} · {money(m.total)}</div>
                </div>
                <CategoryChip value="other" onPick={(c) => pick(m.id, m.merchant, c, true)} />
              </li>
            ))}
          </ul>
        </Card>
      )}
      {filter === "Excluded" && (
        <p className="footnote tight">Excluded transactions don't count toward spending, budgets or recurring bills. Open one to include it again.</p>
      )}

      <Card className="flush">
        {byDay.length === 0 && <div className="empty">{filter === "Excluded" ? "Nothing excluded. Open a transaction and choose Exclude to leave it out of your spending." : filter === "Uncategorized" ? "Nothing left in Other. 🎉" : "No transactions match."}</div>}
        {byDay.map(([day, list]) => (
          <div key={day} className="day-group">
            <div className="day-head">
              <span>{dayLabel(day)}</span>
              <span className="muted num">{money(list.reduce((s, t) => s + (t.amount < 0 ? -t.amount : 0), 0))}</span>
            </div>
            <ul className="tx-list">
              {list.map((t) => (
                <li key={t.id} className={`${t.id === selected ? "selected" : ""} ${t.excluded ? "tx-excluded" : ""}`} onClick={() => { setSelected(t.id === selected ? null : t.id); setConfirmExclude(false); }} tabIndex={0}
                  onKeyDown={(e) => e.key === "Enter" && setSelected(t.id)}>
                  <Avatar name={t.merchant} />
                  <div className="tx-main">
                    <div className="tx-merchant">
                      {t.merchant}
                      {t.pending && <span className="pill quiet">Pending</span>}
                      {!t.reviewed && <span className="pill">New</span>}
                      {t.recurring && <span className="pill quiet">Recurring</span>}
                    </div>
                    <div className="tx-cat">{acctName(t.accountId)}</div>
                  </div>
                  <CategoryChip value={t.category} onPick={(c) => pick(t.id, t.merchant, c)} />
                  <div className={`tx-amt ${t.amount > 0 ? "in" : ""}`}>{t.amount > 0 ? signedMoney(t.amount) : money(-t.amount)}</div>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </Card>

      {sel && (
        <aside className="drawer" aria-label="Transaction details">
          <button className="close" onClick={() => setSelected(null)} aria-label="Close">✕</button>
          <Avatar name={sel.merchant} size={52} />
          <h3>{sel.merchant}</h3>
          <div className={`drawer-amt ${sel.amount > 0 ? "in" : ""}`}>{signedMoney(sel.amount)}</div>
          <dl>
            <dt>Date</dt><dd>{shortDate(sel.date)}</dd>
            <dt>Account</dt><dd>{acctName(sel.accountId)}</dd>
            <dt>Status</dt><dd>{sel.pending ? "Pending" : sel.reviewed ? "Reviewed" : "Needs review"}</dd>
          </dl>
          {sel.excluded && (
            <div className="excluded-note">
              <b>Excluded.</b> Not counted in spending, budgets or recurring.
              <button className="pill-btn" onClick={() => exclude(sel, false, false)}>Include again</button>
            </div>
          )}
          <div className="eyebrow">Category</div>
          <CategoryChip big value={sel.category} onPick={(c) => pick(sel.id, sel.merchant, c)} />
          <div className="why">{whyText(sel)}</div>
          <label className="check">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
            Always use this for {sel.merchant}
          </label>
          {sel.amount < 0 && (
            <label className="check">
              <input type="checkbox" checked={recurringKeys.has(merchantKey(sel.merchant))}
                onChange={(e) => setRecurring(merchantKey(sel.merchant), e.target.checked ? true : false)} />
              Recurring charge (show on the Recurring page)
            </label>
          )}
          {sel.description && sel.description !== sel.merchant && <div className="muted small">Bank description: {sel.description}</div>}
          {!sel.reviewed && <button className="primary" onClick={() => markReviewed([sel.id])}>Mark reviewed</button>}
          {!sel.excluded && (
            <div className="exclude-box">
              {!confirmExclude ? (
                <button className="ghost-btn" onClick={() => setConfirmExclude(true)}>⊘ Exclude from spending & budgets</button>
              ) : (
                <>
                  <div className="small">Leave this out of spending, budgets and recurring?</div>
                  <div className="exclude-choices">
                    <button className="pill-btn" onClick={() => exclude(sel, true, false)}>Just this one</button>
                    <button className="pill-btn" onClick={() => exclude(sel, true, true)}>All from {sel.merchant}</button>
                    <button className="link-btn" onClick={() => setConfirmExclude(false)}>Cancel</button>
                  </div>
                </>
              )}
            </div>
          )}
        </aside>
      )}
      {toast && (
        <div className="toast" role="status">
          {toast.text}
          {toast.undo && <button className="link-btn" onClick={() => { toast.undo!(); setToast(null); }}>Undo</button>}
        </div>
      )}
    </div>
  );
}

/** Plain-English reason for a transaction's category. */
function whyText(t: Transaction) {
  const src = t.categorySource ?? "";
  if (src === "you") return <>You chose this category.</>;
  if (src === "ai") return <>Claude sorted <b>{t.merchant}</b> from its name. Pick a different category above to override it.</>;
  if (src === "rule") return <>Your saved rule for <b>{t.merchant}</b>.</>;
  if (src.startsWith("mcc:")) return <>Your bank tagged this merchant as <b>{mccName(src.slice(4))}</b> (card category code {src.slice(4)}).</>;
  if (src.startsWith("keyword:")) return <>The merchant name contains <b>“{src.slice(8)}”</b>.</>;
  if (src === "money-in") return <>Money coming in is counted as income unless it looks like a transfer.</>;
  if (src === "default") return <>Nothing identified this merchant, so it's in Other. Pick the right category above and the app will remember it.</>;
  return <>Demo data.</>;
}
