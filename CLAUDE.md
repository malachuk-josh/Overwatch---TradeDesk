# Overwatch — Daily Bias Desk

## Project Overview
React + Vite trading intelligence dashboard. Fetches live market data, synthesizes a daily thesis, and generates a newsletter.

## Architecture

```
/src/App.jsx              React frontend (all UI components)
/api/desk.js              Vercel serverless API handler
/api/archive/ingest.js    POST — authenticated newsletter ingest
/api/archive/index.js     GET  — list archived newsletters (metadata)
/api/archive/[id].js      GET  — serve stored HTML as standalone page
/api/paper.js             Paper trading bots: scheduled run + status (see below)
/api/voice.js             Voice desk: talk to the desk leads (op-routed; see below)
/src/personas.js          The five desk leads as the app shows them: name, style, mark, colour
/api/_personas.js         The same leads plus their character prompts (server-only, import-only)
/src/marketHours.js       When US markets trade: holidays and early closes worked out by rule, for app and server
/src/homeLogic.js         Pure logic for Today, the bias strip, the briefing and the track record
/src/home.jsx             Those screens: TodayTab, BiasStrip, LevelSheet, BriefingPlayer, TrackRecordCard
/api/_deskTools.js        The app actions the desk leads can take by voice (import-only)
/api/_deskReads.js        What the leads can look up by voice: paper trading, feeds, Library (import-only)
/api/_deskMemory.js       What the desk remembers about the trader, and how it learns (import-only)
/src/memory.jsx           The Memory tab in Settings: the twenty questions and the notes
/src/DeskTalk.jsx         Always-on voice layer (live bar + panel, nav mic) + /src/voice/ audio engine
```

Vercel's Hobby plan allows 12 serverless functions per project. Every non-underscored `.js`
file under `api/` counts, so new server work goes into an existing function or an op-routed one
like `api/voice.js`; helpers and tests in `api/` must start with `_`.

### Voice desk (`/api/voice?op=`)

Ported from the Barnabas voice harness: speech-to-text in the browser, one streamed chat turn per
utterance (NDJSON), sentence-by-sentence text-to-speech in each lead's own voice. The server owns
every prompt — the client names a lead by id and never sends prompt text. All ops require a
signed-in Clerk session and are rate-limited.

| Op | Method | Purpose |
|----|--------|---------|
| `status` | GET | What's configured (no keys or voice ids) |
| `chat` | POST | One turn with a desk lead, streamed as NDJSON |
| `tts` | POST | One sentence in the lead's ElevenLabs voice (MP3) |
| `stt-token` | GET | 60-second Deepgram token + vocabulary boosts |
| `mic` | GET | Six seconds into Deepgram listening, the browser reports how far it got (logged; never words) |
| `memory` / `memory-edit` | GET / POST | Read, or change, what the desk remembers about you |
| `learn` | POST | The conversation went quiet: update the notes |
| `filler` | GET | A short "Mm." in the lead's voice, cached in Redis |

