import { TEAMS, MATCH } from './config.js';

export function round2(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

export function oversFromBalls(legalBalls) {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

export function teamFor(code) {
  return TEAMS[code];
}

export function teamName(code) {
  return TEAMS[code]?.name || code;
}

export function teamPublic(code) {
  const team = TEAMS[code];
  return { code: team.code, name: team.name, flag: team.flag, color: team.color };
}

export function createRuntime(cycle = 1, innings = 1, previous = null, match = MATCH) {
  const battingTeam = innings === 1 ? match.teamA : match.teamB;
  const bowlingTeam = innings === 1 ? match.teamB : match.teamA;
  const batting = teamFor(battingTeam);
  const bowling = teamFor(bowlingTeam);

  return {
    cycle,
    innings,
    phase: 'live',
    battingTeam,
    bowlingTeam,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    batters: batting.players.map((name) => ({
      name,
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
      out: false,
      how: null
    })),
    strikerIndex: 0,
    nonStrikerIndex: 1,
    nextBatterIndex: 2,
    bowlers: Object.fromEntries(
      bowling.bowlers.map((name) => [name, { name, balls: 0, runs: 0, wickets: 0 }])
    ),
    overRuns: 0,
    thisOver: [],
    lastOver: null,
    target: previous?.target ?? null,
    firstInnings: previous?.firstInnings ?? null,
    result: null,
    updatedAt: new Date().toISOString()
  };
}

export function currentBowlerName(runtime, match = MATCH) {
  const bowling = teamFor(runtime.bowlingTeam);
  const overIndex = Math.min(Math.floor(runtime.legalBalls / 6), match.overs - 1);
  return bowling.bowlers[overIndex % bowling.bowlers.length];
}

/**
 * The next over that is still open for predictions (1-based over number).
 * You can call the next over while the current one is in progress. The call
 * locks as soon as that over's first ball is bowled.
 */
export function getNextPrediction(runtime, match = MATCH) {
  if (!runtime || runtime.phase === 'complete') return null;

  if (runtime.phase === 'innings_break') {
    if (runtime.innings >= 2) return null;
    return { matchId: match.id, cycle: runtime.cycle, innings: 2, over: 1 };
  }

  if (runtime.legalBalls >= match.overs * 6) return null;
  const openOver = Math.ceil(runtime.legalBalls / 6) + 1;
  if (openOver > match.overs) return null;
  return { matchId: match.id, cycle: runtime.cycle, innings: runtime.innings, over: openOver };
}

const BAT_WEIGHTS = [
  [0, 0.3],
  [1, 0.36],
  [2, 0.1],
  [3, 0.015],
  [4, 0.15],
  [6, 0.075]
];

function pickBatRuns(random = Math.random()) {
  let total = 0;
  for (const [runs, weight] of BAT_WEIGHTS) {
    total += weight;
    if (random < total) return runs;
  }
  return 1;
}

function pickOutcome(rand = Math.random()) {
  if (rand < 0.055) {
    const types = ['bowled', 'caught', 'lbw', 'stumped', 'bowled', 'caught', 'run out'];
    const wicketType = types[Math.floor(Math.random() * types.length)];
    return { kind: 'wicket', batRuns: 0, extraType: null, extraRuns: 0, wicketType };
  }
  if (rand < 0.085) {
    return { kind: 'wide', batRuns: 0, extraType: 'wide', extraRuns: 1, wicketType: null };
  }
  if (rand < 0.105) {
    const batRuns = pickBatRuns(Math.random());
    return {
      kind: batRuns === 4 ? 'four' : batRuns === 6 ? 'six' : 'noball',
      batRuns,
      extraType: 'noball',
      extraRuns: 1,
      wicketType: null
    };
  }
  const batRuns = pickBatRuns(Math.random());
  const kind = batRuns === 0 ? 'dot' : batRuns === 4 ? 'four' : batRuns === 6 ? 'six' : 'runs';
  return { kind, batRuns, extraType: null, extraRuns: 0, wicketType: null };
}

function tokenFor({ isWicket, extraType, batRuns }) {
  if (isWicket) return 'W';
  if (extraType === 'wide') return 'wd';
  if (extraType === 'noball') return batRuns > 0 ? `${batRuns}nb` : 'nb';
  if (batRuns === 0) return '•';
  return String(batRuns);
}

function roundName(team, runs, wickets, legalBalls, overs) {
  return `${team} ${runs}/${wickets} in ${overs} overs`;
}

/**
 * Advance the match by exactly one delivery. Pure with respect to the input
 * runtime: the returned runtime is a new object ready to persist.
 */
export function playNextBall(runtimeIn, match = MATCH) {
  let runtime = structuredClone(runtimeIn);
  let cycleStarted = false;

  if (runtime.phase === 'complete') {
    runtime = createRuntime(runtime.cycle + 1, 1, null, match);
    cycleStarted = true;
  } else if (runtime.phase === 'innings_break') {
    runtime = createRuntime(
      runtime.cycle,
      2,
      { target: runtime.target, firstInnings: runtime.firstInnings },
      match
    );
  }

  const overZeroBased = Math.floor(runtime.legalBalls / 6);
  const overNo = overZeroBased + 1;
  const ballInOver = (runtime.legalBalls % 6) + 1;
  const batter = runtime.batters[runtime.strikerIndex];
  const nonStriker = runtime.batters[runtime.nonStrikerIndex];
  const bowlerName = currentBowlerName(runtime, match);
  const bowler = runtime.bowlers[bowlerName];
  const outcome = pickOutcome();
  const { kind, batRuns, extraType, extraRuns, wicketType } = outcome;

  const legal = !extraType;
  const isWicket = kind === 'wicket';
  const runs = batRuns + extraRuns;

  // Batting card.
  if (!extraType || extraType === 'noball') {
    batter.balls += 1;
  }
  if (batRuns > 0) {
    batter.runs += batRuns;
    if (batRuns === 4) batter.fours += 1;
    if (batRuns === 6) batter.sixes += 1;
  }

  // Bowling card: wides and no-balls are charged to the bowler.
  bowler.runs += runs;
  if (legal) bowler.balls += 1;

  if (isWicket) {
    batter.out = true;
    batter.how = wicketType === 'run out' ? 'run out' : `${wicketType} b ${bowlerName}`;
    if (wicketType !== 'run out') bowler.wickets += 1;
    runtime.wickets += 1;

    if (runtime.nextBatterIndex < runtime.batters.length) {
      runtime.strikerIndex = runtime.nextBatterIndex;
      runtime.nextBatterIndex += 1;
    }
    // If no batter is left, the innings is all out. The outgoing batter stays
    // referenced until the innings closes, but the phase changes immediately.
  } else {
    if (batRuns % 2 === 1) {
      const temp = runtime.strikerIndex;
      runtime.strikerIndex = runtime.nonStrikerIndex;
      runtime.nonStrikerIndex = temp;
    }
  }

  runtime.runs += runs;
  runtime.overRuns += runs;
  const token = tokenFor({ isWicket, extraType, batRuns });
  runtime.thisOver.push(token);
  if (legal) runtime.legalBalls += 1;

  const overCompleted = legal && runtime.legalBalls % 6 === 0;
  const inningsEnded = runtime.wickets >= 10 || runtime.legalBalls >= match.overs * 6;

  let completedOverRuns = null;
  let overResult = null;

  if (overCompleted || inningsEnded) {
    completedOverRuns = runtime.overRuns;
    overResult = {
      innings: runtime.innings,
      over: overNo,
      runs: completedOverRuns,
      tokens: [...runtime.thisOver],
      complete: overCompleted
    };
    runtime.lastOver = {
      innings: runtime.innings,
      over: overNo,
      runs: completedOverRuns,
      tokens: [...runtime.thisOver]
    };
    runtime.overRuns = 0;
    runtime.thisOver = [];
  }

  if (overCompleted && !inningsEnded) {
    const temp = runtime.strikerIndex;
    runtime.strikerIndex = runtime.nonStrikerIndex;
    runtime.nonStrikerIndex = temp;
  }

  let matchEnded = false;
  let result = null;

  if (inningsEnded) {
    if (runtime.innings === 1) {
      runtime.phase = 'innings_break';
      runtime.firstInnings = {
        team: runtime.battingTeam,
        teamName: teamName(runtime.battingTeam),
        runs: runtime.runs,
        wickets: runtime.wickets,
        legalBalls: runtime.legalBalls,
        overs: oversFromBalls(runtime.legalBalls)
      };
      runtime.target = runtime.runs + 1;
    } else {
      runtime.phase = 'complete';
      matchEnded = true;
      const target = runtime.target;
      const ballsLeft = match.overs * 6 - runtime.legalBalls;
      if (runtime.runs >= target) {
        const winner = runtime.battingTeam;
        result = {
          winner,
          text: `${teamName(winner)} won by ${10 - runtime.wickets} wickets (${ballsLeft} balls left)`,
          margin: `${10 - runtime.wickets} wickets`,
          inningsScores: [
            `${runtime.firstInnings.team} ${runtime.firstInnings.runs}/${runtime.firstInnings.wickets} (${runtime.firstInnings.overs})`,
            `${runtime.battingTeam} ${runtime.runs}/${runtime.wickets} (${oversFromBalls(runtime.legalBalls)})`
          ]
        };
      } else if (runtime.runs === target - 1) {
        result = {
          winner: null,
          text: 'Match tied',
          margin: 'tie',
          inningsScores: [
            `${runtime.firstInnings.team} ${runtime.firstInnings.runs}/${runtime.firstInnings.wickets} (${runtime.firstInnings.overs})`,
            `${runtime.battingTeam} ${runtime.runs}/${runtime.wickets} (${oversFromBalls(runtime.legalBalls)})`
          ]
        };
      } else {
        const winner = runtime.bowlingTeam;
        const margin = target - 1 - runtime.runs;
        result = {
          winner,
          text: `${teamName(winner)} won by ${margin} run${margin === 1 ? '' : 's'}`,
          margin: `${margin} runs`,
          inningsScores: [
            `${runtime.firstInnings.team} ${runtime.firstInnings.runs}/${runtime.firstInnings.wickets} (${runtime.firstInnings.overs})`,
            `${runtime.battingTeam} ${runtime.runs}/${runtime.wickets} (${oversFromBalls(runtime.legalBalls)})`
          ]
        };
      }
      runtime.result = result;
    }
  }

  const overs = oversFromBalls(runtime.legalBalls);
  const runRate = runtime.legalBalls > 0 ? round2(runtime.runs / (runtime.legalBalls / 6)) : 0;
  const suffix = extraType === 'wide' ? 'wd' : extraType === 'noball' ? 'nb' : '';

  const ball = {
    matchId: match.id,
    cycle: runtime.cycle,
    innings: runtime.innings,
    over: overNo,
    ball: ballInOver,
    label: `${overNo}.${ballInOver}${suffix}`,
    legal,
    kind,
    batRuns,
    extraType,
    extraRuns,
    runs,
    isWicket,
    wicketType: isWicket ? wicketType : null,
    battingTeam: runtime.battingTeam,
    bowlingTeam: runtime.bowlingTeam,
    batter: batter.name,
    nonStriker: nonStriker.name,
    bowler: bowlerName,
    score: {
      runs: runtime.runs,
      wickets: runtime.wickets,
      legalBalls: runtime.legalBalls,
      overs,
      runRate
    }
  };

  runtime.updatedAt = new Date().toISOString();

  return {
    runtime,
    ball,
    cycleStarted,
    newCycle: cycleStarted ? runtime.cycle : null,
    overResult,
    inningsEnded,
    matchEnded,
    result: matchEnded ? result : null,
    firstInningsEnded: inningsEnded && runtime.innings === 1
  };
}

function batterView(batter) {
  if (!batter) return null;
  const strikeRate = batter.balls > 0 ? round2((batter.runs / batter.balls) * 100) : 0;
  return {
    name: batter.name,
    runs: batter.runs,
    balls: batter.balls,
    fours: batter.fours,
    sixes: batter.sixes,
    strikeRate,
    out: batter.out,
    how: batter.how
  };
}

function bowlerView(bowler) {
  if (!bowler) return null;
  const overs = oversFromBalls(bowler.balls);
  const economy = bowler.balls > 0 ? round2(bowler.runs / (bowler.balls / 6)) : 0;
  return {
    name: bowler.name,
    balls: bowler.balls,
    overs,
    runs: bowler.runs,
    wickets: bowler.wickets,
    economy
  };
}

export function buildScoreboard(runtime, recentBalls = [], match = MATCH) {
  const batting = teamFor(runtime.battingTeam);
  const bowling = teamFor(runtime.bowlingTeam);
  const overs = oversFromBalls(runtime.legalBalls);
  const runRate = runtime.legalBalls > 0 ? round2(runtime.runs / (runtime.legalBalls / 6)) : 0;
  const ballsRemaining = Math.max(0, match.overs * 6 - runtime.legalBalls);
  const isChase = runtime.innings === 2;
  const runsNeeded = isChase && runtime.target !== null ? Math.max(0, runtime.target - runtime.runs) : null;
  const requiredRunRate =
    isChase && runtime.target !== null && ballsRemaining > 0 && runsNeeded > 0
      ? round2(runsNeeded / (ballsRemaining / 6))
      : isChase && runtime.target !== null && runsNeeded === 0
        ? 0
        : null;

  const striker = runtime.batters[runtime.strikerIndex];
  const nonStriker = runtime.batters[runtime.nonStrikerIndex];
  const bowler = runtime.bowlers[currentBowlerName(runtime, match)];
  const predicted = runtime.legalBalls > 0 && runtime.legalBalls < match.overs * 6
    ? round2(runRate * match.overs)
    : null;

  return {
    innings: runtime.innings,
    phase: runtime.phase,
    cycle: runtime.cycle,
    battingTeam: { code: batting.code, name: batting.name, flag: batting.flag, color: batting.color },
    bowlingTeam: { code: bowling.code, name: bowling.name, flag: bowling.flag, color: bowling.color },
    runs: runtime.runs,
    wickets: runtime.wickets,
    legalBalls: runtime.legalBalls,
    overs,
    runRate,
    target: runtime.target,
    isChase,
    runsNeeded,
    ballsRemaining,
    requiredRunRate,
    projected: predicted,
    striker: batterView(striker),
    nonStriker: batterView(nonStriker),
    bowler: bowlerView(bowler),
    thisOver: [...runtime.thisOver],
    lastOver: runtime.lastOver ? { ...runtime.lastOver, tokens: [...runtime.lastOver.tokens] } : null,
    recentBalls: recentBalls.map((ball) => ({
      seq: ball.seq,
      label: ball.label,
      kind: ball.kind,
      runs: ball.runs,
      isWicket: ball.isWicket,
      legal: ball.legal,
      extraType: ball.extraType || ball.extra?.type || null
    })),
    firstInnings: runtime.firstInnings,
    result: runtime.result
  };
}
