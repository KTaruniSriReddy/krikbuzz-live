import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BellRing,
  ChevronDown,
  LogIn,
  LogOut,
  MessagesSquare,
  Radio,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Target,
  WifiOff,
  X,
  Zap
} from 'lucide-react';

import { Brand } from './components/Brand.jsx';
import { AuthModal } from './components/AuthModal.jsx';
import { Scoreboard } from './components/Scoreboard.jsx';
import { BallFeed } from './components/BallFeed.jsx';
import { PredictionPanel } from './components/PredictionPanel.jsx';
import { AskPanel } from './components/AskPanel.jsx';
import { ChatPanel } from './components/ChatPanel.jsx';
import { api, clearSession, getStoredToken, getStoredUser, storeSession } from './lib/api.js';
import { avatarTone, initials } from './lib/format.js';
import { useLiveMatch } from './lib/useLiveMatch.js';

const ALERTS_SUPPORTED = typeof window !== 'undefined' && 'Notification' in window;
const ALERTS_KEY = 'krikbuzz_alerts';

const TOAST_ICONS = {
  lime: Sparkles,
  gold: Target,
  coral: BellRing,
  neutral: WifiOff
};

function LoadingState() {
  return (
    <div className="loading-state" aria-busy="true" aria-label="Loading live match centre">
      <span className="sr-only" role="status">
        Loading the live match centre…
      </span>
      <div className="skeleton skeleton-hero" />
      <div className="skeleton-grid" aria-hidden="true">
        <div className="skeleton skeleton-card tall" />
        <div className="skeleton skeleton-card tall" />
        <div className="skeleton skeleton-card tall" />
      </div>
    </div>
  );
}

function ErrorState({ message, onRetry }) {
  return (
    <div className="state-card error-state" role="alert">
      <span className="state-icon" aria-hidden="true">
        <WifiOff size={26} />
      </span>
      <p className="eyebrow lime">Feed interrupted</p>
      <h2>We lost the match feed.</h2>
      <p>{message || 'Check your connection and try again. The match will still be live when you return.'}</p>
      <button type="button" className="button button-lime" onClick={onRetry}>
        <RefreshCw size={16} aria-hidden="true" /> Try again
      </button>
    </div>
  );
}

function BottomNav({ active, onSelect }) {
  const items = [
    { id: 'feed', label: 'Feed', Icon: Radio },
    { id: 'predict', label: 'Predict', Icon: Target },
    { id: 'ask', label: 'Ask AI', Icon: Sparkles },
    { id: 'chat', label: 'Chat', Icon: MessagesSquare }
  ];

  return (
    <nav className="bottom-nav" aria-label="Jump to a match section">
      {items.map(({ id, label, Icon }) => (
        <a
          key={id}
          href={`#${id}`}
          className={active === id ? 'active' : ''}
          aria-current={active === id ? 'location' : undefined}
          onClick={() => onSelect(id)}
        >
          <Icon size={19} aria-hidden="true" />
          <span>{label}</span>
        </a>
      ))}
    </nav>
  );
}

