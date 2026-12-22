export function initials(name) {
  const parts = String(name || '?').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function avatarTone(name) {
  const text = String(name || '');
  let hash = 0;
  for (let index = 0; index < text.length; index += 1) {
    hash = (hash * 31 + text.charCodeAt(index)) % 9973;
  }
  return `tone-${hash % 6}`;
}

export function timeShort(iso) {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function displayBucket(bucket) {
  return String(bucket || '').replace('-', '–');
}

export function bucketDescription(bucket) {
  if (bucket === '0-5') return 'Tight over';
  if (bucket === '6-10') return 'Steady scoring';
  return 'Party over';
}

export function ballTone(ball) {
  if (ball?.isWicket) return 'wicket';
  if (ball?.kind === 'six') return 'six';
  if (ball?.kind === 'four') return 'four';
  if (ball?.extra) return 'extra';
  if (ball?.kind === 'dot') return 'dot';
  return 'runs';
}

export function outcomeText(ball) {
  if (!ball) return '';
  if (ball.isWicket) return 'WICKET';
  if (ball.extra?.type === 'wide') return 'WIDE';
  if (ball.extra?.type === 'noball') return `NO BALL · ${ball.runs} ${ball.runs === 1 ? 'RUN' : 'RUNS'}`;
  if (ball.kind === 'six') return 'SIX';
  if (ball.kind === 'four') return 'FOUR';
  if (ball.kind === 'dot') return 'DOT BALL';
  return `${ball.runs} ${ball.runs === 1 ? 'RUN' : 'RUNS'}`;
}

export function tokenTone(token) {
  const value = String(token);
  if (value === 'W') return 'wicket';
  if (value === '6') return 'six';
  if (value === '4') return 'four';
  if (value === 'wd' || value === 'nb' || value.endsWith('nb')) return 'extra';
  if (value === '•' || value === '0') return 'dot';
  return 'runs';
}

export function screenReaderBall(ball) {
  if (!ball) return '';
  const extras = ball.extra ? `, ${ball.extra.type === 'noball' ? 'no ball' : 'wide'}` : '';
  const wicket = ball.isWicket ? `, wicket, ${ball.wicket?.type || ''}` : '';
  return `Ball ${ball.label}: ${ball.bowler} to ${ball.batter}, ${ball.runs} runs${extras}${wicket}. Score ${ball.score.runs} for ${ball.score.wickets} after ${ball.score.overs} overs.`;
}

export function filterBalls(balls, filter) {
  if (filter === 'all') return balls;
  if (filter === 'boundaries') return balls.filter((ball) => ball.batRuns >= 4);
  if (filter === 'wickets') return balls.filter((ball) => ball.isWicket);
  if (filter === 'extras') return balls.filter((ball) => Boolean(ball.extra));
  return balls;
}
