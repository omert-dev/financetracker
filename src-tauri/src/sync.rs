//! Sync orchestration: keychain → SimpleFIN → SQLite, on demand and every 6 hours.

use crate::{db, prices, secrets, simplefin};
use serde::Serialize;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

pub const SIMPLEFIN_KEY: &str = "simplefin_access_url";
const EVERY: Duration = Duration::from_secs(6 * 3600);
/// The Bridge allows roughly 24 requests a day; don't let button-mashing burn them.
const MIN_GAP_SECS: i64 = 10 * 60;
/// SimpleFIN caps a request at 90 days and recommends at most 45, so the first sync
/// fetches ~88 days as two 44-day windows. Later syncs re-check the last 14 days.
const WINDOW_DAYS: i64 = 44;
const FIRST_SYNC_WINDOWS: i64 = 2;
const OVERLAP_DAYS: i64 = 14;

pub struct AppState {
    pub db: Mutex<rusqlite::Connection>,
    pub syncing: tokio::sync::Mutex<()>,
    pub pricing: tokio::sync::Mutex<()>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SyncReport {
    pub ok: bool,
    pub new_transactions: usize,
    /// Per-institution problems SimpleFIN reported (e.g. "re-authenticate Chase"), or our own error.
    pub messages: Vec<String>,
    pub skipped: bool,
}

pub async fn run(app: &AppHandle, force: bool) -> SyncReport {
    let state = app.state::<AppState>();
    let Ok(_guard) = state.syncing.try_lock() else {
        return SyncReport { ok: true, new_transactions: 0, messages: vec![], skipped: true };
    };
    let Some(access) = secrets::get(SIMPLEFIN_KEY) else {
        return SyncReport { ok: true, new_transactions: 0, messages: vec![], skipped: true };
    };
    let now = chrono::Utc::now().timestamp();
    let (last, history_loaded) = {
        let c = state.db.lock().unwrap();
        (db::last_sync(&c), db::get_meta(&c, "history_loaded").is_some())
    };
    if let Some(l) = last {
        if !force && now - l < EVERY.as_secs() as i64 - 60 {
            return SyncReport { ok: true, new_transactions: 0, messages: vec![], skipped: true };
        }
        if force && now - l < MIN_GAP_SECS {
            return SyncReport { ok: true, new_transactions: 0, messages: vec!["Synced a moment ago. SimpleFIN limits how often banks can be refreshed, so try again in a few minutes.".into()], skipped: true };
        }
    }
    // Oldest window first, so the newest response is applied last.
    let windows: Vec<(i64, Option<i64>)> = if history_loaded {
        vec![(now - OVERLAP_DAYS * 86400, None)]
    } else {
        (0..FIRST_SYNC_WINDOWS)
            .rev()
            .map(|i| {
                let start = now - (i + 1) * WINDOW_DAYS * 86400;
                (start, if i == 0 { None } else { Some(now - i * WINDOW_DAYS * 86400) })
            })
            .collect()
    };
    let _ = app.emit("sync-started", ());
    let mut report = SyncReport { ok: true, new_transactions: 0, messages: vec![], skipped: false };
    for (start, end) in windows {
        match simplefin::fetch_accounts(&access, start, end).await {
            Ok(set) => {
                let mut c = state.db.lock().unwrap();
                match db::apply_simplefin(&mut c, &set, &db::local_date(start), now) {
                    Ok(r) => {
                        report.new_transactions += r.new_transactions;
                        for m in r.warnings {
                            if !report.messages.contains(&m) {
                                report.messages.push(m);
                            }
                        }
                    }
                    Err(e) => {
                        report.ok = false;
                        report.messages.push(format!("Couldn't save to the local database: {e}"));
                        break;
                    }
                }
            }
            Err(e) => {
                report.ok = false;
                report.messages.push(e.to_string());
                break;
            }
        }
    }
    let _ = db::recategorize_auto(&mut state.db.lock().unwrap());
    // With an Anthropic key saved, new merchants nothing else recognized go to Claude (names and amounts only).
    if report.ok && crate::secrets::get("anthropic_api_key").is_some() {
        if let Err(e) = run_ai(app).await {
            report.messages.push(format!("AI categorization skipped: {e}"));
        }
    }
    if report.ok && !history_loaded {
        // Only now is the full first-sync history in place; until then, retry it every time.
        let _ = db::set_meta(&state.db.lock().unwrap(), "history_loaded", "1");
    }
    let _ = app.emit("sync-finished", report.clone());
    report
}

/// Refresh market prices for everything you hold. A full year of daily closes is fetched
/// once a day per symbol; otherwise a light 5-day request updates the price and previous close.
pub async fn refresh_prices(app: &AppHandle) -> usize {
    let state = app.state::<AppState>();
    let Ok(_guard) = state.pricing.try_lock() else { return 0 };
    let targets = match db::price_targets(&state.db.lock().unwrap()) {
        Ok(t) => t,
        Err(_) => return 0,
    };
    let today = chrono::Local::now().date_naive().format("%Y-%m-%d").to_string();
    let mut updated = 0;
    for t in targets {
        let fresh_history = t.history_date.as_deref() == Some(today.as_str());
        if t.missing && fresh_history {
            continue; // checked today already; no source has it
        }
        let range = if fresh_history { "5d" } else { "1y" };
        let tries = match &t.yahoo {
            Some(y) if !t.missing => vec![y.clone()],
            _ => prices::candidates(&t.symbol, t.is_crypto),
        };
        let mut found = false;
        for y in tries {
            match prices::fetch(&y, range).await {
                Ok(Some(chart)) => {
                    let full = if range == "1y" { Some(today.as_str()) } else { None };
                    if db::save_chart(&mut state.db.lock().unwrap(), &t.symbol, &y, &chart, full).is_ok() {
                        updated += 1;
                    }
                    found = true;
                    break;
                }
                Ok(None) => continue,
                Err(_) => {
                    found = true; // network trouble: don't mark as missing, try again later
                    break;
                }
            }
        }
        if !found {
            let _ = db::mark_missing(&state.db.lock().unwrap(), &t.symbol, &today);
        }
    }
    if updated > 0 {
        let _ = app.emit("prices-updated", updated);
    }
    updated
}

/// Sync at launch if stale, then every 6 hours while the app is open. Prices refresh every
/// 5 minutes while markets are open (crypto never closes) and hourly otherwise.
pub fn start_background(app: AppHandle) {
    let a = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            let r = run(&a, false).await;
            if !r.skipped && r.ok {
                refresh_prices(&a).await;
            }
            tokio::time::sleep(Duration::from_secs(15 * 60)).await;
        }
    });
    tauri::async_runtime::spawn(async move {
        loop {
            refresh_prices(&app).await;
            let any_crypto = db::price_targets(&app.state::<AppState>().db.lock().unwrap())
                .map(|t| t.iter().any(|x| x.is_crypto || x.yahoo.as_deref().is_some_and(|y| y.ends_with("-USD"))))
                .unwrap_or(false);
            let wait = if prices::market_open_now(any_crypto) { 5 * 60 } else { 60 * 60 };
            tokio::time::sleep(Duration::from_secs(wait)).await;
        }
    });
}

static AI_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// Send merchants still in Other to Claude, remember the answers, and re-sort transactions.
pub async fn run_ai(app: &AppHandle) -> Result<crate::AiRun, crate::ai::AiError> {
    let _guard = AI_LOCK.lock().await;
    let key = crate::secrets::get("anthropic_api_key").ok_or(crate::ai::AiError::NoKey)?;
    let state = app.state::<AppState>();
    let pending = db::ai_pending(&state.db.lock().unwrap()).map_err(|e| crate::ai::AiError::Parse(e.to_string()))?;
    let mut changed = 0;
    for chunk in pending.chunks(crate::ai::BATCH) {
        let answers = crate::ai::categorize(&key, chunk).await?;
        let mut c = state.db.lock().unwrap();
        db::save_ai(&mut c, chunk, &answers, chrono::Utc::now().timestamp()).map_err(|e| crate::ai::AiError::Parse(e.to_string()))?;
        changed += db::recategorize_auto(&mut c).unwrap_or(0);
    }
    Ok(crate::AiRun { merchants: pending.len(), changed })
}