function Toasts({ toasts, onDismiss }) {
  return (
    <div className="toasts" aria-label="Notifications">
      {toasts.map((toast) => {
        const Icon = TOAST_ICONS[toast.tone] || Sparkles;
        return (
          <div key={toast.id} className={`toast tone-${toast.tone || 'neutral'}`} role="status">
            <span className="toast-icon" aria-hidden="true">
              <Icon size={17} />
            </span>
            <div className="toast-copy">
              <strong>{toast.title}</strong>
              {toast.text ? <p>{toast.text}</p> : null}
            </div>
            <button type="button" className="toast-close" aria-label="Dismiss notification" onClick={() => onDismiss(toast.id)}>
              <X size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

export default function App() {
  const [token, setToken] = useState(() => getStoredToken());
  const [user, setUser] = useState(() => getStoredUser());
  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState('login');
  const [authReason, setAuthReason] = useState('');
  const [toasts, setToasts] = useState([]);
  const [alertsOn, setAlertsOn] = useState(() => {
    try {
      return ALERTS_SUPPORTED && localStorage.getItem(ALERTS_KEY) === '1' && Notification.permission === 'granted';
    } catch {
      return false;
    }
  });
  const [activeSection, setActiveSection] = useState('feed');
  const [simulating, setSimulating] = useState(false);

  const toastIdRef = useRef(0);
  const menuRef = useRef(null);
  const seenWicketRef = useRef(null);
  const lastResultToastRef = useRef(null);

  const dismissToast = useCallback((id) => {
    setToasts((previous) => previous.filter((toast) => toast.id !== id));
  }, []);

  const pushToast = useCallback(
    (toast) => {
      toastIdRef.current += 1;
      const id = toastIdRef.current;
      setToasts((previous) => [...previous.slice(-2), { ...toast, id }]);
      window.setTimeout(() => {
        setToasts((previous) => previous.filter((item) => item.id !== id));
      }, 4800);
    },
    []
  );

  const handleAuthInvalid = useCallback(() => {
    clearSession();
    setToken('');
    setUser(null);
  }, []);

  const live = useLiveMatch({ token, onAuthInvalid: handleAuthInvalid });

  // Restore/verify the session in the background.
  useEffect(() => {
    let cancelled = false;
    if (!token) {
      setUser(null);
      return undefined;
    }
    api('/api/auth/me', { token })
      .then((data) => {
        if (cancelled) return;
        setUser(data.user);
        storeSession(token, data.user);
      })
      .catch((requestError) => {
        if (cancelled) return;
        if (requestError?.status === 401) handleAuthInvalid();
      });
    return () => {
      cancelled = true;
    };
  }, [token, handleAuthInvalid]);

  const hasMatch = Boolean(live.match);

  // Highlight the section currently in view for the mobile nav.
  useEffect(() => {
    if (!hasMatch || typeof IntersectionObserver === 'undefined') return undefined;
    const sections = ['feed', 'predict', 'ask', 'chat']
      .map((id) => document.getElementById(id))
      .filter(Boolean);
    if (!sections.length) return undefined;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
        if (visible?.target?.id) setActiveSection(visible.target.id);
      },
      { rootMargin: '-22% 0px -55% 0px', threshold: [0.05, 0.2, 0.45] }
    );
    sections.forEach((section) => observer.observe(section));
    return () => observer.disconnect();
  }, [hasMatch]);

  // In-app wicket toast + browser alert for live wickets.
  useEffect(() => {
    const ball = live.lastLiveBall;
    if (!ball || !ball.isWicket || ball.replay) return;
    const key = `${ball.cycle}:${ball.seq}`;
    if (seenWicketRef.current === key) return;
    seenWicketRef.current = key;

    pushToast({
      tone: 'coral',
      title: `Wicket! ${ball.batter} is out`,
      text: ball.commentary
    });

    if (alertsOn && ALERTS_SUPPORTED && Notification.permission === 'granted') {
      try {
        const notification = new Notification(`Wicket! ${ball.batter} is out`, {
          body: ball.commentary,
          icon: '/icon.svg',
          tag: `krikbuzz-wicket-${key}`
        });
        notification.onclick = () => {
          window.focus();
          notification.close();
        };
      } catch {
        // The in-app toast still covers the wicket.
      }
    }
  }, [live.lastLiveBall, alertsOn, pushToast]);

  // Personal prediction result toast after each over.
  useEffect(() => {
    const result = live.lastOverResult;
    if (!result) return;
    const key = `${result.cycle || ''}:${result.innings}:${result.over}`;
    if (lastResultToastRef.current === key) return;
    lastResultToastRef.current = key;

    const mine = user ? result.scored?.find((entry) => entry.userId === user.id) : null;
    if (!mine) return;

    pushToast({
      tone: mine.points === 10 ? 'lime' : mine.points === 3 ? 'gold' : 'coral',
      title:
        mine.points === 10
          ? 'Bullseye! +10 points'
          : mine.points === 3
            ? 'So close! +3 points'
            : 'Missed this over',
      text: `Over ${result.over} went for ${result.runs} runs · ${result.bucket} bucket.`
    });
  }, [live.lastOverResult, user, pushToast]);

  function openAuth(mode = 'login', reason = '') {
    setAuthMode(mode);
    setAuthReason(reason);
    setAuthOpen(true);
  }

  function handleAuthed(data) {
    storeSession(data.token, data.user);
    setToken(data.token);
    setUser(data.user);
    setAuthOpen(false);
    setAuthReason('');
    pushToast({
      tone: 'lime',
      title: `Welcome, ${data.user.name.split(' ')[0]}!`,
      text:
        data.user.role === 'admin'
          ? 'Admin mode is on. Trigger the next ball from your account menu.'
          : 'Your predictions and fan chat are ready.'
    });
  }

  function logout() {
    clearSession();
    setToken('');
    setUser(null);
    if (menuRef.current) menuRef.current.open = false;
  }

  async function toggleAlerts() {
    if (!ALERTS_SUPPORTED) return;
    if (alertsOn) {
      setAlertsOn(false);
      try {
        localStorage.setItem(ALERTS_KEY, '0');
      } catch {
        // ignore
      }
      pushToast({ tone: 'neutral', title: 'Wicket alerts off', text: 'Wickets still show up in the feed.' });
      return;
    }

    try {
      const permission =
        Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
      if (permission === 'granted') {
        setAlertsOn(true);
        try {
          localStorage.setItem(ALERTS_KEY, '1');
        } catch {
          // ignore
        }
        pushToast({ tone: 'lime', title: 'Wicket alerts on', text: 'We will ping you whenever a wicket falls.' });
      } else {
        pushToast({
          tone: 'coral',
          title: 'Alerts are blocked',
          text: 'Allow notifications for this site in your browser settings to get wicket alerts.'
        });
      }
    } catch {
      pushToast({ tone: 'coral', title: 'Alerts unavailable', text: 'This browser could not enable wicket alerts.' });
    }
  }

  async function triggerNextBall() {
    if (simulating) return;
    setSimulating(true);
    try {
      await api(`/api/matches/${live.match?.id || 'demo'}/simulate`, { method: 'POST', token });
      if (menuRef.current) menuRef.current.open = false;
    } catch (requestError) {
      if (requestError?.status === 401) handleAuthInvalid();
      pushToast({
        tone: 'coral',
        title: 'Could not trigger the next ball',
        text: requestError?.message || 'Please try again.'
      });
    } finally {
      setSimulating(false);
    }
  }

  const status = live.status;
  const match = live.match;

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main">
        Skip to the match centre
      </a>

      <header className="topbar" id="top">
        <div className="topbar-inner">
          <Brand />

          <div className="topbar-match" aria-label="Current match">
            <span className="mini-live-dot" aria-hidden="true" />
            <span>{match ? `${match.teams.a.code} vs ${match.teams.b.code}` : 'IND vs AUS'}</span>
            <span className="topbar-format">{match?.format || 'Super Six'}</span>
          </div>

          <div className="topbar-actions">
            {match && live.online > 0 ? (
              <span className="online-pill" title="Fans connected to this match right now">
                <span className="online-dot" aria-hidden="true" />
                {live.online}
                <span className="online-word">online</span>
              </span>
            ) : null}

            {ALERTS_SUPPORTED ? (
              <button
                type="button"
                className={`icon-button ${alertsOn ? 'is-on' : ''}`}
                onClick={toggleAlerts}
                aria-pressed={alertsOn}
                aria-label={alertsOn ? 'Turn off wicket alerts' : 'Turn on wicket alerts'}
                title={alertsOn ? 'Wicket alerts on' : 'Wicket alerts off'}
              >
                <BellRing size={18} />
              </button>
            ) : null}

            {user ? (
              <details className="user-menu" ref={menuRef}>
                <summary aria-label={`Account menu for ${user.name}`}>
                  <span className={`avatar small ${avatarTone(user.name)}`} aria-hidden="true">
                    {initials(user.name)}
                  </span>
                  <span className="user-menu-name">{user.name.split(' ')[0]}</span>
                  <ChevronDown size={14} aria-hidden="true" />
                </summary>
                <div className="user-popover">
                  <div className="user-popover-head">
                    <strong>{user.name}</strong>
                    <span>{user.email}</span>
                    <span className={`role-tag ${user.role === 'admin' ? 'admin' : ''}`}>
                      {user.role === 'admin' ? 'Admin' : 'Fan'}
                    </span>
                  </div>
                  {user.role === 'admin' ? (
                    <button type="button" className="menu-action" onClick={triggerNextBall} disabled={simulating}>
                      <Zap size={15} aria-hidden="true" />
                      {simulating ? 'Delivering ball…' : 'Trigger next ball'}
                    </button>
                  ) : null}
                  <button type="button" className="menu-action" onClick={logout}>
                    <LogOut size={15} aria-hidden="true" /> Sign out
                  </button>
                </div>
              </details>
            ) : (
              <button type="button" className="button button-lime button-small" onClick={() => openAuth('login')}>
                <LogIn size={15} aria-hidden="true" /> Sign in
              </button>
            )}
          </div>
        </div>
      </header>

      <main id="main" className="page" tabIndex={-1}>
        {match && (status === 'offline' || status === 'reconnecting') ? (
          <div className={`connection-banner is-${status}`} role="status">
            {status === 'offline' ? <WifiOff size={15} aria-hidden="true" /> : <RefreshCw size={15} aria-hidden="true" />}
            {status === 'offline'
              ? 'You are offline. Showing the last saved scorecard — we will catch up when you are back.'
              : 'Connection dropped. Reconnecting and catching up on missed balls…'}
          </div>
        ) : null}

        {!match && status === 'loading' ? <LoadingState /> : null}
        {!match && status === 'error' ? <ErrorState message={live.error} onRetry={live.reload} /> : null}

        {match ? (
          <>
            <Scoreboard match={match} />

            <div className="arena-grid">
              <section id="feed" className="col-feed anchor-section" aria-label="Live ball-by-ball feed">
                <BallFeed
                  balls={live.balls}
                  summaries={live.summaries}
                  activeSummary={live.activeSummary}
                  onDismissSummary={live.dismissSummary}
                  onOpenSummary={live.openLatestSummary}
                />
              </section>

              <div className="col-middle">
                <section id="predict" className="anchor-section" aria-label="Over predictions and leaderboard">
                  <PredictionPanel
                    match={match}
                    user={user}
                    token={token}
                    myPredictions={live.myPredictions}
                    leaderboard={live.leaderboard}
                    onSignIn={(reason) => openAuth('login', reason)}
                    onPredictionSaved={live.addPrediction}
                  />
                </section>

                <section id="ask" className="anchor-section" aria-label="Ask the match">
                  <AskPanel match={match} token={token} />
                </section>
              </div>

              <section id="chat" className="col-right anchor-section" aria-label="Fan chat">
                <ChatPanel
                  match={match}
                  chat={live.chat}
                  chatStatus={live.chatStatus}
                  user={user}
                  token={token}
                  online={live.online}
                  onSignIn={(reason) => openAuth('login', reason)}
                  onMessageAdded={live.addChatMessage}
                />
              </section>
            </div>

            <footer className="site-footer">
              <div className="footer-mark">
                <span className="footer-ball" aria-hidden="true" />
                <strong>Krikbuzz Live</strong>
                <span className="footer-dot">·</span>
                <span>Cricket, buzzing.</span>
              </div>
              <p>
                Every ball is stored as it happens. AI answers are checked against that stored data.{' '}
                {match.ai?.enabled
                  ? `${match.ai.label} powers the commentary, summaries and moderation.`
                  : 'The local match-data engine is running; add an LLM key to switch on full AI copy.'}
              </p>
              <p className="footer-meta">
                Match {match.cycle} · {match.format} · {match.overs} overs a side · {match.venue}
              </p>
            </footer>
          </>
        ) : null}
      </main>

      {match ? <BottomNav active={activeSection} onSelect={setActiveSection} /> : null}

      <AuthModal
        open={authOpen}
        initialMode={authMode}
        reason={authReason}
        onClose={() => setAuthOpen(false)}
        onAuthed={handleAuthed}
      />

      <Toasts toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