The conversation lives above the pages, as in Barnabas: `DeskTalk` is mounted once (portaled to
`<body>`), the raised mic in the centre of the phone's bottom nav and the desktop header's "Talk to
Jack" button start it with one tap (`src/voice/talkStore.js`), and a slim bar keeps it running while
you browse. The mic has two modes, chosen per device (`overwatch:talk:mode`): walkie-talkie, the
default, where each turn ends when you stop talking and the mic closes; and hands-free, where the
mic stays open between replies (with `DEEPGRAM_API_KEY`, talking over a lead interrupts; on the
device's own recognition the mic closes while the lead talks and reopens after). Hands-free lets go
after three quiet minutes on a phone and an hour on a computer, where it keeps running while you use other apps;
the browser asks before the page closes on it, and a dropped listening connection reopens by itself. Leads can work the app with the tools in `api/_deskTools.js` (open a view or sub-tab,
change the Lab instrument, open a saved thesis or brief, arm an alert, pin a note, refresh, build a
thesis, switch theme, hand off to another lead). The server checks every call against the `nav`
section of the snapshot the app sends with each turn and streams accepted ones as `action` events;
`talkActionsRef` in `App.jsx` carries them out. A new tool needs both halves.

The panel's expand button (`big` in `DeskTalk.jsx`) fills the height of the screen and puts the settings away. The transcript follows the newest line only
while you're at the bottom (`atEnd`), so a reply never pulls you away from something you scrolled up to read.

The leads can also read the app: `api/_deskReads.js` gives them the forward test, the live feeds, the
Library, letters, algorithm signals and saved settings, from the same records the screens use. It is read-only and
runs on the server. When a screen gains data worth asking about, add it there.
What a card means lives in `src/cardHelp.js`, read by its info icon and by the leads; how the desk's own figures are worked out is `internalsMath` in `api/desk.js`, so change it with the formula. The snapshot stays small.

Every turn carries the market clock (`api/_marketClock.js`): the New York date, whether stocks and futures are open, the last session and
the next one, from the server's clock and `src/marketHours.js`. Feeds stamp a price with when it was fetched, so outside trading hours
`dateSnapshot` marks each price with the session it is `from`, and flags headlines that came out after markets last traded
(`notTradedYetBy`). A price from the last saved copy (feed down) says when it was saved, and sample prices are never sent. `read_market` does the same. Give any new price or dated item the leads can see the same treatment, and never pass a fetch time as a price's time.

The first message of a conversation is marked as the opening (`opening` in `latestUserContent`): a hello gets one short sentence, a question gets
its answer, and the market rundown comes only when asked for.

The desk shares one conversation. Each reply carries who said it (`by`), and `sanitizeHistory` shows a lead what the
others said as lines they overheard, never as their own words. A hand-off sends the next lead a turn with `handoff`
(who passed the trader over), so they speak first; they can't pass the trader straight on.

The desk remembers the trader (`api/_deskMemory.js`): at most 40 one-line notes on the account, shared by all five leads
and read before every reply. Turns are parked in Redis, and when the conversation ends, is quiet for five minutes, or the app
next opens, one Sonnet call returns the changes and the parked turns are deleted. Under 20 words makes no call. Off the record
parks nothing. Twenty questions (`QUESTIONS`) are what the desk most needs to know: an answer is a note whose id is the
question's, so keep the ids stable. The server offers Jack one a day at most (`questionForToday`), never in his first reply; "Get to know me" on the Memory tab has him go through the open ones.
The trader reads and edits it all on Settings' Memory tab. `isSecret` is checked in code before any note is stored. Never show these notes to the paper trading bots or
the Thesis Lab without the owner asking: it would change the forward test.

With only `ELEVENLABS_API_KEY` set, the server picks a distinct voice per lead from the account's
library (never a cloned voice) and caches the pick in Redis for a day. Jack uses the voice the owner chose
(`CHOSEN_VOICES`) when the library has it. A lead's own
`ELEVENLABS_VOICE_*` id, then `ELEVENLABS_VOICE_ID`, take precedence.

An iPhone page that declares its sound "playback" (`setAudioSession` in `src/voice/listeners.js`, which gets the
voices past the silent switch) is refused the microphone, so it's set to "play-and-record" before the mic is asked
for and while one is open or held. Set it only through that function. On a computer, three near-silent seconds
make the listener try the other microphones and keep the one that hears you (`openSpares`), unless you picked one in
the conversation panel.

`status` opens a real Deepgram connection (`api/_deepgram.js`, at most every ten minutes) and logs the answer;
if Deepgram refuses it, the app uses the browser's own recognition.

### Today and the desk's call

Today is on phones only (760px and under), where it's the landing tab on the first open of each day (ET); a refresh keeps the
tab you were on. A computer has no Today: it opens in split view, Market Pulse beside the Lab's Bots page (`startLayout`), until its owner turns split view off.
The snapshot's `nav.screen` tells the leads what's on each side, and `open_view` takes a `side`; `nav.sections` lists the card titles read off the screen, for `scroll_page`
(`src/pageScroll.js`), so give a new card a `.card-title` or an `h3`; each side keeps its own Lab and
Library page (`subKey`). `src/layout.js` holds these rules; each device remembers its own tabs, split view and theme, and graphite is the theme for a new visitor.
`currentCall` picks the newest real thesis and says whether it was made today: an older one is always
labelled "last call" and never tinted, and samples never count. Price levels open one sheet (alert,
pin, ask Jack) through `useLevelSheet()`; use it wherever a new level appears. The accent colour (blue; orange in graphite) means "you can
press this": show state and direction with other colours.

### Themes and the header menu

Three themes: dark, light and graphite (`src/theme.js`; the id is also the CSS class). Colours are tokens in `src/styles.css`:
use `var(--brass)`, `var(--acc2)`, `rgba(var(--bull-rgb),.4)` and so on, never a literal blue, green or red, and `soft(C.bull, 40)`
for see-through inline colours. The nav, talk layer and sheets are portaled, so each takes `themeClass(theme)` itself. In graphite
the accent is orange, so "you can press this" is orange there. Its cards, header, bottom bar, talk panel and drawers are glass over soft pools of light on a near-black page, and turn solid when
the device asks for reduced transparency; a card inside a card is a plain shaded inset. TradingView widgets only do light or dark; graphite uses dark.

Alerts, search, notes, theme and settings live in `HeaderMenu`, the three-dot button at the far right on phones and desktop, after
the account logo. Its badge shows armed or hit alerts.

### Nav badges mean "new since you last looked"

A tab's badge counts items that arrived since the tab was last open (`useUnseen` in `App.jsx`,
`src/unseen.js`), and opening the tab clears it. News counts headlines, Calendar counts events and
the Library counts Jack's Journal letters. Never show a total there.

