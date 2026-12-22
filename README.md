# Krikbuzz Live

A mobile-first, realtime cricket match centre: a ball-by-ball feed, AI commentary that never blocks the game, over-by-over predictions, a live leaderboard, moderated fan chat, and an "Ask the Match" assistant that answers only from stored data.

India vs Australia · Super Six · 6 overs a side · Wankhede Stadium, Mumbai. The demo match bowls a ball every 2.6 seconds and loops forever, so it is always live.

Architecture, data model and trade-offs: [ARCHITECTURE.md](ARCHITECTURE.md).

![Krikbuzz Live desktop view](screenshots/desktop.png)

## Feature status

| Area | Requirement | Status |
| --- | --- | --- |
| Core | `GET /api/health` → `{ "status": "ok" }` | Done |
| Core | Signup/login with Bearer tokens; fan and admin roles enforced on the server | Done |
| Core | `GET /api/matches` lists the live demo match | Done |
| Core | `GET /api/matches/:id/balls?since=<seq>` → `{ balls }` | Done |
| Core | WebSocket `/ws?matchId=<id>&since=<seq>`: replays missed balls in order, then live; ball messages with `type: "ball"` and increasing integer `seq` | Done |
| Core | Every ball stored with `seq`; correct runs, wickets, legal-ball overs and run rate | Done |
| Core | WebSocket fan-out under 1 second | Done (tests check < 1s; Redis cross-instance measured 19–28 ms) |
| Core | Predictions `{ innings, over, bucket }` with `0-5` / `6-10` / `11+`, lock at over start, one per fan per over, exact = 10, adjacent = 3, live leaderboard | Done |
| Core | Chat `{ text }`, 5 messages per 10 s, AI moderation → HTTP 422 | Done |
| Core | Ask `{ question }` → `{ answer }`, grounded in stored data, never invents numbers, never blocks the live feed | Done |
| Core | Admin-only simulate | Done |
| Core | Responsive UI with loading, empty and error states, and accessibility basics | Done |
| Core | Ball commentary never blocks the live feed | Done (AI runs after the ball is stored and broadcast) |
| Good to have | G1 — Redis multi-instance WebSocket fan-out | Done (optional; smoke-tested with two instances; off by default) |
| Good to have | G2 — Innings summary with exactly 3 grounded highlights | Done |
| Bonus | Browser wicket alerts | Done (bell toggle + notification; fires only while the page is open) |
| Bonus | PWA offline scorecard | Done (app shell cached; last scorecard from `localStorage`; a cold offline page load was not tested end to end) |
| Bonus | Voice input for Ask the Match | Done (browser Web Speech API where supported; a real microphone was not tested) |
| Not included | Hosting/deploy config, password reset, push notifications with the tab closed, creating extra matches | Out of scope |

## Run it

Needs Node.js 22.5 or newer (uses the built-in `node:sqlite`).

```bash
npm install
npm run dev        # builds the client, then starts the server on http://localhost:3000
```

Other scripts:

```bash
npm run build      # build the Vite client into dist/
npm start          # start the server (serves dist/ + API + WebSocket)
npm test           # 10 integration tests against a temp DB and a random port
```

Open http://localhost:3000. No build step is needed during a demo; `npm run dev` does both steps.

On Windows PowerShell, npm script files are often blocked. Use `npm.cmd` instead: `npm.cmd install`, `npm.cmd run dev`, `npm.cmd test`. In the browser use `localhost:3000` or `127.0.0.1:3000`, not `0.0.0.0:3000`.

### Demo accounts

| Role | Email | Password | What it can do |
| --- | --- | --- | --- |
| Fan | `fan@krikbuzz.live` | `Fan@12345` | Predict, chat, appear on the leaderboard |
| Admin | `admin@krikbuzz.live` | `Admin@12345` | Everything a fan can do, plus trigger the next ball |

The sign-in dialog has one-tap **Demo fan** and **Demo admin** buttons. New sign-ups are always `fan`; only seed/env creates an admin. Three extra fans (`priya@`, `arjun@`, `meera@krikbuzz.live`, same fan password) seed the opening chat.

## What is in the box

**Core contract**

