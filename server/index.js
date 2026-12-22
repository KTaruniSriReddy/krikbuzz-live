import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

import {
  BUCKETS,
  JWT_EXPIRES_IN,
  JWT_SECRET,
  MATCH,
  PORT,
  REDIS_URL,
  RUN_SIMULATOR
} from './config.js';
import {
  initDb,
  findUserByEmail,
  getUserById,
  createUser,
  toPublicUser,
  getMatchRow,
  getBallsAfter,
  getCycleBalls,
  insertPrediction,
  getPredictionForUser,
  predictionToPublic,
  getUserPredictions,
  getLeaderboard,
  getChatMessages,
  insertChatMessage,
  nowIso
} from './db.js';
import { seedDatabase } from './seed.js';
import { getNextPrediction } from './matchEngine.js';
import { getAiInfo, moderateText, answerQuestion } from './ai.js';
import { createHub } from './hub.js';
import { createMatchService, runtimeFromRow } from './matchService.js';
import { createSimulator } from './simulator.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');

// ---------- Boot storage and seeds ----------
initDb();
seedDatabase();

// ---------- Service + realtime hub ----------
let service;
const hub = createHub({
  matchExists: (matchId) => Boolean(getMatchRow(matchId)),
  getSnapshot: (matchId) => service.getSnapshot(matchId),
  getBallsAfter: (matchId, since) => getBallsAfter(matchId, since),
  redisUrl: REDIS_URL
});
service = createMatchService({ hub });
const simulator = createSimulator({ deliver: (matchId) => service.deliverNextBall(matchId) });

// ---------- App ----------
const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  next();
});
app.use(express.json({ limit: '32kb' }));

const asyncRoute = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ---------- Auth helpers ----------
function signToken(user) {
  return jwt.sign({ role: user.role }, JWT_SECRET, {
    subject: String(user.id),
    expiresIn: JWT_EXPIRES_IN
  });
}

function extractUser(req) {
  const header = req.headers.authorization || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  try {
    const payload = jwt.verify(match[1].trim(), JWT_SECRET);
    const row = getUserById(Number(payload.sub));
    return row ? toPublicUser(row) : null;
  } catch {
    return null;
  }
}

function requireAuth(req, res, next) {
  const user = extractUser(req);
  if (!user) {
    return res.status(401).json({ error: 'Authentication required. Send a Bearer token.', code: 'UNAUTHORIZED' });
  }
  req.user = user;
  return next();
}

function optionalAuth(req, res, next) {
  req.user = extractUser(req);
  return next();
}

function requireAdmin(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Authentication required. Send a Bearer token.', code: 'UNAUTHORIZED' });
  }
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access required.', code: 'FORBIDDEN' });
  }
  return next();
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ---------- Health + AI status ----------
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok' });
});

app.get('/api/ai/status', (req, res) => {
  const ai = getAiInfo();
  res.json({
    ai: {
      enabled: ai.enabled,
      provider: ai.provider,
      model: ai.model,
      mode: ai.mode,
      label: ai.label,
      tasks: ai.tasks
    }
  });
});

// ---------- Auth ----------
app.post('/api/auth/signup', (req, res) => {
  const body = req.body || {};
  const email = String(body.email || '').trim().toLowerCase();
  const password = typeof body.password === 'string' ? body.password : '';
  const name = String(body.name || '').trim().replace(/\s+/g, ' ');

  if (!EMAIL_RE.test(email) || email.length > 254) {
    return res.status(400).json({ error: 'Enter a valid email address.', code: 'INVALID_EMAIL' });
  }
  if (password.length < 6 || password.length > 100) {
    return res.status(400).json({ error: 'Password must be between 6 and 100 characters.', code: 'INVALID_PASSWORD' });
  }
  if (name.length < 2 || name.length > 40) {
    return res.status(400).json({ error: 'Name must be between 2 and 40 characters.', code: 'INVALID_NAME' });
  }
  if (findUserByEmail(email)) {
    return res.status(409).json({ error: 'An account with this email already exists.', code: 'EMAIL_TAKEN' });
  }

  // New signups are always fans. Admin is assigned only by server-side seed/env.
  const row = createUser({
    email,
    passwordHash: bcrypt.hashSync(password, 10),
    name,
    role: 'fan'
  });
  const user = toPublicUser(row);
  return res.status(201).json({ token: signToken(user), user });
});

