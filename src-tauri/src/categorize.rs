//! First-pass categorization: user rules → merchant category code (MCC) → keywords → "other".
//! User rules always win; they're created when you recategorize a transaction in the app.

/// Words banks put around the merchant name that say nothing about who was paid.
const NOISE: &[&str] = &[
    "pos", "debit", "credit", "card", "purchase", "purchases", "checkcard", "check", "visa", "mastercard", "dda", "recurring",
    "ach", "online", "web", "pmt", "pymt", "payment", "authorized", "on", "auth", "sq", "tst", "sp", "in", "py", "pp",
    "paypal", "withdrawal", "transaction", "trans", "xx", "xxxx", "ref", "id", "des", "indn", "co", "ppd", "ccd", "web",
    "mobile", "apple pay", "google pay", "contactless", "intl", "int'l", "fee", "the",
];

pub fn merchant_key(merchant: &str) -> String {
    // "POS DEBIT 12/04 STARBUCKS #1234 SEATTLE" and "Starbucks 5678" should share one rule.
    merchant
        .to_lowercase()
        .split(|c: char| !c.is_alphanumeric() && c != '\'' && c != '&')
        .filter(|w| w.len() > 1 && !w.chars().any(|c| c.is_ascii_digit()) && !NOISE.contains(w))
        .take(2)
        .collect::<Vec<_>>()
        .join(" ")
}

