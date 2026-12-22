// Instant, data-only commentary used as the live baseline for every ball.
// It never waits for a network call, so the live feed cannot be blocked by AI.

const BATTING_TEAM_NAMES = { IND: 'India', AUS: 'Australia' };

function pick(options, seq) {
  return options[Math.abs(Number(seq) || 0) % options.length];
}

export function fallbackBallCommentary(ball) {
  const seq = ball.seq || 0;
  const team = BATTING_TEAM_NAMES[ball.battingTeam] || ball.battingTeam;
  const score = `${ball.score.runs}/${ball.score.wickets}`;
  const overs = ball.score.overs;
  const extraType = ball.extra?.type || ball.extraType || null;

  if (ball.isWicket) {
    const type = ball.wicket?.type || ball.wicketType || 'wicket';
    const linesByType = {
      bowled: [
        `Bowled! ${ball.bowler} knocks over ${ball.batter}. ${team} ${score} after ${overs}.`,
        `Through the gate! ${ball.batter} is bowled by ${ball.bowler}. ${team} ${score} at ${overs}.`
      ],
      caught: [
        `Caught! ${ball.batter} picks out the fielder off ${ball.bowler}. ${team} ${score} after ${overs}.`,
        `Up in the air and taken! ${ball.bowler} sees the back of ${ball.batter}. ${team} ${score} at ${overs}.`
      ],
      lbw: [
        `LBW! ${ball.bowler} traps ${ball.batter} in front. ${team} ${score} after ${overs}.`,
        `Dead in front! ${ball.batter} is lbw to ${ball.bowler}. ${team} ${score} at ${overs}.`
      ],
      stumped: [
        `Stumped! ${ball.batter} charges ${ball.bowler} and is stranded. ${team} ${score} at ${overs}.`,
        `Sharp work behind the stumps — ${ball.batter} is stumped off ${ball.bowler}. ${team} ${score} after ${overs}.`
      ],
      'run out': [
        `Run out! ${ball.batter} is caught short of the crease. ${team} ${score} after ${overs}.`,
        `Direct hit! ${ball.batter} is run out. ${team} ${score} at ${overs}.`
      ]
    };
    const lines = linesByType[type] || [
      `Wicket! ${ball.bowler} gets ${ball.batter} (${type}). ${team} ${score} after ${overs}.`
    ];
    return pick(lines, seq);
  }

  if (extraType === 'wide') {
    return pick(
      [
        `Wide! ${ball.bowler} drifts down the leg side, and ${team} pick up a free run. ${score} after ${overs}.`,
        `Too wide from ${ball.bowler} — the umpire signals an extra. ${team} ${score} at ${overs}.`
      ],
      seq
    );
  }

  if (extraType === 'noball') {
    return pick(
      [
        `No ball! ${ball.bowler} oversteps${ball.batRuns ? ` and ${ball.batter} helps it away for ${ball.batRuns}` : ''}. ${team} ${score} at ${overs}.`,
        `Front foot fault from ${ball.bowler}. Free hit coming, and ${team} move to ${score}.`
      ],
      seq
    );
  }

  if (ball.kind === 'six') {
    return pick(
      [
        `MAXIMUM! ${ball.batter} launches ${ball.bowler} over the ropes — six runs, ${team} ${score} at ${overs}.`,
        `Boom! ${ball.batter} clears the boundary off ${ball.bowler} for six. ${team} reach ${score} after ${overs}.`,
        `That is out of here! ${ball.batter} deposits ${ball.bowler} into the crowd. ${score} after ${overs}.`
      ],
      seq
    );
  }

  if (ball.kind === 'four') {
    return pick(
      [
        `CRACK! ${ball.batter} threads the gap off ${ball.bowler} for four. ${team} ${score} after ${overs}.`,
        `Four! ${ball.batter} finds the fence with perfect timing off ${ball.bowler}. ${score} at ${overs}.`,
        `Boundary! ${ball.batter} punches ${ball.bowler} away for four. ${team} move to ${score}.`
      ],
      seq
    );
  }

  if (ball.kind === 'dot') {
    return pick(
      [
        `Dot ball. ${ball.bowler} keeps ${ball.batter} quiet. ${team} ${score} after ${overs}.`,
        `No run. Tight line from ${ball.bowler}, ${ball.batter} can only defend.`,
        `Pressure building: ${ball.bowler} beats ${ball.batter}'s outside edge. Still ${score}.`
      ],
      seq
    );
  }

  if (ball.batRuns === 1) {
    return pick(
      [
        `Nudged into the gap by ${ball.batter} for one. ${team} ${score} after ${overs}.`,
        `Quick single! ${ball.batter} rotates the strike off ${ball.bowler}. ${score} at ${overs}.`
      ],
      seq
    );
  }

  if (ball.batRuns === 2) {
    return pick(
      [
        `Placed into the deep by ${ball.batter}, and they come back for two. ${team} ${score} at ${overs}.`,
        `Good running! ${ball.batter} picks up a couple off ${ball.bowler}. ${score} after ${overs}.`
      ],
      seq
    );
  }

  return pick(
    [
      `${ball.batRuns} runs! ${ball.batter} finds the gap off ${ball.bowler}. ${team} ${score} after ${overs}.`,
      `Nicely timed by ${ball.batter} for ${ball.batRuns}. ${team} move to ${score} at ${overs}.`
    ],
    seq
  );
}
