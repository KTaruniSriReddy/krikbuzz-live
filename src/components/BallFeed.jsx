import { useMemo, useState } from 'react';
import {
  ChevronDown,
  FileText,
  Flame,
  Radio,
  Sparkles,
  X
} from 'lucide-react';
import {
  ballTone,
  filterBalls,
  outcomeText,
  screenReaderBall,
  timeShort
} from '../lib/format.js';

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'boundaries', label: 'Boundaries' },
  { id: 'wickets', label: 'Wickets' },
  { id: 'extras', label: 'Extras' }
];

function InningsReport({ summary, onDismiss }) {
  const isLLM = summary.source === 'ai';
  return (
    <aside className={`innings-report ${isLLM ? 'is-llm' : ''}`} aria-label={`Innings ${summary.innings} report`}>
      <div className="report-top">
        <span className="report-kicker">
          <Sparkles size={14} aria-hidden="true" />
          {isLLM ? 'AI innings report' : 'Innings report'}
        </span>
        <button type="button" className="report-close" onClick={onDismiss} aria-label="Dismiss innings report">
          <X size={16} />
        </button>
      </div>
      <h3>End of innings {summary.innings}</h3>
      <p className="report-text">{summary.text}</p>
      <ol className="report-highlights">
        {summary.highlights.map((highlight, index) => (
          <li key={index}>{highlight}</li>
        ))}
      </ol>
      <p className="report-foot">
        {isLLM ? 'Written by AI from this innings’ stored ball data only.' : 'Built from the stored ball data.'}
      </p>
    </aside>
  );
}

function BallItem({ ball, highlight }) {
  const tone = ballTone(ball);
  return (
    <article
      className={`ball-item tone-${tone} ${highlight ? 'is-latest' : ''}`}
      aria-label={`Ball ${ball.label}: ${outcomeText(ball)}`}
    >
      <div className="ball-side">
        <span className="ball-number">{ball.label}</span>
        <span className={`outcome-chip tone-${tone}`}>{outcomeText(ball)}</span>
      </div>
      <div className="ball-body">
        <div className="ball-meta">
          <span className="ball-score">
            {ball.battingTeam} <strong>{ball.score.runs}/{ball.score.wickets}</strong>
            <span className="ball-meta-overs"> ({ball.score.overs})</span>
          </span>
          <span className="ball-time">{timeShort(ball.createdAt)}</span>
        </div>
        <p className="ball-commentary">{ball.commentary}</p>
        <div className="ball-foot">
          <span className={`ai-chip ${ball.commentarySource === 'ai' ? 'is-llm' : ''}`}>
            <Sparkles size={12} aria-hidden="true" />
            {ball.commentarySource === 'ai' ? 'AI commentary' : 'Krikbuzz AI'}
          </span>
          {ball.isWicket ? (
            <span className="ball-detail wicket-detail">
              <Flame size={12} aria-hidden="true" />
              {ball.batter} · {ball.wicket?.type}
            </span>
          ) : null}
          {ball.extra && !ball.isWicket ? (
            <span className="ball-detail extra-detail">
              {ball.extra.type === 'wide' ? 'Wide' : 'No ball'} +{ball.extra.runs}
            </span>
          ) : null}
        </div>
      </div>
    </article>
  );
}

export function BallFeed({
  balls,
  summaries,
  activeSummary,
  onDismissSummary,
  onOpenSummary
}) {
  const [filter, setFilter] = useState('all');
  const latestBall = balls.length ? balls[balls.length - 1] : null;

  const newestFirst = useMemo(() => [...balls].reverse(), [balls]);
  const filtered = useMemo(() => filterBalls(newestFirst, filter), [newestFirst, filter]);
  const hiddenReport = !activeSummary && summaries.length > 0 ? summaries[summaries.length - 1] : null;

  return (
    <div className="card feed-card">
      <header className="card-head">
        <div>
          <p className="eyebrow lime">
            <Radio size={13} aria-hidden="true" /> Live feed
          </p>
          <h2>Ball by ball</h2>
          <p className="card-sub">Every delivery, with one line of AI commentary.</p>
        </div>
        <span className="count-pill" aria-label={`${balls.length} balls in this innings`}>
          {balls.length} {balls.length === 1 ? 'ball' : 'balls'}
        </span>
      </header>

      {activeSummary ? <InningsReport summary={activeSummary} onDismiss={onDismissSummary} /> : null}
      {hiddenReport ? (
        <button type="button" className="report-reopen" onClick={onOpenSummary}>
          <span>
            <FileText size={15} aria-hidden="true" /> View innings {hiddenReport.innings} report
          </span>
          <ChevronDown size={15} aria-hidden="true" />
        </button>
      ) : null}

      <div className="filter-row" role="group" aria-label="Filter deliveries">
        {FILTERS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`filter-pill ${filter === item.id ? 'active' : ''}`}
            aria-pressed={filter === item.id}
            onClick={() => setFilter(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="feed-list scroll-area" tabIndex={0} aria-label="Ball-by-ball commentary feed">
        {balls.length === 0 ? (
          <div className="empty-state feed-empty">
            <div className="empty-ball" aria-hidden="true">
              <span className="empty-ball-seam" />
            </div>
            <h3>The first ball is on its way.</h3>
            <p>Every delivery will land here with its score and a line of commentary.</p>
            <span className="waiting-pill">
              <span className="live-dot" aria-hidden="true" /> Waiting for live play
            </span>
          </div>
        ) : filtered.length === 0 ? (
          <div className="empty-state">
            <div className="empty-icon" aria-hidden="true">
              <Sparkles size={22} />
            </div>
            <h3>Nothing in this filter yet.</h3>
            <p>Try another view — the action is still live.</p>
            <button type="button" className="button button-outline button-small" onClick={() => setFilter('all')}>
              Show all balls
            </button>
          </div>
        ) : (
          <div className="feed-items">
            {filtered.map((ball, index) => (
              <BallItem key={ball.seq} ball={ball} highlight={filter === 'all' && index === 0} />
            ))}
          </div>
        )}
      </div>

      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {latestBall ? screenReaderBall(latestBall) : ''}
      </div>
    </div>
  );
}
