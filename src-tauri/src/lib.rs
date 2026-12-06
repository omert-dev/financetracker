mod ai;
mod categorize;
mod db;
mod prices;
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
    let r = sync::run(&app, true).await;
    sync::refresh_prices(&app).await;
    Ok(r)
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
    let r = sync::run(&app, true).await;
    sync::refresh_prices(&app).await;
    r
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

/// `budget:<category>` (a dollar amount; "none" = no budget) or `recurring:<merchant>` ("yes"/"no").
/// `value: null` restores the default.
#[tauri::command]
fn set_setting(state: State<AppState>, key: String, value: Option<String>) -> CmdResult<()> {
    let ok = if let Some(cat) = key.strip_prefix("budget:") {
        CATEGORIES.contains(&cat) && value.as_deref().is_none_or(|v| v == "none" || v.parse::<f64>().is_ok_and(|n| n >= 0.0 && n < 1e9))
    } else if let Some(rest) = key.strip_prefix("avgcost:") {
        rest.contains('|') && rest.len() < 300 && value.as_deref().is_none_or(|v| v.parse::<f64>().is_ok_and(|n| n > 0.0 && n < 1e9))
    } else if let Some(m) = key.strip_prefix("recurring:") {
        !m.is_empty() && m.len() < 200 && value.as_deref().is_none_or(|v| v == "yes" || v == "no")
    } else {
        false
    };
    if !ok {
        return Err("invalid setting".into());
    }
    db::set_setting(&state.db.lock().unwrap(), &key, value.as_deref()).map_err(|e| e.to_string())
}

#[tauri::command]
fn set_excluded(state: State<AppState>, ids: Vec<String>, excluded: bool, whole_merchant: bool) -> CmdResult<usize> {
    db::set_excluded(&mut state.db.lock().unwrap(), &ids, excluded, whole_merchant).map_err(|e| e.to_string())
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct AiStatus {
    has_key: bool,
    /// Merchants still in Other that Claude hasn't seen.
    pending: usize,
    /// Transactions currently categorized by Claude.
    categorized: usize,
}

#[tauri::command]
fn ai_status(state: State<AppState>) -> CmdResult<AiStatus> {
    let (pending, categorized) = db::ai_counts(&state.db.lock().unwrap()).map_err(|e| e.to_string())?;
    Ok(AiStatus { has_key: secrets::get("anthropic_api_key").is_some(), pending, categorized })
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiRun {
    pub merchants: usize,
    pub changed: usize,
}

/// Ask Claude about every merchant still in Other (names and amounts only).
#[tauri::command]
async fn ai_categorize(app: tauri::AppHandle) -> CmdResult<AiRun> {
    sync::run_ai(&app).await.map_err(|e| e.to_string())
}

#[tauri::command]
fn ai_clear(state: State<AppState>) -> CmdResult<()> {
    db::clear_ai(&mut state.db.lock().unwrap()).map_err(|e| e.to_string())
}

#[tauri::command]
fn delete_rule(state: State<AppState>, merchant_key: String) -> CmdResult<()> {
    db::delete_rule(&state.db.lock().unwrap(), &merchant_key).map_err(|e| e.to_string())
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
            let mut conn = db::open(&dir.join("ledger.db"))?;
            // Apply any improvements to automatic categorization to existing transactions.
            let _ = db::recategorize_auto(&mut conn);
            app.manage(AppState { db: std::sync::Mutex::new(conn), syncing: tokio::sync::Mutex::new(()), pricing: tokio::sync::Mutex::new(()) });
            sync::start_background(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            secrets::set_secret,
            secrets::has_secret,
            secrets::delete_secret,
            ai_status,
            ai_categorize,
            ai_clear,
            get_snapshot,
            connection_status,
            connect_simplefin,
            disconnect_simplefin,
            sync_now,
            set_category,
            mark_reviewed,
            set_account_kind,
            set_account_flags,
            set_setting,
            set_excluded,
            delete_rule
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

        // Prices for every holding, the same way the background loop does it.
        let today = chrono::Local::now().date_naive().format("%Y-%m-%d").to_string();
        for t in db::price_targets(&c).unwrap() {
            let y = prices::candidates(&t.symbol, t.is_crypto).remove(0);
            let chart = prices::fetch(&y, "1y").await.unwrap().expect("Yahoo knows the demo holding");
            assert!(chart.closes.len() > 200 && chart.prev_close.is_some());
            db::save_chart(&mut c, &t.symbol, &y, &chart, Some(&today)).unwrap();
        }

        let snap = db::snapshot(&c, chrono::Local::now().date_naive()).unwrap();
        let json = serde_json::to_string_pretty(&snap).unwrap();
        if let Ok(out) = std::env::var("LEDGER_SNAPSHOT_OUT") {
            std::fs::write(out, &json).unwrap();
        }
        println!("accounts={} new_tx={}", set.accounts.len(), r.new_transactions);
    }
}
