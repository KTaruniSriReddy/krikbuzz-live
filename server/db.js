import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DB_PATH, BUCKETS, TEAMS, MATCH } from './config.js';
import { oversFromBalls, round2 } from './matchEngine.js';

let database = null;

export function initDb() {
  if (database) return database;

  if (DB_PATH !== ':memory:' && !DB_PATH.startsWith('file:')) {
    fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  }

  database = new DatabaseSync(DB_PATH);
  database.exec('PRAGMA journal_mode = WAL;');
  database.exec('PRAGMA foreign_keys = ON;');
  database.exec('PRAGMA busy_timeout = 5000;');

  database.exec(`
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS matches (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      format TEXT NOT NULL,
      venue TEXT NOT NULL,
      overs INTEGER NOT NULL,
      team_a TEXT NOT NULL,
      team_b TEXT NOT NULL,
      cycle INTEGER NOT NULL DEFAULT 1,
      runtime TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS balls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      match_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      cycle INTEGER NOT NULL,
      innings INTEGER NOT NULL,
      over_no INTEGER NOT NULL,
      ball_in_over INTEGER NOT NULL,
      legal INTEGER NOT NULL,
      kind TEXT NOT NULL,
      bat_runs INTEGER NOT NULL DEFAULT 0,
      extra_type TEXT,
      extra_runs INTEGER NOT NULL DEFAULT 0,
      runs INTEGER NOT NULL,
      is_wicket INTEGER NOT NULL DEFAULT 0,
      wicket_type TEXT,
      label TEXT NOT NULL,
      batting_team TEXT NOT NULL,
      bowling_team TEXT NOT NULL,
      batter TEXT NOT NULL,
      non_striker TEXT NOT NULL,
      bowler TEXT NOT NULL,
      score_runs INTEGER NOT NULL,
      score_wickets INTEGER NOT NULL,
      score_legal_balls INTEGER NOT NULL,
      commentary TEXT NOT NULL,
      commentary_source TEXT NOT NULL DEFAULT 'match-data',
      created_at TEXT NOT NULL,
      UNIQUE (match_id, seq)
    );

    CREATE INDEX IF NOT EXISTS idx_balls_match_seq ON balls (match_id, seq);
    CREATE INDEX IF NOT EXISTS idx_balls_cycle ON balls (match_id, cycle, innings);

    CREATE TABLE IF NOT EXISTS predictions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      match_id TEXT NOT NULL,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      cycle INTEGER NOT NULL,
      innings INTEGER NOT NULL,
      over_no INTEGER NOT NULL,
      bucket TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
      points INTEGER,
      created_at TEXT NOT NULL,
      scored_at TEXT,
      UNIQUE (match_id, cycle, innings, over_no, user_id)
    );

    CREATE INDEX IF NOT EXISTS idx_predictions_match_cycle ON predictions (match_id, cycle);

    CREATE TABLE IF NOT EXISTS chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      match_id TEXT NOT NULL,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      user_name TEXT NOT NULL,
      user_role TEXT NOT NULL DEFAULT 'fan',
      text TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_chat_match_id ON chat_messages (match_id, id);

    CREATE TABLE IF NOT EXISTS summaries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      match_id TEXT NOT NULL,
      cycle INTEGER NOT NULL,
      innings INTEGER NOT NULL,
      text TEXT NOT NULL,
      highlights TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'match-data',
      created_at TEXT NOT NULL,
      UNIQUE (match_id, cycle, innings)
    );
  `);

  return database;
}

export function getDb() {
  return database || initDb();
}

export function nowIso() {
  return new Date().toISOString();
}

// ---------- Users ----------

export function findUserByEmail(email) {
  return getDb()
    .prepare('SELECT * FROM users WHERE email = ?')
    .get(String(email).toLowerCase().trim());
}

export function getUserById(id) {
  return getDb().prepare('SELECT * FROM users WHERE id = ?').get(Number(id));
}

