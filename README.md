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

- ✅ Six screens on demo data: Dashboard, Transactions (with review + recategorize), Budgets, Recurring, Investments, Accounts
- ✅ Dark and light mode follow Windows settings
- ✅ API keys saved to Windows Credential Manager from the Accounts page
- ⏳ SimpleFIN sync (banks and cards)
- ⏳ SnapTrade sync (Robinhood holdings)
- ⏳ Live quotes (Finnhub WebSocket for stocks, Coinbase for crypto); demo prices tick randomly for now
- ⏳ Local encrypted SQLite storage and net-worth history snapshots

## Architecture

```
React UI (src/)  ──invoke──▶  Rust core (src-tauri/)
  pages, charts                 secrets: Windows Credential Manager
  store (one provider            sync:    SimpleFIN, SnapTrade  (next)
  interface: demo now,           quotes:  Finnhub / Coinbase WS  (next)
  real data next)                storage: SQLite                 (next)
```

Rules the code follows:

- All network calls to financial APIs happen in Rust. The web layer has no HTTP, shell or file access (see `src-tauri/capabilities/default.json` and the CSP in `tauri.conf.json`).
- Secrets are only ever written to the OS keychain, and the UI can only ask whether one exists, never read it back.
- Every connection is read-only. Nothing can move money or place trades.
