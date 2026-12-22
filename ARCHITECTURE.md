# Krikbuzz Live — Architecture

This document explains how Krikbuzz Live is put together, what data it stores, and why the main design choices were made. For setup and the full API table see [README.md](README.md).

## 1. System at a glance

One Node.js process serves everything on one port: the built React app, the JSON API, and the WebSocket live feed. State lives in one SQLite file. Redis and an LLM provider are optional; the app works fully without them.

```
                     ┌───────────────────────────────────────────────┐
                     │                 Browser (React)               │
                     │  Scoreboard · Ball feed · Predictions · Chat  │
                     │  Ask · Leaderboard · PWA service worker       │
                     └───────┬───────────────────────┬───────────────┘
              HTTPS (JSON)   │                       │   WebSocket /ws?matchId&since
                             ▼                       ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│                        Node.js process (server/index.js)                     │
│                                                                              │
│  Express routes                          WebSocket hub (hub.js)               │
│   /api/auth/*  signup/login/me            rooms per match                     │
│   /api/matches/:id ...                    replay balls with seq > since      │
│   /api/matches/:id/chat → rate limit      live ball fan-out to the room      │
│   /api/matches/:id/ask  → AI Q&A          presence (optional flag)           │
│   /api/matches/:id/simulate (admin)       optional Redis pub/sub fan-out     │
│           │                                    ▲                             │
│           ▼                                    │ broadcast                   │
│  Match service (matchService.js) ──────────────┘                             │
│   deliverNextBall: engine → transaction → fan out → optional AI (after)      │
│           │                                                                  │
│           ├── matchEngine.js   pure cricket rules (runs, wickets, overs)     │
│           ├── simulator.js     one ball every 2.6s, admin trigger            │
│           ├── ai.js            Q&A, commentary, summaries, moderation        │
│           │     ├── llm.js     Gemini / BytePlus / OpenRouter / Groq         │
│           │     ├── moderation.js  local chat rules                          │
│           │     └── stats.js   facts from stored balls + number grounding    │
│           └── commentary.js    instant local ball lines                      │
└──────────────┬───────────────────────────────────────────────┬───────────────┘
               │ node:sqlite (WAL)                             │ fetch (only with a key)
               ▼                                               ▼
      data/krikbuzz.db                                  LLM provider
 users · matches · balls · predictions
 chat_messages · summaries · meta              (optional) Redis pub/sub ◄──► other instances
```

## 2. Request and event flow

### A new ball

```
simulator timer (or admin POST /simulate)
  → matchService.deliverNextBall(matchId)
      1. read match row, parse runtime JSON
      2. matchEngine.playNextBall(runtime)  → new runtime + ball (pure)
      3. fallbackBallCommentary(ball)        → instant local line
      4. BEGIN IMMEDIATE
           insert ball (seq = highest + 1)
           if over ended: score predictions (10 / 3 / 0)
           update matches.runtime + cycle
         COMMIT
      5. build scoreboard + next prediction window
      6. hub.broadcastBall(envelope)          → all sockets, < 1s
         hub.broadcast(over_result)           → if an over ended
         if innings ended: store local summary (3 highlights) and broadcast it
      7. AFTER the feed: enhanceBallCommentary / enhanceInningsSummary
         → validate → save → broadcast commentary / summary update
```

The AI steps are deliberately last and capped (2 pending jobs per task). A slow or failing model cannot delay a ball.

### Reconnect catch-up

```
client opens /ws?matchId=demo&since=57
  → server reads snapshot (lastSeq) and all balls with seq > 57, in order
  → sends them with replay: true
  → adds the socket to the room (same synchronous step, so no ball slips in between)
  → live balls follow; per-socket lastSentSeq drops any duplicate
```

### A prediction

```
POST /api/matches/:id/predictions  { innings, over, bucket }
  → auth → validate innings/over/bucket
  → compute the open window from the runtime (the next over not yet started)
  → must equal the open window, else 409 (locked / not open / closed)
  → one row per fan per over (checked + UNIQUE constraint), else 409
  → stored with points = NULL
When the last ball of that over commits, the same transaction updates points:
  exact bucket = 10, neighbouring bucket = 3, otherwise 0.
```

### Chat

```
POST /api/matches/:id/chat { text }
  → auth → clean text → empty (400) / over 280 chars (422)
  → rate-limit check: 5 accepted messages per 10s per fan (429 + Retry-After)
  → moderateText: local rules first, optional LLM classifier second → 422 if blocked
  → rate-limit check again (the moderation call is async)
  → insert + broadcast { type: "chat", message }
```

