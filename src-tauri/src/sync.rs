//! Sync orchestration: keychain → SimpleFIN → SQLite, on demand and every 6 hours.

use crate::{db, secrets, simplefin};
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
    if report.ok && !history_loaded {
        // Only now is the full first-sync history in place; until then, retry it every time.
        let _ = db::set_meta(&state.db.lock().unwrap(), "history_loaded", "1");
    }
    let _ = app.emit("sync-finished", report.clone());
    report
}

/// Sync at launch if stale, then every 6 hours while the app is open.
pub fn start_background(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        loop {
            run(&app, false).await;
            tokio::time::sleep(Duration::from_secs(15 * 60)).await;
        }
    });
}