app.post('/api/auth/login', (req, res) => {
  const body = req.body || {};
  const email = String(body.email || '').trim().toLowerCase();
  const password = typeof body.password === 'string' ? body.password : '';
  const row = findUserByEmail(email);

  if (!row || !bcrypt.compareSync(password, row.password_hash)) {
    return res.status(401).json({ error: 'Invalid email or password.', code: 'INVALID_CREDENTIALS' });
  }
  const user = toPublicUser(row);
  return res.json({ token: signToken(user), user });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

// ---------- Matches ----------
app.get('/api/matches', optionalAuth, (req, res) => {
  res.json({ matches: service.getMatches() });
});

app.get('/api/matches/:id', optionalAuth, (req, res) => {
  const match = service.getMatch(req.params.id);
  if (!match) return res.status(404).json({ error: 'Match not found.', code: 'MATCH_NOT_FOUND' });
  return res.json({ match });
});

app.get('/api/matches/:id/balls', (req, res) => {
  const row = getMatchRow(req.params.id);
  if (!row) return res.status(404).json({ error: 'Match not found.', code: 'MATCH_NOT_FOUND' });

  if (req.query.since !== undefined && req.query.since !== '') {
    const since = Number(req.query.since);
    if (!Number.isFinite(since) || !Number.isInteger(since) || since < 0) {
      return res.status(400).json({ error: 'since must be a non-negative integer.', code: 'INVALID_SINCE' });
    }
    return res.json({ balls: getBallsAfter(row.id, since) });
  }

  const runtime = runtimeFromRow(row);
  return res.json({ balls: getCycleBalls(row.id, runtime.cycle) });
});

// ---------- Predictions ----------
app.get('/api/matches/:id/predictions/me', requireAuth, (req, res) => {
  const row = getMatchRow(req.params.id);
  if (!row) return res.status(404).json({ error: 'Match not found.', code: 'MATCH_NOT_FOUND' });
  const runtime = runtimeFromRow(row);
  return res.json({
    cycle: runtime.cycle,
    predictions: getUserPredictions(row.id, req.user.id, runtime.cycle),
    open: getNextPrediction(runtime, MATCH)
  });
});

app.post('/api/matches/:id/predictions', requireAuth, (req, res) => {
  const row = getMatchRow(req.params.id);
  if (!row) return res.status(404).json({ error: 'Match not found.', code: 'MATCH_NOT_FOUND' });

  const body = req.body || {};
  const innings = Number(body.innings);
  const over = Number(body.over);
  const bucket = body.bucket;

  if (!Number.isInteger(innings) || innings < 1 || innings > 2) {
    return res.status(400).json({ error: 'innings must be 1 or 2.', code: 'INVALID_INNINGS' });
  }
  if (!Number.isInteger(over) || over < 1 || over > MATCH.overs) {
    return res.status(400).json({ error: `over must be an integer from 1 to ${MATCH.overs}.`, code: 'INVALID_OVER' });
  }
  if (!BUCKETS.includes(bucket)) {
    return res.status(400).json({ error: 'bucket must be one of 0-5, 6-10 or 11+.', code: 'INVALID_BUCKET' });
  }

  const runtime = runtimeFromRow(row);
  const open = getNextPrediction(runtime, MATCH);

  if (!open) {
    return res.status(409).json({
      error: 'Predictions are closed right now. The next window opens when a new innings or match starts.',
      code: 'PREDICTIONS_CLOSED'
    });
  }

  if (innings !== open.innings || over !== open.over) {
    const isPast = innings < open.innings || (innings === open.innings && over < open.over);
    if (isPast) {
      return res.status(409).json({
        error: `Innings ${innings}, over ${over} is locked because that over has already started.`,
        code: 'PREDICTION_LOCKED',
        open
      });
    }
    return res.status(409).json({
      error: `Predictions are only open for innings ${open.innings}, over ${open.over} right now.`,
      code: 'PREDICTION_NOT_OPEN',
      open
    });
  }

  const existing = getPredictionForUser({
    matchId: row.id,
    userId: req.user.id,
    cycle: runtime.cycle,
    innings: open.innings,
    over: open.over
  });
  if (existing) {
    return res.status(409).json({
      error: 'You already predicted this over. One call per fan per over.',
      code: 'ALREADY_PREDICTED',
      prediction: predictionToPublic(existing)
    });
  }

  const created = insertPrediction({
    matchId: row.id,
    userId: req.user.id,
    cycle: runtime.cycle,
    innings: open.innings,
    over: open.over,
    bucket
  });

  return res.status(201).json({
    prediction: predictionToPublic(created),
    scoring: { exact: 10, adjacent: 3 }
  });
});

app.get('/api/matches/:id/leaderboard', (req, res) => {
  const row = getMatchRow(req.params.id);
  if (!row) return res.status(404).json({ error: 'Match not found.', code: 'MATCH_NOT_FOUND' });
  const runtime = runtimeFromRow(row);
  res.json({
    leaderboard: getLeaderboard(row.id, runtime.cycle),
    cycle: runtime.cycle,
    scoring: { exact: 10, adjacent: 3 }
  });
});

// ---------- Fan chat ----------
const CHAT_WINDOW_MS = 10000;
const CHAT_MAX_MESSAGES = 5;
const chatRate = new Map();

function activeChatTimestamps(key, now) {
  const list = chatRate.get(key) || [];
  return list.filter((timestamp) => now - timestamp < CHAT_WINDOW_MS);
}

app.get('/api/matches/:id/chat', (req, res) => {
  const row = getMatchRow(req.params.id);
  if (!row) return res.status(404).json({ error: 'Match not found.', code: 'MATCH_NOT_FOUND' });
  const limit = req.query.limit === undefined ? 80 : Number(req.query.limit);
  res.json({ messages: getChatMessages(row.id, Number.isFinite(limit) ? limit : 80) });
});

app.post(
  '/api/matches/:id/chat',
  requireAuth,
  asyncRoute(async (req, res) => {
    const row = getMatchRow(req.params.id);
    if (!row) return res.status(404).json({ error: 'Match not found.', code: 'MATCH_NOT_FOUND' });

    const rawText = typeof req.body?.text === 'string' ? req.body.text : '';
    const text = rawText
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (!text) {
      return res.status(400).json({ error: 'Message text is required.', code: 'EMPTY_MESSAGE' });
    }
    if (text.length > 280) {
      return res.status(422).json({ error: 'Message must be 280 characters or fewer.', code: 'MESSAGE_TOO_LONG' });
    }

    const key = `${row.id}:${req.user.id}`;
    const now = Date.now();
    const before = activeChatTimestamps(key, now);
    if (before.length >= CHAT_MAX_MESSAGES) {
      const retryAfter = Math.max(1, Math.ceil((CHAT_WINDOW_MS - (now - before[0])) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      return res.status(429).json({
        error: `You are buzzing too fast. You can send 5 messages every 10 seconds. Try again in ${retryAfter}s.`,
        code: 'RATE_LIMITED',
        retryAfter
      });
    }

    const moderation = await moderateText(text);
    if (moderation.blocked) {
      return res.status(422).json({
        error: 'AI moderation blocked that message. Please keep the fan stand respectful.',
        code: 'MODERATION_BLOCKED',
        reason: moderation.reason || 'abusive language',
        source: moderation.source
      });
    }

    // Re-check after the async moderation call so concurrent messages cannot exceed the limit.
    const after = activeChatTimestamps(key, Date.now());
    if (after.length >= CHAT_MAX_MESSAGES) {
      const retryAfter = Math.max(1, Math.ceil((CHAT_WINDOW_MS - (Date.now() - after[0])) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      return res.status(429).json({
        error: `You are buzzing too fast. You can send 5 messages every 10 seconds. Try again in ${retryAfter}s.`,
        code: 'RATE_LIMITED',
        retryAfter
      });
    }

    after.push(Date.now());
    chatRate.set(key, after);
    if (chatRate.size > 2000) {
      for (const [mapKey, timestamps] of chatRate) {
        if (!timestamps.some((timestamp) => Date.now() - timestamp < CHAT_WINDOW_MS)) chatRate.delete(mapKey);
      }
    }

    const message = insertChatMessage({
      matchId: row.id,
      userId: req.user.id,
      userName: req.user.name,
      userRole: req.user.role,
      text,
      createdAt: nowIso()
    });

    hub.broadcast(row.id, { type: 'chat', message });
    return res.status(201).json({ message, moderation: { allowed: true, source: moderation.source } });
  })
);

// ---------- Ask the match ----------
app.post(
  '/api/matches/:id/ask',
  optionalAuth,
  asyncRoute(async (req, res) => {
    const row = getMatchRow(req.params.id);
    if (!row) return res.status(404).json({ error: 'Match not found.', code: 'MATCH_NOT_FOUND' });

    const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    if (!question) {
      return res.status(400).json({ error: 'question is required.', code: 'EMPTY_QUESTION' });
    }
    if (question.length > 500) {
      return res.status(422).json({ error: 'question must be 500 characters or fewer.', code: 'QUESTION_TOO_LONG' });
    }

    const runtime = runtimeFromRow(row);
    const result = await answerQuestion({ matchId: row.id, cycle: runtime.cycle, question });
    if (!result) {
      return res.status(404).json({ error: 'Match not found.', code: 'MATCH_NOT_FOUND' });
    }
    return res.json({
      answer: result.answer,
      source: result.source,
      grounded: true,
      intent: result.intent
    });
  })
);

// ---------- Admin simulator control ----------
app.post('/api/matches/:id/simulate', requireAuth, requireAdmin, (req, res) => {
  const row = getMatchRow(req.params.id);
  if (!row) return res.status(404).json({ error: 'Match not found.', code: 'MATCH_NOT_FOUND' });

  const result = simulator.triggerNow(row.id);
  if (!result) return res.status(404).json({ error: 'Match not found.', code: 'MATCH_NOT_FOUND' });
  res.status(201).json({
    ball: result.ball,
    seq: result.ball.seq,
    scoreboard: result.scoreboard,
    nextPrediction: result.nextPrediction
  });
});

// ---------- API fallback + static client ----------
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'API route not found.', code: 'NOT_FOUND' });
});

if (fs.existsSync(distDir)) {
  app.use(
    express.static(distDir, {
      index: false,
      maxAge: '1h',
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('sw.js') || filePath.endsWith('manifest.webmanifest')) {
          res.setHeader('Cache-Control', 'no-cache');
        }
      }
    })
  );
  app.get('*', (req, res, next) => {
    if (req.method !== 'GET') return next();
    return res.sendFile(path.join(distDir, 'index.html'));
  });
} else {
  app.get('*', (req, res) => {
    res
      .status(503)
      .type('text/plain')
      .send('Krikbuzz Live API is running. Build the client with "npm run build" and restart.');
  });
}

