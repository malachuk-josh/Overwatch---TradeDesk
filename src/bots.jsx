// The Lab's Bots tab: the paper desk's standings, today's decisions and trade list. Everything here is
// read from /api/paper; the owner also gets pause, check now and start over.
import React, { useCallback, useEffect, useState } from "react";
import Bot from "lucide-react/dist/esm/icons/bot.mjs";
import RefreshCw from "lucide-react/dist/esm/icons/refresh-cw.mjs";
import User from "lucide-react/dist/esm/icons/user-round.mjs";
import Users from "lucide-react/dist/esm/icons/users.mjs";
import { LeadMark } from "./home.jsx";
import { PERSONAS } from "./personas.js";
import { PnlCalendar } from "./pnlCalendar.jsx";
import { marketSession } from "./marketHours.js";
import { pushIsOn, pushProblem, turnPushOff, turnPushOn } from "./push.js";

const money = (v) => `${v < 0 ? "−" : v > 0 ? "+" : ""}$${Math.abs(v).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
const cash = (v) => v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = (v) => (v == null ? "—" : `${v < 0 ? "−" : v > 0 ? "+" : ""}${Math.abs(v).toFixed(2)}%`);
const tone = (v) => (v > 0 ? "up" : v < 0 ? "down" : "");
const when = (ts) => new Date(ts).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "2-digit" }) + " ET";
const HOW = { stop: "stopped out", target: "hit its target", time: "sold at the end of the day", floor: "lost half its value", desk: "closed by the desk", held: "held as long as the rules allow", earnings: "sold before its earnings report" };
const ORDER = { market: ["MKT", "Market order"], limit: ["LMT", "Limit order"], stop: ["STP", "The safety stop: a stop order, which sells at the market once it's hit"], stop_limit: ["STP LMT", "Stop-limit order"] };
/** The kind of order that filled, as the broker recorded it. */
const OrderType = ({ type }) => ORDER[type] ? <span className="bots-ord" title={ORDER[type][1]}>{ORDER[type][0]}</span> : null;
const CALL = { pass: "PASSED", long: "CALL", short: "PUT", hold: "HOLDING", close: "CLOSED", trade: "TRADED" };
const fillTime = (at) => new Date(at).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" });
const shortDay = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
/** Calendar days to expiration: from today while a trade is open, from the day it was opened once it's over. */
const dte = (t, today) => Math.round((Date.parse(t.expiry) - Date.parse(["closed", "void"].includes(t.status) ? t.day : today)) / 864e5);
/** Who set an alert: a desk lead's mark, the scalper's, or yours. */
export const AlertBy = ({ by }) => {
  const name = !by ? "You" : PERSONAS[by]?.name || { scalper: "Scalper", swing: "Swing Trader" }[by] || "A bot";
  return (
    <span className="alert-by" title={by ? `Set by ${name}` : "Set by you"}>
      {PERSONAS[by] ? <LeadMark id={by} size={18} /> : <span className="bot-mark" aria-hidden="true">{by ? <Bot size={11} /> : <User size={11} />}</span>}
      {name}
    </span>
  );
};
const Mark = ({ id, kind }) => (kind === "lead" ? <LeadMark id={id} size={22} /> : <span className="bot-mark" aria-hidden="true">{kind === "desk" ? <Users size={13} /> : <Bot size={13} />}</span>);

export const callPaper = async (op, getToken, extra = {}) => {
  const token = await getToken();
  const res = await fetch("/api/paper", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ op, ...extra }) });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error || `The paper desk answered ${res.status}`);
  return body.data;
};

/** A small line in the account's corner. Each one is drawn to its own scale. */
const Spark = ({ line, ...rest }) => {
  const low = Math.min(...line), span = Math.max(...line) - low;
  const points = line.map((v, i) => `${((i / (line.length - 1)) * 116 + 2).toFixed(1)},${(span ? 26 - ((v - low) / span) * 24 : 14).toFixed(1)}`).join(" ");
  return <svg viewBox="0 0 120 28" {...rest}><polyline points={points} /></svg>;
};

/** What the account is worth right now, with a line since the test began and the latest session's change. */
const AccountValue = ({ first, getToken }) => {
  const [acct, setAcct] = useState(first);
  useEffect(() => { if (first) setAcct(first); }, [first]);
  useEffect(() => {
    let last = Date.now(), asking = false;
    const id = setInterval(async () => {
      if (asking || document.visibilityState !== "visible" || Date.now() - last < (marketSession().tone === "live" ? 9_500 : 59_500)) return;
      asking = true; last = Date.now();
      try { const next = (await callPaper("account", getToken)).account; if (next) setAcct((was) => (next.since < was?.since ? was : next)); /* a late answer from before starting over */ } catch { /* keep the last value */ }
      asking = false;
    }, 2_000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!acct) return null;
  const { value, change, changePct, day, line } = acct;
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  return (
    <div className="bots-acct" aria-label="Account balance">
      <b>${cash(value)}</b>
      <Spark className={tone(value - line[0])} line={line} aria-hidden="true" />
      <span className={tone(change)}>{change ? (change < 0 ? "−" : "+") : ""}${cash(Math.abs(change))} ({pct(changePct)}) {!day || day === today ? "today" : shortDay(day)}</span>
    </div>
  );
};

/** The notifications switch. It is per device: turning it on here doesn't touch your other ones. */
const PushSwitch = ({ getToken, notify }) => {
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(true);
  const problem = pushProblem();
  useEffect(() => {
    pushIsOn(getToken).then(setOn, () => {}).finally(() => setBusy(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const flip = async (want) => {
    setBusy(true);
    try { await (want ? turnPushOn : turnPushOff)(getToken); setOn(want); notify?.(want ? "Notifications are on for this device." : "Notifications are off for this device.", "ok"); }
    catch (e) { notify?.(e.message, "err"); }
    finally { setBusy(false); }
  };
  return (
    <label className="op-feed">
      <input type="checkbox" role="switch" checked={on} disabled={busy || (!!problem && !on)} onChange={(e) => flip(e.target.checked)} />
      <span><b>Trade notifications</b> — {problem || "this device is told when a bot opens or closes a trade."}</span>
    </label>
  );
};

export const BotsTab = ({ auth, notify, theme, signIn = null }) => {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState("");
  const [sure, setSure] = useState(false);
  const { signedIn, getToken } = auth;
  const load = useCallback(async (op = "status") => {
    if (op !== "status") setBusy(op);
    try {
      const next = await callPaper(op, getToken);
      setData(next); setError(null);
      if (op === "check") notify?.(`${next.broker ? "Alpaca is connected. " : ""}${next.checked || "Check finished."}`, "ok");
      return true;
    }
    catch (e) { if (op === "status") setError(e.message); else notify?.(e.message, "err"); return false; }
    finally { setBusy(""); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!signedIn) return undefined;
    load();
    const id = setInterval(() => { if (document.visibilityState === "visible") load(); }, 60_000);
    return () => clearInterval(id);
  }, [signedIn, load]);

  if (!signedIn) return <section className="card bots-pad"><h3>Bots</h3><p>Sign in to see the desk's bots trade paper money.</p>{signIn}</section>;
  if (!data) return <section className="card bots-pad"><p role="status">{error || "Loading the paper desk…"}</p>{error && <button className="btn btn-sm" onClick={() => load()}>Try again</button>}</section>;

  const { setup, rows, trades, today, rules, notes, owner, notebooks = [] } = data;
  const nameOf = (id) => rows.find((r) => r.id === id)?.name || id;
  const kindOf = (id) => rows.find((r) => r.id === id)?.kind;
  // Anything still open, or sold today, belongs with today's, whenever it was opened.
  const etDay = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const isCurrent = (t) => t.day === etDay || t.exitAt?.startsWith(etDay) || !["closed", "void"].includes(t.status);
  const current = trades.filter(isCurrent), earlier = trades.filter((t) => !isCurrent(t));
  const calls = Object.entries(today).filter(([, d]) => d.action);
  const callOf = (id) => calls.find(([bot]) => bot === id)?.[1];
  const decision = (d) => (
    <>
      {d.moves?.length ? null : <span className="chip">{CALL[d.action]}{d.refused ? " · NOT TAKEN" : ""}</span>}
      <p>{d.reason}</p>
      {d.moves?.map((m, i) => <div key={i} className="bots-move"><span className="chip">{m.symbol} {CALL[m.action]}{m.refused ? " · NOT TAKEN" : ""}</span><p>{m.reason}{m.refused && ` Not taken: ${m.refused}.`}</p></div>)}
      {!d.moves?.length && d.refused && <p className="bots-foot">Not taken: {d.refused}.</p>}
      {d.views && (
        <details className="bots-views">
          <summary>What each lead said</summary>
          {d.views.map((v, i) => <p key={i}><b>{nameOf(v.id)}</b> · {v.view}{v.symbol ? ` ${v.symbol}` : ""}, conviction {v.conviction} of 5. {v.case}</p>)}
        </details>
      )}
    </>
  );
  const tradeRow = (t, call) => (
    <div className="bots-row" key={t.id}>
      <Mark id={t.bot} kind={kindOf(t.bot)} />
      <div>
        <span className={`bots-res ${tone(t.status === "closed" ? t.pnl : t.openPnl)}`}>{t.status === "closed" ? money(t.pnl) : t.status === "void" ? "not filled" : t.status === "submitting" ? "waiting to fill" : t.openPnl == null ? "open" : `${money(t.openPnl)} open`}</span>
        <b>{nameOf(t.bot)}</b> {t.qty} × <b>{t.symbol} {t.strike} {t.side === "long" ? "call" : "put"}</b> at {t.entry?.toFixed(2)} <b className="nowrap">{dte(t, etDay)} DTE</b>
        {["open", "closing", "closed"].includes(t.status) && <p className="bots-times">Filled {t.entryAt ? `${fillTime(t.entryAt)} ET` : shortDay(t.day)} at <b>{t.entry?.toFixed(2)}</b><OrderType type={t.entryType} /></p>}
        {t.status === "closed" && <p className="bots-times">Sold {t.exitAt && `${fillTime(t.exitAt)} ET`} at <b>{t.exit.toFixed(2)}</b><OrderType type={t.exitType} /></p>}
        {t.status === "submitting" && <p>Order sent {shortDay(t.day)}. Alpaca hasn't filled it yet.</p>}
        {t.status === "void" && <p>Order sent {shortDay(t.day)}, never filled.</p>}
        <p>Expires {shortDay(t.expiry)} · {t.symbol} stop {t.stop.toFixed(2)}, target {t.target.toFixed(2)}{t.status === "closed" ? ` · ${HOW[t.how] || "closed"}` : ""}{t.note ? ` · ${t.note}` : ""}</p>
        {call && <div className="bots-call">Today's call {decision(call)}</div>}
      </div>
    </div>
  );
  // The same trade as one day saw it: what it made that day, and its sale only if that's the day it was sold.
  const dayRow = (t) => {
    const all = t.status === "closed" ? t.pnl : t.openPnl;
    return (
      <div className="bots-row" key={t.id}>
        <Mark id={t.bot} kind={kindOf(t.bot)} />
        <div>
          <span className={`bots-res ${tone(t.dayPnl)}`}>{money(t.dayPnl)}{t.held ? " open" : ""}</span>
          <b>{nameOf(t.bot)}</b> {t.qty} × <b>{t.symbol} {t.strike} {t.side === "long" ? "call" : "put"}</b>
          <p className="bots-times">Filled {t.entryAt ? `${fillTime(t.entryAt)} ET` : shortDay(t.day)} at <b>{t.entry?.toFixed(2)}</b><OrderType type={t.entryType} /></p>
          {!t.held && <p className="bots-times">Sold {t.exitAt && `${fillTime(t.exitAt)} ET`} at <b>{t.exit?.toFixed(2)}</b><OrderType type={t.exitType} /> · {HOW[t.how] || "closed"}{t.r != null && ` · ${t.r.toFixed(2)}R`}</p>}
          <p>Expires {shortDay(t.expiry)} · {t.symbol} stop {t.stop.toFixed(2)}, target {t.target.toFixed(2)}{t.note ? ` · ${t.note}` : ""}</p>
          {all != null && Math.round(all) !== Math.round(t.dayPnl) && <p>The whole trade {t.status === "closed" ? "made" : "so far"}: <b className={tone(all)}>{money(all)}</b></p>}
          {t.reason && <p>{t.reason}</p>}
        </div>
      </div>
    );
  };
  const missing = [
    !setup.broker && `This site can't see ${(setup.missing || ["ALPACA_PAPER_KEY", "ALPACA_PAPER_SECRET"]).join(" or ")}. In Vercel, check the name is exactly that and that Production is ticked, then redeploy.${setup.similar?.length ? ` It does see ${setup.similar.join(", ")}.` : ""}`,
    !setup.schedule && "Add CRON_SECRET in Vercel so the scheduled checks can run, then redeploy.",
    !setup.ai && "Add ANTHROPIC_API_KEY so the desk leads can decide.",
    !setup.options && "Your Alpaca paper account isn't allowed to buy options. In Alpaca, open Account, then Configure, and set options trading to level 2 or higher.",
  ].filter(Boolean);
  const reset = async () => {
    if (!sure) { setSure(true); setTimeout(() => setSure(false), 4000); return; }
    setSure(false);
    if (await load("reset")) notify?.("Started a new record. The old one is kept.", "ok");
  };

  return (
    <div className="bots">
      <section className="card bots-pad">
        <div className="bots-head">
          <h3>Forward test {data.paused && <span className="chip">PAUSED</span>}</h3>
          <AccountValue first={data.account} getToken={getToken} />
          <p>{data.checkedAt ? `Running since ${new Date(data.startedAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}. ` : ""}The bots trade paper money, only buy SPY and QQQ options, and risk about {rules.riskPct}% a trade. The swing trader can hold five trades at once: up to four on 20 stocks, mostly big tech and AI, and one on SPY or QQQ.{" "}
            {data.checkedAt ? `Last checked ${when(data.checkedAt)}.` : "No checks have run yet."}</p>
        </div>
        {data.error && <p className="bots-warn" role="alert">The last check failed: {data.error}</p>}
        {owner && missing.map((m) => <p key={m} className="bots-warn">{m}</p>)}
        {!owner && !setup.broker && <p className="bots-warn">The forward test hasn't started yet.</p>}
        {(owner || data.spyLine) && (
          <div className="bots-ctl">
            {owner && <>
            <button className="btn btn-sm" disabled={!!busy || !setup.broker} onClick={() => load("check")}><RefreshCw size={13} className={busy === "check" ? "spin" : ""} /> {busy === "check" ? "Checking…" : "Check now"}</button>
            <button className="btn btn-sm" disabled={!!busy} onClick={() => load(data.paused ? "resume" : "pause")}>{data.paused ? "Resume new trades" : "Pause new trades"}</button>
            <button className={`btn btn-sm ${sure ? "btn-danger" : "btn-ghost"}`} disabled={!!busy} onClick={reset}>{sure ? "Tap again to start over" : "Start over"}</button>
            </>}
            {data.spyLine && <span className={`bots-spy ${tone(data.spyPct)}`} title={`Just holding SPY: ${pct(data.spyPct)} since the start`}><Spark line={data.spyLine} role="img" aria-label={`Just holding SPY: ${pct(data.spyPct)} since the start`} /></span>}
          </div>
        )}
        {owner && <PushSwitch getToken={getToken} notify={notify} />}
      </section>

      <section className="card bots-pad" aria-label="Performance">
        <h3>Performance</h3>
        <p>The bar is simply holding SPY ({pct(data.spyPct)} since the start).</p>
        <div className="bots-scroll no-pull" onScroll={(e) => e.currentTarget.toggleAttribute("data-slid", e.currentTarget.scrollLeft > 0)}>
          <table className="bots-table">
            <thead><tr><th>Bot</th><th>Symbol</th><th>Bias</th><th>Profit</th><th>Return</th><th>Trades</th><th>Won</th><th title="Average result as a multiple of the amount risked">Avg R</th><th title="Largest drop from a high point">Worst drop</th></tr></thead>
            <tbody>
              {rows.map((r) => {
                // Each open trade gets its own line, the first beside the bot's name, and its closed trades share the last one. With nothing open, the bias is its latest decision.
                const shut = r.pnl - (r.openPnl || 0), shutPct = (shut / rules.bankroll) * 100;
                const lines = [...(r.positions || [])];
                if (!lines.length) lines.push({ side: r.lastBias, pnl: r.pnl, returnPct: r.returnPct });
                else if (r.closed) lines.push({ closed: true, pnl: shut, returnPct: shutPct });
                return lines.map((p, i) => (
                  <tr key={`${r.id}${i}`} className={i ? "bots-pos" : undefined}>
                    <td>{i ? null : <span className="bots-name"><Mark id={r.id} kind={r.kind} /> {r.name}</span>}</td>
                    <td>{p.closed ? <span className="bots-sum">Closed</span> : p.symbol || "—"}</td>
                    <td>{p.side ? <span className={`bias-pill ${p.side}`}>{{ long: "Long", short: "Short", pass: "Pass" }[p.side]}</span> : p.closed ? "" : "—"}</td>
                    <td className={tone(p.pnl)}>{p.pnl == null ? "—" : money(p.pnl)}</td>
                    <td className={tone(p.returnPct)}>{pct(p.returnPct)}</td>
                    {i ? <td colSpan={4} /> : <>
                      <td>{r.trades}{r.open ? "*" : ""}</td>
                      <td>{r.winRate == null ? "—" : `${r.winRate}%`}</td>
                      <td>{r.avgR == null ? "—" : r.avgR.toFixed(2)}</td>
                      <td>{r.drawdownPct ? `${r.drawdownPct.toFixed(1)}%` : "—"}</td>
                    </>}
                  </tr>
                ));
              })}
            </tbody>
          </table>
        </div>
        <p className="bots-foot">* Includes trades still open.</p>
      </section>

      <section className="card bots-pad">
        <h3>Today's decisions / Open trades</h3>
        <p className="bots-foot">{calls.length ? "Leads decide alone. Jack makes the swing trade calls." : "No decisions yet today. Leads decide 10 AM to noon ET."} Swing trades open between 10 AM and 2 PM ET.</p>
        {/* A bot's call sits under its newest trade here, or on its own row when it has none. */}
        {current.map((t, i) => tradeRow(t, current.findIndex((x) => x.bot === t.bot) === i && callOf(t.bot)))}
        {calls.filter(([id]) => !current.some((t) => t.bot === id)).map(([id, d]) => (
          <div className="bots-row" key={id}><Mark id={id} kind={kindOf(id)} /><div><b>{nameOf(id)}</b> {decision(d)}</div></div>
        ))}
      </section>

      <PnlCalendar start={{ desk: rules.account, bot: rules.bankroll }} days={data.profitDays || {}} rows={rows} today={etDay} theme={theme} row={dayRow} load={async (day) => (await callPaper("day", getToken, { day })).trades} />

      {earlier.length > 0 && (
        <section className="card bots-pad">
          <h3>Earlier trades</h3>
          {earlier.map((t) => tradeRow(t))}
        </section>
      )}

      <section className="card bots-pad">
        <h3>Notebooks</h3>
        <p className="bots-foot">What each desk lead is working on, and the desk's swing trades. Each adds an entry every trading day, keeps the last five days, and is read before the next decision.</p>
        {!notebooks.length && <p>Empty until the leads make their first decisions.</p>}
        {notebooks.map((n) => (
          <div className="bots-row" key={n.id}>
            <Mark id={n.id} kind={kindOf(n.id)} />
            <div>
              <b>{nameOf(n.id)}</b>
              {[...n.entries].reverse().map((e) => <p key={e.day} style={{ whiteSpace: "pre-line", overflowWrap: "anywhere" }}><span className="bots-foot">{shortDay(e.day)}</span>{"\n"}{e.text}</p>)}
            </div>
          </div>
        ))}
      </section>

      {owner && notes.length > 0 && (
        <section className="card bots-pad">
          <h3>Desk log</h3>
          {notes.map((n, i) => <p key={i} className="bots-foot">{when(n.at)} · {nameOf(n.bot)}: {n.text}</p>)}
        </section>
      )}
    </div>
  );
};
