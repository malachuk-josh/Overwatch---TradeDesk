// The Bots tab's profit calendar: what closed trades made each trading day, a month at a time.
import React, { useState } from "react";

const usd = (v) => `${v < 0 ? "−" : v > 0 ? "+" : ""}$${Math.abs(Math.round(v)).toLocaleString("en-US")}`;
/** Short enough for a phone's calendar square: +$950, +$1.7k, −$12k. */
export const short = (v) => {
  const n = Math.abs(v);
  return `${v < 0 ? "−" : v > 0 ? "+" : ""}$${n < 999.5 ? Math.round(n) : n < 9_950 ? `${(n / 1000).toFixed(1)}k` : `${Math.round(n / 1000)}k`}`;
};
const label = (d, options) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", ...options });
const tone = (v) => (v > 0 ? "up" : v < 0 ? "down" : "");
export const stepMonth = (month, by) => { const [y, m] = month.split("-").map(Number); return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7); };

/** A month as weeks of Monday to Friday. `days` is { day: { bot: [profit, …] } }; `bot` empty means everyone. */
export function monthGrid(days, month, bot = "") {
  const weeks = [];
  const total = { pnl: 0, trades: 0, green: 0, red: 0 };
  const last = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5), 0)).getUTCDate();
  for (let n = 1; n <= last; n += 1) {
    const day = `${month}-${String(n).padStart(2, "0")}`;
    const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    if (!weeks.length || weekday === 1) weeks.push({ days: Array(5).fill(null), pnl: 0, trades: 0 });
    const week = weeks[weeks.length - 1];
    const closed = Object.entries(days[day] || {}).filter(([id]) => !bot || id === bot).flatMap(([, list]) => list);
    const pnl = closed.reduce((s, v) => s + v, 0);
    week.days[weekday - 1] = { day, n, pnl, trades: closed.length };
    for (const sum of [week, total]) { sum.pnl += pnl; sum.trades += closed.length; }
    if (pnl > 0) total.green += 1;
    if (pnl < 0) total.red += 1;
  }
  return { weeks, total };
}

export const PnlCalendar = ({ days, rows, today }) => {
  const thisMonth = today.slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const [bot, setBot] = useState("");
  const [picked, setPicked] = useState(null);
  const first = [...Object.keys(days), today].sort()[0].slice(0, 7);
  const { weeks, total } = monthGrid(days, month, bot);
  const go = (by) => { setMonth(stepMonth(month, by)); setPicked(null); };
  const detail = picked && Object.entries(days[picked] || {}).filter(([id]) => !bot || id === bot)
    .map(([id, list]) => ({ id, name: rows.find((r) => r.id === id)?.name || id, trades: list.length, pnl: list.reduce((s, v) => s + v, 0) })).sort((a, b) => b.pnl - a.pnl);
  return (
    <section className="card bots-pad" aria-label="Profit calendar">
      <h3>P&amp;L calendar</h3>
      <div className="pnl-who" role="group" aria-label="Whose results">
        {[{ id: "", name: "Whole desk" }, ...[...rows].sort((a, b) => a.name.localeCompare(b.name))].map((r) => (
          <button key={r.id} className="btn btn-sm" aria-pressed={bot === r.id} onClick={() => { setBot(bot === r.id ? "" : r.id); setPicked(null); }}>{r.name}</button>
        ))}
      </div>
      <div className="pnl-head">
        <button className="btn btn-sm" aria-label="Previous month" disabled={month <= first} onClick={() => go(-1)}>‹</button>
        <b aria-live="polite">{label(`${month}-01`, { month: "long", year: "numeric" })}</b>
        <button className="btn btn-sm" aria-label="Next month" disabled={month >= thisMonth} onClick={() => go(1)}>›</button>
      </div>
      <p className="pnl-sum"><b className={tone(total.pnl)}>{usd(total.pnl)}</b> on {total.trades} closed trade{total.trades === 1 ? "" : "s"} · {total.green} up day{total.green === 1 ? "" : "s"}, {total.red} down</p>
      <div className="pnl-grid">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Week"].map((d) => <span key={d} className="pnl-day-name">{d}</span>)}
        {weeks.map((w, i) => (
          <React.Fragment key={i}>
            {w.days.map((d, j) => {
              if (!d) return <span key={j} />;
              const inside = <><small>{d.n}</small>{d.trades > 0 && <b>{short(d.pnl)}</b>}</>;
              const cls = `pnl-day ${d.trades ? tone(d.pnl) : ""}${d.day === today ? " is-today" : ""}`;
              return d.trades
                ? <button key={j} className={`${cls}${picked === d.day ? " on" : ""}`} aria-pressed={picked === d.day} aria-label={`${label(d.day, { weekday: "long", month: "long", day: "numeric" })}: ${usd(d.pnl)} on ${d.trades} trade${d.trades === 1 ? "" : "s"}`} onClick={() => setPicked(picked === d.day ? null : d.day)}>{inside}</button>
                : <span key={j} className={cls}>{inside}</span>;
            })}
            <span className={`pnl-day week ${tone(w.pnl)}`}>{w.trades > 0 && <b>{short(w.pnl)}</b>}</span>
          </React.Fragment>
        ))}
      </div>
      {detail && (
        <div className="pnl-detail" role="status">
          <b>{label(picked, { weekday: "short", month: "short", day: "numeric" })}</b>
          {detail.map((d) => <div key={d.id}><span>{d.name}{d.trades > 1 ? ` · ${d.trades} trades` : ""}</span><b className={tone(d.pnl)}>{usd(d.pnl)}</b></div>)}
        </div>
      )}
      <p className="bots-foot">Closed trades only, on the day they closed. Tap a day for each bot's result.</p>
    </section>
  );
};
