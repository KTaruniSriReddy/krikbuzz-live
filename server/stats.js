import { TEAMS, MATCH } from './config.js';

export function oversFromBalls(legalBalls) {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

export function round2(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

export function tokenFromBall(ball) {
  if (ball.isWicket) return 'W';
  if (ball.extra?.type === 'wide') return 'wd';
  if (ball.extra?.type === 'noball') return ball.batRuns > 0 ? `${ball.batRuns}nb` : 'nb';
  if (ball.kind === 'dot' || ball.batRuns === 0) return '•';
  return String(ball.batRuns);
}

export function teamNameFor(code) {
  return TEAMS[code]?.name || code;
}

/**
 * Derive every number from stored balls. Nothing here is simulated or guessed.
 */
export function computeStats(balls, match = MATCH) {
  const batterMap = new Map();
  const bowlerMap = new Map();
  const inningsMap = new Map();
  const overMap = new Map();

  for (const ball of balls) {
    const batKey = `${ball.battingTeam}::${ball.batter}`;
    if (!batterMap.has(batKey)) {
      batterMap.set(batKey, {
        name: ball.batter,
        team: ball.battingTeam,
        teamName: teamNameFor(ball.battingTeam),
        runs: 0,
        ballsFaced: 0,
        fours: 0,
        sixes: 0,
        outs: 0
      });
    }
    const batter = batterMap.get(batKey);
    if (!ball.extra || ball.extra.type !== 'wide') batter.ballsFaced += 1;
    batter.runs += ball.batRuns;
    if (ball.batRuns === 4) batter.fours += 1;
    if (ball.batRuns === 6) batter.sixes += 1;
    if (ball.isWicket) batter.outs += 1;

    const bowlKey = `${ball.bowlingTeam}::${ball.bowler}`;
    if (!bowlerMap.has(bowlKey)) {
      bowlerMap.set(bowlKey, {
        name: ball.bowler,
        team: ball.bowlingTeam,
        teamName: teamNameFor(ball.bowlingTeam),
        balls: 0,
        runsConceded: 0,
        wickets: 0
      });
    }
    const bowler = bowlerMap.get(bowlKey);
    if (ball.legal) bowler.balls += 1;
    bowler.runsConceded += ball.runs;
    if (ball.isWicket && ball.wicket?.type !== 'run out') bowler.wickets += 1;

    if (!inningsMap.has(ball.innings)) {
      inningsMap.set(ball.innings, {
        innings: ball.innings,
        battingTeam: ball.battingTeam,
        teamName: teamNameFor(ball.battingTeam),
        bowlingTeam: ball.bowlingTeam,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        overs: '0.0',
        runRate: 0,
        fours: 0,
        sixes: 0,
        extras: 0,
        dots: 0,
        balls: 0
      });
    }
    const innings = inningsMap.get(ball.innings);
    innings.runs = ball.score.runs;
    innings.wickets = ball.score.wickets;
    innings.legalBalls = ball.score.legalBalls;
    innings.overs = ball.score.overs;
    innings.balls += 1;
    if (ball.extra?.runs) innings.extras += ball.extra.runs;
    if (ball.batRuns === 4) innings.fours += 1;
    if (ball.batRuns === 6) innings.sixes += 1;
    if (ball.batRuns === 0 && ball.legal && !ball.isWicket) innings.dots += 1;

    const overKey = `${ball.innings}:${ball.over}`;
    if (!overMap.has(overKey)) {
      overMap.set(overKey, {
        innings: ball.innings,
        over: ball.over,
        battingTeam: ball.battingTeam,
        teamName: teamNameFor(ball.battingTeam),
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        complete: false,
        tokens: [],
        startSeq: ball.seq,
        endSeq: ball.seq
      });
    }
    const over = overMap.get(overKey);
    over.runs += ball.runs;
    if (ball.isWicket) over.wickets += 1;
    if (ball.legal) over.legalBalls += 1;
    over.tokens.push(tokenFromBall(ball));
    over.endSeq = ball.seq;
  }

  const batters = [...batterMap.values()]
    .map((batter) => ({
      ...batter,
      strikeRate: batter.ballsFaced > 0 ? round2((batter.runs / batter.ballsFaced) * 100) : 0
    }))
    .sort((a, b) => b.runs - a.runs || a.ballsFaced - b.ballsFaced || a.name.localeCompare(b.name));

  const bowlers = [...bowlerMap.values()]
    .map((bowler) => ({
      ...bowler,
      overs: oversFromBalls(bowler.balls),
      economy: bowler.balls > 0 ? round2(bowler.runsConceded / (bowler.balls / 6)) : 0
    }))
    .sort(
      (a, b) =>
        b.wickets - a.wickets ||
        a.economy - b.economy ||
        a.runsConceded - b.runsConceded ||
        a.name.localeCompare(b.name)
    );

  const innings = [...inningsMap.values()]
    .map((item) => ({
      ...item,
      runRate: item.legalBalls > 0 ? round2(item.runs / (item.legalBalls / 6)) : 0
    }))
    .sort((a, b) => a.innings - b.innings);

  const overs = [...overMap.values()]
    .map((over) => ({ ...over, complete: over.legalBalls >= 6 }))
    .sort((a, b) => a.startSeq - b.startSeq);

  return {
    matchId: match.id,
    batters,
    bowlers,
    innings,
    overs,
    totalBalls: balls.length
  };
}

export function numbersAllowed(value, set = new Set()) {
  if (value === null || value === undefined) return set;
  if (typeof value === 'number' && Number.isFinite(value)) {
    set.add(value);
    return set;
  }
  if (typeof value === 'string') {
    for (const match of value.matchAll(/\d+(?:\.\d+)?/g)) {
      const number = Number(match[0]);
      if (Number.isFinite(number)) set.add(number);
    }
    return set;
  }
  if (Array.isArray(value)) {
    for (const item of value) numbersAllowed(item, set);
    return set;
  }
  if (typeof value === 'object') {
    for (const item of Object.values(value)) numbersAllowed(item, set);
    return set;
  }
  return set;
}

export function numbersGrounded(text, allowedNumbers) {
  const numbers = String(text || '').match(/\d+(?:\.\d+)?/g) || [];
  return numbers.every((token) => allowedNumbers.has(Number(token)));
}

export function parseJsonFromLLM(text) {
  if (!text) return null;
  let cleaned = String(text).trim();
  const fence = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) cleaned = fence[1].trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}
