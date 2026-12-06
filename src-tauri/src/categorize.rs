//! First-pass categorization: user rules → merchant category code (MCC) → keywords → "other".
//! User rules always win; they're created when you recategorize a transaction in the app.

pub fn merchant_key(merchant: &str) -> String {
    // "STARBUCKS #1234 SEATTLE" and "Starbucks 5678" should share one rule.
    merchant
        .to_lowercase()
        .split(|c: char| !c.is_alphanumeric() && c != '\'' && c != '&')
        .filter(|w| !w.is_empty() && !w.chars().any(|c| c.is_ascii_digit()))
        .take(2)
        .collect::<Vec<_>>()
        .join(" ")
}

/// Payee if present, otherwise a tidied description.
pub fn clean_merchant(payee: Option<&str>, description: &str) -> String {
    let raw = payee.filter(|p| !p.trim().is_empty()).unwrap_or(description).trim();
    let stripped = raw
        .trim_start_matches("POS ")
        .trim_start_matches("DEBIT CARD PURCHASE ")
        .trim_start_matches("SQ *")
        .trim_start_matches("TST* ")
        .trim();
    if stripped.chars().any(|c| c.is_lowercase()) {
        return stripped.to_string();
    }
    // ALL CAPS → Title Case, keeping known acronyms like "CVS" as they are.
    const ACRONYMS: &[&str] = &["CVS", "AMC", "ATM", "USA", "TJ", "BP", "LLC", "NYC", "MTA", "UPS", "DMV", "IRS", "HBO", "KFC"];
    stripped
        .split_whitespace()
        .map(|w| {
            if ACRONYMS.contains(&w) {
                w.to_string()
            } else {
                let mut c = w.chars();
                c.next().map(|f| f.to_uppercase().collect::<String>() + &c.as_str().to_lowercase()).unwrap_or_default()
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

fn by_mcc(mcc: u32) -> Option<&'static str> {
    Some(match mcc {
        5411 | 5422 | 5441 | 5451 | 5462 | 5499 => "groceries",
        5811 | 5812 | 5813 | 5814 => "dining",
        4111 | 4112 | 4121 | 4131 | 4784 | 4789 | 5541 | 5542 | 5552 | 7523 | 7538 | 7542 => "transport",
        3000..=3299 | 3501..=3999 | 4411 | 4511 | 4722 | 7011 | 7512 => "travel",
        4814 | 4816 | 4900 => "utilities",
        4899 | 5815..=5818 | 5968 => "subscriptions",
        5912 | 7997 | 8011 | 8021 | 8031 | 8041 | 8042 | 8043 | 8049 | 8050 | 8062 | 8071 | 8099 => "health",
        7832 | 7841 | 7922 | 7929 | 7932 | 7933 | 7941 | 7991 | 7992 | 7994 | 7996 | 7998 | 7999 => "entertainment",
        6513 => "rent",
        4829 | 6010 | 6011 | 6012 | 6050 | 6051 | 6540 => "transfer",
        5200..=5999 => "shopping",
        _ => return None,
    })
}

const KEYWORDS: &[(&str, &str)] = &[
    ("payroll", "income"), ("direct dep", "income"), ("salary", "income"), ("interest paid", "income"), ("dividend", "income"),
    ("transfer", "transfer"), ("autopay", "transfer"), ("payment thank you", "transfer"), ("online payment", "transfer"),
    ("credit card payment", "transfer"), ("zelle", "transfer"), ("venmo", "transfer"), ("robinhood", "transfer"), ("coinbase", "transfer"),
    ("rent", "rent"), ("apartments", "rent"), ("property mgmt", "rent"),
    ("netflix", "subscriptions"), ("spotify", "subscriptions"), ("hulu", "subscriptions"), ("disney+", "subscriptions"),
    ("youtube", "subscriptions"), ("icloud", "subscriptions"), ("apple.com/bill", "subscriptions"), ("patreon", "subscriptions"), ("chatgpt", "subscriptions"), ("claude.ai", "subscriptions"),
    ("uber eats", "dining"), ("doordash", "dining"), ("grubhub", "dining"), ("starbucks", "dining"), ("coffee", "dining"), ("restaurant", "dining"), ("pizza", "dining"), ("cafe", "dining"),
    ("uber", "transport"), ("lyft", "transport"), ("mta", "transport"), ("shell", "transport"), ("chevron", "transport"), ("exxon", "transport"), ("parking", "transport"),
    ("whole foods", "groceries"), ("trader joe", "groceries"), ("safeway", "groceries"), ("kroger", "groceries"), ("costco", "groceries"), ("grocer", "groceries"), ("aldi", "groceries"),
    ("con edison", "utilities"), ("verizon", "utilities"), ("t-mobile", "utilities"), ("at&t", "utilities"), ("comcast", "utilities"), ("xfinity", "utilities"), ("electric", "utilities"),
    ("cvs", "health"), ("walgreens", "health"), ("pharmacy", "health"), ("equinox", "health"), ("gym", "health"),
    ("airline", "travel"), ("airbnb", "travel"), ("hotel", "travel"), ("delta air", "travel"), ("united air", "travel"),
    ("amc", "entertainment"), ("cinema", "entertainment"), ("ticketmaster", "entertainment"), ("steam", "entertainment"),
    ("amazon", "shopping"), ("target", "shopping"), ("walmart", "shopping"), ("best buy", "shopping"), ("uniqlo", "shopping"),
];

/// Whole-word match, so "rent" doesn't fire on "current" or "Torrent".
fn has(text: &str, kw: &str) -> bool {
    let b = text.as_bytes();
    text.match_indices(kw).any(|(i, m)| {
        let before = i == 0 || !b[i - 1].is_ascii_alphanumeric();
        let end = i + m.len();
        let after = end >= b.len() || !b[end].is_ascii_alphanumeric();
        before && after
    })
}

#[cfg(test)]
pub fn guess(text: &str, mcc: Option<&str>, amount: f64) -> &'static str {
    guess_with_reason(text, mcc, amount).0
}

/// Category plus a short reason the app can show ("mcc:5411", "keyword:netflix", "money-in", "default").
pub fn guess_with_reason(text: &str, mcc: Option<&str>, amount: f64) -> (&'static str, String) {
    let t = text.to_lowercase();
    // Money in: income unless it's clearly a transfer/refund-style movement.
    if amount > 0.0 {
        if let Some((k, _)) = KEYWORDS.iter().find(|(k, c)| *c == "transfer" && has(&t, k)) {
            return ("transfer", format!("keyword:{k}"));
        }
        return ("income", "money-in".into());
    }
    if let Some((k, c)) = KEYWORDS.iter().find(|(k, c)| (*c == "transfer" || *c == "rent") && has(&t, k)) {
        return (c, format!("keyword:{k}"));
    }
    if let Some(m) = mcc.map(str::trim).filter(|m| !m.is_empty()) {
        if let Some(c) = m.parse().ok().and_then(by_mcc) {
            return (c, format!("mcc:{m}"));
        }
    }
    KEYWORDS
        .iter()
        .find(|(k, _)| has(&t, k))
        .map(|(k, c)| (*c, format!("keyword:{k}")))
        .unwrap_or(("other", "default".into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mcc_beats_keywords_but_transfers_win() {
        assert_eq!(guess("LOCAL GROCER STORE #1133", Some("5411"), -10.0), "groceries");
        assert_eq!(guess("John's Fishin Shack", Some("5812"), -35.5), "dining");
        assert_eq!(guess("CHASE CREDIT CARD PAYMENT", Some("5999"), -500.0), "transfer");
        assert_eq!(guess("Netflix.com", None, -15.49), "subscriptions");
        assert_eq!(guess("ACME CORP PAYROLL", None, 3000.0), "income");
        assert_eq!(guess("Mystery LLC", None, -3.0), "other");
        assert_eq!(guess("Current Electric Co", None, -80.0), "utilities");
        assert_eq!(guess_with_reason("LOCAL GROCER", Some("5411"), -1.0).1, "mcc:5411");
        assert_eq!(guess_with_reason("Netflix.com", None, -1.0).1, "keyword:netflix");
    }

    #[test]
    fn merchant_keys_ignore_store_numbers() {
        assert_eq!(merchant_key("STARBUCKS #1234 SEATTLE WA"), merchant_key("Starbucks #99 Seattle"));
        assert_eq!(clean_merchant(None, "POS WHOLE FOODS MKT 10234"), "Whole Foods Mkt 10234");
        assert_eq!(clean_merchant(Some("John's Fishin Shack"), "x"), "John's Fishin Shack");
        assert_eq!(clean_merchant(None, "CVS PHARMACY"), "CVS Pharmacy");
    }
}