### Ask

```
POST /api/matches/:id/ask { question }
  → buildFacts(): everything derived from stored balls + predictions + summaries
  → answerFromFacts(): rule-based intent match (17 intents), refuses unknown data
  → optional LLM rewrite, accepted only if every number and anchor name is unchanged
  → { answer, source: "ai" | "match-data", grounded: true, intent }
```

## 3. Data model

SQLite file `data/krikbuzz.db` (WAL mode, foreign keys on). All queries are in `server/db.js`.

```
users                         predictions                      chat_messages
─────────────────────         ─────────────────────────        ─────────────────────
id            PK              id            PK                 id            PK
email         UNIQUE          match_id      → matches.id       match_id      → matches.id
password_hash                 user_id       → users.id         user_id       → users.id
name                          cycle         integer            user_name     text (snapshot)
role          fan | admin     innings       1 | 2              user_role     fan | admin
created_at                    over_no       integer            text          ≤ 280 chars
                              bucket        0-5 | 6-10 | 11+    created_at
                              points        NULL until scored
                              created_at    scored_at
                              UNIQUE (match_id, cycle, innings, over_no, user_id)

matches                       balls                            summaries
─────────────────────         ─────────────────────────        ─────────────────────
id            PK ("demo")     id            PK                 id            PK
title, format, venue,         match_id      → matches.id       match_id      → matches.id
overs, team_a, team_b         seq           integer, UNIQUE   cycle
cycle         match number    cycle, innings, over_no,         innings
runtime       JSON state      ball_in_over, legal, kind        text          report body
created_at, updated_at        bat_runs, extra_type,            highlights    JSON array of 3
                              extra_runs, runs, is_wicket,     source        match-data | ai
meta                          wicket_type, label               created_at
key PK, value                 batting_team, bowling_team       UNIQUE (match_id, cycle, innings)
                              batter, non_striker, bowler
                              score_runs, score_wickets,       Indexes:
                              score_legal_balls                balls (match_id, seq)
                              commentary, commentary_source    balls (match_id, cycle, innings)
                              created_at                       predictions (match_id, cycle)
                                                               chat_messages (match_id, id)
```

Notes:

- **`balls` is the source of truth.** Scores, run rate, player figures, over buckets, leaderboard points and every Ask answer come from stored balls, not from the runtime JSON.
- **`matches.runtime`** is a JSON snapshot of the live state (batters, bowlers, strike, this over, target, result). It exists so a new ball is one row update instead of many. `seq` is global and never resets across match cycles.
- **`seq`** increases by 1 per ball forever, across cycles. Clients use it for replay (`since`) and dedupe.
- **`summaries`** is keyed by match, cycle and innings, so an AI upgrade of a report overwrites the same row and the client updates the card in place.
- Innings and over numbers are 1-based everywhere, including the API.

## 4. Front end

- `src/App.jsx` holds session state (token in `localStorage`), toasts, wicket alerts, and the page frame.
- `src/lib/useLiveMatch.js` is the single owner of live data: first REST load, the offline cache, the WebSocket, reconnect with `since`, ordering and dedupe by `seq`, cycle resets, and resync after reconnect.
- Components are presentational: `Scoreboard`, `BallFeed`, `PredictionPanel`, `AskPanel`, `ChatPanel`, `AuthModal`, `Brand`.
- The offline scorecard is the last match snapshot in `localStorage` (last 140 balls). The service worker caches the app shell only; it never caches `/api`.
- Reconnect uses exponential backoff with jitter (0.7s → 5s) so many fans do not reconnect at the same instant.

## 5. Trade-offs

