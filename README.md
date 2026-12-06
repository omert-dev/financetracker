# Ledger

A personal finance tracker for one person: banks, credit cards, budgets and live Robinhood holdings.
Desktop app for Windows (Tauri 2 + React + TypeScript), with an iPhone build planned later.

## Run it on Windows

One-time setup:

1. Install [Node.js LTS](https://nodejs.org).
2. Install Rust from [rustup.rs](https://rustup.rs). When asked, let it install the "Desktop development with C++" build tools from Visual Studio.
3. WebView2 is already part of Windows 10 and 11.

Then, in this folder:

```bash
npm install
```

```bash
npm run tauri dev
```

To build an installer (`.msi` / `.exe` in `src-tauri/target/release/bundle`):

```bash
npm run tauri build
```

To work on the UI in a browser instead (no Rust needed; the Connect buttons are disabled there):

```bash
npm run dev
```

Shortcuts: `Ctrl+1` … `Ctrl+6` switch pages.

## Status

- ✅ Six screens: Dashboard, Transactions (review + recategorize), Budgets, Recurring, Investments, Accounts
- ✅ Dark and light mode follow Windows settings
- ✅ **SimpleFIN sync** for banks and cards: paste a setup token on the Accounts page (or try SimpleFIN's demo bank)
  - Syncs at launch and every 6 hours while open, plus a Sync button (rate-limited to protect SimpleFIN's ~24 requests/day)
  - First sync imports ~88 days as two 44-day requests (SimpleFIN caps a request at 90 days and recommends 45); later syncs re-check the last 14 days so late-posting and pending items settle
  - Auto-categorization: your rules → merchant category code (MCC) → keywords. Recategorizing a transaction remembers it for that merchant
  - Net-worth history is rebuilt backwards from transactions, so the chart has 90 days of history after the first sync
  - Recurring charges are detected from your transactions
- ✅ Local SQLite database in the app data folder (`%APPDATA%\com.ledger.app\ledger.db`)
- ✅ Market prices from Yahoo Finance (free, no key; unofficial API): a year of daily closes once a day, current price every 5 minutes while markets are open
  - Investments shows gain/loss today, past week, month and year per account (e.g. Individual vs Roth IRA), and balances move with live prices
- ✅ Editable budgets; click a budget to see what you spent
- ✅ Each transaction shows why it got its category (your choice, your rule, card category code, or keyword); your rules are listed and deletable
- ✅ Recurring detection by merchant + amount + ~monthly spacing, with "mark as recurring" / "not recurring" overrides
- ⏳ SnapTrade sync (Robinhood holdings, if SimpleFIN doesn't cover them)
- ✅ Exclude transactions (or a whole merchant) from spending and budgets; searchable category picker; bulk-sort Other by merchant
- ✅ Optional AI categorization: with your Anthropic API key saved (Accounts → AI categorization), merchants the rules can't identify are sent to Claude, as the cleaned merchant name and a typical amount only. Each merchant is asked once; your own choices always win

## Tests

```bash
cd src-tauri && cargo test
```

The live test against SimpleFIN's public demo server is opt-in:

```bash
cd src-tauri && cargo test -- --ignored live_simplefin_demo
```

## Architecture

```
React UI (src/)  ──invoke──▶  Rust core (src-tauri/)
  pages, charts                 secrets: Windows Credential Manager
  store: demo data until a      sync:    SimpleFIN ✅, SnapTrade (next)
  provider is connected,         quotes:  Finnhub / Coinbase WS  (next)
  then real data only            storage: SQLite ✅
```

Rules the code follows:

- All network calls to financial APIs happen in Rust. The web layer has no HTTP, shell or file access (see `src-tauri/capabilities/default.json` and the CSP in `tauri.conf.json`).
- Secrets are only ever written to the OS keychain, and the UI can only ask whether one exists, never read it back.
- Every connection is read-only. Nothing can move money or place trades.
