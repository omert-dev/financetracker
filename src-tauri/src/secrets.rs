//! OS keychain access. Values can be written and checked from the UI but are
//! never sent back to it: the Rust side will read them when it calls the APIs.

use keyring::Entry;

const SERVICE: &str = "com.ledger.app";
/// Keys the UI may write directly. The SimpleFIN access URL is not here: it is only
/// written by `connect_simplefin`, after the token has been claimed and verified.
const UI_WRITABLE: &[&str] = &["snaptrade_client_id", "snaptrade_consumer_key", "finnhub_token", "anthropic_api_key"];
const ALL: &[&str] = &["simplefin_access_url", "snaptrade_client_id", "snaptrade_consumer_key", "finnhub_token", "anthropic_api_key"];

fn entry(name: &str) -> Result<Entry, String> {
    if !ALL.contains(&name) {
        return Err(format!("unknown secret: {name}"));
    }
    Entry::new(SERVICE, name).map_err(|e| e.to_string())
}

/// Rust-side read. Never exposed as a command.
pub fn get(name: &str) -> Option<String> {
    entry(name).ok()?.get_password().ok()
}

pub fn store(name: &str, value: &str) -> Result<(), String> {
    entry(name)?.set_password(value).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn set_secret(name: String, value: String) -> Result<(), String> {
    if !UI_WRITABLE.contains(&name.as_str()) {
        return Err(format!("{name} can't be set directly"));
    }
    store(&name, &value)
}

#[tauri::command]
pub fn has_secret(name: String) -> Result<bool, String> {
    match entry(&name)?.get_password() {
        Ok(_) => Ok(true),
        Err(keyring::Error::NoEntry) => Ok(false),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub fn delete_secret(name: String) -> Result<(), String> {
    match entry(&name)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}
