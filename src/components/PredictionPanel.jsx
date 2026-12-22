import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Lock,
  Sparkles,
  Target,
  Trophy,
  UserRoundPlus
} from 'lucide-react';
import { api } from '../lib/api.js';
import { avatarTone, displayBucket, initials } from '../lib/format.js';

const BUCKETS = [
  { id: '0-5', range: '0–5', desc: 'Tight over' },
  { id: '6-10', range: '6–10', desc: 'Steady scoring' },
  { id: '11+', range: '11+', desc: 'Party over' }
];

function Leaderboard({ leaderboard, user }) {
  const top = leaderboard.slice(0, 5);
  const myEntry = user ? leaderboard.find((entry) => entry.userId === user.id) : null;
  const showMineElsewhere = myEntry && myEntry.rank > 5;

  return (
    <div className="leaderboard-block">
      <div className="leaderboard-head">
        <div>
          <p className="eyebrow">Fan leaderboard</p>
          <h3>Top of the stands</h3>
        </div>
        <span className="trophy-badge" aria-hidden="true">
          <Trophy size={18} />
        </span>
      </div>

      {top.length === 0 ? (
        <div className="leaderboard-empty">
          <span className="leaderboard-empty-icon" aria-hidden="true">
            <Trophy size={22} />
          </span>
          <div>
            <strong>No calls on the board yet.</strong>
            <p>Be the first fan to call an over. Points land as soon as each over ends.</p>
          </div>
        </div>
      ) : (
        <>
          <ol className="leaderboard-list">
            {top.map((entry) => {
              const isMe = user && entry.userId === user.id;
              return (
                <li key={entry.userId} className={`leader-row ${isMe ? 'is-me' : ''}`}>
                  <span className={`rank-pill rank-${Math.min(entry.rank, 4)}`}>{entry.rank}</span>
                  <span className={`avatar small ${avatarTone(entry.name)}`} aria-hidden="true">
                    {initials(entry.name)}
                  </span>
                  <span className="leader-info">
                    <span className="leader-name">
                      {entry.name}
                      {isMe ? <span className="you-pill">You</span> : null}
                    </span>
                    <small>
                      {entry.correct} exact · {entry.predictions} {entry.predictions === 1 ? 'call' : 'calls'}
                    </small>
                  </span>
                  <span className="leader-points">
                    <strong>{entry.points}</strong>
                    <small>pts</small>
                  </span>
                </li>
              );
            })}
          </ol>
          {showMineElsewhere ? (
            <div className="leader-row is-me leader-mine">
              <span className="rank-pill">{myEntry.rank}</span>
              <span className={`avatar small ${avatarTone(myEntry.name)}`} aria-hidden="true">
                {initials(myEntry.name)}
              </span>
              <span className="leader-info">
                <span className="leader-name">
                  {myEntry.name}
                  <span className="you-pill">You</span>
                </span>
                <small>
                  {myEntry.correct} exact · {myEntry.predictions} {myEntry.predictions === 1 ? 'call' : 'calls'}
                </small>
              </span>
              <span className="leader-points">
                <strong>{myEntry.points}</strong>
                <small>pts</small>
              </span>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

export function PredictionPanel({
  match,
  user,
  token,
  myPredictions,
  leaderboard,
  onSignIn,
  onPredictionSaved
}) {
  const [selected, setSelected] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  const open = match.nextPrediction;
  const openKey = open ? `${match.cycle}:${open.innings}:${open.over}` : null;
  const openPick = open
    ? myPredictions.find(
        (pick) =>
          pick.cycle === match.cycle && pick.innings === open.innings && pick.over === open.over
      )
    : null;

  const sortedPicks = [...myPredictions].sort(
    (a, b) => a.innings - b.innings || a.over - b.over
  );
  const latestPick = sortedPicks[sortedPicks.length - 1] || null;
  const recentPick = latestPick && !openPick ? latestPick : null;

  useEffect(() => {
    setSelected(null);
    setFormError('');
  }, [openKey, match.cycle]);

  async function handleSubmit(event) {
    event.preventDefault();
    if (!user) {
      onSignIn('Sign in to call the next over.');
      return;
    }
    if (!open || !selected || openPick) return;

    setSubmitting(true);
    setFormError('');
    try {
      const response = await api(`/api/matches/${match.id}/predictions`, {
        method: 'POST',
        token,
        body: { innings: open.innings, over: open.over, bucket: selected }
      });
      onPredictionSaved(response.prediction);
      setSelected(null);
    } catch (error) {
      if (error?.code === 'ALREADY_PREDICTED' && error.payload?.prediction) {
        onPredictionSaved(error.payload.prediction);
        setSelected(null);
      } else {
        setFormError(error?.message || 'Could not save your call. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  function chooseBucket(bucket) {
    if (!open || openPick || submitting) return;
    if (!user) {
      onSignIn(`Sign in to call over ${open.over} for ${displayBucket(bucket)} runs.`);
      return;
    }
    setSelected(bucket);
    setFormError('');
  }

  const closedMessage =
    match.phase === 'complete'
      ? 'The match is complete. A new match starts in a moment, and calls reopen with it.'
      : 'The final over is under way. Calls reopen when the next innings begins.';

  return (
    <div className="card predict-card">
      <header className="card-head">
        <div>
          <p className="eyebrow lime">
            <Target size={13} aria-hidden="true" /> Call the over
          </p>
          <h2>How many will this over bring?</h2>
          <p className="card-sub">Pick the run bucket for the next over. It locks when that over begins.</p>
        </div>
      </header>

      <div className="predict-topline">
        {open ? (
          <span className="window-pill">
            <span className="window-dot" aria-hidden="true" />
            Open now: Over {open.over} <span className="dot-sep">·</span> Innings {open.innings}
          </span>
        ) : (
          <span className="window-pill is-closed">
            <Lock size={13} aria-hidden="true" /> Window closed
          </span>
        )}
        <span className="rule-pill">Exact +10</span>
        <span className="rule-pill">Next +3</span>
      </div>

      {openPick ? (
        <div className="pick-locked" role="status">
          <span className="pick-locked-icon" aria-hidden="true">
            <Lock size={18} />
          </span>
          <div>
            <strong>
              You’re in: {displayBucket(openPick.bucket)} runs
            </strong>
            <p>
              Over {openPick.over} of innings {openPick.innings} is locked. Points land the moment it ends.
            </p>
          </div>
        </div>
      ) : open ? (
        <form className="predict-form" onSubmit={handleSubmit}>
          <div className="bucket-grid" role="group" aria-label="Choose a run bucket">
            {BUCKETS.map((bucket) => (
              <button
                key={bucket.id}
                type="button"
                className={`bucket-tile ${selected === bucket.id ? 'is-selected' : ''}`}
                aria-pressed={selected === bucket.id}
                disabled={submitting}
                onClick={() => chooseBucket(bucket.id)}
              >
                <span className="bucket-range">{bucket.range}</span>
                <span className="bucket-desc">{bucket.desc}</span>
                {selected === bucket.id ? (
                  <span className="bucket-check" aria-hidden="true">
                    <CheckCircle2 size={16} />
                  </span>
                ) : null}
              </button>
            ))}
          </div>

          {formError ? (
            <p className="form-error" role="alert">
              {formError}
            </p>
          ) : null}

          <button
            type="submit"
            className="button button-lime button-wide predict-submit"
            disabled={!selected || submitting}
          >
            {submitting ? (
              'Locking your call…'
            ) : selected ? (
              <>
                <Lock size={16} aria-hidden="true" /> Lock my call · {displayBucket(selected)} runs
              </>
            ) : (
              'Pick a bucket to lock your call'
            )}
          </button>
          {!user ? (
            <p className="predict-guest">
              <UserRoundPlus size={14} aria-hidden="true" /> Free to play — sign in to lock your call.
            </p>
          ) : (
            <p className="scoring-hint">One call per fan per over. Exact bucket = 10 points, neighbouring bucket = 3.</p>
          )}
        </form>
      ) : (
        <div className="window-closed" role="status">
          <span className="pick-locked-icon" aria-hidden="true">
            <Lock size={18} />
          </span>
          <div>
            <strong>No call open right now.</strong>
            <p>{closedMessage}</p>
          </div>
        </div>
      )}

      {recentPick ? (
        <div
          className={`recent-pick ${
            recentPick.points === 10
              ? 'is-ten'
              : recentPick.points === 3
                ? 'is-three'
                : recentPick.points === 0
                  ? 'is-zero'
                  : 'is-pending'
          }`}
          role="status"
        >
          <span className="recent-pick-icon" aria-hidden="true">
            {recentPick.points === null ? <Clock size={16} /> : <Sparkles size={16} />}
          </span>
          <div>
            <strong>
              Your call · Over {recentPick.over}: {displayBucket(recentPick.bucket)}
            </strong>
            <p>
              {recentPick.points === null
                ? 'Waiting for the over to finish…'
                : recentPick.points === 10
                  ? 'Bullseye! Exact bucket — 10 points.'
                  : recentPick.points === 3
                    ? 'So close! Neighbouring bucket — 3 points.'
                    : 'Missed this one — 0 points.'}
            </p>
          </div>
          {recentPick.points !== null ? (
            <span className="points-badge">+{recentPick.points}</span>
          ) : null}
        </div>
      ) : null}

      <Leaderboard leaderboard={leaderboard} user={user} />
    </div>
  );
}