- `GET /api/health` → exactly `{ "status": "ok" }`.
- Email/password signup and login with Bearer JWTs; roles are enforced on the server.
- One seeded, always-live match: `demo`. Every ball is generated, committed and stored with a strictly increasing integer `seq`.
- Correct cricket maths: runs, wickets, legal-ball overs, wides/no-balls, run rate, projections, targets, and 2-innings results. Scores and facts are derived from stored balls.
- WebSocket `/ws?matchId=demo&since=<seq>` replays missed balls in order before live balls, then fans out each new ball well under one second. Reconnect catch-up is automatic.
- Over predictions `{ innings, over, bucket }` with buckets `0-5` / `6-10` / `11+`. A call locks when that over starts, one call per fan per over, exact = 10 points, adjacent = 3, otherwise 0. Scoring is applied atomically with the final ball of the over.
- Fan chat: auth-only, 5 accepted messages per 10 seconds per fan (HTTP 429 with `Retry-After`), realtime for everyone, and abusers get HTTP 422 from AI moderation.
- "Ask the Match": grounded answers from stored balls, player figures and picks. It refuses what it cannot know and never invents numbers.
- Admin-only ball trigger (`POST /api/matches/demo/simulate`): 401 anonymous, 403 fan, 201 admin. The auto simulator resets its timer so a manual ball is never doubled.

**Good-to-have and bonus**

