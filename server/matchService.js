import { MATCH, BUCKETS } from './config.js';
import {
  getDb,
  getMatchRow,
  getAllMatchRows,
  getLatestSeq,
  getRecentBalls,
  insertBall,
  updateMatchRuntime,
  updateBallCommentary,
  getPredictionsForOver,
  updatePredictionPoints,
  upsertSummary,
  getSummaries,
  nowIso
} from './db.js';
import {
  playNextBall,
  createRuntime,
  buildScoreboard,
  getNextPrediction,
  teamPublic
} from './matchEngine.js';
import { fallbackBallCommentary } from './commentary.js';
import {
  enhanceBallCommentary,
  createLocalInningsSummary,
  enhanceInningsSummary,
  getAiInfo
} from './ai.js';

export function runtimeFromRow(row) {
  try {
    const runtime = JSON.parse(row.runtime);
    if (runtime && Array.isArray(runtime.batters) && runtime.bowlers) return runtime;
  } catch {
    // fall through to a clean runtime
  }
  return createRuntime(row.cycle || 1, 1, null, MATCH);
}

export function buildMatchPayload(row, runtimeOverride = null) {
  const runtime = runtimeOverride || runtimeFromRow(row);
  const recentBalls = getRecentBalls(row.id, runtime.cycle, runtime.innings, 12);
  const scoreboard = buildScoreboard(runtime, recentBalls, MATCH);

  return {
    id: row.id,
    title: row.title,
    format: row.format,
    venue: row.venue,
    overs: row.overs,
    status: 'live',
    teams: {
      a: teamPublic(row.team_a),
      b: teamPublic(row.team_b)
    },
    phase: runtime.phase,
    cycle: runtime.cycle,
    innings: runtime.innings,
    scoreboard,
    nextPrediction: getNextPrediction(runtime, MATCH),
    lastSeq: getLatestSeq(row.id),
    result: runtime.result || null,
    summaries: getSummaries(row.id, runtime.cycle),
    ai: getAiInfo()
  };
}

