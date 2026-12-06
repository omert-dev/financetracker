//! Local SQLite store. One file in the app's data folder; nothing leaves this machine.

use crate::categorize::{clean_merchant, guess_with_reason, merchant_key};
use crate::simplefin::{num, AccountSet};
use chrono::{DateTime, Local, NaiveDate, TimeZone};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::collections::HashMap;

pub fn open(path: &std::path::Path) -> rusqlite::Result<Connection> {
    let c = Connection::open(path)?;
    c.execute_batch(
        "PRAGMA journal_mode=WAL;
         PRAGMA foreign_keys=ON;
         CREATE TABLE IF NOT EXISTS accounts (
           id TEXT PRIMARY KEY, provider TEXT NOT NULL, institution TEXT NOT NULL, name TEXT NOT NULL,
           kind TEXT NOT NULL, kind_locked INTEGER NOT NULL DEFAULT 0,
           balance REAL NOT NULL, available REAL, currency TEXT NOT NULL DEFAULT 'USD',
           balance_date INTEGER NOT NULL, updated_at INTEGER NOT NULL);
         CREATE TABLE IF NOT EXISTS transactions (
           id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
           date TEXT NOT NULL, merchant TEXT NOT NULL, description TEXT NOT NULL, amount REAL NOT NULL,
           mcc TEXT, category TEXT NOT NULL, category_locked INTEGER NOT NULL DEFAULT 0,
           reviewed INTEGER NOT NULL DEFAULT 0, pending INTEGER NOT NULL DEFAULT 0);
         CREATE INDEX IF NOT EXISTS tx_date ON transactions(date);
         CREATE INDEX IF NOT EXISTS tx_account ON transactions(account_id, date);
         CREATE TABLE IF NOT EXISTS category_rules (merchant_key TEXT PRIMARY KEY, category TEXT NOT NULL);
         CREATE TABLE IF NOT EXISTS ai_categories (merchant_key TEXT PRIMARY KEY, category TEXT NOT NULL, asked_at INTEGER NOT NULL);
         CREATE TABLE IF NOT EXISTS balance_snapshots (
           account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, date TEXT NOT NULL, balance REAL NOT NULL,
           PRIMARY KEY (account_id, date));
         CREATE TABLE IF NOT EXISTS holdings (
           id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
           symbol TEXT NOT NULL, name TEXT NOT NULL, shares REAL NOT NULL, market_value REAL NOT NULL, cost_basis REAL);
         CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
         CREATE TABLE IF NOT EXISTS quotes (
           symbol TEXT PRIMARY KEY, yahoo TEXT, price REAL, prev_close REAL, as_of INTEGER,
           history_date TEXT, missing INTEGER NOT NULL DEFAULT 0);
         CREATE TABLE IF NOT EXISTS price_history (
           symbol TEXT NOT NULL, date TEXT NOT NULL, close REAL NOT NULL, PRIMARY KEY (symbol, date));",
    )?;
    // Columns added after the first release. ALTER fails harmlessly if they already exist.
    for col in ["excluded INTEGER NOT NULL DEFAULT 0", "inverted INTEGER NOT NULL DEFAULT 0"] {
        let _ = c.execute(&format!("ALTER TABLE accounts ADD COLUMN {col}"), []);
    }
    let _ = c.execute("ALTER TABLE transactions ADD COLUMN category_source TEXT", []);
    let _ = c.execute("ALTER TABLE transactions ADD COLUMN excluded INTEGER NOT NULL DEFAULT 0", []);
    c.execute("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)", [])?;
    Ok(c)
}

pub fn local_date(unix: i64) -> String {
    Local.timestamp_opt(unix, 0).single().map(|d: DateTime<Local>| d.format("%Y-%m-%d").to_string()).unwrap_or_default()
}

/// SimpleFIN doesn't say what type an account is, so guess from its name and sign.
pub fn infer_kind(name: &str, balance: f64, has_holdings: bool) -> &'static str {
    let n = name.to_lowercase();
    let any = |ws: &[&str]| ws.iter().any(|w| n.contains(w));
    if has_holdings || any(&["brokerage", "invest", "individual", "ira", "401k", "401(k)", "roth", "stock"]) {
        "brokerage"
    } else if any(&["crypto", "bitcoin"]) {
        "crypto"
    } else if any(&["credit", "card", "visa", "mastercard", "amex", "sapphire", "freedom", "platinum", "gold"]) || balance < 0.0 {
        "credit"
    } else if any(&["saving", "money market", "high-yield", "hysa", "cd "]) {
        "savings"
    } else {
        "checking"
    }
}

/// What you paid in total for a position. Banks disagree on what `cost_basis` means: some send
/// the total, some (wrongly) the per-share price. Cross-check it against `purchase_price` × shares,
/// and when there's nothing to check against, pick the reading that's plausible next to today's value.
pub fn total_cost(shares: f64, cost_basis: Option<f64>, purchase_price: Option<f64>, market_value: f64) -> Option<f64> {
    let cb = cost_basis.filter(|v| *v > 0.0);
    let pp = purchase_price.filter(|v| *v > 0.0);
    let close = |a: f64, b: f64| (a - b).abs() <= 0.02 * b.abs().max(0.01);
    if shares <= 0.0 {
        return cb;
    }
    match (cb, pp) {
        (Some(cb), Some(pp)) => {
            let total = pp * shares;
            Some(if close(cb, total) { cb } else { total })
        }
        (None, Some(pp)) => Some(pp * shares),
        (Some(cb), None) => {
            let price = market_value / shares;
            let ratio = |a: f64, b: f64| b > 0.0 && (0.2..=5.0).contains(&(a / b));
            if shares > 1.5 && !ratio(cb, market_value) && ratio(cb, price) {
                Some(cb * shares)
            } else {
                Some(cb)
            }
        }
        (None, None) => None,
    }
}

