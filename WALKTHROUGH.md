# Krikbuzz Live — walkthrough

A walkthrough is a short guided tour of the app: what to open, what to click, and what you should see. Use this to review the project, or as a script when you demo it to others.

- **Live demo:** open the live link at the top of [README.md](README.md).
- **Run it locally:** `npm install`, then `npm run dev`, then open http://localhost:3000.

The demo match is India vs Australia at Wankhede Stadium, 6 overs a side. A new ball is bowled every 2.6 seconds. The match loops forever, so it is always live.

The tour takes about 5 minutes. Every step works without creating an account, except where sign-in is noted. The sign-in dialog has one-tap **Demo fan** and **Demo admin** buttons.

## What is on the page

- **Desktop:** three columns. The ball-by-ball feed is on the left. Prediction, leaderboard and Ask are in the middle. Fan chat is on the right.
- **Mobile:** the columns stack, and a bottom bar jumps to **Feed**, **Predict**, **Ask AI** and **Chat**.
- **Top bar:** the bell toggles wicket alerts. **Sign in** opens the auth dialog. When signed in, your avatar menu has **Sign out**, and for admins also **Trigger next ball**.

## 1. Watch a ball (no sign-in)

1. Open the app and leave it for 5–10 seconds.
2. A new ball arrives every 2.6 seconds.

You should see the score, overs, run rate and recent-balls strip update with each ball. Each ball card in the feed shows the outcome, the over token and a short commentary line. Use the filter pills to show **All**, **Boundaries**, **Wickets** or **Extras**.

Check the reconnect: switch your phone or laptop to airplane mode for about 10 seconds, then switch it back. The balls you missed are replayed in order before the live feed continues. No ball is skipped and no ball appears twice.

## 2. Sign in as a fan

1. Click **Sign in**, then **Demo fan**. (Or use `fan@krikbuzz.live` / `Fan@12345`.)
2. Your avatar and name appear at the top right.

Predictions and chat are now open to you. The leaderboard is visible without signing in.

## 3. Call the over (exact +10, next +3)

1. Find the prediction card. It shows **Open now: Over N · Innings I**.
2. Pick a run bucket: **0-5**, **6-10** or **11+**.
3. Click **Lock my call**.

You should see a locked card: "You're in: … runs". The call is final. You get one call per fan per over, and the call locks when that over starts. A new window opens for the next over.

When the over ends, a toast tells you the result. The leaderboard adds 10 points for an exact call, 3 for the neighbouring bucket, and 0 otherwise.

## 4. Chat and moderation

1. In the chat card, type a short message such as "What a shot!" and send it.
2. Try an abusive message (insults or hate).

The normal message appears for everyone in real time. The abusive message is blocked: the server returns HTTP 422 and the UI shows a notice. Blocked messages are not stored.

Rate limit: send messages quickly. You get 5 accepted messages per 10 seconds. After that the input shows a short cooldown (HTTP 429 with `Retry-After`). Blocked messages do not count toward the limit.

## 5. Ask the Match

1. In the Ask card, tap a suggestion such as **Who is the top scorer?**
2. Then ask something the match data cannot answer, such as **Who won the 2011 World Cup?**

A grounded answer appears with a chip: "Checked against stored match data". Numbers come from stored balls, not from the model. The second question gets a refusal instead of a guess. Ask works signed in or out. The mic button appears where the browser supports speech input.

## 6. Admin: trigger a ball and see an innings report

1. Sign out, then open **Sign in → Demo admin**. (Or use `admin@krikbuzz.live` / `Admin@12345`.)
2. Open your avatar menu and click **Trigger next ball**.

One ball is delivered at once, and the auto timer does not add a second ball. The admin button is the only way to trigger a ball. A fan who calls the endpoint directly gets HTTP 403.

When the 6th over ends, an innings report card appears with exactly 3 highlights. Close it; the **View innings N report** button brings it back. When the second innings ends, the match result shows and a new cycle starts. The prediction board starts fresh, and the ball `seq` keeps rising.

## 7. Extras

- **Wicket alerts:** click the bell in the top bar and allow notifications. A toast and a browser alert fire when a wicket falls. Alerts only fire while the page is open.
- **Offline scorecard:** lose the network and the page shows an offline banner with the last cached scorecard. When the network returns, the UI catches up from the last seen ball.
- **Mobile layout:** narrow the window or open the link on a phone. The bottom bar and stacked cards appear.
- **Accessibility:** the page has a skip link, labelled inputs, live regions for new balls, focus rings and reduced-motion support.

## 3-minute demo script

1. **Open the link (45 s).** Point out the live score and the ball arriving every 2.6 s.
2. **Demo fan (30 s).** Lock a call for the open over. Show the locked card.
3. **Ask AI (30 s).** Ask who the top scorer is. Then ask an off-topic question and show the refusal.
4. **Chat (30 s).** Send a normal message, then an abusive one, and show the block.
5. **Demo admin (45 s).** Trigger a ball from the avatar menu. When an over ends, show the points toast and the leaderboard. At the innings end, show the report card.

## Where to look in the code

| Flow | Files |
| --- | --- |
| Ball pipeline (simulate, store, score, advance) | `server/matchEngine.js`, `server/matchService.js`, `server/simulator.js`, `server/db.js` |
| WebSocket replay and live fan-out | `server/hub.js` |
| Predictions and leaderboard | `server/matchService.js`, `server/db.js`, `src/components/PredictionPanel.jsx` |
| Chat, rate limit, moderation | `server/index.js`, `server/moderation.js`, `server/ai.js`, `src/components/ChatPanel.jsx` |
| Ask the Match and grounding | `server/ai.js`, `server/stats.js`, `src/components/AskPanel.jsx` |
| AI provider calls | `server/llm.js` |
| UI shell, realtime hook, styles | `src/App.jsx`, `src/lib/useLiveMatch.js`, `src/styles.css` |
| Tests | `tests/api.test.js` |

## What is real and what is limited

- **AI mode:** with no AI key, the built-in match-data engine writes the commentary, reports and Ask answers. The UI marks these as match-data. With a key (`GEMINI_API_KEY`, `ARK_API_KEY`, `OPENROUTER_API_KEY` or `GROQ_API_KEY`), an LLM improves the text, and every number is still checked against the stored data. Live LLM calls were not tested with a real key.
- **Not tested end to end:** real microphone voice input, a cold offline page load, and push notifications with the tab closed.
- **Free hosting:** on the Render free plan, the first visit after 15 quiet minutes takes about a minute to wake up. The database resets on restart; the demo match and demo accounts come back.
- **Redis scale-out (G1):** optional and off by default. It was smoke-tested with two instances; the single-instance setup is the default.