### Refreshing

Desktop has a Refresh button that re-pulls the feeds and the library. Phones have no button: pulling
down from the top of the page reloads the app (`usePullToRefresh` in `App.jsx`, `src/pullRefresh.js`),
which also picks up a new release. Give any new drag surface the `no-pull` class.
Syncing never shows a pop-up, on any device, whether it works or fails; keep it that way. The Refresh button,
the cards' feed badges and the retry box on an empty page say what happened.

Prices refresh every couple of minutes on every page, because alerts are checked against them; the other feeds refresh only while
Pulse or Today is on screen, on either side of split view. Every armed alert's symbol is priced (`alertSymbols` in `src/botAlerts.js`)
but kept off the board, and an alert armed before its first price has no direction until one arrives (`alertSide`).
Calls are graded at the day's real closing bell (`closeMinute` in `src/marketHours.js`).
The calendar's `today` and `tomorrow` groups are the next two weekdays, so name a day with `dayName`, never by its group. Weekly levels move
to the new week once its last session has closed (`weekClosed` in `api/desk.js`).

### Instruments

The Lab builds on any stock, ETF or index future (`canBuildOn` in `App.jsx`); only the board's
context reads (cash indexes, VIX, rates, dollar, commodities, crypto) are excluded. The `market`
response carries `hot`: today's most-traded large US stocks from the scanner, refreshed every five
minutes and empty when the scanner is down. Pickers show it as "Hot today" ahead of the fixed
groups and the Settings baskets. A picked symbol the board isn't quoting is quoted straight away.

### Thesis Lab layout

The Lab opens on Thesis (then Algo, Bots). With a thesis on screen the setup folds to a one-line
bar (`.tb-bar`) so the call comes first; "Change setup" opens the builder. The option pricer is a
collapsed card: call or put, strike and expiry up front, the model inputs and Greeks under Advanced.
Keep new setup controls inside the builder and summarise them in the bar.

### Bots: the forward test (paper trading) (`/api/paper`)

Call it the forward test, never a contest: it's a tool. (The bots' own prompts in `api/paper.js` still say contest, because rewording
them changes the experiment.)

