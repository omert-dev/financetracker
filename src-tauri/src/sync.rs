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
const FIRST_SYNC_DAYS: i64 = 90;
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
    let (last, earliest) = {
        let c = state.db.lock().unwrap();
        (db::last_sync(&c), db::earliest_transaction(&c))
    };
    if let Some(l) = last {
        if !force && now - l < EVERY.as_secs() as i64 - 60 {
            return SyncReport { ok: true, new_transactions: 0, messages: vec![], skipped: true };
        }
        if force && now - l < MIN_GAP_SECS {
            return SyncReport { ok: true, new_transactions: 0, messages: vec!["Synced a moment ago. SimpleFIN limits how often banks can be refreshed, so try again in a few minutes.".into()], skipped: true };
        }
    }
    let days = if earliest.is_some() { OVERLAP_DAYS } else { FIRST_SYNC_DAYS };
    let start = now - days * 86400;
    let _ = app.emit("sync-started", ());
    let report = match simplefin::fetch_accounts(&access, start).await {
        Ok(set) => {
            let mut c = state.db.lock().unwrap();
            match db::apply_simplefin(&mut c, &set, &db::local_date(start), now) {
                Ok(r) => SyncReport { ok: true, new_transactions: r.new_transactions, messages: r.warnings, skipped: false },
                Err(e) => SyncReport { ok: false, new_transactions: 0, messages: vec![format!("Couldn't save to the local database: {e}")], skipped: false },
            }
        }
        Err(e) => SyncReport { ok: false, new_transactions: 0, messages: vec![e.to_string()], skipped: false },
    };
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
