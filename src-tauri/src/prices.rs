//! Market prices from Yahoo Finance's chart endpoint (free, no key, unofficial).
//! Used for: current price, previous close (today's change) and a year of daily closes
//! (1W / 1M / 1Y changes and the portfolio chart). Quantities always come from your broker.

use chrono::{DateTime, FixedOffset, NaiveDate, TimeZone, Utc};
use serde::Deserialize;
use std::time::Duration;

#[derive(Debug, Clone, PartialEq)]
pub struct Chart {
    pub price: f64,
    /// Close of the trading day before the latest price's day.
    pub prev_close: Option<f64>,
    pub as_of: i64,
    pub closes: Vec<(NaiveDate, f64)>,
}

#[derive(Deserialize)]
struct Resp {
    chart: ChartBody,
}
#[derive(Deserialize)]
struct ChartBody {
    result: Option<Vec<ChartResult>>,
}
#[derive(Deserialize)]
struct ChartResult {
    meta: Meta,
    #[serde(default)]
    timestamp: Vec<i64>,
    indicators: Indicators,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Meta {
    regular_market_price: Option<f64>,
    regular_market_time: Option<i64>,
    #[serde(default)]
    gmtoffset: i32,
}
#[derive(Deserialize)]
struct Indicators {
    quote: Vec<Quote>,
}
#[derive(Deserialize)]
struct Quote {
    #[serde(default)]
    close: Vec<Option<f64>>,
}

/// Brokers write some tickers differently from Yahoo: BRK.B → BRK-B, BTC → BTC-USD.
pub fn candidates(symbol: &str, is_crypto: bool) -> Vec<String> {
    let s = symbol.trim().to_uppercase().replace('.', "-").replace('/', "-");
    if s.is_empty() || s == "—" || s.contains(' ') {
        return vec![];
    }
    const CRYPTO: &[&str] = &["BTC", "ETH", "SOL", "DOGE", "ADA", "XRP", "LTC", "AVAX", "SHIB", "DOT", "LINK", "BCH", "ETC", "XLM", "UNI", "PEPE", "MATIC"];
    if !s.contains('-') && (is_crypto || CRYPTO.contains(&s.as_str())) {
        vec![format!("{s}-USD"), s]
    } else {
        vec![s]
    }
}

pub fn parse(json: &str) -> Option<Chart> {
    let r: Resp = serde_json::from_str(json).ok()?;
    let res = r.chart.result?.into_iter().next()?;
    let tz = FixedOffset::east_opt(res.meta.gmtoffset).unwrap_or(FixedOffset::east_opt(0).unwrap());
    let day = |t: i64| -> Option<NaiveDate> { Some(DateTime::<Utc>::from_timestamp(t, 0)?.with_timezone(&tz).date_naive()) };
    let closes_raw = res.indicators.quote.into_iter().next().map(|q| q.close).unwrap_or_default();
    let mut closes: Vec<(NaiveDate, f64)> = res
        .timestamp
        .iter()
        .zip(closes_raw)
        .filter_map(|(t, c)| Some((day(*t)?, c.filter(|v| v.is_finite() && *v > 0.0)?)))
        .collect();
    closes.dedup_by_key(|(d, _)| *d);
    let price = res.meta.regular_market_price.or_else(|| closes.last().map(|c| c.1))?;
    let as_of = res.meta.regular_market_time.unwrap_or_else(|| Utc::now().timestamp());
    let price_day = day(as_of)?;
    // The session the price belongs to is the latest bar on or before the price's day
    // (on a Saturday that's Friday), and "today's change" is measured from the bar before it.
    let session = closes.iter().rposition(|(d, _)| *d <= price_day);
    let prev_close = match session {
        Some(i) if i > 0 => Some(closes[i - 1].1),
        Some(_) => None,
        None => closes.last().map(|c| c.1),
    };
    // Make the session's close match the live price, so history and "now" agree.
    match session {
        Some(i) => {
            closes[i].1 = price;
            closes.truncate(i + 1);
        }
        None => closes.push((price_day, price)),
    }
    Some(Chart { price, prev_close, as_of, closes })
}

fn client() -> reqwest::Client {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        // Yahoo rejects requests without a browser-like user agent.
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")
        .https_only(true)
        .build()
        .expect("http client")
}

/// `range` is "5d" for a quick quote refresh or "1y" for full history.
pub async fn fetch(yahoo_symbol: &str, range: &str) -> Result<Option<Chart>, String> {
    let url = format!("https://query1.finance.yahoo.com/v8/finance/chart/{}?range={range}&interval=1d", urlencode(yahoo_symbol));
    let res = client().get(url).send().await.map_err(|e| format!("Couldn't reach Yahoo Finance: {e}"))?;
    match res.status().as_u16() {
        200 => Ok(parse(&res.text().await.map_err(|e| e.to_string())?)),
        404 => Ok(None),
        s => Err(format!("Yahoo Finance returned {s}")),
    }
}

fn urlencode(s: &str) -> String {
    s.chars().map(|c| if c.is_ascii_alphanumeric() || "-._".contains(c) { c.to_string() } else { format!("%{:02X}", c as u32) }).collect()
}

/// Is the US market (or crypto, always) likely moving right now? Saves requests overnight/weekends.
pub fn market_open_now(any_crypto: bool) -> bool {
    if any_crypto {
        return true;
    }
    let ny = FixedOffset::west_opt(5 * 3600).unwrap(); // close enough to ET for scheduling
    let now = Utc::now().with_timezone(&ny);
    use chrono::{Datelike, Timelike, Weekday};
    let mins = now.hour() * 60 + now.minute();
    !matches!(now.weekday(), Weekday::Sat | Weekday::Sun) && (9 * 60..=17 * 60).contains(&mins)
}

#[allow(dead_code)]
pub fn ts(d: NaiveDate) -> i64 {
    Utc.from_utc_datetime(&d.and_hms_opt(12, 0, 0).unwrap()).timestamp()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(times: &[i64], closes: &str, price: f64, at: i64) -> String {
        format!(
            r#"{{"chart":{{"result":[{{"meta":{{"regularMarketPrice":{price},"regularMarketTime":{at},"gmtoffset":-18000}},"timestamp":{times:?},"indicators":{{"quote":[{{"close":{closes}}}]}}}}],"error":null}}}}"#
        )
    }

    #[test]
    fn prev_close_is_the_trading_day_before_the_price() {
        // Wed, Thu, Fri bars at 14:30 UTC (9:30 ET); price at Fri 21:00 UTC.
        let wed = 1796308200;
        let (thu, fri) = (wed + 86400, wed + 2 * 86400);
        let c = parse(&sample(&[wed, thu, fri], "[100.0, null, 110.0]", 111.0, fri + 23400)).unwrap();
        assert_eq!(c.price, 111.0);
        assert_eq!(c.prev_close, Some(100.0)); // Thursday's close is missing, so Wednesday's
        assert_eq!(c.closes.last().unwrap().1, 111.0);
        assert_eq!(c.closes.len(), 2);
    }

    #[test]
    fn weekend_price_compares_against_thursday() {
        let thu = 1796394600;
        let fri = thu + 86400;
        let sat_noon = fri + 86400 + 3 * 3600;
        let c = parse(&sample(&[thu, fri], "[50.0, 55.0]", 55.0, sat_noon)).unwrap();
        // On Saturday you still see Friday's move (Friday vs. Thursday).
        assert_eq!(c.prev_close, Some(50.0));
    }

    #[test]
    fn symbol_candidates() {
        assert_eq!(candidates("BRK.B", false), vec!["BRK-B"]);
        assert_eq!(candidates("BTC", false), vec!["BTC-USD", "BTC"]);
        assert_eq!(candidates("SOMECOIN", true), vec!["SOMECOIN-USD", "SOMECOIN"]);
        assert!(candidates("—", false).is_empty());
    }

    #[test]
    fn missing_result_is_none() {
        assert!(parse(r#"{"chart":{"result":null,"error":{"code":"Not Found"}}}"#).is_none());
    }
}