pub struct SyncResult {
    pub new_transactions: usize,
    pub warnings: Vec<String>,
}

/// Merge one SimpleFIN response. Your edits (category, reviewed, account type) are never overwritten.
pub fn apply_simplefin(c: &mut Connection, set: &AccountSet, window_start: &str, now: i64) -> rusqlite::Result<SyncResult> {
    let tx = c.transaction()?;
    let rules: HashMap<String, String> = {
        let mut st = tx.prepare("SELECT merchant_key, category FROM category_rules")?;
        let rows = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
        rows.collect::<Result<_, _>>()?
    };
    let exclude_keys: std::collections::HashSet<String> = {
        let mut st = tx.prepare("SELECT substr(key, 9) FROM settings WHERE key LIKE 'exclude:%' AND value='yes'")?;
        let rows = st.query_map([], |r| r.get(0))?;
        rows.collect::<Result<_, _>>()?
    };
    let mut new_count = 0;
    let today = local_date(now);
    // Only recent transactions land in "To review"; older history imports as already reviewed.
    let review_cutoff = local_date(now - 14 * 86400);
    for a in &set.accounts {
        let org = a.org.name.clone().or(a.org.domain.clone()).unwrap_or_else(|| "Bank".into());
        let id = format!("sf:{}:{}", a.org.id.clone().or(a.org.domain.clone()).unwrap_or_default(), a.id);
        let balance = num(&a.balance);
        let kind = infer_kind(&a.name, balance, !a.holdings.is_empty());
        tx.execute(
            "INSERT INTO accounts (id, provider, institution, name, kind, balance, available, currency, balance_date, updated_at)
             VALUES (?1, 'simplefin', ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
             ON CONFLICT(id) DO UPDATE SET institution=?2, name=?3,
               kind=CASE WHEN kind_locked=1 THEN kind ELSE ?4 END,
               balance=?5, available=?6, currency=?7, balance_date=?8, updated_at=?9",
            params![id, org, a.name, kind, balance, a.available_balance.as_deref().map(num), if a.currency.is_empty() { "USD" } else { &a.currency }, a.balance_date, now],
        )?;
        tx.execute(
            "INSERT INTO balance_snapshots (account_id, date, balance) VALUES (?1, ?2, ?3)
             ON CONFLICT(account_id, date) DO UPDATE SET balance=?3",
            params![id, today, balance],
        )?;

        // Pending items get new ids once they post; drop the stale ones in this window first.
        tx.execute("DELETE FROM transactions WHERE account_id=?1 AND pending=1 AND date>=?2", params![id, window_start])?;

        for t in &a.transactions {
            let tid = format!("{id}:{}", t.id);
            let when = t.transacted_at.filter(|&x| x > 0).unwrap_or(t.posted);
            let date = local_date(if when > 0 { when } else { now });
            let merchant = clean_merchant(t.payee.as_deref(), &t.description);
            let amount = num(&t.amount);
            let text = format!("{} {} {}", merchant, t.description, t.memo.clone().unwrap_or_default());
            let (category, source) = match rules.get(&merchant_key(&merchant)) {
                Some(c) => (c.as_str(), "rule".to_string()),
                None => guess_with_reason(&text, t.mcc.as_deref(), amount),
            };
            let pending = t.pending || t.posted == 0;
            let inserted = tx.execute(
                "INSERT INTO transactions (id, account_id, date, merchant, description, amount, mcc, category, pending, reviewed, category_source, excluded)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
                 ON CONFLICT(id) DO NOTHING",
                params![tid, id, date, merchant, t.description, amount, t.mcc, category, pending, date < review_cutoff, source, exclude_keys.contains(&merchant_key(&merchant))],
            )?;
            if inserted == 1 {
                new_count += 1;
            } else {
                tx.execute(
                    "UPDATE transactions SET date=?2, amount=?3, pending=?4, description=?5 WHERE id=?1",
                    params![tid, date, amount, pending, t.description],
                )?;
            }
        }

        tx.execute("DELETE FROM holdings WHERE account_id=?1", params![id])?;
        for h in &a.holdings {
            let symbol = h.symbol.clone().filter(|s| !s.is_empty()).unwrap_or_else(|| "—".into());
            tx.execute(
                "INSERT OR REPLACE INTO holdings (id, account_id, symbol, name, shares, market_value, cost_basis) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![
                    format!("{id}:{}", h.id), id, symbol,
                    h.description.clone().unwrap_or_else(|| symbol.clone()),
                    h.shares.as_deref().map(num).unwrap_or(0.0),
                    h.market_value.as_deref().map(num).unwrap_or(0.0),
                    total_cost(
                        h.shares.as_deref().map(num).unwrap_or(0.0),
                        h.cost_basis.as_deref().map(num),
                        h.purchase_price.as_deref().map(num),
                        h.market_value.as_deref().map(num).unwrap_or(0.0),
                    )
                ],
            )?;
        }
    }
    tx.execute("INSERT OR REPLACE INTO meta (key, value) VALUES ('last_sync', ?1)", params![now.to_string()])?;
    tx.commit()?;
    Ok(SyncResult { new_transactions: new_count, warnings: set.errors.clone() })
}