export function createUser({ email, passwordHash, name, role = 'fan' }) {
  const info = getDb()
    .prepare('INSERT INTO users (email, password_hash, name, role, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(String(email).toLowerCase().trim(), passwordHash, name, role, nowIso());
  return getUserById(Number(info.lastInsertRowid));
}

export function toPublicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    createdAt: row.created_at
  };
}

export function countUsers() {
  return Number(getDb().prepare('SELECT COUNT(*) AS count FROM users').get().count);
}

// ---------- Matches ----------

export function getMatchRow(matchId) {
  return getDb().prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
}

export function getAllMatchRows() {
  return getDb().prepare('SELECT * FROM matches ORDER BY created_at ASC').all();
}

export function insertMatchRow({ id, title, format, venue, overs, teamA, teamB, cycle, runtime }) {
  const now = nowIso();
  getDb()
    .prepare(
      `INSERT INTO matches (id, title, format, venue, overs, team_a, team_b, cycle, runtime, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(id, title, format, venue, overs, teamA, teamB, cycle, JSON.stringify(runtime), now, now);
}

export function updateMatchRuntime(matchId, cycle, runtime) {
  getDb()
    .prepare('UPDATE matches SET cycle = ?, runtime = ?, updated_at = ? WHERE id = ?')
    .run(cycle, JSON.stringify(runtime), nowIso(), matchId);
}

// ---------- Balls ----------

export function rowToBall(row) {
  if (!row) return null;
  const legalBalls = Number(row.score_legal_balls);
  const runs = Number(row.score_runs);
  return {
    id: row.id,
    matchId: row.match_id,
    seq: Number(row.seq),
    cycle: Number(row.cycle),
    innings: Number(row.innings),
    over: Number(row.over_no),
    ball: Number(row.ball_in_over),
    label: row.label,
    legal: Boolean(row.legal),
    kind: row.kind,
    runs: Number(row.runs),
    batRuns: Number(row.bat_runs),
    extra: row.extra_type ? { type: row.extra_type, runs: Number(row.extra_runs) } : null,
    extraType: row.extra_type || null,
    extraRuns: Number(row.extra_runs),
    isWicket: Boolean(row.is_wicket),
    wicket: row.is_wicket ? { type: row.wicket_type, batter: row.batter } : null,
    wicketType: row.wicket_type || null,
    battingTeam: row.batting_team,
    bowlingTeam: row.bowling_team,
    batter: row.batter,
    nonStriker: row.non_striker,
    bowler: row.bowler,
    score: {
      runs,
      wickets: Number(row.score_wickets),
      legalBalls,
      overs: oversFromBalls(legalBalls),
      runRate: legalBalls > 0 ? round2(runs / (legalBalls / 6)) : 0
    },
    commentary: row.commentary,
    commentarySource: row.commentary_source,
    createdAt: row.created_at
  };
}

export function getLatestSeq(matchId) {
  const row = getDb()
    .prepare('SELECT COALESCE(MAX(seq), 0) AS seq FROM balls WHERE match_id = ?')
    .get(matchId);
  return Number(row.seq);
}

export function getBallById(id) {
  return rowToBall(getDb().prepare('SELECT * FROM balls WHERE id = ?').get(Number(id)));
}

export function getBallsAfter(matchId, since) {
  return getDb()
    .prepare('SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC')
    .all(matchId, Number(since))
    .map(rowToBall);
}

export function getCycleBalls(matchId, cycle) {
  return getDb()
    .prepare('SELECT * FROM balls WHERE match_id = ? AND cycle = ? ORDER BY seq ASC')
    .all(matchId, Number(cycle))
    .map(rowToBall);
}

export function getRecentBalls(matchId, cycle, innings, limit = 12) {
  const rows = getDb()
    .prepare(
      `SELECT * FROM (
         SELECT * FROM balls
         WHERE match_id = ? AND cycle = ? AND innings = ?
         ORDER BY seq DESC LIMIT ?
       ) ORDER BY seq ASC`
    )
    .all(matchId, Number(cycle), Number(innings), Number(limit));
  return rows.map(rowToBall);
}

export function insertBall({ matchId, seq, ball, commentary, commentarySource, createdAt }) {
  const info = getDb()
    .prepare(
      `INSERT INTO balls (
         match_id, seq, cycle, innings, over_no, ball_in_over, legal, kind,
         bat_runs, extra_type, extra_runs, runs, is_wicket, wicket_type, label,
         batting_team, bowling_team, batter, non_striker, bowler,
         score_runs, score_wickets, score_legal_balls, commentary, commentary_source, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      matchId,
      seq,
      ball.cycle,
      ball.innings,
      ball.over,
      ball.ball,
      ball.legal ? 1 : 0,
      ball.kind,
      ball.batRuns,
      ball.extraType || null,
      ball.extraRuns,
      ball.runs,
      ball.isWicket ? 1 : 0,
      ball.wicketType || null,
      ball.label,
      ball.battingTeam,
      ball.bowlingTeam,
      ball.batter,
      ball.nonStriker,
      ball.bowler,
      ball.score.runs,
      ball.score.wickets,
      ball.score.legalBalls,
      commentary,
      commentarySource,
      createdAt
    );
  return getBallById(Number(info.lastInsertRowid));
}

export function updateBallCommentary(matchId, seq, commentary, source) {
  return getDb()
    .prepare('UPDATE balls SET commentary = ?, commentary_source = ? WHERE match_id = ? AND seq = ?')
    .run(commentary, source, matchId, Number(seq));
}

// ---------- Predictions ----------

export function getPredictionForUser({ matchId, userId, cycle, innings, over }) {
  return getDb()
    .prepare(
      `SELECT * FROM predictions
       WHERE match_id = ? AND user_id = ? AND cycle = ? AND innings = ? AND over_no = ?`
    )
    .get(matchId, Number(userId), Number(cycle), Number(innings), Number(over));
}

export function insertPrediction({ matchId, userId, cycle, innings, over, bucket }) {
  const info = getDb()
    .prepare(
      `INSERT INTO predictions (match_id, user_id, cycle, innings, over_no, bucket, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(matchId, Number(userId), Number(cycle), Number(innings), Number(over), bucket, nowIso());
  return getDb().prepare('SELECT * FROM predictions WHERE id = ?').get(Number(info.lastInsertRowid));
}

export function getPredictionsForOver({ matchId, cycle, innings, over }) {
  return getDb()
    .prepare(
      `SELECT p.*, u.name AS user_name
       FROM predictions p JOIN users u ON u.id = p.user_id
       WHERE p.match_id = ? AND p.cycle = ? AND p.innings = ? AND p.over_no = ? AND p.points IS NULL`
    )
    .all(matchId, Number(cycle), Number(innings), Number(over));
}

export function updatePredictionPoints(id, points, scoredAt = nowIso()) {
  getDb().prepare('UPDATE predictions SET points = ?, scored_at = ? WHERE id = ?').run(points, scoredAt, Number(id));
}

export function predictionToPublic(row) {
  if (!row) return null;
  return {
    id: row.id,
    matchId: row.match_id,
    userId: row.user_id,
    cycle: Number(row.cycle),
    innings: Number(row.innings),
    over: Number(row.over_no),
    bucket: row.bucket,
    points: row.points === null || row.points === undefined ? null : Number(row.points),
    scored: row.points !== null && row.points !== undefined,
    createdAt: row.created_at,
    scoredAt: row.scored_at
  };
}

export function getUserPredictions(matchId, userId, cycle) {
  return getDb()
    .prepare(
      `SELECT * FROM predictions
       WHERE match_id = ? AND user_id = ? AND cycle = ?
       ORDER BY innings ASC, over_no ASC`
    )
    .all(matchId, Number(userId), Number(cycle))
    .map(predictionToPublic);
}

export function getLeaderboard(matchId, cycle) {
  const rows = getDb()
    .prepare(
      `SELECT
         u.id AS user_id,
         u.name AS user_name,
         COUNT(p.id) AS predictions,
         COALESCE(SUM(CASE WHEN p.points IS NOT NULL THEN p.points ELSE 0 END), 0) AS points,
         COALESCE(SUM(CASE WHEN p.points = 10 THEN 1 ELSE 0 END), 0) AS correct,
         COALESCE(SUM(CASE WHEN p.points = 3 THEN 1 ELSE 0 END), 0) AS close,
         COALESCE(SUM(CASE WHEN p.points IS NULL THEN 1 ELSE 0 END), 0) AS pending,
         MIN(p.created_at) AS first_at
       FROM predictions p
       JOIN users u ON u.id = p.user_id
       WHERE p.match_id = ? AND p.cycle = ?
       GROUP BY u.id, u.name
       ORDER BY points DESC, correct DESC, first_at ASC, u.name COLLATE NOCASE ASC`
    )
    .all(matchId, Number(cycle));

  return rows.map((row, index) => {
    const predictions = Number(row.predictions);
    const correct = Number(row.correct);
    return {
      rank: index + 1,
      userId: row.user_id,
      name: row.user_name,
      points: Number(row.points),
      predictions,
      correct,
      close: Number(row.close),
      pending: Number(row.pending),
      accuracy: predictions > 0 ? Math.round((correct / predictions) * 100) : 0
    };
  });
}

// ---------- Chat ----------

export function rowToChat(row) {
  if (!row) return null;
  return {
    id: row.id,
    matchId: row.match_id,
    userId: row.user_id,
    userName: row.user_name,
    userRole: row.user_role,
    text: row.text,
    createdAt: row.created_at
  };
}

export function insertChatMessage({ matchId, userId, userName, userRole = 'fan', text, createdAt = nowIso() }) {
  const info = getDb()
    .prepare(
      `INSERT INTO chat_messages (match_id, user_id, user_name, user_role, text, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(matchId, Number(userId), userName, userRole, text, createdAt);
  return rowToChat(
    getDb().prepare('SELECT * FROM chat_messages WHERE id = ?').get(Number(info.lastInsertRowid))
  );
}

export function getChatMessages(matchId, limit = 80) {
  const safeLimit = Math.min(200, Math.max(1, Number(limit) || 80));
  return getDb()
    .prepare(
      `SELECT * FROM (
         SELECT * FROM chat_messages WHERE match_id = ? ORDER BY id DESC LIMIT ?
       ) ORDER BY id ASC`
    )
    .all(matchId, safeLimit)
    .map(rowToChat);
}

// ---------- Summaries ----------

export function rowToSummary(row) {
  if (!row) return null;
  let highlights = [];
  try {
    highlights = JSON.parse(row.highlights);
  } catch {
    highlights = [];
  }
  return {
    id: row.id,
    matchId: row.match_id,
    cycle: Number(row.cycle),
    innings: Number(row.innings),
    text: row.text,
    highlights: Array.isArray(highlights) ? highlights : [],
    source: row.source,
    createdAt: row.created_at
  };
}

export function getSummary(matchId, cycle, innings) {
  return rowToSummary(
    getDb()
      .prepare('SELECT * FROM summaries WHERE match_id = ? AND cycle = ? AND innings = ?')
      .get(matchId, Number(cycle), Number(innings))
  );
}

export function getSummaries(matchId, cycle) {
  return getDb()
    .prepare('SELECT * FROM summaries WHERE match_id = ? AND cycle = ? ORDER BY innings ASC')
    .all(matchId, Number(cycle))
    .map(rowToSummary);
}

export function upsertSummary({ matchId, cycle, innings, text, highlights, source = 'match-data' }) {
  getDb()
    .prepare(
      `INSERT INTO summaries (match_id, cycle, innings, text, highlights, source, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(match_id, cycle, innings) DO UPDATE SET
         text = excluded.text,
         highlights = excluded.highlights,
         source = excluded.source,
         created_at = excluded.created_at`
    )
    .run(matchId, Number(cycle), Number(innings), text, JSON.stringify(highlights), source, nowIso());
  return getSummary(matchId, cycle, innings);
}

// ---------- Meta ----------

export function getMeta(key) {
  return getDb().prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value ?? null;
}

export function setMeta(key, value) {
  getDb()
    .prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, String(value));
}

// Re-exported for convenience in services.
export { BUCKETS, TEAMS, MATCH };