// ---------- Errors ----------
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON body.', code: 'INVALID_JSON' });
  }
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request body is too large.', code: 'BODY_TOO_LARGE' });
  }
  console.error('[server] unhandled error:', err);
  return res.status(500).json({ error: 'Something went wrong on the server.', code: 'INTERNAL_ERROR' });
});

// ---------- HTTP + WebSocket server ----------
const server = http.createServer(app);
server.on('upgrade', (req, socket, head) => {
  if (!hub.handleUpgrade(req, socket, head)) {
    socket.destroy();
  }
});

server.listen(PORT, '0.0.0.0', () => {
  if (RUN_SIMULATOR) simulator.start();
  else console.log('Auto simulator is off on this instance (RUN_SIMULATOR=false).');
  const ai = getAiInfo();
  console.log(`Krikbuzz Live listening on http://0.0.0.0:${PORT}`);
  console.log(`AI mode: ${ai.enabled ? `${ai.label} (${ai.model})` : 'local match-data engine (set GEMINI_API_KEY, ARK_API_KEY, OPENROUTER_API_KEY or GROQ_API_KEY for LLM mode)'}`);
  if (REDIS_URL) {
    // Non-blocking: a Redis that starts later is picked up by the reconnect loop.
    hub
      .connectRedis(REDIS_URL)
      .then(() => console.log(`Scale-out: Redis fan-out active (instance ${hub.instanceId.slice(0, 8)})`))
      .catch((error) => console.warn('[hub] Redis fan-out could not start; staying single-instance:', error.message));
  } else {
    console.log('Scale-out: single-instance hub (set REDIS_URL to fan out across instances)');
  }
  console.log('Demo match "demo" is live. Simulator interval:', simulator.stats().intervalMs, 'ms');
});

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  simulator.stop();
  hub.close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
