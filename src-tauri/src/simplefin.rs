//! SimpleFIN Bridge client (https://www.simplefin.org/protocol.html).
//!
//! Flow: the user pastes a one-time *setup token* (base64 of a claim URL). We POST to the
//! claim URL once and get back a long-lived *access URL* with credentials in its userinfo.
//! That access URL is the only secret; it lives in the OS keychain and is never logged.

use base64::Engine;
use serde::Deserialize;
use std::time::Duration;
use url::Url;

#[derive(Debug, thiserror::Error)]
pub enum SfError {
    #[error("That doesn't look like a SimpleFIN setup token. Copy it again from bridge.simplefin.org.")]
    BadToken,
    #[error("This setup token was already used. Create a new one on bridge.simplefin.org and paste it here.")]
    AlreadyClaimed,
    #[error("SimpleFIN rejected the saved credentials. Reconnect SimpleFIN on the Accounts page.")]
    Unauthorized,
    #[error("SimpleFIN returned an error ({0}). Try again in a few minutes.")]
    Http(u16),
    #[error("Couldn't reach SimpleFIN. Check your internet connection.")]
    Network(#[source] reqwest::Error),
    #[error("SimpleFIN sent data we couldn't read: {0}")]
    Parse(String),
}

fn client() -> reqwest::Client {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(60))
        .user_agent("Ledger personal finance (desktop)")
        .https_only(true)
        .build()
        .expect("http client")
}

/// Accepts either a setup token or an already-claimed access URL. Returns the access URL.
pub async fn claim(input: &str) -> Result<String, SfError> {
    let input = input.trim();
    if input.starts_with("https://") {
        let u = Url::parse(input).map_err(|_| SfError::BadToken)?;
        if u.username().is_empty() {
            return Err(SfError::BadToken);
        }
        return Ok(input.to_string());
    }
    let decoded = base64::engine::general_purpose::STANDARD
        .decode(input.as_bytes())
        .ok()
        .and_then(|b| String::from_utf8(b).ok())
        .ok_or(SfError::BadToken)?;
    let claim_url = Url::parse(decoded.trim()).map_err(|_| SfError::BadToken)?;
    if claim_url.scheme() != "https" {
        return Err(SfError::BadToken);
    }
    let res = client()
        .post(claim_url)
        .header("Content-Length", "0")
        .send()
        .await
        .map_err(SfError::Network)?;
    match res.status().as_u16() {
        200 => {}
        403 => return Err(SfError::AlreadyClaimed),
        s => return Err(SfError::Http(s)),
    }
    let access = res.text().await.map_err(SfError::Network)?.trim().to_string();
    let u = Url::parse(&access).map_err(|_| SfError::Parse("access URL".into()))?;
    if u.scheme() != "https" || u.username().is_empty() {
        return Err(SfError::Parse("access URL".into()));
    }
    Ok(access)
}

#[derive(Debug, Deserialize)]
pub struct AccountSet {
    #[serde(default)]
    pub errors: Vec<String>,
    #[serde(default)]
    pub accounts: Vec<SfAccount>,
}

#[derive(Debug, Deserialize)]
pub struct SfOrg {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub domain: Option<String>,
    #[serde(default)]
    pub id: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct SfAccount {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub currency: String,
    pub balance: String,
    #[serde(rename = "available-balance", default)]
    pub available_balance: Option<String>,
    #[serde(rename = "balance-date")]
    pub balance_date: i64,
    pub org: SfOrg,
    #[serde(default)]
    pub transactions: Vec<SfTransaction>,
    #[serde(default)]
    pub holdings: Vec<SfHolding>,
}

#[derive(Debug, Deserialize)]
pub struct SfTransaction {
    pub id: String,
    pub posted: i64,
    pub amount: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub payee: Option<String>,
    #[serde(default)]
    pub memo: Option<String>,
    #[serde(default)]
    pub transacted_at: Option<i64>,
    #[serde(default)]
    pub pending: bool,
    #[serde(default)]
    pub mcc: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct SfHolding {
    pub id: String,
    #[serde(default)]
    pub symbol: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub shares: Option<String>,
    #[serde(default)]
    pub market_value: Option<String>,
    #[serde(default)]
    pub cost_basis: Option<String>,
    /// Per-share price paid, when the bank reports it.
    #[serde(default)]
    pub purchase_price: Option<String>,
}

pub fn num(s: &str) -> f64 {
    s.trim().replace(',', "").parse().unwrap_or(0.0)
}

/// GET /accounts for [start, end] (end defaults to now). The Bridge allows ~24 requests a day
/// and recommends windows of at most 45 days.
pub async fn fetch_accounts(access_url: &str, start_unix: i64, end_unix: Option<i64>) -> Result<AccountSet, SfError> {
    let mut u = Url::parse(access_url).map_err(|_| SfError::Unauthorized)?;
    let user = u.username().to_string();
    let pass = u.password().map(str::to_string);
    u.set_username("").ok();
    u.set_password(None).ok();
    let base = u.as_str().trim_end_matches('/').to_string();
    let mut query = vec![("start-date", start_unix.to_string()), ("pending", "1".into())];
    if let Some(end) = end_unix {
        query.push(("end-date", end.to_string()));
    }
    let res = client()
        .get(format!("{base}/accounts"))
        .query(&query)
        .basic_auth(user, pass)
        .send()
        .await
        .map_err(SfError::Network)?;
    match res.status().as_u16() {
        200 => {}
        401 | 403 => return Err(SfError::Unauthorized),
        s => return Err(SfError::Http(s)),
    }
    let text = res.text().await.map_err(SfError::Network)?;
    parse(&text)
}

pub fn parse(json: &str) -> Result<AccountSet, SfError> {
    serde_json::from_str(json).map_err(|e| SfError::Parse(e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = r#"{"errors":[],"accounts":[{"id":"Demo Checking","name":"SimpleFIN Checking","currency":"USD","balance":"25035.51","available-balance":"25035.51","balance-date":1796601600,"org":{"domain":"beta-bridge.simplefin.org","name":"SimpleFIN Demo","id":"simplefin.demoorg"},"transactions":[{"id":"1794091539","posted":1794091539,"amount":"-105.50","description":"Grocery store","payee":"Grocery store","memo":"LOCAL GROCER STORE #1133","transacted_at":1794091539,"mcc":"5411"}],"holdings":[{"id":"h1","symbol":"AAPL","shares":"550.0","market_value":"105884.8","cost_basis":"55.00","description":"Shares of Apple"}]}]}"#;

    #[test]
    fn parses_real_demo_shape() {
        let set = parse(SAMPLE).unwrap();
        let a = &set.accounts[0];
        assert_eq!(num(&a.balance), 25035.51);
        assert_eq!(a.transactions[0].mcc.as_deref(), Some("5411"));
        assert_eq!(a.holdings[0].symbol.as_deref(), Some("AAPL"));
    }

    #[test]
    fn tolerates_missing_optional_fields() {
        let set = parse(r#"{"accounts":[{"id":"x","name":"X","balance":"1","balance-date":0,"org":{}}]}"#).unwrap();
        assert!(set.errors.is_empty());
        assert!(set.accounts[0].transactions.is_empty());
    }

    #[tokio::test]
    async fn rejects_garbage_token() {
        assert!(matches!(claim("not a token").await, Err(SfError::BadToken)));
        assert!(matches!(claim("https://no-credentials.example").await, Err(SfError::BadToken)));
    }
}