The five desk leads, the VIX Range scalper and the Desk Swing Trader each trade $100,000 of fake money at Alpaca,
shown in the Lab's Bots tab (`src/bots.jsx`). Vercel Schedules calls `GET /api/paper` every 15 minutes
in market hours (`schedules` in `vercel.json`, with `CRON_SECRET`; runs can start 15 minutes late on
Hobby). A run settles open trades, closes what's out of time, then takes new ones.

- `api/_alpaca.js` can only reach the paper address. Keep it a constant.
- `api/_paperLogic.js` holds every rule: sizing, limits, refusals, scoring. The model only proposes a
  direction, stop and target. Changing a rule, a lead's prompt or the model changes the experiment, so
  start the record over from the Bots tab afterwards.
- Before deciding, each lead is shown its own past trades and refusals (`ownRecord`), never another bot's
  results or the standings. It also keeps a notebook (`writeNotebook`): one entry per trading day, the last
  five days kept, read before each decision; starting over clears them. The scalper doesn't learn.
- `GET /api/paper?op=recap&edition=premarket|wrap` (with `ARCHIVE_INGEST_SECRET`) returns the newsletters'
  paper trading section (`api/_paperRecap.js`). The scheduled writers paste its `html` in unchanged.
- State is saved before each order and orders carry our own id, so a run that dies is resumed, never
  repeated. Trades are flat 40 minutes before the close, except the swing trade.
