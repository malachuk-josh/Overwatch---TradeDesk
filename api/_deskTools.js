// What the desk leads can do in the app while you talk to them — Barnabas's `open_page`, grown into
// a small toolset for the trading desk. Import-only (the leading underscore keeps Vercel from
// routing it).
//
// Every tool here is a client action: the server checks the request against the desk snapshot the
// app sent with this turn, then streams an `action` event that the app carries out at once. Because
// the snapshot lists what actually exists right now (the instruments, the saved theses,
// the live prices), a lead can only open things that are really there, and a request that doesn't
// fit comes back to the model as a tool error it can recover from, instead of a silent no-op.

import { matchSection } from "../src/pageScroll.js";

export const VIEWS = Object.freeze({
  today: "Today — the phone app's home screen (not on a computer): the call, key levels, next event, alerts, Jack's briefing",
  pulse: "Market Pulse — the board, breadth, sector rotation, sentiment",
  news: "News Intel — the wire",
  calendar: "Calendar — economic events and earnings",
  "lab-algo": "Algo Lab — the backtester and live signal",
  "lab-bots": "Bots — the forward test: paper trading by the desk leads and the scalper",
  "lab-thesis": "Thesis Lab — today's thesis and its inputs",
  "library-journal": "Jack's Journal — the published letters",
  "library-theses": "Thesis Archive — every saved thesis",
  "library-scoreboard": "Scoreboard — each desk lead's graded record",
  alerts: "Price alerts panel",
  notes: "Desk notes panel",
  memory: "Memory: what the desk remembers about the trader, and the twenty questions",
  settings: "Desk settings (watchlist, Meet the Team)",
});

const SYMBOL = /^[A-Z][A-Z0-9.\-^=]{0,11}$/;
const ID = /^[A-Za-z0-9_\-:.]{1,80}$/;

const SIDES = ["left", "right", "full"];
const SCROLLS = ["up", "down", "top", "bottom"];
const PANELS = ["alerts", "notes", "memory", "settings"]; // these open over the page, on no side

export const DESK_TOOLS = Object.freeze([
  {
    name: "open_view",
    description: `Open a part of the Overwatch app for the trader when they ask ("show me the calendar", "pull up the scoreboard", "take me to my alerts", "put the news on the right"). Views: ${Object.entries(VIEWS).map(([k, v]) => `${k} (${v})`).join("; ")}.`,
    input_schema: { type: "object", properties: { view: { type: "string", enum: Object.keys(VIEWS) }, side: { type: "string", enum: SIDES, description: "Computers only, when they name a side of split view. full closes split view and shows just this" }, section: { type: "string", description: "A part of that page to scroll to once it's open, when they name one (\"internals regime\")" } }, required: ["view"] },
  },
  {
    name: "scroll_page",
    description: "Scroll the page they're looking at: to a section by its title from nav.sections (\"scroll down to the internals regime\", \"show me the performance card\"), or up, down, to the top or to the bottom. For a section on a page that isn't on screen, use open_view with section instead.",
    input_schema: { type: "object", properties: { section: { type: "string", description: "A title from nav.sections" }, to: { type: "string", enum: SCROLLS }, side: { type: "string", enum: ["left", "right"], description: "Split view only, when they name a side" } } },
  },
  {
    name: "set_instrument",
    description: "Change the Thesis Lab's focus instrument and open the Lab. Use a symbol from nav.instruments in the desk snapshot (e.g. the trader says \"Nasdaq\" → QQQ or NQ, \"Nvidia\" → NVDA).",
    input_schema: { type: "object", properties: { symbol: { type: "string" } }, required: ["symbol"] },
  },
  {
    name: "open_thesis",
    description: "Open a saved thesis in the Thesis Lab. Use an id from nav.theses in the desk snapshot (match by date, instrument, lead or headline).",
    input_schema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
  },
  {
    name: "arm_alert",
    description: "Arm a price alert that pages the trader when price crosses a level. Only when they ask for one. Symbol from the board or nav.instruments; the level in that instrument's own units (an index ETF's price, not futures points).",
    input_schema: {
      type: "object",
      properties: { symbol: { type: "string" }, level: { type: "number" }, note: { type: "string", description: "A few words on why, e.g. 'thesis invalidation'" } },
      required: ["symbol", "level"],
    },
  },
  {
    name: "pin_note",
    description: "Pin a line to the desk note, which feeds the next thesis build. Only when they ask you to note or remember something for the thesis.",
    input_schema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
  },
  {
    name: "refresh_desk",
    description: "Re-sync the live desk data (prices, news, internals) and the Library.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "build_thesis",
    description: "Start building a fresh thesis in the Thesis Lab — it takes about half a minute and appears in the Lab. Only when they ask. Optionally switch the focus instrument first (a symbol from nav.instruments).",
    input_schema: { type: "object", properties: { symbol: { type: "string" } } },
  },
  {
    name: "hand_off",
    description: "The desk intercom: put the trader through to another desk lead, or back to one they were with, when they ask for them (\"let me talk to Professor Lou\", \"pass me back to Jack\", \"what would Mike say?\") or speak to them by name. Say a short line first (\"Here's Lou.\"), then call this. That lead has heard the whole conversation and picks up from here.",
    input_schema: {
      type: "object",
      properties: {
        lead: { type: "string", enum: ["jack", "jesse", "mike", "ptj", "connors"], description: "jack = Jack, jesse = Uncle Jesse, mike = Cousin Mike, ptj = Coach Paul, connors = Professor Lou" },
        question: { type: "string", description: "What the trader wants from them, in the trader's terms. Leave it out if they only asked to be put through." },
      },
      required: ["lead"],
    },
  },
  {
    name: "set_theme",
    description: "Switch the app between its themes: light, dark or graphite.",
    input_schema: { type: "object", properties: { mode: { type: "string", enum: ["light", "dark", "graphite"] } }, required: ["mode"] },
  },
]);