| Choice | Why | Cost / limit |
| --- | --- | --- |
| One Node process serves API, WebSocket and static files | One port, one command, no CORS, simple deploy | The React build is served by Express; a separate CDN would be faster for static files at scale |
| SQLite built into Node (`node:sqlite`), WAL | Zero setup, real transactions, easy to inspect | Needs Node 22.5+; works on one host or a shared volume, not across machines |
| Store every ball, derive the rest | No drift between scoreboard, stats and answers; easy to verify | Some reads recompute stats from balls (fine at demo size) |
| Runtime match state as JSON on `matches` | One row update per ball; no join-heavy schema | Harder to query individual batters in SQL; `stats.js` derives them when needed |
| WebSocket fan-out in memory + optional Redis | Live fan-out under 1s with no dependency; scale-out available | Presence counts are per instance; chat rate limits are per instance unless moved to Redis |
| Replay in the WebSocket | A single reconnect path covers drops, sleep and tab switches | Client must pass `since`; a fresh client with no `since` only gets live balls |
| AI work after commit + broadcast | The match never waits for a model | AI text can replace the local line a moment later (separate `commentary`/`summary` message) |
| Rule-based answer engine first, LLM only rephrases | Answers are deterministic and grounded even with no key; refusals stay exact | Only the 17 known intents are answered; no free-form reasoning |
| Strict number grounding (`numbersGrounded`) | An LLM cannot introduce a score, average or count that is not stored | Legitimate rewrites that mention an unlisted number (for example "45 words") fall back to local text |
| Local moderation rules before optional LLM | Blocks obvious abuse instantly and works offline; no key = no extra cost | Keyword rules can miss subtle abuse and can block some banter |
| In-memory chat rate limit (5 per 10s) | Simple and fast; blocked messages do not count | Resets on restart; counted per instance |
| Always-on simulator cycles forever | The page is always live, including for a new visitor | Not real cricket data; the demo "seeds" chats once |
| Admin role only from seed/env | No path for a user to promote themselves | No user management UI; admins are fixed accounts |
| PWA caches the app shell; last match in `localStorage` | Offline page opens and shows the last scorecard without a service-worker API cache | Offline data is a snapshot, not live; a fresh cold load offline depends on the worker having cached the shell |
| Plain `fetch` LLM adapter (no SDKs) | Four providers with no extra dependency and small timeouts | Provider-specific fields must be mapped by hand |

## 6. Security notes

- Passwords are hashed with bcrypt. Tokens are signed JWTs (7 days). The role is re-read from the database on every request.
- Sign-up always creates a fan; the admin role comes only from seeds or env.
- Admin-only routes use `requireAuth` + `requireAdmin`; the route order gives 401 before 403 as required.
- All SQL uses prepared statements with bound values.
- JSON bodies are limited to 32 KB. Chat text is cleaned of control characters and capped at 280 characters. Questions are capped at 500 characters.
- Response headers: `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `X-Frame-Options`.
- No secrets are committed: `.env` is git-ignored and `.env.example` holds names only. The default `JWT_SECRET` and demo passwords are local demo values and must be replaced in any shared deployment.

## 7. Scaling out (G1)

```
        ┌────────────┐   publish    ┌─────────┐   subscribe   ┌────────────┐
        │ instance A │ ───────────► │  Redis  │ ────────────► │ instance B │
        │ simulator  │              │ channel │               │ no simulator│
        └─────┬──────┘              └─────────┘               └─────┬──────┘
              │ shared SQLite file (same host/volume)               │
              └───────────────────────┬─────────────────────────────┘
                              load balancer / proxy
```

- Each instance replays from the shared database, broadcasts locally, and publishes to Redis.
- Instances ignore their own echo by `INSTANCE_ID`. `lastSentSeq` per socket removes duplicates when replay and pub/sub overlap.
- Only one instance runs the simulator (`RUN_SIMULATOR=false` on the others). Admin simulate still works on any instance.
- Redis is optional and non-blocking: if it is down, local fan-out continues and the client retries.

## 8. Testing and verification

- `npm test` starts a real server on a random port with a temporary database and exercises the HTTP + WebSocket contract: 10 end-to-end tests (health, scoreboard vs stored balls, auth/roles, admin simulate, simulator cadence, WS replay/live/reconnect, prediction lock/scoring/leaderboard, chat moderation/rate limit, grounded Ask, innings summary + match loop).
- The Redis fan-out path was verified separately with two server processes and a local Redis (24 checks: cross-instance ball/chat delivery, reconnect replay, duplicate suppression, shared state, Redis-down fallback).
- Browser flows were checked in a Chromium preview during development (guest, fan, admin, mobile sizes, offline banner, reconnect catch-up, prediction scoring, moderation 422, innings report, cycle rollover).
- Not verified: live LLM calls (no keys were used in tests), a real microphone for voice input, and a cold offline page load from the service-worker cache.

## 9. Possible next steps

- Swap SQLite for a networked database before running several instances on different hosts.
- Move the chat rate limit to a shared store (Redis) for multi-instance consistency.
- Add a second match and a match selector to show that the schema is not demo-only.
- Add a small admin page for schedule control instead of a single "trigger next ball" button.
