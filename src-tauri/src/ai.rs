//! Optional AI categorization for merchants nothing else could identify.
//!
//! Only the cleaned-up merchant name and a typical amount are sent to Claude — never
//! account names or numbers, balances, dates or raw bank descriptions. The API key lives in
//! the OS keychain and is read here, on the Rust side; the UI can save it but never read it.

use serde::Deserialize;
use serde_json::json;
use std::collections::HashMap;
use std::time::Duration;

const URL: &str = "https://api.anthropic.com/v1/messages";
const MODEL: &str = "claude-opus-5-5";
/// Merchants per request: one call usually covers a whole first run.
pub const BATCH: usize = 80;

/// Categories Claude may choose from (the app's own list).
const CHOICES: &[(&str, &str)] = &[
    ("groceries", "supermarkets, grocery delivery, warehouse clubs"),
    ("dining", "restaurants, cafes, bars, fast food, food delivery"),
    ("transport", "gas, rideshare, transit, tolls, parking, car service"),
    ("shopping", "retail, online stores, clothing, electronics, home goods"),
    ("subscriptions", "streaming, software, memberships billed regularly"),
    ("rent", "rent or mortgage payments"),
    ("utilities", "electricity, gas, water, internet, phone"),
    ("entertainment", "movies, events, games, hobbies"),
    ("health", "pharmacy, doctors, dental, gym, fitness"),
    ("travel", "airlines, hotels, rental cars, travel booking"),
    ("transfer", "moving money between own accounts, card payments, P2P transfers, ATM"),
    ("other", "use when genuinely unsure"),
];

#[derive(Debug, thiserror::Error)]
pub enum AiError {
    #[error("Add your Anthropic API key first (Accounts → AI categorization).")]
    NoKey,
    #[error("Your Anthropic API key was rejected. Check it in the Anthropic Console and save it again.")]
    BadKey,
    #[error("Anthropic is rate limiting requests right now. Try again in a minute.")]
    RateLimited,
    #[error("Couldn't reach Anthropic: {0}")]
    Network(String),
    #[error("Anthropic returned an error ({0}): {1}")]
    Api(u16, String),
    #[error("Claude declined to categorize these merchants.")]
    Refused,
    #[error("Couldn't read Claude's answer: {0}")]
    Parse(String),
}

pub struct Merchant {
    pub key: String,
    pub name: String,
    /// Typical amount, positive dollars.
    pub amount: f64,
}

/// One request: returns merchant_key → category for every merchant Claude answered.
pub async fn categorize(api_key: &str, merchants: &[Merchant]) -> Result<HashMap<String, String>, AiError> {
    if merchants.is_empty() {
        return Ok(HashMap::new());
    }
    let list: String = merchants
        .iter()
        .enumerate()
        .map(|(i, m)| format!("{i}\t{}\t${:.2}\n", m.name.replace(['\t', '\n'], " "), m.amount))
        .collect();
    let cats: String = CHOICES.iter().map(|(c, d)| format!("- {c}: {d}\n")).collect();
    let body = json!({
        "model": MODEL,
        "max_tokens": 16000,
        "fallbacks": "default",
        "output_config": {
            "effort": "low",
            "format": { "type": "json_schema", "schema": schema() }
        },
        "system": format!(
            "You categorize card and bank transactions for a personal budgeting app. Each line is: index, \
             merchant name as it appears on a US bank statement, typical charge. Pick the single best \
             category for each merchant from this list:\n{cats}\nUse what you know about the business. \
             Names may be truncated or contain a city or state. If you can't tell what kind of business \
             it is, answer other rather than guessing. Return one result per index."
        ),
        "messages": [{ "role": "user", "content": list }],
    });
    let resp = reqwest::Client::builder()
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|e| AiError::Network(e.to_string()))?
        .post(URL)
        .header("x-api-key", api_key)
        .header("anthropic-version", "2026-10-21")
        .header("anthropic-beta", "server-side-fallback-2026-07-01")
        .json(&body)
        .send()
        .await
        .map_err(|e| AiError::Network(e.to_string()))?;
    let status = resp.status().as_u16();
    let text = resp.text().await.map_err(|e| AiError::Network(e.to_string()))?;
    match status {
        200 => parse(&text, merchants),
        401 | 403 => Err(AiError::BadKey),
        429 | 529 => Err(AiError::RateLimited),
        _ => {
            let msg = serde_json::from_str::<serde_json::Value>(&text)
                .ok()
                .and_then(|v| v["error"]["message"].as_str().map(str::to_string))
                .unwrap_or_else(|| text.chars().take(200).collect());
            Err(AiError::Api(status, msg))
        }
    }
}

