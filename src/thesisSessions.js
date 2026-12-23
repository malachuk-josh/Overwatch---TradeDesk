// U.S. stock and ETF regular sessions. Refresh the dated exceptions from both exchanges
// before extending the coverage window; don't project a holiday or early close by rule.
// https://www.nyse.com/trade/hours-calendars
// https://www.nasdaq.com/market-activity/stock-market-holiday-schedule
const CASH_CALENDAR_START = "2026-01-01";
const CASH_CALENDAR_END = "2027-12-31";
const CASH_HOLIDAYS = new Set([
  "2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25",
  "2026-06-19", "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25",
  "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31",
  "2027-06-18", "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24",
]);
const CASH_EARLY_CLOSES = new Set(["2026-11-27", "2026-12-24", "2027-11-26"]);
const REGULAR_CLOSE = 16 * 60;
const EARLY_CLOSE = 13 * 60;
const ET_DATE = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" });
const ET_TIME = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", hourCycle: "h23", hour: "2-digit", minute: "2-digit",
});

export const etDateKey = (date = new Date()) => ET_DATE.format(date);

const etMinute = (date) => {
  const parts = ET_TIME.formatToParts(date);
  return Number(parts.find((p) => p.type === "hour").value) * 60
    + Number(parts.find((p) => p.type === "minute").value);
};
const dateAtUtcMidnight = (key) => new Date(key + "T00:00:00Z");
const nextDate = (key) => new Date(dateAtUtcMidnight(key).getTime() + 86_400_000).toISOString().slice(0, 10);
const isCovered = (key) => key >= CASH_CALENDAR_START && key <= CASH_CALENDAR_END;
const isCashSession = (key) => {
  const day = dateAtUtcMidnight(key).getUTCDay();
  return day !== 0 && day !== 6 && !CASH_HOLIDAYS.has(key);
};
const cashClose = (key) => CASH_EARLY_CLOSES.has(key) ? EARLY_CLOSE : REGULAR_CLOSE;

// The exact session is known only for covered cash instruments. Preserve the existing
// first-available-bar behavior for futures, other assets, and dates outside the calendar.
export const targetThesisClose = (timestamp, useCashCalendar) => {
  const generated = new Date(timestamp);
  const today = etDateKey(generated);
  const minute = etMinute(generated);
  if (useCashCalendar && isCovered(today)) {
    let key = today;
    if (!isCashSession(key) || minute >= cashClose(key)) {
      do { key = nextDate(key); } while (isCovered(key) && !isCashSession(key));
    }
    if (isCovered(key)) return { key, exact: true };
    return { key, exact: false };
  }
  return { key: minute < REGULAR_CLOSE ? today : nextDate(today), exact: false };
};

const closePassed = (key, minute, date) => {
  const today = etDateKey(date);
  return key < today || (key === today && etMinute(date) >= minute);
};

export const findThesisClose = (history, target, now) => {
  if (history?.range?.capped && history.range.from && target.key < history.range.from) return null;
  if (target.exact) {
    const minute = cashClose(target.key);
    if (!closePassed(target.key, minute, now)) return null;
    // A daily candle can be present intraday. Never score from a cached response whose
    // request started before the close, even if we read that response the following day.
    if (!Number.isFinite(history?.requestedAt) || !closePassed(target.key, minute, new Date(history.requestedAt))) return null;
    return history.candles?.find((c) => etDateKey(new Date(c.t * 1000)) === target.key) ?? null;
  }
  return [...(history?.candles || [])].sort((a, b) => a.t - b.t).find((c) => {
    const key = etDateKey(new Date(c.t * 1000));
    return key >= target.key && closePassed(key, REGULAR_CLOSE, now);
  }) ?? null;
};

// A feed-only ticker is eligible when the U.S. stock scanner identifies it, or that
// classification was saved with its thesis. Unknown assets keep the legacy cutoff.
const NON_CASH = new Set(["ES", "NQ", "YM", "RTY", "SPX", "NDX", "DJI", "RUT",
  "VIX", "DXY", "US10Y", "US02Y", "GC", "CL", "HG", "BTC", "ETH"]);
export const usesCashThesisCalendar = (symbol, knownCash, entry, hot = []) =>
  typeof symbol === "string" && !NON_CASH.has(symbol) &&
  (knownCash.has(symbol) || entry?._cashSession === true || Boolean(hot?.some((stock) => stock.symbol === symbol)));
