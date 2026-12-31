// The Lab's Bots tab: the paper desk's standings, today's decisions and trade list. Everything here is
// read from /api/paper; the owner also gets pause, check now and start over.
import React, { useCallback, useEffect, useState } from "react";
import Bot from "lucide-react/dist/esm/icons/bot.mjs";
import RefreshCw from "lucide-react/dist/esm/icons/refresh-cw.mjs";
import User from "lucide-react/dist/esm/icons/user.mjs";
import { LeadMark } from "./home.jsx";
import { PERSONAS } from "./personas.js";

const money = (v) => `${v < 0 ? "−" : v > 0 ? "+" : ""}$${Math.abs(v).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
const pct = (v) => (v == null ? "—" : `${v < 0 ? "−" : v > 0 ? "+" : ""}${Math.abs(v).toFixed(2)}%`);
const tone = (v) => (v > 0 ? "up" : v < 0 ? "down" : "");
const when = (ts) => new Date(ts).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "2-digit" }) + " ET";
const HOW = { stop: "hit its stop", target: "hit its target", time: "closed at the time limit" };
/** Who set an alert: a desk lead's mark, the scalper's, or yours. */
export const AlertBy = ({ by }) => {
  const name = !by ? "You" : by === "scalper" ? "Scalper" : PERSONAS[by]?.name || "A bot";
  return (
    <span className="alert-by" title={by ? `Set by ${name}` : "Set by you"}>
      {PERSONAS[by] ? <LeadMark id={by} size={18} /> : <span className="bot-mark" aria-hidden="true">{by ? <Bot size={11} /> : <User size={11} />}</span>}
      {name}
    </span>
  );
};
const Mark = ({ id, kind }) => (kind === "lead" ? <LeadMark id={id} size={22} /> : <span className="bot-mark" aria-hidden="true">{kind === "control" ? "?" : <Bot size={13} />}</span>);

export const callPaper = async (op, getToken, extra = {}) => {
  const token = await getToken();
  const res = await fetch("/api/paper", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ op, ...extra }) });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error || `The paper desk answered ${res.status}`);
  return body.data;
};

export const BotsTab = ({ auth, notify, signIn = null }) => {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState("");
  const [sure, setSure] = useState(false);
  const { signedIn, getToken } = auth;
  const load = useCallback(async (op = "status") => {
    if (op !== "status") setBusy(op);
    try { setData(await callPaper(op, getToken)); setError(null); return true; }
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

  if (!signedIn) return <section className="card bots-pad"><h3>Bots</h3><p>Sign in to see the desk leads trade against each other with paper money.</p>{signIn}</section>;
  if (!data) return <section className="card bots-pad"><p role="status">{error || "Loading the paper desk…"}</p>{error && <button className="btn btn-sm" onClick={() => load()}>Try again</button>}</section>;

  const { setup, rows, trades, today, rules, notes, owner } = data;
  const nameOf = (id) => rows.find((r) => r.id === id)?.name || id;
  const kindOf = (id) => rows.find((r) => r.id === id)?.kind;
  const missing = [
    !setup.longs && "Add ALPACA_PAPER_KEY and ALPACA_PAPER_SECRET in Vercel (paper keys only), then redeploy.",
    !setup.schedule && "Add CRON_SECRET in Vercel so the scheduled checks can run, then redeploy.",
    !setup.ai && "Add ANTHROPIC_API_KEY so the desk leads can decide.",
    setup.longs && !setup.shorts && "Optional: add a second paper account (ALPACA_PAPER_KEY_SHORTS and ALPACA_PAPER_SECRET_SHORTS). Without it, a short is skipped when another bot is long the same symbol.",
    ...(data.small || []).map((x) => `Your ${x.side} Alpaca paper account holds $${Math.round(x.equity).toLocaleString("en-US")}. If every bot trades at once it could run out and orders would be refused. Open a new paper account with $250,000 or more and use its keys.`),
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
          <div>
            <h3>Paper trading contest</h3>
            <p>{data.checkedAt ? `Each bot started ${new Date(data.startedAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : "Each bot starts"} with ${rules.bankroll.toLocaleString("en-US")} of paper money and risks {rules.riskPct}% a trade.{" "}
              {data.checkedAt ? `Last checked ${when(data.checkedAt)}.` : "No checks have run yet."}</p>
          </div>
          {data.paused && <span className="chip">PAUSED</span>}
        </div>
        {data.error && <p className="bots-warn" role="alert">The last check failed: {data.error}</p>}
        {owner && missing.map((m) => <p key={m} className="bots-warn">{m}</p>)}
        {!owner && !setup.longs && <p className="bots-warn">The contest hasn't started yet.</p>}
        {owner && (
          <div className="bots-ctl">
            <button className="btn btn-sm" disabled={!!busy || !setup.longs} onClick={() => load("check")}><RefreshCw size={13} className={busy === "check" ? "spin" : ""} /> {busy === "check" ? "Checking…" : "Check now"}</button>
            <button className="btn btn-sm" disabled={!!busy} onClick={() => load(data.paused ? "resume" : "pause")}>{data.paused ? "Resume new trades" : "Pause new trades"}</button>
            <button className={`btn btn-sm ${sure ? "btn-danger" : "btn-ghost"}`} disabled={!!busy} onClick={reset}>{sure ? "Tap again to start over" : "Start over"}</button>
          </div>
        )}
      </section>

      <section className="card bots-pad" aria-label="Standings">
        <h3>Standings</h3>
        <p>Beating the coin flip and simply holding SPY ({pct(data.spyPct)} since the start) is the bar. Under {rules.enoughTrades} trades is too early to judge.</p>
        <div className="bots-scroll no-pull">
          <table className="bots-table">
            <thead><tr><th>Bot</th><th>Profit</th><th>Return</th><th>Trades</th><th>Won</th><th title="Average result as a multiple of the amount risked">Avg R</th><th title="Largest drop from a high point">Worst drop</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td><span className="bots-name"><Mark id={r.id} kind={r.kind} /> {r.name}</span></td>
                  <td className={tone(r.pnl)}>{money(r.pnl)}</td>
                  <td className={tone(r.returnPct)}>{pct(r.returnPct)}</td>
                  <td>{r.trades}{r.early ? "*" : ""}</td>
                  <td>{r.winRate == null ? "—" : `${r.winRate}%`}</td>
                  <td>{r.avgR == null ? "—" : r.avgR.toFixed(2)}</td>
                  <td>{r.drawdownPct ? `${r.drawdownPct.toFixed(1)}%` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="bots-foot">* Too early to judge. Open trades count at their current price. Paper fills are close to real ones, not identical.</p>
      </section>

      <section className="card bots-pad">
        <h3>Today's decisions</h3>
        {Object.entries(today).filter(([, d]) => d.action).length === 0 && <p>None yet. The desk leads decide between 10 AM and noon ET on trading days; the scalper trades when its setup appears.</p>}
        {Object.entries(today).filter(([, d]) => d.action).map(([id, d]) => (
          <div className="bots-row" key={id}>
            <Mark id={id} kind={kindOf(id)} />
            <div><b>{nameOf(id)}</b> <span className="chip">{d.action === "pass" ? "PASSED" : d.refused ? `${d.action.toUpperCase()} · NOT TAKEN` : d.action.toUpperCase()}</span>
              <p>{d.reason}</p>{d.refused && <p className="bots-foot">Not taken: {d.refused}.</p>}</div>
          </div>
        ))}
      </section>

      <section className="card bots-pad">
        <h3>Trades</h3>
        {!trades.length && <p>No trades yet.</p>}
        {trades.map((t) => (
          <div className="bots-row" key={t.id}>
            <Mark id={t.bot} kind={kindOf(t.bot)} />
            <div>
              <b>{nameOf(t.bot)}</b> {t.side} {t.qty} {t.symbol} at {t.entry?.toFixed(2)}
              <span className={`bots-res ${t.status === "closed" ? tone(t.pnl) : ""}`}>{t.status === "closed" ? money(t.pnl) : t.status === "void" ? "not filled" : "open"}</span>
              <p>{t.day} · stop {t.stop.toFixed(2)} · target {t.target.toFixed(2)}{t.status === "closed" ? ` · ${HOW[t.how] || "closed"} at ${t.exit.toFixed(2)}` : ""}{t.note ? ` · ${t.note}` : ""}</p>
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
