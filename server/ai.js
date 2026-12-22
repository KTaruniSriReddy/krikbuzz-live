import { MATCH, TEAMS } from './config.js';
import { getMatchRow, getCycleBalls, getLeaderboard, getSummaries } from './db.js';
import { buildScoreboard, createRuntime, oversFromBalls } from './matchEngine.js';
import {
  computeStats,
  numbersAllowed,
  numbersGrounded,
  parseJsonFromLLM,
  round2,
  teamNameFor
} from './stats.js';
import { getLLMInfo, llmChat } from './llm.js';
import { localModeration } from './moderation.js';

const AI_TASKS = 'ball commentary, Ask the Match, chat moderation, innings summaries';

export function getAiInfo() {
  const info = getLLMInfo();
  return { ...info, tasks: AI_TASKS };
}

function parseRuntime(row) {
  try {
    const parsed = JSON.parse(row.runtime);
    if (parsed && parsed.batters && parsed.bowlers) return parsed;
  } catch {
    // fall through
  }
  return createRuntime(1, 1);
}

function cleanOneLine(text, maxLength = 220) {
  return String(text || '')
    .replace(/^[\s"'“”‘’]+|[\s"'“”‘’]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

// ---------- Ball commentary (AI, with an instant local baseline) ----------

export async function enhanceBallCommentary(ball) {
  const info = getLLMInfo();
  if (!info.enabled) return null;

  const system =
    'You are a live cricket radio commentator. Write ONE short line of vivid commentary, at most 22 words. ' +
    'Use ONLY the facts in the BALL DATA JSON. Do not invent weather, crowd, history, records, or any number that is not in the JSON. ' +
    'Mention the batter or bowler. No emojis, no hashtags, no quotes, no line breaks. Return plain text only.';
  const user = `BALL DATA:\n${JSON.stringify(ball)}`;

  try {
    const raw = await llmChat({ system, user, maxTokens: 70, temperature: 0.65, timeoutMs: 3500 });
    if (!raw) return null;
    const lines = String(raw)
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (lines.length !== 1) return null;
    const line = cleanOneLine(lines[0].replace(/^commentary\s*:\s*/i, ''), 190);
    if (line.length < 12) return null;
    if (!numbersGrounded(line, numbersAllowed(ball))) return null;
    return line;
  } catch (error) {
    console.warn('[ai] commentary fell back to local line:', error.message);
    return null;
  }
}

// ---------- Chat moderation (local rules + LLM second layer) ----------

export async function moderateText(text) {
  const local = localModeration(text);
  if (local.blocked) return local;

  const info = getLLMInfo();
  if (!info.enabled) return local;

  const system =
    'You are a strict chat moderation classifier for a live cricket fan room. ' +
    'Block profanity, slurs, hate, sexual content, threats, targeted harassment, doxxing, and scam/spam links. ' +
    'Allow normal cricket banter, excitement, criticism of teams or players, and emojis. ' +
    'Return only JSON: {"blocked": boolean, "reason": string}.';
  const user = JSON.stringify({ message: text });

  try {
    const raw = await llmChat({
      system,
      user,
      json: true,
      maxTokens: 80,
      temperature: 0,
      timeoutMs: 2600
    });
    const parsed = parseJsonFromLLM(raw);
    if (!parsed) return local;
    const blocked = parsed.blocked === true || parsed.allowed === false || parsed.safe === false;
    if (blocked) {
      return {
        blocked: true,
        reason: cleanOneLine(parsed.reason || 'abusive language', 80),
        source: 'ai'
      };
    }
    return { blocked: false, reason: null, source: 'ai+local' };
  } catch (error) {
    console.warn('[ai] moderation fell back to local rules:', error.message);
    return local;
  }
}

// ---------- Facts: everything Ask the Match is allowed to know ----------

export function buildFacts(matchId, cycle = null) {
  const row = getMatchRow(matchId);
  if (!row) return null;
  const runtime = parseRuntime(row);
  const effectiveCycle = cycle ?? runtime.cycle;
  const balls = getCycleBalls(matchId, effectiveCycle);
  const stats = computeStats(balls, MATCH);
  const scoreboard = buildScoreboard(runtime, [], MATCH);

  const topScorers = stats.batters
    .filter((batter) => batter.ballsFaced > 0)
    .slice(0, 5)
    .map((batter) => ({
      name: batter.name,
      team: batter.team,
      teamName: batter.teamName,
      runs: batter.runs,
      ballsFaced: batter.ballsFaced,
      fours: batter.fours,
      sixes: batter.sixes,
      strikeRate: batter.strikeRate,
      outs: batter.outs
    }));
  const topScorer = topScorers.length > 0 && topScorers[0].runs > 0 ? topScorers[0] : null;

  const bowlers = stats.bowlers
    .filter((bowler) => bowler.balls > 0)
    .slice(0, 5)
    .map((bowler) => ({
      name: bowler.name,
      team: bowler.team,
      teamName: bowler.teamName,
      balls: bowler.balls,
      overs: bowler.overs,
      runsConceded: bowler.runsConceded,
      wickets: bowler.wickets,
      economy: bowler.economy
    }));
  const bestBowler = bowlers.length > 0 ? bowlers[0] : null;

  const playersMap = new Map();
  for (const batter of stats.batters) {
    playersMap.set(`${batter.team}::${batter.name}`, {
      name: batter.name,
      team: batter.team,
      teamName: batter.teamName,
      batting: {
        runs: batter.runs,
        ballsFaced: batter.ballsFaced,
        fours: batter.fours,
        sixes: batter.sixes,
        strikeRate: batter.strikeRate,
        outs: batter.outs
      },
      bowling: null
    });
  }
  for (const bowler of stats.bowlers) {
    const key = `${bowler.team}::${bowler.name}`;
    const bowling = {
      balls: bowler.balls,
      overs: bowler.overs,
      runsConceded: bowler.runsConceded,
      wickets: bowler.wickets,
      economy: bowler.economy
    };
    if (playersMap.has(key)) playersMap.get(key).bowling = bowling;
    else {
      playersMap.set(key, {
        name: bowler.name,
        team: bowler.team,
        teamName: bowler.teamName,
        batting: null,
        bowling
      });
    }
  }

  const leaderboard = getLeaderboard(matchId, effectiveCycle);
  const summaries = getSummaries(matchId, effectiveCycle);
  const lastCompletedOver = [...stats.overs].reverse().find((over) => over.complete) || null;
  const currentOver =
    runtime.phase === 'live'
      ? {
          innings: runtime.innings,
          over: Math.min(Math.floor(runtime.legalBalls / 6) + 1, MATCH.overs),
          runs: runtime.overRuns,
          tokens: [...runtime.thisOver],
          inProgress: runtime.thisOver.length > 0
        }
      : null;

  const atCrease =
    runtime.phase === 'live'
      ? [runtime.batters[runtime.strikerIndex], runtime.batters[runtime.nonStrikerIndex]]
          .filter(Boolean)
          .map((batter) => ({
            name: batter.name,
            runs: batter.runs,
            balls: batter.balls,
            fours: batter.fours,
            sixes: batter.sixes,
            strikeRate: batter.balls > 0 ? round2((batter.runs / batter.balls) * 100) : 0,
            out: batter.out
          }))
      : [];

  const currentBowler =
    runtime.phase === 'live' && scoreboard.bowler
      ? {
          name: scoreboard.bowler.name,
          team: runtime.bowlingTeam,
          teamName: teamNameFor(runtime.bowlingTeam),
          balls: scoreboard.bowler.balls,
          overs: scoreboard.bowler.overs,
          runsConceded: scoreboard.bowler.runs,
          wickets: scoreboard.bowler.wickets,
          economy: scoreboard.bowler.economy
        }
      : null;

  const chaseTeamCode =
    runtime.innings === 2
      ? runtime.battingTeam
      : runtime.battingTeam === MATCH.teamA
        ? MATCH.teamB
        : MATCH.teamA;

  const totals = stats.innings.reduce(
    (acc, innings) => {
      acc.fours += innings.fours;
      acc.sixes += innings.sixes;
      acc.extras += innings.extras;
      acc.wickets += innings.wickets;
      acc.dots += innings.dots;
      return acc;
    },
    { fours: 0, sixes: 0, extras: 0, wickets: 0, dots: 0 }
  );

  const score = {
    innings: runtime.innings,
    phase: runtime.phase,
    battingTeam: runtime.battingTeam,
    battingTeamName: teamNameFor(runtime.battingTeam),
    bowlingTeam: runtime.bowlingTeam,
    bowlingTeamName: teamNameFor(runtime.bowlingTeam),
    runs: runtime.runs,
    wickets: runtime.wickets,
    legalBalls: runtime.legalBalls,
    overs: oversFromBalls(runtime.legalBalls),
    runRate: runtime.legalBalls > 0 ? round2(runtime.runs / (runtime.legalBalls / 6)) : 0,
    target: runtime.target,
    runsNeeded: scoreboard.runsNeeded,
    ballsRemaining: scoreboard.ballsRemaining,
    requiredRunRate: scoreboard.requiredRunRate,
    result: runtime.result?.text || null,
    winner: runtime.result?.winner || null,
    margin: runtime.result?.margin || null,
    firstInnings: runtime.firstInnings,
    chaseTeam: chaseTeamCode,
    chaseTeamName: teamNameFor(chaseTeamCode)
  };

  return {
    matchId,
    cycle: effectiveCycle,
    matchInfo: {
      title: row.title,
      format: row.format,
      overs: row.overs,
      venue: row.venue,
      teams: [teamNameFor(row.team_a), teamNameFor(row.team_b)]
    },
    phase: runtime.phase,
    innings: runtime.innings,
    score,
    topScorer,
    topScorers,
    bestBowler,
    bowlers,
    players: [...playersMap.values()],
    atCrease,
    currentBowler,
    currentOver,
    lastCompletedOver,
    overHistory: stats.overs,
    inningsTotals: stats.innings,
    counts: totals,
    recentBalls: balls.slice(-8).map((ball) => ({
      seq: ball.seq,
      innings: ball.innings,
      over: ball.over,
      label: ball.label,
      batter: ball.batter,
      bowler: ball.bowler,
      runs: ball.runs,
      batRuns: ball.batRuns,
      isWicket: ball.isWicket,
      wicketType: ball.wicketType,
      extraType: ball.extraType,
      commentary: ball.commentary
    })),
    wicketList: balls
      .filter((ball) => ball.isWicket)
      .map((ball) => ({
        innings: ball.innings,
        label: ball.label,
        batter: ball.batter,
        bowler: ball.bowler,
        type: ball.wicketType
      })),
    leaderboardTop: leaderboard[0] || null,
    leaderboardCount: leaderboard.length,
    summaries
  };
}

function listBreakdown(facts, key) {
  if (!facts.inningsTotals.length) return '';
  return facts.inningsTotals.map((innings) => `${innings.teamName} ${innings[key]}`).join(', ');
}

function noTargetSituation(facts) {
  const score = facts.score;
  return `${score.battingTeamName} are ${score.runs}/${score.wickets} after ${score.overs} overs.`;
}

/**
 * Deterministic, stored-data-only answer engine. Every number in these answers
 * comes from buildFacts(), which is computed from persisted balls and picks.
 */
export function answerFromFacts(question, facts) {
  if (!facts) {
    return {
      intent: 'unsupported',
      answer: "I can't answer that because this match's data is not available.",
      anchors: []
    };
  }

  const q = String(question || '')
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
  const score = facts.score;
  const result = (intent, answer, anchors = []) => ({ intent, answer, anchors });

  // 1. Leaderboard / predictions.
  if (
    /\b(leaderboard|top predictor|top fan|topper|prediction (leader|table|standings|points)|most prediction points|most points|who('s| is)? (leading|topping) the (predictions?|leaderboard|table)|who('s| is)? winning the prediction)\b/.test(
      q
    )
  ) {
    if (!facts.leaderboardTop) {
      return result(
        'leaderboard',
        'The prediction leaderboard is empty right now. No fan has scored points yet in this match.'
      );
    }
    const leader = facts.leaderboardTop;
    return result(
      'leaderboard',
      `${leader.name} leads the fan leaderboard with ${leader.points} points from ${leader.predictions} prediction(s), including ${leader.correct} exact hit(s).`,
      [leader.name]
    );
  }

  // 2. Player-specific questions (only if a real player from stored data is named).
  const statsWords =
    /\b(run|runs|scored|score|wicket|wickets|bat|batting|bowl|bowling|bowled|strike rate|economy|figures|stats|take|taken|took|how many)\b/.test(
      q
    );
  if (statsWords) {
    let player = null;
    for (const candidate of facts.players) {
      const full = candidate.name.toLowerCase();
      const lastName = full.split(' ').slice(-1)[0];
      const hit =
        q.includes(full) ||
        (lastName.length >= 4 && new RegExp(`\\b${lastName.replace(/[^a-z]/g, '')}\\b`).test(q));
      if (hit && (!player || lastName.length > player.name.split(' ').slice(-1)[0].length)) {
        player = candidate;
      }
    }
    if (player) {
      const wantsBowling = /\b(bowl|bowling|bowled|wicket|wickets|economy|figures)\b/.test(q);
      const wantsBatting = /\b(run|runs|scored|bat|batting|strike rate|fours|sixes)\b/.test(q);
      const anchor = [player.name];

      if (wantsBowling && !wantsBatting) {
        if (!player.bowling) {
          return result('player_stats', `${player.name} has not bowled in this match.`, anchor);
        }
        const b = player.bowling;
        return result(
          'player_stats',
          `${player.name} (${player.teamName}) has taken ${b.wickets} wicket(s) for ${b.runsConceded} runs from ${b.overs} overs (economy ${b.economy}).`,
          anchor
        );
      }

      if (wantsBatting && !wantsBowling) {
        if (!player.batting) {
          return result('player_stats', `${player.name} (${player.teamName}) has not batted yet in this match.`, anchor);
        }
        const s = player.batting;
        return result(
          'player_stats',
          `${player.name} (${player.teamName}) has scored ${s.runs} run(s) from ${s.ballsFaced} ball(s) at a strike rate of ${s.strikeRate}, with ${s.fours} four(s) and ${s.sixes} six(es).`,
          anchor
        );
      }

      const parts = [];
      if (player.batting) {
        const s = player.batting;
        parts.push(
          `${s.runs} run(s) from ${s.ballsFaced} ball(s) at a strike rate of ${s.strikeRate} (${s.fours} four(s), ${s.sixes} six(es))`
        );
      }
      if (player.bowling) {
        const b = player.bowling;
        parts.push(
          `${b.wickets} wicket(s) for ${b.runsConceded} runs from ${b.overs} overs (economy ${b.economy})`
        );
      }
      if (!parts.length) {
        return result('player_stats', `${player.name} (${player.teamName}) has not batted or bowled yet in this match.`, anchor);
      }
      return result('player_stats', `${player.name} (${player.teamName}) has ${parts.join(', and ')}.`, anchor);
    }
  }

  // 3. Best bowler / top wicket-taker.
  if (
    /\b(best|top|most|leading|highest)\b[^?.]{0,30}\b(bowler|bowling|wicket[- ]?taker)\b/.test(q) ||
    /\bwho\b.*\b(best|top|most|leading|highest)\b.*\b(bowler|bowling|wickets?|wicket[- ]?taker)\b/.test(q) ||
    /\bwho\b.*\b(bowler|bowling|wickets?|wicket[- ]?taker)\b.*\b(best|top|most|leading|highest)\b/.test(q) ||
    /\bwho\b.*\b(taken|took|takes|has)\b.*\bmost\b.*\bwickets?\b/.test(q)
  ) {
    if (!facts.bestBowler) {
      return result('best_bowler', 'No bowler has bowled yet in this match.');
    }
    const bowler = facts.bestBowler;
    if (bowler.wickets > 0) {
      return result(
        'best_bowler',
        `${bowler.name} (${bowler.teamName}) leads the bowling with ${bowler.wickets} wicket(s), conceding ${bowler.runsConceded} runs from ${bowler.overs} overs (economy ${bowler.economy}).`,
        [bowler.name]
      );
    }
    return result(
      'best_bowler',
      `${bowler.name} (${bowler.teamName}) has the best economy so far: ${bowler.runsConceded} runs from ${bowler.overs} overs (economy ${bowler.economy}). No bowler has taken a wicket yet.`,
      [bowler.name]
    );
  }

  // 4. Top scorer / best batter.
  if (
    /\b(top|highest|most|leading|best)\b[^?.]{0,30}\b(scorer|run[- ]?scorer|runs?|batter|batsman|batting)\b/.test(q) ||
    /\bwho\b.*\b(scored|scores|has|made)\b.*\b(most|highest|top)\b.*\bruns?\b/.test(q) ||
    /\btop scorer\b/.test(q)
  ) {
    if (!facts.topScorer) {
      return result('top_scorer', 'No batter has scored a run yet in this match, so there is no top scorer yet.');
    }
    const top = facts.topScorer;
    return result(
      'top_scorer',
      `${top.name} (${top.teamName}) is the top scorer with ${top.runs} runs from ${top.ballsFaced} balls (strike rate ${top.strikeRate}), including ${top.fours} four(s) and ${top.sixes} six(es).`,
      [top.name]
    );
  }

  // 5. Result / winner / prediction questions.
  const asksWinner = /\b(won|winner|winning|will win|result|who wins)\b/.test(q);
  if (asksWinner) {
    if (facts.phase === 'complete') {
      return result(
        'result',
        `The match is complete. ${score.result}. Final scores: ${score.firstInnings?.teamName || ''} ${score.firstInnings?.runs ?? ''}/${score.firstInnings?.wickets ?? ''} (${score.firstInnings?.overs || ''}) and ${score.battingTeamName} ${score.runs}/${score.wickets} (${score.overs}).`
      );
    }
    const factualNow =
      facts.phase === 'innings_break'
        ? `${score.firstInnings.teamName} made ${score.firstInnings.runs}/${score.firstInnings.wickets} and ${score.chaseTeamName} need ${score.target} to win.`
        : score.target !== null
          ? `${score.battingTeamName} need ${score.runsNeeded} runs from ${score.ballsRemaining} balls, chasing ${score.target}.`
          : noTargetSituation(facts);
    if (/\b(will win|predict|who wins|chance|who will)\b/.test(q)) {
      return result('prediction_refusal', `I can't predict the winner. I can only report the stored data: ${factualNow}`);
    }
    return result('result_refusal', `The match is still live, so there is no result yet. ${factualNow}`);
  }

  // 6. Current score.
  if (/\b(score|scorecard|scores)\b/.test(q)) {
    if (facts.phase === 'complete') {
      return result(
        'score',
        `The match is complete. ${score.result}. ${score.battingTeamName} finished on ${score.runs}/${score.wickets} after ${score.overs} overs.`
      );
    }
    if (facts.phase === 'innings_break') {
      const first = score.firstInnings;
      return result(
        'score',
        `Innings break: ${first.teamName} posted ${first.runs}/${first.wickets} after ${first.overs} overs. ${score.chaseTeamName} need ${score.target} to win.`
      );
    }
    let answer = `${score.battingTeamName} are ${score.runs}/${score.wickets} after ${score.overs} overs (run rate ${score.runRate}).`;
    if (score.target !== null) {
      answer += ` Chasing ${score.target}, they need ${score.runsNeeded} runs from ${score.ballsRemaining} balls (required rate ${score.requiredRunRate}).`;
    }
    return result('score', answer);
  }

  // 7. Who is batting?
  if (
    /\b(who('s| is| are)?|which (player|batter|batsman))\b.*\b(batting|at the crease|on strike|striker)\b/.test(q) ||
    /\b(at the crease|on strike)\b/.test(q)
  ) {
    if (facts.phase === 'live' && facts.atCrease.length >= 1) {
      const [striker, nonStriker] = facts.atCrease;
      if (nonStriker) {
        return result(
          'batting',
          `${striker.name} is on strike with ${striker.runs} run(s) from ${striker.balls} ball(s). ${nonStriker.name} is at the other end on ${nonStriker.runs} run(s) from ${nonStriker.balls} ball(s).`,
          [striker.name, nonStriker.name]
        );
      }
      return result(
        'batting',
        `${striker.name} is at the crease with ${striker.runs} run(s) from ${striker.balls} ball(s).`,
        [striker.name]
      );
    }
    return result(
      'batting',
      facts.phase === 'innings_break'
        ? 'No one is batting right now — it is the innings break.'
        : 'No one is batting right now because the match is complete.'
    );
  }

  // 8. Who is bowling?
  if (/\b(who('s| is)?|which (player|bowler))\b.*\b(bowling|bowler)\b/.test(q) || /\bcurrent bowler\b/.test(q)) {
    if (facts.phase === 'live' && facts.currentBowler) {
      const b = facts.currentBowler;
      return result(
        'current_bowler',
        `${b.name} (${b.teamName}) is bowling. Figures: ${b.wickets} wicket(s) for ${b.runsConceded} runs from ${b.overs} overs (economy ${b.economy}).`,
        [b.name]
      );
    }
    return result(
      'current_bowler',
      facts.phase === 'innings_break'
        ? 'No one is bowling right now — it is the innings break.'
        : 'No one is bowling right now because the match is complete.'
    );
  }

  // 9. Run rate.
  if (/\b(run rate|scoring rate|asking rate|required rate|required run rate|rrr)\b/.test(q)) {
    if (score.legalBalls === 0) {
      return result('run_rate', 'No legal balls have been bowled yet, so the run rate is 0.00.');
    }
    if (facts.phase === 'complete') {
      return result('run_rate', `The final run rate for ${score.battingTeamName} was ${score.runRate} from ${score.overs} overs.`);
    }
    if (score.target !== null && facts.phase === 'live') {
      return result(
        'run_rate',
        `Current run rate is ${score.runRate}. Required run rate is ${score.requiredRunRate}, with ${score.runsNeeded} runs needed from ${score.ballsRemaining} balls.`
      );
    }
    return result('run_rate', `Current run rate is ${score.runRate} after ${score.overs} overs.`);
  }

  // 10. This over / last over.
  if (/\b(this|current) over\b/.test(q)) {
    if (facts.phase !== 'live' || !facts.currentOver) {
      return result('current_over', 'There is no over in progress right now.');
    }
    const over = facts.currentOver;
    if (!over.inProgress) {
      return result('current_over', `No balls have been bowled in over ${over.over} yet.`);
    }
    return result(
      'current_over',
      `This over so far: ${over.runs} run(s) from ${over.tokens.join(', ')} (over ${over.over}).`
    );
  }
  if (/\b(last|previous|recent) over\b/.test(q) || (/\bhow many runs\b/.test(q) && /\bover\b/.test(q))) {
    if (!facts.lastCompletedOver) {
      return result('last_over', 'No over has been completed yet in this match.');
    }
    const over = facts.lastCompletedOver;
    return result(
      'last_over',
      `The last completed over was over ${over.over} of ${over.teamName}'s innings. It produced ${over.runs} run(s), with deliveries: ${over.tokens.join(', ')}.`
    );
  }

  // 11. Last ball / what happened.
  if (/\b(last ball|latest ball|what happened|recent ball)\b/.test(q)) {
    if (!facts.recentBalls.length) {
      return result('last_ball', 'No balls have been bowled yet in this match.');
    }
    const ball = facts.recentBalls[facts.recentBalls.length - 1];
    return result(
      'last_ball',
      `Last ball (${ball.label}): ${ball.batter} faced ${ball.bowler} for ${ball.runs} run(s). ${ball.commentary}`
    );
  }

  // 12. Target, chase, balls remaining, overs left.
  if (
    /\b(target|chase|chasing|runs? (needed|required)|balls? (left|remaining)|overs? (left|remaining)|to win|how many (balls?|runs?) (are )?(left|remaining|needed))\b/.test(
      q
    )
  ) {
    if (facts.phase === 'complete') {
      return result('target', `The match is complete. ${score.result}.`);
    }
    if (facts.phase === 'innings_break') {
      const first = score.firstInnings;
      return result(
        'target',
        `${score.chaseTeamName} need ${score.target} runs from ${MATCH.overs * 6} balls to beat ${first.teamName}'s ${first.runs}/${first.wickets}.`
      );
    }
    if (score.target === null) {
      return result(
        'target',
        `There is no target yet. ${noTargetSituation(facts)} ${score.battingTeamName} are batting first.`
      );
    }
    return result(
      'target',
      `${score.battingTeamName} need ${score.runsNeeded} runs from ${score.ballsRemaining} balls to beat ${score.target}. Required run rate: ${score.requiredRunRate}.`
    );
  }

  // 13. Counts: fours, sixes, boundaries, extras, wickets.
  if (
    (/\bhow many\b|\b(total|number of)\b/.test(q) &&
      /\b(fours?|sixes|six|boundar(?:y|ies)|extras?|wickets?)\b/.test(q))
  ) {
    if (/\bboundar(?:y|ies)\b/.test(q)) {
      const total = facts.counts.fours + facts.counts.sixes;
      const breakdown = facts.inningsTotals.map((i) => `${i.teamName} ${i.fours + i.sixes}`).join(', ');
      return result(
        'counts',
        `There have been ${total} boundaries in this match (${facts.counts.fours} fours and ${facts.counts.sixes} sixes)${breakdown ? `: ${breakdown}` : ''}.`
      );
    }
    if (/\bsixes?\b/.test(q)) {
      return result(
        'counts',
        `There have been ${facts.counts.sixes} six(es) in this match${facts.inningsTotals.length ? ` (${listBreakdown(facts, 'sixes')})` : ''}.`
      );
    }
    if (/\bfours?\b/.test(q)) {
      return result(
        'counts',
        `There have been ${facts.counts.fours} four(s) in this match${facts.inningsTotals.length ? ` (${listBreakdown(facts, 'fours')})` : ''}.`
      );
    }
    if (/\bextras?\b/.test(q)) {
      return result(
        'counts',
        `There have been ${facts.counts.extras} extra run(s) in this match${facts.inningsTotals.length ? ` (${listBreakdown(facts, 'extras')})` : ''}.`
      );
    }
    return result(
      'counts',
      `There have been ${facts.counts.wickets} wicket(s) in this match${facts.inningsTotals.length ? ` (${listBreakdown(facts, 'wickets')})` : ''}.`
    );
  }

  // 14. Innings summary.
  if (/\b(summary|summarise|summarize|match update|brief|innings report)\b/.test(q)) {
    if (facts.summaries.length) {
      const latest = facts.summaries[facts.summaries.length - 1];
      const highlights = latest.highlights.map((item, index) => `${index + 1}) ${item}`).join(' ');
      return result(
        'summary',
        `Innings ${latest.innings} report: ${latest.text} Three highlights: ${highlights}`
      );
    }
    if (facts.phase === 'complete') {
      return result('summary', `The match is complete. ${score.result}.`);
    }
    return result(
      'summary',
      facts.phase === 'innings_break'
        ? `Innings break: ${score.firstInnings.teamName} made ${score.firstInnings.runs}/${score.firstInnings.wickets} after ${score.firstInnings.overs} overs. No written innings report is stored yet.`
        : `No innings report is stored yet. ${noTargetSituation(facts)}`
    );
  }

  // 15. Match info.
  if (/\b(venue|where is (the|this) match|where's the match|format|how many overs|who is playing|which teams|teams are playing|match info)\b/.test(q)) {
    return result(
      'match_info',
      `${facts.matchInfo.title} is a ${facts.matchInfo.format} match (${facts.matchInfo.overs} overs a side) at ${facts.matchInfo.venue}.`
    );
  }

  // 16. Greeting.
  if (/^(hi|hello|hey|namaste|good (morning|afternoon|evening)|yo|hi there)\b[!. ]*$/.test(q)) {
    return result(
      'greeting',
      'Hi! Ask me about the live score, top scorer, run rate, last over, bowlers, or the target.'
    );
  }

  // 17. Refuse anything the stored data cannot answer.
  return result(
    'unsupported',
    "I can't answer that from this match's stored data. Ask me about the live score, top scorer, run rate, last over, bowlers, target, or prediction leaderboard."
  );
}

async function rephraseGroundedAnswer(question, local, facts) {
  const system =
    "You are Krikbuzz's match-data assistant. Rewrite the DRAFT answer into ONE or TWO clear, friendly sentences. " +
    'Use ONLY facts in FACTS and DRAFT. Never add a player, team, event, prediction or number that is not in FACTS. ' +
    'Keep every proper name and every number unchanged. Do not predict the future. Return plain text only, at most 45 words.';
  const user = JSON.stringify({ question, draft: local.answer, facts });
  const raw = await llmChat({ system, user, maxTokens: 150, temperature: 0.2, timeoutMs: 4200 });
  if (!raw) return null;
  const answer = cleanOneLine(raw, 480);
  if (answer.length < 12) return null;
  if (!numbersGrounded(answer, numbersAllowed(facts))) return null;
  const lower = answer.toLowerCase();
  for (const anchor of local.anchors || []) {
    if (!lower.includes(String(anchor).toLowerCase())) return null;
  }
  return answer;
}

export async function answerQuestion({ matchId, cycle, question }) {
  const facts = buildFacts(matchId, cycle);
  if (!facts) return null;
  const local = answerFromFacts(question, facts);
  const info = getLLMInfo();
  const skipLLM = ['unsupported', 'greeting', 'prediction_refusal', 'result_refusal'].includes(local.intent);

  if (info.enabled && !skipLLM) {
    try {
      const rephrased = await rephraseGroundedAnswer(question, local, facts);
      if (rephrased) {
        return { answer: rephrased, source: 'ai', grounded: true, intent: local.intent };
      }
    } catch (error) {
      console.warn('[ai] Q&A fell back to match data:', error.message);
    }
  }

  return {
    answer: local.answer,
    source: 'match-data',
    grounded: true,
    intent: local.intent,
    fallback: info.enabled && !skipLLM
  };
}

// ---------- Innings summary (3 grounded highlights) ----------

function buildInningsData(matchId, cycle, innings) {
  const balls = getCycleBalls(matchId, cycle).filter((ball) => ball.innings === innings);
  const stats = computeStats(balls, MATCH);
  const inningsRow = stats.innings[0] || {
    innings,
    battingTeam: innings === 1 ? MATCH.teamA : MATCH.teamB,
    teamName: teamNameFor(innings === 1 ? MATCH.teamA : MATCH.teamB),
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    overs: '0.0',
    fours: 0,
    sixes: 0,
    extras: 0,
    dots: 0
  };
  const topBatter = stats.batters[0] || null;
  const leadBowler = stats.bowlers[0] || null;
  const completeOvers = stats.overs.filter((over) => over.innings === innings && over.complete);
  const bestOver = [...completeOvers].sort((a, b) => b.runs - a.runs)[0] || null;
  return { inningsRow, stats, topBatter, leadBowler, completeOvers, bestOver };
}

export function createLocalInningsSummary(matchId, cycle, innings) {
  const { inningsRow, stats, topBatter, leadBowler, bestOver } = buildInningsData(matchId, cycle, innings);
  const team = inningsRow.teamName;
  const top = topBatter || {
    name: 'the batting side',
    runs: 0,
    ballsFaced: 0,
    fours: 0,
    sixes: 0,
    strikeRate: 0
  };

  const text =
    `${team} ${inningsRow.runs}/${inningsRow.wickets} after ${inningsRow.overs} overs. ` +
    (top.runs > 0
      ? `${top.name} top-scored with ${top.runs} from ${top.ballsFaced} balls.`
      : `No batter managed a run off the bat.`);

  const highlights = [
    `${top.name} top-scored with ${top.runs} run(s) from ${top.ballsFaced} ball(s) at a strike rate of ${top.strikeRate ?? (top.ballsFaced ? round2((top.runs / top.ballsFaced) * 100) : 0)}, with ${top.fours} four(s) and ${top.sixes} six(es).`
  ];

  if (leadBowler) {
    highlights.push(
      `${leadBowler.name} (${leadBowler.teamName}) took ${leadBowler.wickets} wicket(s) for ${leadBowler.runsConceded} run(s) from ${leadBowler.overs} overs (economy ${leadBowler.economy}).`
    );
  } else {
    highlights.push(`No bowler took a wicket in this innings.`);
  }

  if (bestOver) {
    highlights.push(
      `${team} hit ${inningsRow.fours} four(s) and ${inningsRow.sixes} six(es); the most productive over was over ${bestOver.over} with ${bestOver.runs} run(s) (${bestOver.tokens.join(', ')}).`
    );
  } else {
    highlights.push(
      `${team} hit ${inningsRow.fours} four(s) and ${inningsRow.sixes} six(es) and conceded ${inningsRow.extras} extra run(s).`
    );
  }

  return {
    text,
    highlights: highlights.slice(0, 3),
    source: 'match-data',
    data: {
      innings: inningsRow,
      batters: stats.batters,
      bowlers: stats.bowlers,
      overs: stats.overs,
      topBatter: top,
      leadBowler,
      bestOver
    }
  };
}

export async function enhanceInningsSummary({ matchId, cycle, innings, local }) {
  const info = getLLMInfo();
  if (!info.enabled) return null;

  const system =
    'You write crisp innings reports for a live cricket app. Return ONLY JSON: {"text": string, "highlights": [string, string, string]}. ' +
    'The text must be at most 45 words. Each highlight must be one factual sentence of at most 28 words. ' +
    'Use ONLY the numbers and names in the INNINGS DATA. Never invent records, weather, crowd details or predictions. ' +
    'Keep the top batter name and the exact numbers.';

  try {
    const raw = await llmChat({
      system,
      user: JSON.stringify({ inningsData: local.data, draft: { text: local.text, highlights: local.highlights } }),
      json: true,
      maxTokens: 320,
      temperature: 0.35,
      timeoutMs: 5000
    });
    const parsed = parseJsonFromLLM(raw);
    if (!parsed || typeof parsed.text !== 'string' || !Array.isArray(parsed.highlights)) return null;
    if (parsed.highlights.length !== 3) return null;
    const text = cleanOneLine(parsed.text, 420);
    const highlights = parsed.highlights.map((item) => cleanOneLine(item, 230));
    if (text.length < 15 || highlights.some((item) => item.length < 12)) return null;

    const allowed = numbersAllowed(local.data);
    if (!numbersGrounded(`${text} ${highlights.join(' ')}`, allowed)) return null;

    const topName = local.data.topBatter?.name;
    if (topName && !`${text} ${highlights.join(' ')}`.toLowerCase().includes(topName.toLowerCase())) {
      return null;
    }
    return { text, highlights, source: 'ai' };
  } catch (error) {
    console.warn('[ai] innings summary fell back to local report:', error.message);
    return null;
  }
}

export { TEAMS, numbersAllowed, numbersGrounded };
