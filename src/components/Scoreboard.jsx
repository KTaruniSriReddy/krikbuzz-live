import { Activity, Crosshair, Flame, Gauge, Radio, Target, TrendingUp } from 'lucide-react';
import { tokenTone } from '../lib/format.js';

function fmtRate(value) {
  if (value === null || value === undefined) return '—';
  return Number(value).toFixed(2);
}

function TeamFlag({ code }) {
  if (code === 'IND') {
    return (
      <svg className="flag-svg" viewBox="0 0 36 24" aria-hidden="true" focusable="false">
        <rect width="36" height="8" fill="#ff9933" />
        <rect y="8" width="36" height="8" fill="#fbf8ef" />
        <rect y="16" width="36" height="8" fill="#138808" />
        <circle cx="18" cy="12" r="2.7" fill="none" stroke="#1b3f98" strokeWidth="0.9" />
        <circle cx="18" cy="12" r="0.8" fill="#1b3f98" />
      </svg>
    );
  }
  return (
    <svg className="flag-svg" viewBox="0 0 36 24" aria-hidden="true" focusable="false">
      <rect width="36" height="24" fill="#0b2a66" />
      <path d="M0 0l18 12M18 0L0 12" stroke="#ffffff" strokeWidth="2.2" />
      <path d="M9 0v12M0 6h18" stroke="#ffffff" strokeWidth="3.8" />
      <path d="M9 0v12M0 6h18" stroke="#e3333f" strokeWidth="1.9" />
      <g fill="#ffffff">
        <circle cx="27" cy="5.6" r="1.4" />
        <circle cx="24.2" cy="13.4" r="1.2" />
        <circle cx="30.2" cy="12.8" r="1.1" />
        <circle cx="28.4" cy="19" r="1.3" />
        <circle cx="8.8" cy="18.2" r="1.8" />
      </g>
    </svg>
  );
}

function TeamLockup({ team, role, away = false }) {
  return (
    <div className={`hero-team ${away ? 'away' : ''}`}>
      <span className="team-badge" style={{ '--team-color': team.color }} aria-hidden="true">
        <TeamFlag code={team.code} />
      </span>
      <div className="hero-team-text">
        <strong>{team.name}</strong>
        <small>{role}</small>
      </div>
    </div>
  );
}

function BatterRow({ batter, striker, live }) {
  if (!batter) return null;
  const strikeRate = batter.balls > 0 ? Math.round((batter.runs / batter.balls) * 100) : 0;
  return (
    <div className="crease-row">
      <span className="crease-name">
        {batter.name}
        {striker && live ? (
          <span className="on-strike" aria-label="on strike">
            *
          </span>
        ) : null}
      </span>
      <span className="crease-figure">
        <strong>{batter.runs}</strong>
        <small>({batter.balls})</small>
      </span>
      <span className="crease-rate">SR {strikeRate}</span>
    </div>
  );
}

function recentToken(ball) {
  if (ball.isWicket) return 'W';
  if (ball.extraType === 'wide') return 'wd';
  if (ball.extraType === 'noball') return ball.runs > 1 ? `${ball.runs - 1}nb` : 'nb';
  if (ball.kind === 'dot') return '•';
  return String(ball.runs);
}