- The Desk Swing Trader (`swing`, limits in `RULES.swing`) meets once a day after the leads' own trades: all five give
  views, then Jack decides (`moves` on the day's record). It holds up to five trades at once (`maxOpen`), one per symbol, each
  risking 2%. At most four can be stocks; the fifth place is kept for SPY or QQQ and can sit empty (`swingPlace`). It trades the 20 stocks in `src/swingStocks.js`, the one list the rules, the app's pickers and the voice desk all read. It buys options 28 to 45 days
  out and holds for up to 14 days. `earningsDates` looks up each stock's next report once a day: a trade is sold in the last session before it,
  and none is opened that would report by the next session or whose date isn't known.
  Option orders last one day, so `protect` rests a new stop each morning. Starting over (`startOver`) keeps its open trade, but only what it
  makes from then on counts (`before`), so the balance, both lines, the calendar and the SPY comparison all start fresh at that moment.
- The Performance card gives each open trade its own line with its symbol, bias (long or short), profit and return (`positions` from `standings`), the
  first beside the bot's name, then one line for closed trades. A bot with nothing open shows its latest decision, long, short or pass (`lastBias`). The owner doesn't want a total line. Bots are still ranked by total profit, and every return is against the bot's own $100,000.
- The account balance at the top right of the Bots tab is our own record, not Alpaca's: `ACCOUNT_START` plus the same trades the P&L
  calendar counts (closed ones, and open ones at live prices; retired bots left out) (`balanceNow`, `op: "account"`, asked every 10 seconds in market hours). Each check writes it
  down (`recordBalance`); that draws the line, which runs from $1,000,000 at the start of the test, and a session's change runs from the last one's closing balance. Alpaca's history endpoint
  counts this account's deposit twice, so don't use it.
- The dotted line under it is holding SPY since the test began (`spyLine`), red when down, green when up. It starts and ends on the prices the Performance card's SPY figure is measured from; keep the two in step. Both lines take their points at the same times (`lineBars`).
- Quotes stop at the close, so an open trade is then valued at Alpaca's own price for the position (`heldPrices`). The screen never
  shows a missing price as $0 on a trade.
- Every other bot only buys SPY and QQQ options: calls for long, puts for short, near the money, two to nine days
  out (the swing trade goes further). `pickContract` chooses the contract and size. Two bots never hold the same contract, because
  Alpaca refuses a buy while another bot's sell order rests on it.
- Entries and sales are market orders; the resting stop is a stop order. Each trade keeps the broker's order types (`orderTypes`), shown as MKT, LMT or STP badges on its card.
- Options can't use bracket orders. A stop rests at Alpaca at half the premium; the plan's own stop and
  target (prices of the symbol itself) are checked at each run by `exitReason`.
- Bots can set price alerts for the owner (`api/_botAlerts.js`): at most two each, checked in code, and
  a bot's new ones replace its old ones. They live on the account; `src/botAlerts.js` joins them with the
  device's own alerts on each sync. An alert's `by` is the bot or lead that set it (none means you), and
  `AlertBy` in `src/bots.jsx` draws the badge. `standing` decides which still count: a bot's clear when its trade closes, or at
  the closing bell if it has none. The swing trade's stop and target are armed by code when it opens (`swingAlerts`) and stay,
  overnight too, until it closes. One that fired stays on the device until the owner clears it.
- The owner can turn on push notifications per device (`api/_push.js`, `src/push.js`, `public/sw.js`). Each run
  announces trades that opened or closed since the last one, once each (`told` on the trade). The signing keys
  are generated and kept in Redis. `sw.js` must never get a fetch handler, or it could pin an old version.
- The P&L calendar (`src/pnlCalendar.jsx`) shows each day's profit with its closed and open trade counts; picking a day opens its trades (`op: "day"`, `tradesOn`). `profitDays` counts a trade held for days by what
  it moved on each (`dayEnd` on the trade, written by `recordBalance`), so a past day never changes. A holiday gets nothing. Weeks add up all
  five days, even across two months; the month's total counts only its own days. Each figure's percentage is against the balance it
  opened with ($1,000,000 plus earlier days, or a bot's own $100,000), so a day matches the Forward test card.
- Owner controls (pause, check, start over) use `ARCHIVE_ADMIN_USER_ID` / `ARCHIVE_ADMIN_EMAIL`.

### Finished theses are never only in the browser

The app sends an id and the entry details with each thesis request. The server stores the finished
entry (`api/_thesisRuns.js`) before it answers; the library read adds any the account hasn't saved
yet, and a library save that contains them clears them. `src/thesisRun.js` waits for that copy when
the connection drops or the page reloads. Put cloud library data on screen only through
`cloudLibrary()` in `App.jsx`, which keeps theses that aren't saved yet.

### API Operations

| Operation | Direction | Purpose |
|-----------|-----------|---------|
| `market` | fetch | Live prices, sectors, Fear & Greed |
| `news` | fetch | Headlines, catalysts |
| `points` | fetch | Internals, calendar, positioning |
| `recap` | fetch | Session summary |
| `thesis` | fetch | Daily bias call |
| `newsletter` | fetch | Morning note (includes trade plan) |
| `backtest` | fetch | Strategy Lab: replay the VIX Range scalper over Yahoo intraday bars |
| `algolive` | fetch/write | Strategy Lab: evaluate live setup on the latest bar + per-user Redis journal |
| `rotation` | fetch | Weekly sector rotation vs SPY |
| `stocklevels` | fetch | Levels for one symbol |
| `history` | fetch | OHLC history for one symbol |
| `research` | — | Retired. Returns **410**. The Research Lab was removed |
| `saveshared` | write | Signed-in shared thesis link |
| `getarchive` | — | Retired. Returns **410**. Use `/api/user/archive` |
| `savearchive` | — | Retired. Returns **410**. Use `/api/user/archive` |

`recap` and `newsletter` are not desk operations. The morning note is produced by the archive ingest path.

`GET /api/desk?op=algocron` is the scheduled VIX Range check (Vercel Cron, same function — not a new serverless file). It journals the default SPY · 1h scalper even when no browser is polling. Set `CRON_SECRET`; Vercel sends it as `Authorization: Bearer …`. On the Hobby plan each cron expression runs at most once per day, any time inside that hour, so the schedule is several weekday checks rather than every bar.

Market, news, and points responses carry `_meta.quality` of `live`, `partial`, `stale`, or `sample`. The usual 15-minute delay on free quotes still counts as `live` (`_meta.note` says how many); a missing or older one makes it `partial`. Unofficial feeds (TradingView scanner, TradingView economic calendar, CNN Fear & Greed) retry, then serve a last-good Redis copy stamped with `cachedAt`. The sample tape is only used when there is no last-good copy, and the UI badge names that state.

### Environment Variables (Vercel)

| Variable | Purpose |
|----------|---------|
| `ANTHROPIC_API_KEY` | Claude AI synthesis (optional — falls back to template) |
| `ANTHROPIC_MODEL` | Thesis Lab model (default `claude-opus-5-6`; Haiku 4.5 steps in if it fails or times out) |
| `KV_REST_API_URL` | Upstash Redis REST URL for archive persistence |
| `KV_REST_API_TOKEN` | Upstash Redis REST token for archive persistence |
| `UPSTASH_REDIS_REST_URL` | Alias for KV_REST_API_URL |
| `UPSTASH_REDIS_REST_TOKEN` | Alias for KV_REST_API_TOKEN |
| `ARCHIVE_INGEST_SECRET` | Bearer token for POST /api/archive/ingest |
| `BREVO_API_KEY` | Brevo transactional key — emails each ingested letter (optional) |
| `NEWSLETTER_SENDER_EMAIL` | Verified Brevo sender for newsletter delivery |
| `NEWSLETTER_SENDER_NAME` | Sender display name (default "Overwatch Desk") |
| `NEWSLETTER_DELIVERY_TO` | Comma-separated recipient emails for delivery |
| `ANTHROPIC_VOICE_MODEL` | Voice desk model (default `claude-sonnet-5-5`; falls back to Haiku 4.5 if rejected) |
| `ANTHROPIC_MEMORY_MODEL` | Takes the desk's notes after a conversation (default `claude-sonnet-5-5`; Haiku 4.5 if rejected) |
| `ELEVENLABS_API_KEY` | Desk lead voices (optional — the browser's own voice is used without it, which iPhone home-screen apps can't play). Alone, it auto-picks a voice per lead |
| `ELEVENLABS_VOICE_JACK` | Jack's ElevenLabs voice id |
| `ELEVENLABS_VOICE_JESSE` | Uncle Jesse's voice id |
| `ELEVENLABS_VOICE_MIKE` | Cousin Mike's voice id |
| `ELEVENLABS_VOICE_PAUL` | Coach Paul's voice id |
| `ELEVENLABS_VOICE_LOU` | Professor Lou's voice id |
| `ELEVENLABS_VOICE_ID` | Shared fallback voice for any lead without their own |
| `ELEVENLABS_MODEL` | ElevenLabs model (default `eleven_v4_turbo`) |
| `DEEPGRAM_API_KEY` | Listening service (optional — the browser's own recognition without it). Hands-free with it lets you talk over a lead |
| `FINNHUB_API_KEY` | Real-time US equity/ETF quotes (optional — delayed scanner/Yahoo without it) |
| `CRON_SECRET` | Bearer token Vercel sends to `GET /api/desk?op=algocron` |
| `ALPACA_PAPER_KEY` / `ALPACA_PAPER_SECRET` | Alpaca **paper** account for the bots (options level 2 or higher). Alpaca's own `APCA_API_KEY_ID` / `APCA_API_SECRET_KEY` work too |
| `CLERK_SECRET_KEY` | Verify signed-in sessions on protected ops |
| `VITE_CLERK_PUBLISHABLE_KEY` | Clerk publishable key for the Vite client |

Names and which ones are optional are listed in `.env.example`. Do not commit values.

## Vercel Deployment

Pushes to `main` trigger automatic Vercel deployments via the GitHub integration.
Free tier limit: 100 deployments/day — upgrade to Pro if the limit is hit.

## Development

```bash
npm install
npm run dev       # Vite dev server
npm run build     # Production build
```

### App size

`npm run check` builds the app and fails if its JavaScript passes 300 KiB compressed or 750 KiB uncompressed in total, or 350 KiB uncompressed in
any one file (`scripts/check-bundle.mjs`). The owner raised the totals from 200 and 650 on 2 January 2027, when the app measured 199.9 and 640.9
and felt fast. The extra room is so that good changes aren't held up, not space to fill: keep the app lean. If the owner ever says the app feels slow, look at its size first;
loading heavy pages such as the Lab only when they're opened is the first thing to try.