const str = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const fail = (message) => ({ ok: false, result: message });
const done = (action, result) => ({ ok: true, action, result });

/** The live price of a symbol in this turn's snapshot, if the board has it. */
function livePrice(context, symbol) {
  const row = (Array.isArray(context?.board) ? context.board : []).find((r) => r?.s === symbol);
  const px = Number(row?.px);
  return Number.isFinite(px) && px > 0 ? px : null;
}

const navList = (context, key) => (Array.isArray(context?.nav?.[key]) ? context.nav[key] : []);
const instrumentSymbols = (context) => navList(context, "instruments").map((i) => String(i?.s || i || "").toUpperCase()).filter(Boolean);

/**
 * Check one tool call against this turn's snapshot. Returns { ok, action?, result }: `action` is what
 * the app carries out; `result` is what the model reads back.
 */
export function runDeskTool(name, input, { context, lead, handoff }) {
  const args = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  switch (name) {
    case "open_view": {
      const view = str(args.view, 40);
      if (!Object.hasOwn(VIEWS, view)) return fail(`Unknown view "${view}". Use one of: ${Object.keys(VIEWS).join(", ")}.`);
      if (view === "today" && context?.nav?.today === false) return fail("Today is only in the phone app. On a computer, open pulse for the board or lab-thesis for the call.");
      const side = SIDES.includes(args.side) && !PANELS.includes(view) ? args.side : "";
      if (side && side !== "full" && !context?.nav?.canSplit) return fail("This screen is too narrow for split view. Open it without a side.");
      const section = PANELS.includes(view) ? "" : str(args.section, 60);
      return done({ action: "view", view, ...(side && { side }), ...(section && { section }) }, `Opened ${VIEWS[view].split(" — ")[0]}${side === "full" ? " full screen" : side ? ` on the ${side}` : ""}${section ? ` and scrolling to "${section}" if that page has it` : ""}.`);
    }
    case "scroll_page": {
      const listed = context?.nav?.sections;
      const sides = Array.isArray(listed) ? { "": listed } : { left: listed?.left || [], right: listed?.right || [] };
      const split = !Array.isArray(listed) && Boolean(listed);
      const side = split && ["left", "right"].includes(args.side) ? args.side : "";
      const asked = str(args.section, 80);
      if (!asked) {
        if (!SCROLLS.includes(args.to)) return fail("Say where to scroll: a section, or up, down, top or bottom.");
        return done({ action: "scroll", to: args.to, ...(side && { side }) }, "Scrolled.");
      }
      for (const [s, titles] of Object.entries(sides)) {
        if (side && s !== side) continue;
        const section = matchSection(asked, titles.map((t) => str(t, 60)));
        if (section) return done({ action: "scroll", section, ...(s && { side: s }) }, `Scrolled to ${section}.`);
      }
      return fail(`"${asked}" isn't on screen. On screen: ${Object.entries(sides).map(([s, t]) => `${s ? `${s}: ` : ""}${t.map((x) => str(x, 60)).join(", ") || "nothing"}`).join("; ")}. If it's on another page, use open_view with that section.`);
    }
    case "set_instrument": {
      const symbol = str(args.symbol, 12).toUpperCase();
      const known = instrumentSymbols(context);
      if (!SYMBOL.test(symbol) || !known.includes(symbol)) return fail(`"${symbol}" isn't a Lab instrument. Choose from: ${known.join(", ") || "(none listed)"}.`);
      return done({ action: "instrument", symbol }, `The Lab's focus is now ${symbol}.`);
    }
    case "open_thesis": {
      const id = str(args.id, 80);
      const entry = navList(context, "theses").find((e) => e?.id === id);
      if (!ID.test(id) || !entry) return fail(`No saved thesis with id "${id}". Use an id from nav.theses.`);
      return done({ action: "thesis", id }, `Opened: ${String(entry.headline || entry.h || id).slice(0, 120)}.`);
    }
    case "arm_alert": {
      const symbol = str(args.symbol, 12).toUpperCase();
      const level = Number(args.level);
      const onBoard = (Array.isArray(context?.board) ? context.board : []).some((r) => r?.s === symbol);
      if (!SYMBOL.test(symbol) || (!onBoard && !instrumentSymbols(context).includes(symbol))) return fail(`"${symbol}" isn't on the board or in the Lab's instruments.`);
      if (!Number.isFinite(level) || level <= 0) return fail("The level must be a positive price.");
      // The audit's units trap: NQ points read onto QQQ. A level nowhere near the live price is
      // almost always the wrong instrument's units, so say so instead of arming a dud.
      const px = livePrice(context, symbol);
      if (px && (level < px * 0.5 || level > px * 2)) return fail(`${level} is far from ${symbol}'s live price of ${px}. Check you're using ${symbol}'s own units.`);
      const note = str(args.note, 60);
      const dir = px ? (level >= px ? "above" : "below") : null;
      return done({ action: "alert", symbol, level, note }, `Armed: ${symbol} ${dir ? `${dir} ` : "at "}${level}${px ? ` (live ${px})` : ""}.`);
    }
    case "pin_note": {
      const text = str(args.text, 200).replace(/\s+/g, " ");
      if (!text) return fail("Nothing to pin.");
      return done({ action: "note", text }, "Pinned to the desk note.");
    }
    case "refresh_desk":
      return done({ action: "refresh" }, "Refresh started; fresh data lands in a few seconds.");
    case "build_thesis": {
      const blocked = str(context?.nav?.thesisBlocked, 300);
      if (blocked) return fail(`Can't build right now: ${blocked}`);
      const symbol = str(args.symbol, 12).toUpperCase();
      if (symbol && !instrumentSymbols(context).includes(symbol)) return fail(`"${symbol}" isn't a Lab instrument. Choose from: ${instrumentSymbols(context).join(", ")}.`);
      return done({ action: "build", ...(symbol ? { symbol } : {}) }, `Thesis build started${symbol ? ` on ${symbol}` : ""}; it lands in the Lab in about half a minute.`);
    }
    case "hand_off": {
      const to = str(args.lead, 20);
      if (!["jack", "jesse", "mike", "ptj", "connors"].includes(to)) return fail("Unknown desk lead.");
      if (to === lead) return fail("You're already the one talking.");
      if (handoff) return fail("They were just put through to you. Answer them yourself.");
      return done({ action: "handoff", lead: to, question: str(args.question, 300) }, "Handed over. Say nothing more.");
    }
    case "set_theme": {
      const mode = ["light", "dark", "graphite"].includes(args.mode) ? args.mode : "";
      if (!mode) return fail("Mode must be light, dark or graphite.");
      return done({ action: "theme", mode }, `Switched to the ${mode} theme.`);
    }
    default:
      return fail(`Unknown tool ${name}.`);
  }
}