export function Scoreboard({ match }) {
  const score = match.scoreboard;
  const innings1Team = match.teams.a;
  const innings2Team = match.teams.b;
  const batting = score.battingTeam;
  const bowling = score.bowlingTeam;
  const chasingTeam = batting.code === innings1Team.code ? innings2Team : innings1Team;
  const recent = (score.recentBalls || []).slice(-8);

  const isComplete = score.phase === 'complete';
  const isBreak = score.phase === 'innings_break';
  const isChase = score.isChase;

  const phaseLabel = isComplete ? 'MATCH COMPLETE' : isBreak ? 'INNINGS BREAK' : 'LIVE';
  const phaseClass = isComplete ? 'complete' : isBreak ? 'break' : 'live';

  let situation;
  if (isComplete) {
    situation = (
      <>
        <Flame size={15} aria-hidden="true" /> {score.result?.text || 'Match complete'}
      </>
    );
  } else if (isBreak) {
    const ballsToChase = match.overs * 6;
    situation = (
      <>
        <Target size={15} aria-hidden="true" /> {chasingTeam.name} need {score.target} from {ballsToChase} balls
        <span className="situation-sep">·</span> innings break
      </>
    );
  } else if (isChase) {
    situation = (
      <>
        <Target size={15} aria-hidden="true" /> Need {score.runsNeeded} from {score.ballsRemaining} balls
        <span className="situation-sep">·</span> RRR {fmtRate(score.requiredRunRate)}
      </>
    );
  } else {
    situation = (
      <>
        <TrendingUp size={15} aria-hidden="true" /> Setting the target
        {score.projected ? (
          <>
            <span className="situation-sep">·</span> projected {score.projected}
          </>
        ) : null}
      </>
    );
  }

  return (
    <section className={`hero scoreboard phase-${phaseClass}`} aria-labelledby="scoreboard-heading">
      <div className="hero-glow" aria-hidden="true" />
      <div className="hero-orbit" aria-hidden="true" />

      <div className="hero-top">
        <div className="hero-eyebrow">
          <span className={`live-pill ${phaseClass}`}>
            <span className="live-dot" aria-hidden="true" />
            {phaseLabel}
          </span>
          <span className="hero-match">
            Match {match.cycle} <span className="dot-sep">·</span> {match.format}
          </span>
          <span className="hero-venue">{match.venue}</span>
        </div>

        <div
          className="hero-main"
          role="group"
          aria-label={`${batting.name} ${score.runs} for ${score.wickets} after ${score.overs} overs`}
        >
          <TeamLockup team={batting} role="Batting" />
          <div className="hero-score-wrap">
            <h1 id="scoreboard-heading" className="hero-score">
              <span className="hero-runs" key={score.runs}>
                {score.runs}
              </span>
              <span className="hero-wickets">/{score.wickets}</span>
            </h1>
            <p className="hero-overs">
              <strong>{score.overs}</strong> overs <span className="dot-sep">·</span> CRR{' '}
              <strong>{fmtRate(score.runRate)}</strong>
            </p>
          </div>
          <TeamLockup team={bowling} role="Bowling" away />
        </div>

        <p className="hero-situation" role="status">
          {situation}
        </p>
      </div>

      <div className="hero-stats" aria-label="Match statistics">
        <div className="hero-stat">
          <span className="stat-icon">
            <Gauge size={15} aria-hidden="true" />
          </span>
          <span className="stat-label">Run rate</span>
          <strong>{fmtRate(score.runRate)}</strong>
        </div>
        <div className="hero-stat">
          <span className="stat-icon">
            <Crosshair size={15} aria-hidden="true" />
          </span>
          <span className="stat-label">{isChase ? 'Required rate' : 'Projected'}</span>
          <strong>{isChase ? fmtRate(score.requiredRunRate) : score.projected ?? '—'}</strong>
        </div>
        <div className="hero-stat">
          <span className="stat-icon">
            <Activity size={15} aria-hidden="true" />
          </span>
          <span className="stat-label">Balls left</span>
          <strong>{score.ballsRemaining}</strong>
        </div>
        <div className="hero-stat">
          <span className="stat-icon">
            <Radio size={15} aria-hidden="true" />
          </span>
          <span className="stat-label">Innings</span>
          <strong>
            {score.innings}
            <small> / 2</small>
          </strong>
        </div>
      </div>

      <div className="hero-details">
        <div className="detail-block crease-block">
          <p className="detail-label">At the crease</p>
          <BatterRow batter={score.striker} striker live={!isComplete && !isBreak} />
          <BatterRow batter={score.nonStriker} live={!isComplete && !isBreak} />
        </div>

        <div className="detail-block bowler-block">
          <p className="detail-label">In the attack</p>
          {score.bowler ? (
            <>
              <div className="bowler-line">
                <span className="bowler-name">{score.bowler.name}</span>
                <span className="bowler-figure">
                  <strong>{score.bowler.wickets}</strong>
                  <span>/{score.bowler.runs}</span>
                </span>
              </div>
              <p className="detail-sub">
                {score.bowler.overs} ov <span className="dot-sep">·</span> Econ{' '}
                {fmtRate(score.bowler.economy)}
              </p>
            </>
          ) : (
            <p className="detail-sub">Waiting for the first ball.</p>
          )}
        </div>

        <div className="detail-block recent-block">
          <p className="detail-label">Recent balls</p>
          {recent.length ? (
            <div className="recent-balls" aria-label="Most recent deliveries">
              {recent.map((ball) => {
                const token = recentToken(ball);
                return (
                  <span
                    key={ball.seq}
                    className={`ball-token tone-${tokenTone(token)}`}
                    title={`${ball.label}: ${ball.runs} run${ball.runs === 1 ? '' : 's'}`}
                  >
                    {token === '•' ? <span aria-label="dot ball">•</span> : token}
                  </span>
                );
              })}
            </div>
          ) : (
            <p className="detail-sub">The first delivery is on its way.</p>
          )}
          {score.thisOver?.length ? (
            <p className="detail-sub">
              This over: {score.thisOver.map((token) => (token === '•' ? '•' : token)).join(' ')}
            </p>
          ) : null}
        </div>
      </div>
    </section>
  );
}