fn schema() -> serde_json::Value {
    let ids: Vec<&str> = CHOICES.iter().map(|(c, _)| *c).collect();
    json!({
        "type": "object",
        "properties": {
            "results": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "index": { "type": "integer" },
                        "category": { "type": "string", "enum": ids }
                    },
                    "required": ["index", "category"],
                    "additionalProperties": false
                }
            }
        },
        "required": ["results"],
        "additionalProperties": false
    })
}

#[derive(Deserialize)]
struct Response {
    stop_reason: Option<String>,
    content: Vec<Block>,
}
#[derive(Deserialize)]
struct Block {
    #[serde(rename = "type")]
    kind: String,
    text: Option<String>,
}
#[derive(Deserialize)]
struct Answer {
    results: Vec<Item>,
}
#[derive(Deserialize)]
struct Item {
    index: usize,
    category: String,
}

fn parse(body: &str, merchants: &[Merchant]) -> Result<HashMap<String, String>, AiError> {
    let r: Response = serde_json::from_str(body).map_err(|e| AiError::Parse(e.to_string()))?;
    match r.stop_reason.as_deref() {
        Some("refusal") => return Err(AiError::Refused),
        Some("max_tokens") => return Err(AiError::Parse("the answer was cut off".into())),
        _ => {}
    }
    let text = r.content.iter().filter(|b| b.kind == "text").filter_map(|b| b.text.as_deref()).collect::<String>();
    let a: Answer = serde_json::from_str(&text).map_err(|e| AiError::Parse(e.to_string()))?;
    Ok(a
        .results
        .into_iter()
        .filter(|i| CHOICES.iter().any(|(c, _)| *c == i.category))
        .filter_map(|i| merchants.get(i.index).map(|m| (m.key.clone(), i.category)))
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_structured_answer_and_ignores_bad_rows() {
        let ms = vec![
            Merchant { key: "joe's crab".into(), name: "Joe's Crab Shack".into(), amount: 42.0 },
            Merchant { key: "kroger".into(), name: "Kroger".into(), amount: 80.0 },
        ];
        let inner = r#"{"results":[{"index":0,"category":"dining"},{"index":1,"category":"groceries"},{"index":7,"category":"dining"},{"index":1,"category":"bogus"}]}"#;
        let body = json!({
            "stop_reason": "end_turn",
            "content": [{ "type": "thinking", "thinking": "" }, { "type": "text", "text": inner }]
        })
        .to_string();
        let out = parse(&body, &ms).unwrap();
        assert_eq!(out.len(), 2);
        assert_eq!(out["joe's crab"], "dining");
        assert_eq!(out["kroger"], "groceries");
    }

    #[test]
    fn refusal_is_an_error_not_an_empty_answer() {
        let body = json!({ "stop_reason": "refusal", "content": [] }).to_string();
        assert!(matches!(parse(&body, &[]), Err(AiError::Refused)));
    }

    #[test]
    fn schema_lists_every_category() {
        let s = schema().to_string();
        assert!(s.contains("\"additionalProperties\":false"));
        assert!(CHOICES.iter().all(|(c, _)| s.contains(c)));
    }
}