- **G2 — Innings reports:** the moment an innings ends, a summary with exactly three grounded highlights is stored in the same transaction pipeline as the last ball and pushed to clients. An innings report card appears in the feed; dismiss it and reopen it from the "Report" button.
- **Bonus:** browser wicket alerts (bell toggle + toast), PWA manifest/service worker with an offline scorecard from the last cached match, and voice input for Ask the Match (Web Speech API where supported).
- **G1 — WebSocket scale-out:** optional Redis pub/sub fan-out across instances. See [Scaling out](#scaling-out-g1).

**Deliberately not included:** production hosting/deploy config, password reset/email verification, creating additional matches from the UI, and server-sent push notifications while the tab is closed. Browser wicket alerts only fire while the page is open.

## How the AI stays grounded and non-blocking

The ball pipeline is strictly ordered:

1. Simulate next ball → store ball + score the over + advance runtime in one SQLite transaction.
2. Fan out the ball, over result and instant stored innings report over WebSocket.
3. Only then, if an LLM key is configured, ask the model for a nicer commentary line or report in the background; validate it and replace the stored/broadcast text through a `commentary` or `summary` WS event.

So a slow or failing model can never delay a ball. With no key at all, everything still works using the built-in **match-data engine** (deterministic templates and a rule-based Q&A engine).

- Supported providers: Google Gemini (`GEMINI_API_KEY`), BytePlus ModelArk (`ARK_API_KEY`), OpenRouter (`OPENROUTER_API_KEY`), Groq (`GROQ_API_KEY`), or force one with `LLM_PROVIDER`.
- Every LLM line is checked against the numbers allowed by the ball/facts it was given, and Q&A rewrites must keep the draft's key names. Failed validation falls back to the local text.
- Chat moderation runs local abuse rules first, then an optional LLM classifier. Blocked messages never count toward the rate limit.
- `GET /api/ai/status` shows the active provider/mode. The UI footer and Ask panel show when the match-data engine is answering.
- Live LLM calls require your own key and were not exercised in this repo's test run; the tests run with no keys, against the local fallback. Without Redis configured, the single-instance hub runs locally (tested).

## API and WebSocket contract

Overs and innings are **1-based** in requests and payloads. `seq` is global across match cycles and never resets.

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/health` | `{ "status": "ok" }` |
| POST | `/api/auth/signup` | `{ name, email, password }` → `{ token, user }`; role always `fan` |
| POST | `/api/auth/login` | `{ email, password }` → `{ token, user }` |
| GET | `/api/auth/me` | Bearer token → `{ user }` |
| GET | `/api/ai/status` | Active AI mode/provider and tasks |
| GET | `/api/matches` | `{ matches: [...] }`; includes scoreboard, open prediction window, summaries |
| GET | `/api/matches/:id` | `{ match }` |
| GET | `/api/matches/:id/balls?since=<seq>` | `{ balls }`; only balls with `seq > since`; without `since` returns the current cycle |
| WS | `/ws?matchId=<id>&since=<seq>` | Replays missed balls, then live events. Add `presence=1` to also get `{ type: "presence", online }`; UI does, contract clients do not need it |
| POST | `/api/matches/:id/predictions` | Auth. `{ innings, over, bucket }` → 201 `{ prediction, scoring }`; 409 if the over started, the request is for a different over, or the fan already called it |
| GET | `/api/matches/:id/predictions/me` | Auth. This cycle's picks + the currently open window |
| GET | `/api/matches/:id/leaderboard` | `{ leaderboard, cycle, scoring }` |
| GET | `/api/matches/:id/chat` | Last 80 messages, oldest first |
| POST | `/api/matches/:id/chat` | Auth. `{ text }` (max 280) → 201 `{ message, moderation }`; 422 moderation blocked, 429 rate limited |
| POST | `/api/matches/:id/ask` | `{ question }` → `{ answer, source, grounded: true, intent }`; works signed in or out |
| POST | `/api/matches/:id/simulate` | Admin. Delivers one ball now → 201 `{ ball, seq, scoreboard, nextPrediction }` |

WebSocket message `type` values:

- `ball` — new live ball (`ball`, `scoreboard`, `nextPrediction`, `cycle`, `phase`, optional `overResult`); replayed balls carry `replay: true`.
- `over_result` — over finished; includes `bucket`, `runs`, and `scored` predictions.
- `summary` — stored innings report `{ cycle, innings, text, highlights[3], source }`.
- `commentary` — optional LLM upgrade for a stored ball `{ seq, commentary, source }`.
- `chat` — new accepted chat message `{ message }`.
- `presence` — only for `presence=1` clients.

Balls include `wicket: { type, batter } | null`, `extra: { type, runs } | null`, plus top-level `wicketType` and `extraType` for convenience; the over token and label strings are included for display.

## Environment variables

Copy `.env.example` to `.env` if you want to override anything. All values are optional locally.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | HTTP + WS port |
| `DB_PATH` / `DATABASE_PATH` | `./data/krikbuzz.db` | SQLite file (WAL mode) |
| `JWT_SECRET` | local dev secret | Set a long random value for any shared deployment |
| `SIM_INTERVAL_MS` | `2600` | Ball cadence, clamped to 500–3000 ms so the demo stays live |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME` | demo admin | Seed admin account |
| `DEMO_FAN_EMAIL`, `DEMO_FAN_PASSWORD`, `DEMO_FAN_NAME` | demo fan | Seed fan account |
| `GEMINI_API_KEY`, `ARK_API_KEY`, `OPENROUTER_API_KEY`, `GROQ_API_KEY` | unset | Enable LLM mode; the first present key wins unless `LLM_PROVIDER` is set |
| `LLM_PROVIDER` | auto | `gemini`, `byteplus`, `openrouter` or `groq` |
| `GEMINI_MODEL`, `ARK_MODEL`, `OPENROUTER_MODEL`, `GROQ_MODEL` | see `.env.example` | Override model names |
| `ARK_BASE_URL` | BytePlus ModelArk v3 | Override BytePlus endpoint |
| `PUBLIC_URL` | `http://localhost:3000` | OpenRouter `HTTP-Referer` header |
| `REDIS_URL` | unset | Enable Redis pub/sub fan-out for multiple instances |
| `REDIS_CHANNEL` | `krikbuzz:events` | Pub/sub channel |
| `INSTANCE_ID` | random UUID | Identifies the origin instance so it ignores its own Redis echo |
| `RUN_SIMULATOR` | `true` | Set `false` on extra instances so only one simulator bowls |

## Scaling out (G1)

The hub has an optional Redis adapter. Each instance:

1. replays missed balls for a new/reconnecting client from the shared SQLite DB;
2. broadcasts each live ball locally and publishes it to Redis;
3. subscribes to the same channel and delivers messages from other origins to its own rooms, ignoring its own echo.

`lastSentSeq` deduplicates when a Redis-published ball overlaps with a client replay.

```bash
# instance A — owns the simulator
PORT=3000 DB_PATH=./data/krikbuzz.db REDIS_URL=redis://127.0.0.1:6379 INSTANCE_ID=node-a npm start

# instance B — no simulator, same DB + Redis (put both behind a load balancer)
PORT=3001 DB_PATH=./data/krikbuzz.db REDIS_URL=redis://127.0.0.1:6379 RUN_SIMULATOR=false INSTANCE_ID=node-b npm start
```

Notes:

- Instances must share the DB. SQLite on a shared filesystem works for processes on the same host/volume; for nodes on different machines, swap in a networked database before scaling beyond that.
- Only one instance should run the auto simulator. Admin `POST /simulate` works on any instance.
- If Redis is unreachable at boot, the instance keeps serving locally and the Redis client keeps retrying in the background; once connected it logs that fan-out is active. If Redis drops later, local fan-out continues and ball catch-up falls back to the shared DB on reconnect.
- The online count (`presence`) is per instance, since each hub counts its own sockets.

## Project layout

```
ARCHITECTURE.md   system diagram, data model and trade-offs
server/
  index.js        Express routes, auth, chat/rate limit, static client, WS upgrade
  config.js       Teams, match format, env settings, AI models
  db.js           SQLite schema + queries (users, matches, balls, predictions, chat, summaries)
  seed.js         Demo match, accounts and opening chat
  matchEngine.js  Pure cricket runtime and ball generation, scoreboard, prediction windows
  matchService.js Transactional ball pipeline + over scoring + WS envelopes
  simulator.js    Always-live demo driver and admin trigger
  hub.js          WebSocket rooms, replay, live fan-out, optional Redis pub/sub
  commentary.js   Instant local ball commentary
  stats.js        Stored-ball statistics and number-grounding guards
  ai.js           Grounded Q&A, moderation, commentary/report enhancement
  llm.js          Plain-fetch client for Gemini, BytePlus, OpenRouter, Groq
  moderation.js   Local abuse rules
src/
  App.jsx         Top bar, auth, toasts, wicket alerts, bottom nav
  components/     Scoreboard, BallFeed, PredictionPanel, AskPanel, ChatPanel, AuthModal, Brand
  lib/            API wrapper, formatting helpers, useLiveMatch realtime hook
  styles.css      Design system and responsive layout
public/           PWA manifest, service worker, icon
tests/api.test.js End-to-end API/WS integration suite
screenshots/      UI captures used in this README
```

## UI notes

- Three columns on desktop (feed · predict + leaderboard + Ask · chat), two columns on tablet, stacked on mobile with a fixed bottom nav. Skip link, native `<dialog>` auth, labelled inputs, live regions for new balls, focus-visible rings and reduced-motion support are included.
- Colours: deep pitch green, floodlight lime, coral for wickets, cream paper for Ask. Type: Barlow Condensed headings and DM Sans body, bundled locally with `@fontsource`.
- Offline: the service worker caches the app shell; the last match snapshot is kept in `localStorage` and shown with an offline banner. When the network returns, the UI clears the banner and catches up from the last seen `seq`.
- Voice input uses the browser's SpeechRecognition API when present and hides/disables cleanly when it is not.

## AI usage log

### AI inside the app

| Task | Without a key (default) | With a key | Guard |
| --- | --- | --- | --- |
| Ball commentary | Instant template line from ball data (`server/commentary.js`) | AI line is added after the ball is stored and sent, then replaces the local line on the page | One line, length limits, every number must exist in the ball data |
| Ask the Match | Rule-based answers from stored balls (`answerFromFacts`) | AI rewrites the answer into one or two sentences | Every number must exist in the facts; key player names must stay; refusals are never sent to the AI |
| Innings report | Template report with 3 highlights from stored balls | AI rewrite of text + 3 highlights | Valid JSON, exactly 3 highlights, every number must exist in the innings data, top batter name must stay |
| Chat moderation | Local abuse rules (`server/moderation.js`) | Optional AI classifier runs after the local rules pass | Timeout falls back to the local result; blocked messages get HTTP 422 |

- Supported providers: Gemini, BytePlus ModelArk, OpenRouter, Groq. The first key present wins, or set `LLM_PROVIDER`. With no key, the server never makes an outbound AI call.
- Every AI reply has a short timeout and is validated before use. A failed check falls back to the local text, and the ball feed is never waiting for an AI reply.
- `/api/ai/status` and the UI footer show which mode is active. Each AI reply is marked with its source (`ai` or `match-data`).
- Keys live only in `.env` / host environment variables. None are in this repository or its history.

### AI used to build this project

This project was built with **Freebuff**, an AI coding agent, with the developer directing the work and making the product decisions.

| Used for | What was done |
| --- | --- |
| Scaffolding and code | Generated the server, React client, database layer, CSS and tests from the written requirements |
| Design | Chose the colour system, page layout, mobile behaviour and copy |
| Testing | Ran the integration suite, a two-instance Redis smoke test, and Chromium browser checks (guest, fan, admin, mobile sizes, reconnect, offline banner) |
| Review | Fixed found issues: wicket commentary wording, a stuck offline banner, small-screen layout, and README accuracy |
| Not used | No AI keys were used for the live LLM mode during development; all tests ran against the local match-data engine |

## Tests

`npm test` starts a server on a random port with a temporary database and exercises the real HTTP + WebSocket contract. It currently covers 10 flows: health, scoreboard correctness, auth/roles, admin simulate guards, simulator cadence, WS replay/live/reconnect ordering, prediction lock/scoring/leaderboard, chat auth/realtime/moderation/rate limit, grounded Ask (including refusals and prompt injection), and innings summaries plus the match loop.

The tests do not call an external LLM and do not require Redis. The Redis scale-out adapter was additionally smoke-tested with two server processes, a shared SQLite file and a local Redis: 24 checks passed, covering A→B and B→A ball fan-out (19–28 ms), cross-instance chat, reconnect replay from the shared DB, duplicate suppression, shared match state, and Redis-down local fallback. The browser UI, offline banner/reconnect catch-up, and pop-up flows were checked in a Chromium preview during development; live LLM calls and a real microphone voice test were not.

## Screenshots

| Innings report + live feed | Ask the Match | Mobile |
| --- | --- | --- |
| ![Innings report](screenshots/summary-desktop.png) | ![Ask the Match](screenshots/ask-desktop.png) | ![Mobile view](screenshots/mobile-top.png) |
