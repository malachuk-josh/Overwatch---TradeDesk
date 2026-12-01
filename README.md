# Overwatch — Daily Bias Desk

Research desk for a daily market read. It pulls prices, headlines, and a macro calendar, then drafts a thesis and a morning note. It does not connect to a broker and it does not place orders.

Production deploys from `main` to [overwatch-mu.vercel.app](https://overwatch-mu.vercel.app). Work on a branch and open a pull request. Do not push straight to `main`.

## Setup

```bash
npm install
cp .env.example .env.local   # optional — empty values are fine
npm run dev                  # Vite at http://localhost:5173
```

`npm run dev` serves the React app only. Desk data is loaded from `POST /api/desk`, which runs as a Vercel function. Use `vercel dev` when you need that route locally, or hit a preview deployment.

```bash
npm test
npm run build
```

Node `^20.19.0` or `>=22.12.0`.

## Architecture

```
src/App.jsx            Desk UI (pulse, news, calendar, lab, library)
src/personas.js        Five desk leads, shared with the voice API
src/DeskTalk.jsx       Voice drawer
api/desk.js            Market, news, points, thesis, research, algo lab
api/voice.js           Voice ops: status, chat, tts, stt-token, filler
api/user/*             Per-user settings, archive, research (Clerk + Redis)
api/archive/*          Newsletter ingest, list, HTML page, delete
api/thesis/[id].js     Shared thesis page
```

Vercel Hobby allows 12 serverless functions. Every non-underscored `.js` file under `api/` counts. New server work goes into an existing function. `GET /api/desk?op=algocron` is the scheduled scalper check for that reason. Helpers in `api/` start with `_`.

The desk labels every data-driven panel `LIVE`, `PARTIAL`, `STALE`, or `SAMPLE`. TradingView's scanner and economic calendar, and CNN's Fear & Greed endpoint, are unofficial. Those calls retry, then fall back to the last good Redis payload (with the time it was saved). The built-in sample tape is used only when nothing cached is still inside the freshness window, and it stays marked sample. Thesis generation refuses sample or stale inputs.

FOMC dates and the liquidity calendar (OpEx, quad witching, Russell reconstitution) are entered by hand through 2027. The Calendar tab warns when that table has no future events.

## Environment

Copy `.env.example`. Names only — do not commit secrets. Everything is optional except when you want that feature:

| Area | Variables |
|------|-----------|
| Thesis / research / voice chat | `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`, `ANTHROPIC_RESEARCH_MODEL`, `ANTHROPIC_VOICE_MODEL` |
| Sign-in | `VITE_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `CLERK_AUTHORIZED_PARTIES` |
| Redis (archive, quote cache, algo journal, last-good feeds) | `KV_REST_API_URL`, `KV_REST_API_TOKEN` (or the `UPSTASH_REDIS_REST_*` aliases) |
| Real-time US stocks and ETFs | `FINNHUB_API_KEY` (free tier). Indexes, futures, rates, FX, and commodities stay delayed |
| Newsletter ingest and email | `ARCHIVE_INGEST_SECRET`, `ARCHIVE_ADMIN_USER_ID`, `ARCHIVE_ADMIN_EMAIL`, `BREVO_API_KEY`, `NEWSLETTER_SENDER_EMAIL`, `NEWSLETTER_SENDER_NAME`, `NEWSLETTER_DELIVERY_TO` |
| Voice | `ELEVENLABS_API_KEY`, `ELEVENLABS_MODEL`, `ELEVENLABS_VOICE_ID`, `ELEVENLABS_VOICE_JACK`, `ELEVENLABS_VOICE_JESSE`, `ELEVENLABS_VOICE_MIKE`, `ELEVENLABS_VOICE_PAUL`, `ELEVENLABS_VOICE_LOU`, `DEEPGRAM_API_KEY` |
| Scheduled scalper | `CRON_SECRET` |

Without Clerk the app runs local-only and keeps state in the browser. Without Redis, last-good caches live only as long as the warm function, and the cron check returns 503.

## Deploy

Pushes to `main` deploy to production through the GitHub integration. Pull requests get a Vercel preview when the project is connected. Hobby limits that matter here:

- 12 serverless functions per project
- 100 deployments a day
- Cron jobs: at most once per day per expression, invoked sometime inside that hour (not at the exact minute). This repo schedules four weekday checks of the default SPY · 1h scalper. A per-bar monitor needs a plan that allows tighter cron.

Set `CRON_SECRET` in the Vercel project before expecting those checks to succeed. Vercel sends `Authorization: Bearer <CRON_SECRET>`.

## What this is not

A research notebook. No order routing, no brokerage keys, no execution. Strategy Lab replays and journals hypothetical signals only.
