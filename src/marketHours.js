/* When US markets trade, New York time: weekends, holidays and early closes. Used by the app and the server. */

const DAY = 86_400_000;
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const weekday = (ms) => new Date(ms).getUTCDay();
/** The nth weekday of a month; n = 0 is the last one of the month before. */
const nth = (year, month, wd, n) => {
  const first = Date.UTC(year, month - 1, 1);
  return first + (((wd - weekday(first) + 7) % 7) + (n - 1) * 7) * DAY;
};
const easter = (y) => {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451), n = h + l - 7 * m + 114;
  return Date.UTC(y, Math.floor(n / 31) - 1, (n % 31) + 1);
};

/** A year's holidays ({ day: name }) and 1 PM closes, by the NYSE's rules. `shut` are the days futures don't trade at all. */
const calendars = new Map();
const calendar = (y) => {
  if (calendars.has(y)) return calendars.get(y);
  const holidays = {}, early = new Set(), shut = new Set();
  // A Saturday holiday is taken on Friday and a Sunday one on Monday. New Year's Day is never moved to a Friday.
  const fixed = (month, date, name) => {
    const at = Date.UTC(y, month - 1, date), wd = weekday(at);
    if (wd === 6 && month === 1) return null;
    const day = iso(at + (wd === 6 ? -DAY : wd === 0 ? DAY : 0));
    holidays[day] = name;
    return day;
  };
  shut.add(fixed(1, 1, "New Year's Day")).add(fixed(12, 25, "Christmas")).add(iso(easter(y) - 2 * DAY));
  fixed(6, 19, "Juneteenth");
  fixed(7, 4, "Independence Day");
  const thanksgiving = nth(y, 11, 4, 4);
  Object.assign(holidays, {
    [iso(nth(y, 1, 1, 3))]: "Martin Luther King Jr. Day", [iso(nth(y, 2, 1, 3))]: "Presidents' Day",
    [iso(easter(y) - 2 * DAY)]: "Good Friday", [iso(nth(y, 6, 1, 0))]: "Memorial Day",
    [iso(nth(y, 9, 1, 1))]: "Labor Day", [iso(thanksgiving)]: "Thanksgiving",
  });
  for (const at of [thanksgiving + DAY, Date.UTC(y, 6, 3), Date.UTC(y, 11, 24)]) {
    if (weekday(at) % 6 && !holidays[iso(at)] && (weekday(at) !== 5 || at === thanksgiving + DAY)) early.add(iso(at));
  }
  calendars.set(y, { holidays, early, shut });
  return calendars.get(y);
};
const of = (day) => calendar(Number(day.slice(0, 4)));

/** The holiday's name if US stock markets are closed for one that day (YYYY-MM-DD), else "". */
export const holidayOn = (day) => of(day).holidays[day] || "";
export const closesEarly = (day) => of(day).early.has(day);
/** When the closing bell rings that day, in minutes after midnight ET. */
export const closeMinute = (day) => (closesEarly(day) ? 780 : 960);

const clock = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const etNow = (now) => {
  const p = Object.fromEntries(clock.formatToParts(now).map((x) => [x.type, x.value]));
  const day = `${p.year}-${p.month}-${p.day}`, at = Date.parse(`${day}T00:00:00Z`);
  return { day, wd: weekday(at), mins: Number(p.hour) * 60 + Number(p.minute), tomorrow: iso(at + DAY) };
};

/** "Today", "Tomorrow" or the weekday, for a day (YYYY-MM-DD) seen from today. The calendar's groups roll past weekends, so name days with this. */
export const dayName = (day, today) => {
  const at = Date.parse(day), ahead = (at - Date.parse(today)) / DAY;
  return ["Today", "Tomorrow"][ahead] || new Date(at).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long" });
};

/** The stock market's session: { label, tone, holiday }. */
export const marketSession = (now = new Date()) => {
  const { day, wd, mins } = etNow(now), holiday = holidayOn(day), early = closesEarly(day);
  const off = { label: "CLOSED", tone: "off", holiday };
  if (wd % 6 === 0 || holiday || mins < 240) return off;
  if (mins < 570) return { label: "PRE-MARKET", tone: "warn", holiday };
  if (mins < closeMinute(day)) return { label: "MARKET OPEN", tone: "live", holiday };
  return mins < (early ? 1020 : 1200) ? { label: "AFTER-HOURS", tone: "warn", holiday } : off;
};

/**
 * CME futures: Sunday 6 PM to Friday 5 PM, with a daily break from 5 to 6 PM. They stop at 1 PM on most holidays and
 * 1:15 PM on early closes, and don't trade at all on New Year's Day, Good Friday and Christmas until 6 PM.
 */
export const futuresOpen = (now = new Date()) => {
  const { day, wd, mins, tomorrow } = etNow(now);
  if (mins >= 1080) return wd < 5 && !of(tomorrow).shut.has(tomorrow);
  if (wd % 6 === 0 || of(day).shut.has(day)) return false;
  return mins < (holidayOn(day) ? 780 : closesEarly(day) ? 795 : 1020);
};