/// Payee if present, otherwise the description with bank noise removed:
/// "POS DEBIT 12/04 CARD 1234 STARBUCKS STORE 0042 SEATTLE WA" → "Starbucks Store Seattle WA".
pub fn clean_merchant(payee: Option<&str>, description: &str) -> String {
    let raw = payee.filter(|p| !p.trim().is_empty()).unwrap_or(description).trim();
    let mut words: Vec<&str> = raw.split_whitespace().collect();
    // Drop leading noise: prefixes, dates, card numbers, reference codes.
    while let Some(w) = words.first() {
        let lw = w.to_lowercase();
        let bare = lw.trim_matches(|c: char| !c.is_alphanumeric());
        let is_noise = NOISE.contains(&bare)
            || bare.is_empty()
            || w.contains('/') && w.chars().any(|c| c.is_ascii_digit())
            || bare.chars().all(|c| c.is_ascii_digit() || c == 'x')
            || lw.ends_with('*') && lw.len() <= 5;
        if is_noise && words.len() > 1 {
            words.remove(0);
        } else {
            break;
        }
    }
    // Drop store numbers and card fragments anywhere ("#1234", "0042", "XXXX5678", "*1234").
    let words: Vec<String> = words
        .iter()
        .map(|w| w.trim_start_matches(['*', '#']).to_string())
        .filter(|w| {
            let digits = w.chars().filter(|c| c.is_ascii_digit()).count();
            !(w.is_empty() || digits >= 3 && digits * 2 >= w.len())
        })
        .collect();
    let joined = words.join(" ");
    let stripped = if joined.is_empty() { raw.to_string() } else { joined };
    let stripped = stripped.as_str();
    if stripped.chars().any(|c| c.is_lowercase()) {
        return stripped.to_string();
    }
    // ALL CAPS → Title Case, keeping known acronyms like "CVS" as they are.
    const ACRONYMS: &[&str] = &["CVS", "AMC", "ATM", "USA", "TJ", "BP", "LLC", "NYC", "MTA", "UPS", "DMV", "IRS", "HBO", "KFC"];
    const STATES: &str = "AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC";
    let n = stripped.split_whitespace().count();
    stripped
        .split_whitespace()
        .enumerate()
        .map(|(i, w)| {
            if ACRONYMS.contains(&w) || (i == n - 1 && i > 0 && w.len() == 2 && STATES.split(' ').any(|s| s == w)) {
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
    // More merchants, for banks that don't send category codes.
    ("mcdonald's", "dining"), ("mcdonalds", "dining"), ("chipotle", "dining"), ("chick-fil-a", "dining"), ("taco bell", "dining"),
    ("wendy's", "dining"), ("burger king", "dining"), ("subway", "dining"), ("panera", "dining"), ("dunkin", "dining"),
    ("domino's", "dining"), ("dominos", "dining"), ("pizza hut", "dining"), ("papa john", "dining"), ("five guys", "dining"),
    ("shake shack", "dining"), ("popeyes", "dining"), ("kfc", "dining"), ("wingstop", "dining"), ("raising cane", "dining"),
    ("in-n-out", "dining"), ("sweetgreen", "dining"), ("cava", "dining"), ("panda express", "dining"), ("jersey mike", "dining"),
    ("jimmy john", "dining"), ("dutch bros", "dining"), ("tim hortons", "dining"), ("ihop", "dining"), ("denny's", "dining"),
    ("olive garden", "dining"), ("applebee", "dining"), ("chili's", "dining"), ("buffalo wild", "dining"), ("postmates", "dining"),
    ("grill", "dining"), ("kitchen", "dining"), ("diner", "dining"), ("taqueria", "dining"), ("sushi", "dining"), ("ramen", "dining"),
    ("bakery", "dining"), ("bagel", "dining"), ("bar & grill", "dining"), ("tavern", "dining"), ("pub", "dining"), ("boba", "dining"), ("tea", "dining"),
    ("publix", "groceries"), ("h-e-b", "groceries"), ("heb", "groceries"), ("wegmans", "groceries"), ("food lion", "groceries"),
    ("stop & shop", "groceries"), ("giant", "groceries"), ("meijer", "groceries"), ("sprouts", "groceries"), ("albertsons", "groceries"),
    ("ralphs", "groceries"), ("vons", "groceries"), ("winco", "groceries"), ("hy-vee", "groceries"), ("instacart", "groceries"),
    ("fresh market", "groceries"), ("food bazaar", "groceries"), ("key food", "groceries"), ("market basket", "groceries"),
    ("sam's club", "groceries"), ("bj's", "groceries"), ("supermarket", "groceries"), ("market", "groceries"),
    ("lyft", "transport"), ("bp", "transport"), ("mobil", "transport"), ("sunoco", "transport"), ("speedway", "transport"),
    ("wawa", "transport"), ("sheetz", "transport"), ("circle k", "transport"), ("7-eleven", "transport"), ("valero", "transport"),
    ("citgo", "transport"), ("marathon", "transport"), ("gulf", "transport"), ("costco gas", "transport"), ("ez pass", "transport"),
    ("e-zpass", "transport"), ("ezpass", "transport"), ("toll", "transport"), ("metro", "transport"), ("bart", "transport"),
    ("septa", "transport"), ("nj transit", "transport"), ("lirr", "transport"), ("amtrak", "travel"), ("spothero", "transport"),
    ("tesla supercharger", "transport"), ("chargepoint", "transport"), ("jiffy lube", "transport"), ("autozone", "transport"),
    ("prime video", "subscriptions"), ("amazon prime", "subscriptions"), ("audible", "subscriptions"), ("max", "subscriptions"),
    ("paramount+", "subscriptions"), ("peacock", "subscriptions"), ("crunchyroll", "subscriptions"), ("adobe", "subscriptions"),
    ("microsoft 365", "subscriptions"), ("google storage", "subscriptions"), ("google one", "subscriptions"), ("dropbox", "subscriptions"),
    ("github", "subscriptions"), ("openai", "subscriptions"), ("anthropic", "subscriptions"), ("duolingo", "subscriptions"),
    ("nytimes", "subscriptions"), ("new york times", "subscriptions"), ("wsj", "subscriptions"), ("substack", "subscriptions"),
    ("onlyfans", "subscriptions"), ("twitch", "subscriptions"), ("discord", "subscriptions"), ("siriusxm", "subscriptions"),
    ("playstation", "entertainment"), ("xbox", "entertainment"), ("nintendo", "entertainment"), ("fandango", "entertainment"),
    ("regal", "entertainment"), ("cinemark", "entertainment"), ("stubhub", "entertainment"), ("seatgeek", "entertainment"),
    ("live nation", "entertainment"), ("bowling", "entertainment"), ("topgolf", "entertainment"), ("dave & buster", "entertainment"),
    ("rite aid", "health"), ("duane reade", "health"), ("planet fitness", "health"), ("la fitness", "health"), ("crunch", "health"),
    ("orangetheory", "health"), ("classpass", "health"), ("blink fitness", "health"), ("dental", "health"), ("medical", "health"),
    ("urgent care", "health"), ("hospital", "health"), ("clinic", "health"), ("optometr", "health"), ("zocdoc", "health"),
    ("national grid", "utilities"), ("pg&e", "utilities"), ("duke energy", "utilities"), ("spectrum", "utilities"), ("cox", "utilities"),
    ("optimum", "utilities"), ("fios", "utilities"), ("mint mobile", "utilities"), ("visible", "utilities"), ("water", "utilities"),
    ("gas & electric", "utilities"), ("power", "utilities"), ("internet", "utilities"),
    ("expedia", "travel"), ("booking.com", "travel"), ("marriott", "travel"), ("hilton", "travel"), ("hyatt", "travel"),
    ("southwest", "travel"), ("american airlines", "travel"), ("jetblue", "travel"), ("spirit", "travel"), ("frontier", "travel"),
    ("hertz", "travel"), ("enterprise rent", "travel"), ("avis", "travel"), ("vrbo", "travel"), ("tsa", "travel"),
    ("ebay", "shopping"), ("etsy", "shopping"), ("shein", "shopping"), ("temu", "shopping"), ("nike", "shopping"), ("zara", "shopping"),
    ("h&m", "shopping"), ("gap", "shopping"), ("old navy", "shopping"), ("macy's", "shopping"), ("nordstrom", "shopping"),
    ("tj maxx", "shopping"), ("tjmaxx", "shopping"), ("marshalls", "shopping"), ("ross", "shopping"), ("home depot", "shopping"),
    ("lowe's", "shopping"), ("ikea", "shopping"), ("wayfair", "shopping"), ("sephora", "shopping"), ("ulta", "shopping"),
    ("apple store", "shopping"), ("apple.com", "shopping"), ("dollar tree", "shopping"), ("dollar general", "shopping"),
    ("kohl's", "shopping"), ("foot locker", "shopping"), ("lululemon", "shopping"), ("gamestop", "shopping"), ("staples", "shopping"),
    ("cash app", "transfer"), ("paypal transfer", "transfer"), ("apple cash", "transfer"), ("wire", "transfer"), ("atm", "transfer"),
    ("deposit", "income"), ("refund", "income"),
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
        assert_eq!(clean_merchant(None, "POS WHOLE FOODS MKT 10234"), "Whole Foods Mkt");
        assert_eq!(clean_merchant(Some("John's Fishin Shack"), "x"), "John's Fishin Shack");
        assert_eq!(clean_merchant(None, "CVS PHARMACY"), "CVS Pharmacy");
        assert_eq!(clean_merchant(None, "POS DEBIT 12/04 CARD 1234 STARBUCKS STORE 0042 SEATTLE WA"), "Starbucks Store Seattle WA");
        assert_eq!(clean_merchant(None, "SQ *BLUE BOTTLE COFFEE"), "Blue Bottle Coffee");
        assert_eq!(merchant_key("POS DEBIT 12/04 STARBUCKS #1234"), "starbucks");
        assert_eq!(merchant_key("PAYPAL *NETFLIX"), "netflix");
        assert_eq!(guess("POS DEBIT 12/04 CHIPOTLE 1234 NEW YORK NY", None, -12.0), "dining");
        assert_eq!(guess("SHELL OIL 57444", None, -40.0), "transport");
    }
}
