mod categorize;
mod db;
mod secrets;
mod simplefin;
mod sync;

use sync::{AppState, SyncReport, SIMPLEFIN_KEY};
use tauri::{AppHandle, Manager, State};

const CATEGORIES: &[&str] = &[
    "groceries", "dining", "transport", "shopping", "subscriptions", "rent", "utilities",
    "entertainment", "health", "travel", "income", "transfer", "other",
];
const KINDS: &[&str] = &["checking", "savings", "credit", "brokerage", "crypto"];

type CmdResult<T> = Result<T, String>;

#[tauri::command]
fn get_snapshot(state: State<AppState>) -> CmdResult<db::Snapshot> {
    let c = state.db.lock().unwrap();
    db::snapshot(&c, chrono::Local::now().date_naive()).map_err(|e| e.to_string())
}

#[tauri::command]
fn connection_status() -> serde_json::Value {
    serde_json::json!({ "simplefin": secrets::get(SIMPLEFIN_KEY).is_some() })
}

/// Paste a setup token (or access URL); we claim it, store the access URL, and sync.
#[tauri::command]
async fn connect_simplefin(app: AppHandle, token: String) -> CmdResult<SyncReport> {
    let access = simplefin::claim(&token).await.map_err(|e| e.to_string())?;
    // Check it works before saving, so a bad URL never lands in the keychain.
    simplefin::fetch_accounts(&access, chrono::Utc::now().timestamp() - 86400, None).await.map_err(|e| e.to_string())?;
    secrets::store(SIMPLEFIN_KEY, &access)?;
    Ok(sync::run(&app, true).await)
}

#[tauri::command]
fn disconnect_simplefin(state: State<AppState>, delete_data: bool) -> CmdResult<()> {
    secrets::delete_secret(SIMPLEFIN_KEY.into())?;
    if delete_data {
        db::delete_provider_data(&state.db.lock().unwrap(), "simplefin").map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
async fn sync_now(app: AppHandle) -> SyncReport {
    sync::run(&app, true).await
}

#[tauri::command]
fn set_category(state: State<AppState>, id: String, category: String, remember: bool) -> CmdResult<usize> {
    if !CATEGORIES.contains(&category.as_str()) {
        return Err("unknown category".into());
    }
    db::set_category(&mut state.db.lock().unwrap(), &id, &category, remember).map_err(|e| e.to_string())
}

#[tauri::command]
fn mark_reviewed(state: State<AppState>, ids: Vec<String>) -> CmdResult<()> {
    db::mark_reviewed(&state.db.lock().unwrap(), &ids).map_err(|e| e.to_string())
}

#[tauri::command]
fn set_account_kind(state: State<AppState>, id: String, kind: String) -> CmdResult<()> {
    if !KINDS.contains(&kind.as_str()) {
        return Err("unknown account type".into());
    }
    db::set_account_kind(&state.db.lock().unwrap(), &id, &kind).map_err(|e| e.to_string())
}

#[tauri::command]
fn set_account_flags(state: State<AppState>, id: String, excluded: bool, inverted: bool) -> CmdResult<()> {
    db::set_account_flags(&state.db.lock().unwrap(), &id, excluded, inverted).map_err(|e| e.to_string())
}

pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let conn = db::open(&dir.join("ledger.db"))?;
            app.manage(AppState { db: std::sync::Mutex::new(conn), syncing: tokio::sync::Mutex::new(()) });
            sync::start_background(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            secrets::set_secret,
            secrets::has_secret,
            secrets::delete_secret,
            get_snapshot,
            connection_status,
            connect_simplefin,
            disconnect_simplefin,
            sync_now,
            set_category,
            mark_reviewed,
            set_account_kind,
            set_account_flags
        ])
        .run(tauri::generate_context!())
        .expect("error while running Ledger");
}

#[cfg(test)]
mod live_tests {
    use super::*;

    /// Hits SimpleFIN's public demo account. Run with:
    /// `cargo test -- --ignored live_simplefin_demo`
    /// Set LEDGER_SNAPSHOT_OUT=path.json to save the resulting UI snapshot.
    #[tokio::test]
    #[ignore]
    async fn live_simplefin_demo() {
        let access = simplefin::claim("https://demo:demo@beta-bridge.simplefin.org/simplefin").await.unwrap();
        let now = chrono::Utc::now().timestamp();
        let mid = now - 44 * 86400;
        let start = now - 88 * 86400;
        let older = simplefin::fetch_accounts(&access, start, Some(mid)).await.unwrap();
        let newer = simplefin::fetch_accounts(&access, mid, None).await.unwrap();
        assert!(older.errors.is_empty() && newer.errors.is_empty(), "SimpleFIN warned: {:?} {:?}", older.errors, newer.errors);
        assert!(!newer.accounts.is_empty());

        let dir = tempfile::tempdir().unwrap();
        let mut c = db::open(&dir.path().join("live.db")).unwrap();
        let r1 = db::apply_simplefin(&mut c, &older, &db::local_date(start), now).unwrap();
        let r2 = db::apply_simplefin(&mut c, &newer, &db::local_date(mid), now).unwrap();
        assert!(r1.new_transactions > 0 && r2.new_transactions > 0);
        let again = db::apply_simplefin(&mut c, &newer, &db::local_date(mid), now).unwrap();
        assert_eq!(again.new_transactions, 0, "second sync must not duplicate");
        let r = db::SyncResult { new_transactions: r1.new_transactions + r2.new_transactions, warnings: vec![] };
        let set = newer;

        let snap = db::snapshot(&c, chrono::Local::now().date_naive()).unwrap();
        let json = serde_json::to_string_pretty(&snap).unwrap();
        if let Ok(out) = std::env::var("LEDGER_SNAPSHOT_OUT") {
            std::fs::write(out, &json).unwrap();
        }
        println!("accounts={} new_tx={}", set.accounts.len(), r.new_transactions);
    }
}
