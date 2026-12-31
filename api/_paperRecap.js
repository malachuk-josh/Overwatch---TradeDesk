// The paper trading section of the pre-market and wrap newsletters, with no I/O. The scheduled writers
// paste `html` in as it is, so every figure a reader sees comes from the record. It works on the archive
// page and in email: tables and inline styles only.
import { BOTS, RULES, closeDay, isOpen, standings } from "./_paperLogic.js";
import { escapeHtml as esc } from "./archive/_shared.js";

const ENDED = { target: "hit its target", stop: "hit its stop", floor: "the option lost half its value", time: "sold before the close", desk: "closed by the desk", held: "held as long as the rules allow" };
const usd = (v) => `${v < 0 ? "-" : v > 0 ? "+" : ""}$${Math.abs(Math.round(v)).toLocaleString("en-US")}`;
const pct = (v) => (v == null ? "n/a" : `${v > 0 ? "+" : ""}${v.toFixed(2)}%`);
const dayName = (day) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
const tone = (v) => (v > 0 ? "#22C55E" : v < 0 ? "#EF4444" : "#94A3B8");

/** The day a letter covers: today for the wrap, the last day the bots were active before today for pre-market. */
export function recapDay(state, edition, today) {
  if (edition === "wrap") return today;
  const decided = Object.entries(state.days).filter(([, d]) => Object.values(d).some((x) => x?.action)).map(([day]) => day);
  return [...decided, ...state.trades.map((t) => t.day)].filter((day) => day < today).sort().pop() || null;
}

export function recap(state, edition, today, prices = {}) {
  const day = recapDay(state, edition, today);
  const board = standings(state, prices);
  const decisions = day ? state.days[day] || {} : {};
  const trades = day ? state.trades.filter((t) => BOTS[t.bot] && t.status !== "void" && t.day <= day && (t.day === day || isOpen(t) || closeDay(t) === day)).map((t) => ({
    bot: BOTS[t.bot].name, contract: `${t.symbol} ${t.strike} ${t.side === "long" ? "call" : "put"}`, qty: t.qty, entry: t.entry,
    exit: t.exit ?? null, profit: t.status === "closed" ? t.pnl : null, ended: t.status === "closed" ? ENDED[t.how] || "closed" : "still open",
    reason: String(t.reason || "").slice(0, 280),
  })) : [];
  const satOut = Object.entries(decisions).filter(([id, d]) => BOTS[id] && (d?.action === "pass" || d?.refused))
    .map(([id, d]) => ({ bot: BOTS[id].name, why: d.refused ? `Not taken: ${d.refused}.` : String(d.reason || "Passed.").slice(0, 280) }));
  const data = {
    edition, day, trades, satOut, spyPct: board.spyPct, paused: Boolean(state.paused),
    standings: board.rows.map((r) => ({ bot: r.name, profit: r.pnl, returnPct: r.returnPct, trades: r.trades, won: r.winRate })),
    started: state.trades.some((t) => t.status !== "void"), dayProfit: trades.reduce((s, t) => s + (t.profit || 0), 0),
  };
  return { ...data, html: recapHtml(data) };
}

const cell = "padding:7px 6px;border-top:1px solid #1E293B;font-size:14px;line-height:1.45;color:#E2E8F0;vertical-align:top;";
const label = "padding:14px 6px 6px;font-size:12px;letter-spacing:1px;color:#94A3B8;font-weight:bold;";
const mono = "font-family:Consolas,Menlo,monospace;text-align:right;white-space:nowrap;";
const table = "width:100%;border-collapse:collapse;";
const muted = (text) => `<span style="color:#94A3B8;">${text}</span>`;
const block = (title, rows) => (rows ? `<tr><td colspan="3" style="${label}">${title}</td></tr>${rows}` : "");

function tradeRow(t) {
  const price = t.entry ? ` at ${t.entry.toFixed(2)}` : "";
  const end = t.exit != null ? `Out at ${t.exit.toFixed(2)}, ${t.ended}.` : "Still open.";
  return `<tr><td colspan="2" style="${cell}"><b>${esc(t.bot)}</b> &middot; ${esc(t.qty)} &times; ${esc(t.contract)}${price}<br>${muted(`${esc(end)} ${esc(t.reason)}`)}</td>`
    + `<td style="${cell}${mono}color:${tone(t.profit)};">${t.profit == null ? "open" : usd(t.profit)}</td></tr>`;
}

function recapHtml({ edition, day, trades, satOut, standings: rows, spyPct, started, dayProfit, paused }) {
  let quiet = "";
  if (!day || (!started && !trades.length && !satOut.length)) quiet = "The contest hasn't started yet. The desk leads pick between 10:00 AM and noon ET on trading days.";
  else if (!trades.length && !satOut.length) quiet = paused ? "New trades are paused." : "No bot made a decision.";
  const when = day ? `${edition === "wrap" ? "Today" : "Last session"}, ${dayName(day)}` : "Starting soon";
  const out = satOut.map((s) => `<tr><td colspan="3" style="${cell}"><b>${esc(s.bot)}</b> ${muted(esc(s.why))}</td></tr>`).join("");
  const board = rows.map((r) => `<tr><td style="${cell}">${esc(r.bot)}</td><td style="${cell}${mono}">${r.trades} trade${r.trades === 1 ? "" : "s"}</td><td style="${cell}${mono}color:${tone(r.profit)};">${usd(r.profit)}</td></tr>`).join("");
  const context = started ? ` Holding SPY over the same time: ${pct(spyPct)}. Fewer than ${RULES.enoughTrades} trades is too few to judge.` : "";
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#0F172A" style="${table}background-color:#0F172A;color:#E2E8F0;font-family:Arial,Helvetica,sans-serif;margin:20px 0;"><tr><td style="padding:18px 14px;">
<div style="font-size:17px;font-weight:bold;color:#FFFFFF;">THE DESK'S PAPER TRADES</div>
<div style="font-size:14px;line-height:1.5;color:#94A3B8;padding-top:4px;">${when} &middot; Simulated trading with fake money, SPY and QQQ options only</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="${table}">
${quiet ? `<tr><td colspan="3" style="${cell}">${quiet}</td></tr>` : ""}${block(`TRADES &middot; <span style="color:${tone(dayProfit)};">${usd(dayProfit)} on the day</span>`, trades.map(tradeRow).join(""))}${block("SAT OUT", out)}${started ? block("STANDINGS SINCE THE START", board) : ""}
</table>
<div style="font-size:12px;line-height:1.5;color:#94A3B8;padding:12px 6px 0;">Each bot started with $${RULES.bankroll.toLocaleString("en-US")} of paper money.${context} No real money is traded. Simulated results differ from real ones and don't predict future results. Not financial advice.</div>
</td></tr></table>`;
}