export function createMatchService({ hub }) {
  let pendingCommentary = 0;
  let pendingSummary = 0;

  function getRuntime(matchId) {
    const row = getMatchRow(matchId);
    if (!row) return null;
    return runtimeFromRow(row);
  }

  function getMatches() {
    return getAllMatchRows().map((row) => buildMatchPayload(row));
  }

  function getMatch(matchId) {
    const row = getMatchRow(matchId);
    if (!row) return null;
    return buildMatchPayload(row);
  }

  function getSnapshot(matchId) {
    const row = getMatchRow(matchId);
    if (!row) return null;
    const runtime = runtimeFromRow(row);
    const recentBalls = getRecentBalls(matchId, runtime.cycle, runtime.innings, 12);
    return {
      lastSeq: getLatestSeq(matchId),
      cycle: runtime.cycle,
      phase: runtime.phase,
      result: runtime.result || null,
      scoreboard: buildScoreboard(runtime, recentBalls, MATCH),
      nextPrediction: getNextPrediction(runtime, MATCH)
    };
  }

  function scoreOverPredictions({ matchId, cycle, innings, over, runs, tokens, complete, at }) {
    const bucket = runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+';
    const bucketIndex = BUCKETS.indexOf(bucket);
    const pending = getPredictionsForOver({ matchId, cycle, innings, over });
    const scored = [];

    for (const prediction of pending) {
      const distance = Math.abs(BUCKETS.indexOf(prediction.bucket) - bucketIndex);
      const points = distance === 0 ? 10 : distance === 1 ? 3 : 0;
      updatePredictionPoints(prediction.id, points, at);
      scored.push({
        predictionId: prediction.id,
        userId: prediction.user_id,
        name: prediction.user_name,
        bucket: prediction.bucket,
        points
      });
    }

    return { cycle, innings, over, runs, tokens, complete, bucket, scored };
  }

  /**
   * The live pipeline. The ball is stored and fanned out synchronously.
   * Any LLM work runs afterwards, so commentary or summaries can never block it.
   */
  function deliverNextBall(matchId) {
    const row = getMatchRow(matchId);
    if (!row) return null;

    const runtimeBefore = runtimeFromRow(row);
    const play = playNextBall(runtimeBefore, MATCH);
    const runtime = play.runtime;
    const seq = getLatestSeq(matchId) + 1;
    const createdAt = nowIso();

    const baseBall = {
      ...play.ball,
      seq,
      createdAt,
      extra: play.ball.extraType
        ? { type: play.ball.extraType, runs: play.ball.extraRuns }
        : null
    };
    const localLine = fallbackBallCommentary(baseBall);
    const db = getDb();
    let ball;
    let overResult = null;

    db.exec('BEGIN IMMEDIATE');
    try {
      ball = insertBall({
        matchId,
        seq,
        ball: play.ball,
        commentary: localLine,
        commentarySource: 'match-data',
        createdAt
      });

      if (play.overResult) {
        overResult = scoreOverPredictions({
          matchId,
          cycle: runtime.cycle,
          innings: play.overResult.innings,
          over: play.overResult.over,
          runs: play.overResult.runs,
          tokens: play.overResult.tokens,
          complete: play.overResult.complete,
          at: createdAt
        });
      }

      updateMatchRuntime(matchId, runtime.cycle, runtime);
      db.exec('COMMIT');
    } catch (error) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore rollback errors
      }
      throw error;
    }

    const recentBalls = getRecentBalls(matchId, runtime.cycle, runtime.innings, 12);
    const scoreboard = buildScoreboard(runtime, recentBalls, MATCH);
    const nextPrediction = getNextPrediction(runtime, MATCH);

    const envelope = {
      type: 'ball',
      matchId,
      ...ball,
      ball,
      scoreboard,
      nextPrediction,
      cycle: runtime.cycle,
      phase: runtime.phase,
      result: runtime.result || null,
      matchEnded: Boolean(play.matchEnded),
      overResult: overResult || null
    };

    // 1. Live feed first: stored + fanned out before any AI call.
    hub.broadcastBall(envelope);

    if (overResult) {
      hub.broadcast(matchId, { type: 'over_result', ...overResult, nextPrediction });
    }

    // 2. Innings report: instant baseline, then an optional LLM upgrade.
    let summary = null;
    if (play.inningsEnded) {
      const endedInnings = play.ball.innings;
      const cycle = runtime.cycle;
      const localSummary = createLocalInningsSummary(matchId, cycle, endedInnings);
      summary = upsertSummary({
        matchId,
        cycle,
        innings: endedInnings,
        text: localSummary.text,
        highlights: localSummary.highlights,
        source: localSummary.source
      });
      hub.broadcast(matchId, { type: 'summary', summary });

      if (getAiInfo().enabled && pendingSummary < 2) {
        pendingSummary += 1;
        enhanceInningsSummary({ matchId, cycle, innings: endedInnings, local: localSummary })
          .then((enhanced) => {
            if (!enhanced) return;
            const saved = upsertSummary({
              matchId,
              cycle,
              innings: endedInnings,
              text: enhanced.text,
              highlights: enhanced.highlights,
              source: enhanced.source
            });
            hub.broadcast(matchId, { type: 'summary', summary: saved });
          })
          .catch((error) => console.warn('[ai] innings summary upgrade failed:', error.message))
          .finally(() => {
            pendingSummary -= 1;
          });
      }
    }

    // 3. One-line AI commentary upgrade from ball data only.
    if (getAiInfo().enabled && pendingCommentary < 2) {
      pendingCommentary += 1;
      const ballDataForAI = {
        seq: ball.seq,
        cycle: ball.cycle,
        innings: ball.innings,
        over: ball.over,
        ball: ball.ball,
        label: ball.label,
        legal: ball.legal,
        kind: ball.kind,
        runs: ball.runs,
        batRuns: ball.batRuns,
        extra: ball.extra,
        isWicket: ball.isWicket,
        wicket: ball.wicket,
        wicketType: ball.wicketType,
        battingTeam: ball.battingTeam,
        bowlingTeam: ball.bowlingTeam,
        batter: ball.batter,
        nonStriker: ball.nonStriker,
        bowler: ball.bowler,
        score: ball.score
      };
      enhanceBallCommentary(ballDataForAI)
        .then((line) => {
          if (!line) return;
          updateBallCommentary(matchId, seq, line, 'ai');
          hub.broadcast(matchId, {
            type: 'commentary',
            matchId,
            seq,
            commentary: line,
            source: 'ai'
          });
        })
        .catch((error) => console.warn('[ai] commentary upgrade failed:', error.message))
        .finally(() => {
          pendingCommentary -= 1;
        });
    }

    const match = buildMatchPayload(row, runtime);
    return { ball, seq, scoreboard, nextPrediction, match, overResult, summary };
  }

  return {
    getRuntime,
    getMatches,
    getMatch,
    getSnapshot,
    deliverNextBall
  };
}