// ───────── Reads for the UI ─────────

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountOut {
    id: String,
    name: String,
    institution: String,
    kind: String,
    /// Balance as used in totals (sign-flipped if the user asked).
    balance: f64,
    available: Option<f64>,
    excluded: bool,
    inverted: bool,
    updated_at: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TxOut {
    id: String,
    account_id: String,
    date: String,
    merchant: String,
    amount: f64,
    category: String,
    reviewed: bool,
    pending: bool,
    mcc: Option<String>,
    /// Why it has this category: "you", "rule", "mcc:5411", "keyword:netflix", "money-in", "default".
    category_source: Option<String>,
    description: String,
    /// Left out of budgets, spending and recurring.
    excluded: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HoldingOut {
    account_id: String,
    symbol: String,
    name: String,
    quantity: f64,
    /// Total paid; None when the broker doesn't report it.
    cost_basis: Option<f64>,
    /// "you" when you entered the average cost yourself, "bank" when it came from the sync.
    cost_source: Option<String>,
    price: f64,
    prev_close: f64,
    kind: String,
    /// True when `price` comes from the market feed rather than the last bank sync.
    live: bool,
    price_as_of: Option<i64>,
}

#[derive(Serialize)]
pub struct PointOut {
    date: String,
    value: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    accounts: Vec<AccountOut>,
    transactions: Vec<TxOut>,
    holdings: Vec<HoldingOut>,
    net_worth_history: Vec<PointOut>,
    last_sync: Option<i64>,
    /// Daily closes for each held symbol over the last year (oldest first).
    price_history: HashMap<String, Vec<PointOut>>,
    /// Your settings: "budget:<category>" → dollars, "recurring:<merchant key>" → "yes"/"no".
    settings: HashMap<String, String>,
    /// Merchant → category rules you've created by recategorizing.
    rules: Vec<RuleOut>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuleOut {
    merchant_key: String,
    category: String,
    matches: i64,
}

pub fn snapshot(c: &Connection, today: NaiveDate) -> rusqlite::Result<Snapshot> {
    let settings: HashMap<String, String> =
        c.prepare("SELECT key, value FROM settings")?.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<Result<_, _>>()?;
    let mut rows: Vec<(HoldingOut, f64)> = c
        .prepare(
            "SELECT h.account_id, h.symbol, h.name, h.shares, h.market_value, h.cost_basis, a.kind, q.price, q.prev_close, q.as_of
             FROM holdings h JOIN accounts a ON a.id=h.account_id LEFT JOIN quotes q ON q.symbol=h.symbol AND q.missing=0
             ORDER BY h.market_value DESC",
        )?
        .query_map([], |r| {
            let shares: f64 = r.get(3)?;
            let value: f64 = r.get(4)?;
            let synced_price = if shares > 0.0 { value / shares } else { 0.0 };
            let kind: String = r.get(6)?;
            let live_price: Option<f64> = r.get(7)?;
            let price = live_price.unwrap_or(synced_price);
            let bank_cost: Option<f64> = r.get(5)?;
            Ok((HoldingOut {
                account_id: r.get(0)?, symbol: r.get(1)?, name: r.get(2)?, quantity: shares,
                cost_source: bank_cost.map(|_| "bank".to_string()),
                cost_basis: bank_cost,
                price,
                prev_close: r.get::<_, Option<f64>>(8)?.unwrap_or(price),
                kind: if kind == "crypto" { "crypto".into() } else { "stock".into() },
                live: live_price.is_some(),
                price_as_of: r.get(9)?,
            }, value))
        })?
        .collect::<Result<_, _>>()?;
    // Average cost you typed in (from Robinhood) beats whatever the bank reported.
    for (h, _) in rows.iter_mut() {
        if let Some(avg) = settings.get(&format!("avgcost:{}|{}", h.account_id, h.symbol)).and_then(|v| v.parse::<f64>().ok()) {
            h.cost_basis = Some(avg * h.quantity);
            h.cost_source = Some("you".into());
        }
    }
    // Investment balances move with live prices: balance + Σ (shares × live price − synced value).
    let mut live_delta: HashMap<String, f64> = HashMap::new();
    for (h, synced_value) in &rows {
        if h.live {
            *live_delta.entry(h.account_id.clone()).or_default() += h.quantity * h.price - synced_value;
        }
    }
    let holdings: Vec<HoldingOut> = rows.into_iter().map(|(h, _)| h).collect();
    let mut price_history: HashMap<String, Vec<PointOut>> = HashMap::new();
    {
        let since = (today - chrono::Duration::days(370)).format("%Y-%m-%d").to_string();
        let mut st = c.prepare("SELECT p.symbol, p.date, p.close FROM price_history p WHERE p.symbol IN (SELECT symbol FROM holdings) AND p.date >= ?1 ORDER BY p.date")?;
        let rows = st.query_map([since], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, f64>(2)?)))?;
        for row in rows {
            let (sym, date, value) = row?;
            price_history.entry(sym).or_default().push(PointOut { date, value });
        }
    }
    let accounts: Vec<AccountOut> = c
        .prepare("SELECT id, name, institution, kind, balance, updated_at, available, excluded, inverted FROM accounts ORDER BY institution, name")?
        .query_map([], |r| {
            let inverted: bool = r.get(8)?;
            let sign = if inverted { -1.0 } else { 1.0 };
            let id: String = r.get(0)?;
            let delta = live_delta.get(&id).copied().unwrap_or(0.0);
            Ok(AccountOut {
                name: r.get(1)?, institution: r.get(2)?, kind: r.get(3)?,
                balance: sign * r.get::<_, f64>(4)? + delta,
                id,
                updated_at: local_date(r.get(5)?),
                available: r.get(6)?, excluded: r.get(7)?, inverted,
            })
        })?
        .collect::<Result<_, _>>()?;
    let transactions: Vec<TxOut> = c
        .prepare("SELECT id, account_id, date, merchant, amount, category, reviewed, pending, mcc, category_source, description, excluded FROM transactions ORDER BY date DESC, id")?
        .query_map([], |r| {
            Ok(TxOut {
                id: r.get(0)?, account_id: r.get(1)?, date: r.get(2)?, merchant: r.get(3)?, amount: r.get(4)?, category: r.get(5)?,
                reviewed: r.get(6)?, pending: r.get(7)?, mcc: r.get(8)?, category_source: r.get(9)?, description: r.get(10)?, excluded: r.get(11)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    let last_sync = c.query_row("SELECT value FROM meta WHERE key='last_sync'", [], |r| r.get::<_, String>(0)).optional()?.and_then(|s| s.parse().ok());
    let net_worth_history = net_worth_history(c, today, 365)?;
    let rules: Vec<RuleOut> = {
        let raw: Vec<(String, String)> =
            c.prepare("SELECT merchant_key, category FROM category_rules ORDER BY merchant_key")?.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<Result<_, _>>()?;
        raw.into_iter()
            .map(|(k, cat)| {
                let matches = transactions.iter().filter(|t| merchant_key(&t.merchant) == k).count() as i64;
                RuleOut { merchant_key: k, category: cat, matches }
            })
            .collect()
    };
    Ok(Snapshot { accounts, transactions, holdings, net_worth_history, last_sync, price_history, settings, rules })
}

/// Daily net worth. Cash and card balances are rebuilt backwards from transactions
/// (yesterday = today − today's transactions), so the chart has history from the first sync.
/// Investment accounts move with the market, so they use recorded snapshots and hold the
/// earliest one flat before that.
pub fn net_worth_history(c: &Connection, today: NaiveDate, days: i64) -> rusqlite::Result<Vec<PointOut>> {
    let accts: Vec<(String, String, f64)> =
        c.prepare("SELECT id, kind, CASE WHEN inverted=1 THEN -balance ELSE balance END FROM accounts WHERE excluded=0")?
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .collect::<Result<_, _>>()?;
    if accts.is_empty() {
        return Ok(vec![]);
    }
    let earliest_tx: Option<String> = c.query_row("SELECT MIN(date) FROM transactions", [], |r| r.get(0))?;
    let start_limit = today - chrono::Duration::days(days - 1);
    let start = earliest_tx
        .and_then(|d| NaiveDate::parse_from_str(&d, "%Y-%m-%d").ok())
        .map(|d| d.max(start_limit))
        .unwrap_or(today)
        .min(today - chrono::Duration::days(1));
    let n = (today - start).num_days() as usize + 1;
    let mut totals = vec![0.0f64; n];

    for (id, kind, balance) in &accts {
        if kind == "brokerage" || kind == "crypto" {
            let snaps: Vec<(String, f64)> = c
                .prepare("SELECT s.date, CASE WHEN a.inverted=1 THEN -s.balance ELSE s.balance END FROM balance_snapshots s JOIN accounts a ON a.id=s.account_id WHERE s.account_id=?1 ORDER BY s.date")?
                .query_map([id], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect::<Result<_, _>>()?;
            let mut idx = 0;
            let mut cur = snaps.first().map(|s| s.1).unwrap_or(*balance);
            for (i, total) in totals.iter_mut().enumerate() {
                let d = (start + chrono::Duration::days(i as i64)).format("%Y-%m-%d").to_string();
                while idx < snaps.len() && snaps[idx].0 <= d {
                    cur = snaps[idx].1;
                    idx += 1;
                }
                *total += cur;
            }
        } else {
            let daily: HashMap<String, f64> = c
                .prepare("SELECT date, SUM(amount) FROM transactions WHERE account_id=?1 GROUP BY date")?
                .query_map([id], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect::<Result<_, _>>()?;
            let mut bal = *balance;
            for i in (0..n).rev() {
                totals[i] += bal;
                let d = (start + chrono::Duration::days(i as i64)).format("%Y-%m-%d").to_string();
                bal -= daily.get(&d).copied().unwrap_or(0.0);
            }
        }
    }
    Ok(totals
        .into_iter()
        .enumerate()
        .map(|(i, v)| PointOut { date: (start + chrono::Duration::days(i as i64)).format("%Y-%m-%d").to_string(), value: (v * 100.0).round() / 100.0 })
        .collect())
}

// ───────── Prices ─────────

/// Every held symbol, whether it's crypto, and what we know about fetching it.
pub struct PriceTarget {
    pub symbol: String,
    pub is_crypto: bool,
    pub yahoo: Option<String>,
    pub history_date: Option<String>,
    pub missing: bool,
}

pub fn price_targets(c: &Connection) -> rusqlite::Result<Vec<PriceTarget>> {
    c.prepare(
        "SELECT h.symbol, MAX(a.kind='crypto'), q.yahoo, q.history_date, COALESCE(q.missing, 0)
         FROM holdings h JOIN accounts a ON a.id=h.account_id LEFT JOIN quotes q ON q.symbol=h.symbol
         GROUP BY h.symbol",
    )?
    .query_map([], |r| Ok(PriceTarget { symbol: r.get(0)?, is_crypto: r.get(1)?, yahoo: r.get(2)?, history_date: r.get(3)?, missing: r.get(4)? }))?
    .collect()
}

pub fn save_chart(c: &mut Connection, symbol: &str, yahoo: &str, chart: &crate::prices::Chart, full_history_on: Option<&str>) -> rusqlite::Result<()> {
    let t = c.transaction()?;
    t.execute(
        "INSERT INTO quotes (symbol, yahoo, price, prev_close, as_of, history_date, missing) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0)
         ON CONFLICT(symbol) DO UPDATE SET yahoo=?2, price=?3, prev_close=?4, as_of=?5,
           history_date=COALESCE(?6, history_date), missing=0",
        params![symbol, yahoo, chart.price, chart.prev_close, chart.as_of, full_history_on],
    )?;
    {
        let mut st = t.prepare("INSERT OR REPLACE INTO price_history (symbol, date, close) VALUES (?1, ?2, ?3)")?;
        for (d, v) in &chart.closes {
            st.execute(params![symbol, d.format("%Y-%m-%d").to_string(), v])?;
        }
    }
    t.commit()
}

/// No price source knows this symbol (e.g. a money-market sweep); stop asking for a day.
pub fn mark_missing(c: &Connection, symbol: &str, today: &str) -> rusqlite::Result<()> {
    c.execute(
        "INSERT INTO quotes (symbol, missing, history_date) VALUES (?1, 1, ?2)
         ON CONFLICT(symbol) DO UPDATE SET missing=1, history_date=?2",
        params![symbol, today],
    )?;
    Ok(())
}

// ───────── Writes from the UI ─────────

/// Recategorize one transaction and remember it for the merchant (unless the user opts out).
/// Returns how many other transactions changed.
pub fn set_category(c: &mut Connection, tx_id: &str, category: &str, remember: bool) -> rusqlite::Result<usize> {
    let t = c.transaction()?;
    t.execute("UPDATE transactions SET category=?2, category_locked=1, reviewed=1, category_source='you' WHERE id=?1", params![tx_id, category])?;
    let mut others = 0;
    if remember {
        let merchant: Option<String> = t.query_row("SELECT merchant FROM transactions WHERE id=?1", [tx_id], |r| r.get(0)).optional()?;
        if let Some(m) = merchant {
            let key = merchant_key(&m);
            if !key.is_empty() {
                t.execute("INSERT OR REPLACE INTO category_rules (merchant_key, category) VALUES (?1, ?2)", params![key, category])?;
                let ids: Vec<(String, String)> =
                    t.prepare("SELECT id, merchant FROM transactions WHERE category_locked=0")?.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<Result<_, _>>()?;
                for (id, m) in ids {
                    if merchant_key(&m) == key {
                        others += t.execute("UPDATE transactions SET category=?2, category_source='rule' WHERE id=?1", params![id, category])?;
                    }
                }
            }
        }
    }
    t.commit()?;
    Ok(others)
}

/// Budgets and recurring overrides. Keys are checked by the command layer.
pub fn set_setting(c: &Connection, key: &str, value: Option<&str>) -> rusqlite::Result<()> {
    match value {
        Some(v) => c.execute("INSERT OR REPLACE INTO settings (key, value) VALUES (?1, ?2)", params![key, v])?,
        None => c.execute("DELETE FROM settings WHERE key=?1", [key])?,
    };
    Ok(())
}

/// Exclude (or restore) transactions. With `whole_merchant`, also remember it so future
/// transactions from that merchant arrive excluded.
pub fn set_excluded(c: &mut Connection, ids: &[String], excluded: bool, whole_merchant: bool) -> rusqlite::Result<usize> {
    let t = c.transaction()?;
    let mut changed = 0;
    for id in ids {
        changed += t.execute("UPDATE transactions SET excluded=?2 WHERE id=?1", params![id, excluded])?;
        if whole_merchant {
            let merchant: Option<String> = t.query_row("SELECT merchant FROM transactions WHERE id=?1", [id], |r| r.get(0)).optional()?;
            if let Some(m) = merchant {
                let key = merchant_key(&m);
                if key.is_empty() {
                    continue;
                }
                if excluded {
                    t.execute("INSERT OR REPLACE INTO settings (key, value) VALUES (?1, 'yes')", [format!("exclude:{key}")])?;
                } else {
                    t.execute("DELETE FROM settings WHERE key=?1", [format!("exclude:{key}")])?;
                }
                let all: Vec<(String, String)> = t.prepare("SELECT id, merchant FROM transactions")?.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<Result<_, _>>()?;
                for (tid, tm) in all {
                    if tid != *id && merchant_key(&tm) == key {
                        changed += t.execute("UPDATE transactions SET excluded=?2 WHERE id=?1", params![tid, excluded])?;
                    }
                }
            }
        }
    }
    t.commit()?;
    Ok(changed)
}

/// Re-run automatic categorization on everything you haven't categorized yourself, so
/// improvements to the rules reach old transactions too. Returns how many changed.
pub fn recategorize_auto(c: &mut Connection) -> rusqlite::Result<usize> {
    let t = c.transaction()?;
    // Rules saved before the noise cleanup may be keyed on "pos debit" etc.: re-key or drop them.
    let old: Vec<(String, String)> =
        t.prepare("SELECT merchant_key, category FROM category_rules")?.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<Result<_, _>>()?;
    for (k, cat) in old {
        let nk = merchant_key(&k);
        if nk != k {
            t.execute("DELETE FROM category_rules WHERE merchant_key=?1", [&k])?;
            if !nk.is_empty() {
                t.execute("INSERT OR IGNORE INTO category_rules (merchant_key, category) VALUES (?1, ?2)", params![nk, cat])?;
            }
        }
    }
    let rules: HashMap<String, String> =
        t.prepare("SELECT merchant_key, category FROM category_rules")?.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<Result<_, _>>()?;
    let ai: HashMap<String, String> = t
        .prepare("SELECT merchant_key, category FROM ai_categories WHERE category <> 'other'")?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    let rows: Vec<(String, String, String, Option<String>, f64, String)> = t
        .prepare("SELECT id, merchant, description, mcc, amount, category FROM transactions WHERE category_locked=0")?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)))?
        .collect::<Result<_, _>>()?;
    let mut changed = 0;
    for (id, raw_merchant, description, mcc, amount, old) in rows {
        let merchant = crate::categorize::clean_merchant(None, &raw_merchant);
        let (cat, src) = match rules.get(&merchant_key(&merchant)) {
            Some(c) => (c.clone(), "rule".to_string()),
            None => {
                let (c, s) = guess_with_reason(&format!("{merchant} {description}"), mcc.as_deref(), amount);
                match ai.get(&merchant_key(&merchant)) {
                    // Claude only fills in what the built-in rules couldn't identify.
                    Some(a) if s == "default" => (a.clone(), "ai".to_string()),
                    _ => (c.to_string(), s),
                }
            }
        };
        if cat != old || merchant != raw_merchant {
            t.execute("UPDATE transactions SET category=?2, category_source=?3, merchant=?4 WHERE id=?1", params![id, cat, src, merchant])?;
            changed += 1;
        } else {
            t.execute("UPDATE transactions SET category_source=?2 WHERE id=?1 AND category_source IS NULL", params![id, src])?;
        }
    }
    t.commit()?;
    Ok(changed)
}

pub fn delete_rule(c: &Connection, merchant_key: &str) -> rusqlite::Result<()> {
    c.execute("DELETE FROM category_rules WHERE merchant_key=?1", [merchant_key])?;
    Ok(())
}

pub fn mark_reviewed(c: &Connection, ids: &[String]) -> rusqlite::Result<()> {
    let mut st = c.prepare("UPDATE transactions SET reviewed=1 WHERE id=?1")?;
    for id in ids {
        st.execute([id])?;
    }
    Ok(())
}

/// `excluded`: leave out of net worth. `inverted`: the bank reports this balance with the opposite sign.
pub fn set_account_flags(c: &Connection, id: &str, excluded: bool, inverted: bool) -> rusqlite::Result<()> {
    c.execute("UPDATE accounts SET excluded=?2, inverted=?3 WHERE id=?1", params![id, excluded, inverted])?;
    Ok(())
}

pub fn set_account_kind(c: &Connection, id: &str, kind: &str) -> rusqlite::Result<()> {
    c.execute("UPDATE accounts SET kind=?2, kind_locked=1 WHERE id=?1", params![id, kind])?;
    Ok(())
}

pub fn last_sync(c: &Connection) -> Option<i64> {
    c.query_row("SELECT value FROM meta WHERE key='last_sync'", [], |r| r.get::<_, String>(0)).ok().and_then(|s| s.parse().ok())
}

pub fn get_meta(c: &Connection, key: &str) -> Option<String> {
    c.query_row("SELECT value FROM meta WHERE key=?1", [key], |r| r.get(0)).ok()
}

pub fn set_meta(c: &Connection, key: &str, value: &str) -> rusqlite::Result<()> {
    c.execute("INSERT OR REPLACE INTO meta (key, value) VALUES (?1, ?2)", params![key, value])?;
    Ok(())
}

pub fn delete_provider_data(c: &Connection, provider: &str) -> rusqlite::Result<()> {
    c.execute("DELETE FROM accounts WHERE provider=?1", [provider])?;
    c.execute("DELETE FROM meta WHERE key IN ('last_sync', 'history_loaded')", [])?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::simplefin::parse;

    fn sample(balance: &str, txs: &str) -> AccountSet {
        parse(&format!(
            r#"{{"errors":["Chase needs attention"],"accounts":[{{"id":"chk","name":"Everyday Checking","currency":"USD","balance":"{balance}","balance-date":0,"org":{{"name":"Chase","id":"chase"}},"transactions":[{txs}]}}]}}"#
        ))
        .unwrap()
    }

    fn day(d: &str) -> i64 {
        Local.from_local_datetime(&NaiveDate::parse_from_str(d, "%Y-%m-%d").unwrap().and_hms_opt(12, 0, 0).unwrap()).unwrap().timestamp()
    }

    #[test]
    fn sync_is_idempotent_and_keeps_user_edits() {
        let dir = tempfile::tempdir().unwrap();
        let mut c = open(&dir.path().join("t.db")).unwrap();
        let txs = format!(r#"{{"id":"1","posted":{},"amount":"-12.00","description":"STARBUCKS #12","mcc":"5814"}}"#, day("2026-12-01"));
        let r = apply_simplefin(&mut c, &sample("100", &txs), "2026-11-01", day("2026-12-02")).unwrap();
        assert_eq!(r.new_transactions, 1);
        assert_eq!(r.warnings, vec!["Chase needs attention"]);

        set_category(&mut c, "sf:chase:chk:1", "shopping", true).unwrap();
        let r2 = apply_simplefin(&mut c, &sample("100", &txs), "2026-11-01", day("2026-12-02")).unwrap();
        assert_eq!(r2.new_transactions, 0);
        let cat: String = c.query_row("SELECT category FROM transactions", [], |r| r.get(0)).unwrap();
        assert_eq!(cat, "shopping");

        // A new Starbucks visit picks up the remembered rule.
        let more = format!(r#"{txs},{{"id":"2","posted":{},"amount":"-5.00","description":"Starbucks #99","mcc":"5814"}}"#, day("2026-12-02"));
        apply_simplefin(&mut c, &sample("95", &more), "2026-11-01", day("2026-12-02")).unwrap();
        let cat2: String = c.query_row("SELECT category FROM transactions WHERE id LIKE '%:2'", [], |r| r.get(0)).unwrap();
        assert_eq!(cat2, "shopping");
    }

    #[test]
    fn history_rebuilds_backwards_from_transactions() {
        let dir = tempfile::tempdir().unwrap();
        let mut c = open(&dir.path().join("t.db")).unwrap();
        let txs = format!(
            r#"{{"id":"1","posted":{},"amount":"1000","description":"PAYROLL"}},{{"id":"2","posted":{},"amount":"-200","description":"Rent"}}"#,
            day("2026-12-01"),
            day("2026-12-03")
        );
        apply_simplefin(&mut c, &sample("5000", &txs), "2026-11-01", day("2026-12-04")).unwrap();
        let h = net_worth_history(&c, NaiveDate::from_ymd_opt(2026, 12, 4).unwrap(), 365).unwrap();
        let v: Vec<(&str, f64)> = h.iter().map(|p| (p.date.as_str(), p.value)).collect();
        assert_eq!(v, vec![("2026-12-01", 5200.0), ("2026-12-02", 5200.0), ("2026-12-03", 5000.0), ("2026-12-04", 5000.0)]);
    }

    #[test]
    fn pending_items_are_replaced_when_they_post() {
        let dir = tempfile::tempdir().unwrap();
        let mut c = open(&dir.path().join("t.db")).unwrap();
        let p = format!(r#"{{"id":"p1","posted":0,"transacted_at":{},"amount":"-9","description":"Uber","pending":true}}"#, day("2026-12-02"));
        apply_simplefin(&mut c, &sample("10", &p), "2026-11-01", day("2026-12-02")).unwrap();
        let posted = format!(r#"{{"id":"x9","posted":{},"amount":"-9","description":"Uber"}}"#, day("2026-12-03"));
        apply_simplefin(&mut c, &sample("1", &posted), "2026-11-01", day("2026-12-03")).unwrap();
        let n: i64 = c.query_row("SELECT COUNT(*) FROM transactions", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 1);
    }

    #[test]
    fn only_recent_transactions_need_review() {
        let dir = tempfile::tempdir().unwrap();
        let mut c = open(&dir.path().join("t.db")).unwrap();
        let txs = format!(
            r#"{{"id":"old","posted":{},"amount":"-5","description":"Old"}},{{"id":"new","posted":{},"amount":"-5","description":"New"}}"#,
            day("2026-10-01"),
            day("2026-12-01")
        );
        apply_simplefin(&mut c, &sample("10", &txs), "2026-09-01", day("2026-12-02")).unwrap();
        let unreviewed: Vec<String> = c.prepare("SELECT description FROM transactions WHERE reviewed=0").unwrap()
            .query_map([], |r| r.get(0)).unwrap().collect::<Result<_, _>>().unwrap();
        assert_eq!(unreviewed, vec!["New"]);
    }

    #[test]
    fn excluded_and_inverted_accounts() {
        let dir = tempfile::tempdir().unwrap();
        let mut c = open(&dir.path().join("t.db")).unwrap();
        let set = parse(r#"{"accounts":[
            {"id":"chk","name":"Checking","balance":"1000","balance-date":0,"org":{"id":"b"}},
            {"id":"cc","name":"Visa","balance":"300","balance-date":0,"org":{"id":"b"}},
            {"id":"loan","name":"Auto Loan","balance":"-9000","balance-date":0,"org":{"id":"b"}}]}"#).unwrap();
        apply_simplefin(&mut c, &set, "2026-11-01", day("2026-12-02")).unwrap();
        let today = NaiveDate::from_ymd_opt(2026, 12, 2).unwrap();
        let total = |c: &Connection| net_worth_history(c, today, 30).unwrap().last().unwrap().value;
        assert_eq!(total(&c), -7700.0);
        set_account_flags(&c, "sf:b:cc", false, true).unwrap(); // card owed reported as positive
        set_account_flags(&c, "sf:b:loan", true, false).unwrap(); // leave the loan out
        assert_eq!(total(&c), 700.0);
        // Re-syncing doesn't undo the user's choices.
        apply_simplefin(&mut c, &set, "2026-11-01", day("2026-12-02")).unwrap();
        assert_eq!(total(&c), 700.0);
    }

    #[test]
    fn cost_basis_is_read_as_a_total_or_per_share_correctly() {
        // Demo bank: total 55 = 0.10 × 550.
        assert_eq!(total_cost(550.0, Some(55.0), Some(0.10), 105_884.8), Some(55.0));
        // Bank put the per-share price in cost_basis: 10 shares bought at $150, now $140.
        assert_eq!(total_cost(10.0, Some(150.0), Some(150.0), 1400.0), Some(1500.0));
        // No purchase price; $150 can't be the total for a $1,400 position, but works per share.
        assert_eq!(total_cost(10.0, Some(150.0), None, 1400.0), Some(1500.0));
        // A real total is left alone.
        assert_eq!(total_cost(10.0, Some(1500.0), None, 1400.0), Some(1500.0));
        assert_eq!(total_cost(10.0, Some(0.0), None, 1400.0), None);
    }

    #[test]
    fn ai_answers_only_fill_in_what_rules_could_not() {
        let dir = tempfile::tempdir().unwrap();
        let mut c = open(&dir.path().join("t.db")).unwrap();
        c.execute_batch(
            "INSERT INTO accounts (id, provider, institution, name, kind, balance, balance_date, updated_at) VALUES ('x','simplefin','Bank','Checking','checking',0,0,0);
             INSERT INTO transactions (id, account_id, date, merchant, description, amount, category, pending, reviewed, category_source)
             VALUES ('a','x','2026-12-01','Zeppelin Noodle Co','',-14.0,'other',0,1,'default'),
                    ('b','x','2026-12-02','Zeppelin Noodle Co','',-16.0,'other',0,1,'default'),
                    ('c','x','2026-12-02','Mystery Llc','',-9.0,'other',0,1,'default'),
                    ('d','x','2026-12-03','Netflix','',-15.0,'subscriptions',0,1,'keyword:netflix');",
        )
        .unwrap();
        let pending = ai_pending(&c).unwrap();
        assert_eq!(pending.iter().map(|m| m.key.as_str()).collect::<Vec<_>>(), vec!["zeppelin noodle", "mystery llc"]);
        assert_eq!(pending[0].amount, 16.0);
        let answers = HashMap::from([("zeppelin noodle".to_string(), "dining".to_string())]);
        save_ai(&mut c, &pending, &answers, 0).unwrap();
        recategorize_auto(&mut c).unwrap();
        let cat = |c: &Connection, id: &str| c.query_row("SELECT category, category_source FROM transactions WHERE id=?1", [id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).unwrap();
        assert_eq!(cat(&c, "a"), ("dining".into(), "ai".into()));
        assert_eq!(cat(&c, "c"), ("other".into(), "default".into()));
        assert_eq!(cat(&c, "d").1, "keyword:netflix");
        assert!(ai_pending(&c).unwrap().is_empty(), "asked merchants are never sent twice");
        clear_ai(&mut c).unwrap();
        assert_eq!(cat(&c, "a"), ("other".into(), "default".into()));
    }

    #[test]
    fn excluding_a_merchant_covers_past_and_future_transactions() {
        let dir = tempfile::tempdir().unwrap();
        let mut c = open(&dir.path().join("t.db")).unwrap();
        let txs = format!(r#"{{"id":"1","posted":{},"amount":"-50","description":"VENMO PAYMENT 1001"}},{{"id":"2","posted":{},"amount":"-9","description":"Chipotle"}}"#, day("2026-12-01"), day("2026-12-01"));
        apply_simplefin(&mut c, &sample("100", &txs), "2026-11-01", day("2026-12-02")).unwrap();
        set_excluded(&mut c, &["sf:chase:chk:1".into()], true, true).unwrap();
        let more = format!(r#"{txs},{{"id":"3","posted":{},"amount":"-20","description":"VENMO PAYMENT 2002"}}"#, day("2026-12-02"));
        apply_simplefin(&mut c, &sample("100", &more), "2026-11-01", day("2026-12-02")).unwrap();
        let ex: Vec<String> = c.prepare("SELECT id FROM transactions WHERE excluded=1 ORDER BY id").unwrap()
            .query_map([], |r| r.get(0)).unwrap().collect::<Result<_, _>>().unwrap();
        assert_eq!(ex, vec!["sf:chase:chk:1", "sf:chase:chk:3"]);
    }

    #[test]
    fn account_kinds() {
        assert_eq!(infer_kind("Sapphire Preferred", -400.0, false), "credit");
        assert_eq!(infer_kind("High-Yield Savings", 10.0, false), "savings");
        assert_eq!(infer_kind("Robinhood Individual", 10.0, false), "brokerage");
        assert_eq!(infer_kind("Total Checking", 10.0, false), "checking");
    }
}

/// Merchants still in Other that Claude hasn't been asked about, biggest spend first.
/// Only spending (money out) is sent; your own categories and rules are never overridden.
pub fn ai_pending(c: &Connection) -> rusqlite::Result<Vec<crate::ai::Merchant>> {
    let rows: Vec<(String, f64)> = c
        .prepare("SELECT merchant, amount FROM transactions WHERE category_source='default' AND category_locked=0 AND amount<0 ORDER BY date DESC")?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    let asked: std::collections::HashSet<String> =
        c.prepare("SELECT merchant_key FROM ai_categories")?.query_map([], |r| r.get(0))?.collect::<Result<_, _>>()?;
    let ruled: std::collections::HashSet<String> =
        c.prepare("SELECT merchant_key FROM category_rules")?.query_map([], |r| r.get(0))?.collect::<Result<_, _>>()?;
    let mut by: HashMap<String, (String, Vec<f64>)> = HashMap::new();
    let mut order: Vec<String> = vec![];
    for (m, amt) in rows {
        let k = merchant_key(&m);
        if k.is_empty() || asked.contains(&k) || ruled.contains(&k) {
            continue;
        }
        let e = by.entry(k.clone()).or_insert_with(|| {
            order.push(k.clone());
            (m.clone(), vec![])
        });
        e.1.push(-amt);
    }
    let mut out: Vec<crate::ai::Merchant> = order
        .into_iter()
        .map(|k| {
            let (name, mut amts) = by.remove(&k).unwrap();
            amts.sort_by(|a, b| a.total_cmp(b));
            crate::ai::Merchant { key: k, name, amount: amts[amts.len() / 2] }
        })
        .collect();
    out.sort_by(|a, b| b.amount.total_cmp(&a.amount));
    Ok(out)
}

/// Remember Claude's answers. Merchants it skipped are stored as "other" so they aren't sent again.
pub fn save_ai(c: &mut Connection, asked: &[crate::ai::Merchant], answers: &HashMap<String, String>, now: i64) -> rusqlite::Result<()> {
    let t = c.transaction()?;
    for m in asked {
        let cat = answers.get(&m.key).map(String::as_str).unwrap_or("other");
        t.execute(
            "INSERT OR REPLACE INTO ai_categories (merchant_key, category, asked_at) VALUES (?1, ?2, ?3)",
            params![m.key, cat, now],
        )?;
    }
    t.commit()
}

/// Forget every AI answer and put those transactions back through the built-in rules.
pub fn clear_ai(c: &mut Connection) -> rusqlite::Result<()> {
    c.execute("DELETE FROM ai_categories", [])?;
    c.execute("UPDATE transactions SET category='other', category_source='default' WHERE category_source='ai' AND category_locked=0", [])?;
    recategorize_auto(c).map(|_| ())
}

pub fn ai_counts(c: &Connection) -> rusqlite::Result<(usize, usize)> {
    let pending = ai_pending(c)?.len();
    let done: i64 = c.query_row("SELECT COUNT(*) FROM transactions WHERE category_source='ai'", [], |r| r.get(0))?;
    Ok((pending, done as usize))
}
