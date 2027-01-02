// The Bots tab's profit calendar: what trades made each trading day, a month at a time.
// A trade held for several days counts what it moved on each of them (profitDays in api/_paperLogic.js).
import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import X from "lucide-react/dist/esm/icons/x.mjs";
import { themeClass } from "./theme.js";

const usd = (v) => `${v < 0 ? "−" : v > 0 ? "+" : ""}$${Math.abs(Math.round(v)).toLocaleString("en-US")}`;
const pct = (v) => (v == null ? "" : `(${v < 0 ? "−" : v > 0 ? "+" : ""}${Math.abs(v).toFixed(2)}%)`);
const label = (d, options) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", ...options });
const tone = (v) => (v > 0 ? "up" : v < 0 ? "down" : "");
export const stepMonth = (month, by) => { const [y, m] = month.split("-").map(Number); return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7); };

/**
 * A month as weeks of Monday to Friday. `days` is { day: { bot: { pnl, closed, open } } }; `bot` empty means everyone.
 * A week that runs into another month shows all five days and adds up all five; the month counts only its own.
 * With `start`, the money they began with, each day, week and month also gets `pct`: its profit against the balance
 * it opened with, as the account's own daily change is worked out.
 */
export function monthGrid(days, month, bot = "", start = 0) {
  const made = (list) => list.filter(([id]) => !bot || id === bot).reduce((s, [, d]) => s + d.pnl, 0);
  const against = (pnl, day) => {
    const opened = start + Object.entries(days).filter(([d]) => d < day).reduce((s, [, all]) => s + made(Object.entries(all)), 0);
    return start && opened > 0 ? Math.round((pnl / opened) * 10000) / 100 : undefined;
  };
  const weeks = [];
  const total = { pnl: 0, trades: 0, green: 0, red: 0 };
  const at = new Date(`${month}-01T12:00:00Z`);
  const skip = at.getUTCDay();
  at.setUTCDate(skip === 6 ? 3 : 2 - skip); // the Monday of the month's first trading week
  while (at.toISOString().slice(0, 7) <= month) {
    const week = { days: [], pnl: 0, trades: 0, any: false };
    for (let i = 0; i < 5; i += 1, at.setUTCDate(at.getUTCDate() + 1)) {
      const day = at.toISOString().slice(0, 10);
      const mine = Object.entries(days[day] || {}).filter(([id]) => !bot || id === bot).map(([, d]) => d);
      const pnl = mine.reduce((s, d) => s + d.pnl, 0);
      const trades = mine.reduce((s, d) => s + d.closed, 0);
      const open = mine.reduce((s, d) => s + d.open, 0);
      const inMonth = day.startsWith(month);
      week.days.push({ day, n: at.getUTCDate(), pnl, pct: against(pnl, day), trades, open, any: mine.length > 0, inMonth });
      week.pnl += pnl; week.trades += trades; week.any ||= mine.length > 0;
      if (!inMonth) continue;
      total.pnl += pnl; total.trades += trades;
      if (pnl > 0) total.green += 1;
      if (pnl < 0) total.red += 1;
    }
    week.pct = against(week.pnl, week.days[0].day);
    weeks.push(week);
    at.setUTCDate(at.getUTCDate() + 2);
  }
  total.pct = against(total.pnl, `${month}-01`);
  return { weeks, total };
}

/** The amount with its percentage beside it, or under it where there's no room. */
const Made = ({ d }) => <b><span>{usd(d.pnl)}</span> <span>{pct(d.pct)}</span></b>;

const counts = (d) => [d.trades > 0 && `${d.trades} closed`, d.open > 0 && `${d.open} open`].filter(Boolean);

/** A day's trades in a pop-up card. `load` fetches them; `row` draws one. */
const DayCard = ({ d, load, row, theme, onClose }) => {
  const [trades, setTrades] = useState(null);
  const [error, setError] = useState("");
  const [again, setAgain] = useState(0);
  const closeRef = useRef(null), close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    let live = true;
    setError("");
    load(d.day).then((list) => live && setTrades(list), (e) => live && setError(e.message));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d.day, again]);
  useEffect(() => {
    const back = document.activeElement;
    const onKey = (e) => { if (e.key === "Escape") { e.preventDefault(); close.current(); } };
    document.addEventListener("keydown", onKey);
    closeRef.current?.focus();
    return () => { document.removeEventListener("keydown", onKey); back?.focus?.(); };
  }, []);
  const title = label(d.day, { weekday: "long", month: "long", day: "numeric" });
  return createPortal(
    <div className={`sheet-wrap${themeClass(theme)}`} onClick={onClose}>
      <div className="sheet bots bots-pad pnl-card" role="dialog" aria-modal="true" aria-label={`Trades on ${title}`} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h2>{title}</h2>
          <button type="button" ref={closeRef} className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>
        <p className="pnl-sum"><b className={tone(d.pnl)}>{usd(d.pnl)} {pct(d.pct)}</b> · {counts(d).join(", ")}</p>
        {error ? <p role="alert">{error} <button className="btn btn-sm" onClick={() => setAgain(again + 1)}>Try again</button></p>
          : trades ? <div>{trades.map(row)}</div> : <p role="status">Loading the trades…</p>}
      </div>
    </div>,
    document.body,
  );
};

export const PnlCalendar = ({ days, rows, today, load, row, theme, start }) => {
  const thisMonth = today.slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const [bot, setBot] = useState("");
  const [picked, setPicked] = useState(null);
  const first = [...Object.keys(days), today].sort()[0].slice(0, 7);
  const { weeks, total } = monthGrid(days, month, bot, bot ? start?.bot : start?.desk);
  const go = (by) => { setMonth(stepMonth(month, by)); setPicked(null); };
  const shown = picked && weeks.flatMap((w) => w.days).find((d) => d.day === picked);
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
      <p className="pnl-sum"><b className={tone(total.pnl)}>{usd(total.pnl)} {pct(total.pct)}</b> · {total.trades} closed trade{total.trades === 1 ? "" : "s"} · {total.green} up day{total.green === 1 ? "" : "s"}, {total.red} down</p>
      <div className="pnl-grid">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Week"].map((d) => <span key={d} className="pnl-day-name">{d}</span>)}
        {weeks.map((w, i) => (
          <React.Fragment key={i}>
            {w.days.map((d, j) => {
              const inside = <><small>{d.n}</small>{d.any && <Made d={d} />}{counts(d).map((c) => <small key={c}>{c}</small>)}</>;
              const cls = `pnl-day ${tone(d.pnl)}${d.day === today ? " is-today" : ""}${d.inMonth ? "" : " other"}`;
              return d.any
                ? <button key={j} className={cls} aria-haspopup="dialog" aria-label={`${label(d.day, { weekday: "long", month: "long", day: "numeric" })}: ${usd(d.pnl)} ${pct(d.pct)}, ${counts(d).join(", ")}`} onClick={() => setPicked(d.day)}>{inside}</button>
                : <span key={j} className={cls}>{inside}</span>;
            })}
            <span className={`pnl-day week ${tone(w.pnl)}`}>{w.any && <Made d={w} />}</span>
          </React.Fragment>
        ))}
      </div>
      {shown && <DayCard d={shown} theme={theme} row={row} onClose={() => setPicked(null)} load={async (day) => (await load(day)).filter((t) => !bot || t.bot === bot)} />}
      <p className="bots-foot">Pick a day to see its trades.</p>
    </section>
  );
};
