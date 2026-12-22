import { useEffect, useRef, useState } from 'react';
import { api } from './api.js';

const MATCH_ID = 'demo';
const CACHE_KEY = 'krikbuzz:lastMatch:v2';

function readCache() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed?.match && Array.isArray(parsed.balls)) return parsed;
  } catch {
    // ignore
  }
  return null;
}

function writeCache(match, balls) {
  try {
    localStorage.setItem(
      CACHE_KEY,
      JSON.stringify({ match, balls: balls.slice(-140), savedAt: Date.now() })
    );
  } catch {
    // Offline cache is best-effort.
  }
}

/**
 * One hook owns the live match state:
 *  - initial REST load (with an offline cache fallback)
 *  - WebSocket connection with automatic reconnect from the last seen seq
 *  - dedupe + ordering of replayed balls, chat, summaries and over results
 */
export function useLiveMatch({ token, onAuthInvalid }) {
  const [match, setMatch] = useState(null);
  const [balls, setBalls] = useState([]);
  const [chat, setChat] = useState([]);
  const [chatStatus, setChatStatus] = useState('loading');
  const [leaderboard, setLeaderboard] = useState([]);
  const [myPredictions, setMyPredictions] = useState([]);
  const [summaries, setSummaries] = useState([]);
  const [activeSummary, setActiveSummary] = useState(null);
  const [lastOverResult, setLastOverResult] = useState(null);
  const [lastLiveBall, setLastLiveBall] = useState(null);
  const [online, setOnline] = useState(0);
  const [status, setStatus] = useState('loading');
  const [error, setError] = useState(null);
  const [matchId, setMatchId] = useState(null);
  const [reloadTick, setReloadTick] = useState(0);

  const latestSeqRef = useRef(0);
  const cycleRef = useRef(0);
  const matchIdRef = useRef(null);
  const wsRef = useRef(null);
  const reconnectTimerRef = useRef(null);
  const reconnectAttemptsRef = useRef(0);
  const needsResyncRef = useRef(false);
  const summariesRef = useRef([]);
  const dismissedSummaryKeyRef = useRef(null);
  const tokenRef = useRef(token);
  const onAuthInvalidRef = useRef(onAuthInvalid);

  tokenRef.current = token;
  onAuthInvalidRef.current = onAuthInvalid;

  function setSummaryState(next) {
    summariesRef.current = next;
    setSummaries(next);
    const latest = next[next.length - 1] || null;
    if (!latest) {
      setActiveSummary(null);
      return;
    }
    const key = `${latest.cycle}:${latest.innings}`;
    setActiveSummary(dismissedSummaryKeyRef.current === key ? null : latest);
  }

  async function refreshMatch() {
    const id = matchIdRef.current || MATCH_ID;
    try {
      const response = await api(`/api/matches/${id}`);
      const fresh = response.match;
      if (!fresh) return;
      if (fresh.cycle !== cycleRef.current) return;
      if ((fresh.lastSeq || 0) < latestSeqRef.current) return;
      latestSeqRef.current = Math.max(latestSeqRef.current, fresh.lastSeq || 0);
      setMatch((previous) => {
        if (!previous || previous.cycle !== fresh.cycle) return fresh;
        return {
          ...previous,
          ...fresh,
          scoreboard: fresh.scoreboard,
          nextPrediction: fresh.nextPrediction,
          summaries: fresh.summaries,
          ai: fresh.ai,
          lastSeq: Math.max(previous.lastSeq || 0, fresh.lastSeq || 0)
        };
      });
      setSummaryState(fresh.summaries || []);
    } catch {
      // The socket remains the primary source; a failed resync is harmless.
    }
  }

  async function refreshLeaderboard() {
    const id = matchIdRef.current || MATCH_ID;
    try {
      const response = await api(`/api/matches/${id}/leaderboard`);
      if (!cycleRef.current || response.cycle === cycleRef.current) {
        setLeaderboard(response.leaderboard || []);
      }
    } catch {
      // ignore
    }
  }

  async function refreshMyPredictions() {
    const id = matchIdRef.current || MATCH_ID;
    if (!tokenRef.current) {
      setMyPredictions([]);
      return;
    }
    try {
      const response = await api(`/api/matches/${id}/predictions/me`, { token: tokenRef.current });
      if (!cycleRef.current || response.cycle === cycleRef.current) {
        setMyPredictions(response.predictions || []);
      }
    } catch (requestError) {
      if (requestError?.status === 401) onAuthInvalidRef.current?.();
    }
  }

  async function refreshChat() {
    const id = matchIdRef.current || MATCH_ID;
    try {
      const response = await api(`/api/matches/${id}/chat`);
      setChat(response.messages || []);
      setChatStatus('ready');
    } catch {
      setChatStatus((previous) => (previous === 'ready' ? previous : 'error'));
    }
  }

  async function resync() {
    await Promise.allSettled([
      refreshMatch(),
      refreshLeaderboard(),
      refreshChat(),
      refreshMyPredictions()
    ]);
  }

  async function loadInitial() {
    setStatus('loading');
    setError(null);
    try {
      const matchesResponse = await api('/api/matches');
      const demo =
        matchesResponse.matches.find((item) => item.id === MATCH_ID) || matchesResponse.matches[0];
      if (!demo) throw new Error('No live match is available right now.');

      const [ballsResponse, chatResponse, leaderboardResponse] = await Promise.all([
        api(`/api/matches/${demo.id}/balls`),
        api(`/api/matches/${demo.id}/chat`).catch(() => null),
        api(`/api/matches/${demo.id}/leaderboard`).catch(() => null)
      ]);

      const fetchedBalls = ballsResponse.balls || [];
      const maxBallSeq = fetchedBalls.reduce((max, ball) => Math.max(max, ball.seq || 0), 0);

      matchIdRef.current = demo.id;
      cycleRef.current = demo.cycle;
      latestSeqRef.current = Math.max(demo.lastSeq || 0, maxBallSeq);
      needsResyncRef.current = false;
      reconnectAttemptsRef.current = 0;
      dismissedSummaryKeyRef.current = null;

      setMatch(demo);
      setBalls(fetchedBalls);
      setChat(chatResponse?.messages || []);
      setChatStatus(chatResponse ? 'ready' : 'error');
      setLeaderboard(leaderboardResponse?.leaderboard || []);
      setMyPredictions([]);
      setSummaryState(demo.summaries || []);
      setLastOverResult(null);
      setLastLiveBall(null);
      setOnline(0);
      setMatchId(demo.id);
      setError(null);
      setStatus(navigator.onLine === false ? 'offline' : 'live');
      writeCache(demo, fetchedBalls);
    } catch (loadError) {
      const cached = readCache();
      if (cached?.match) {
        const maxCachedSeq = cached.balls.reduce(
          (max, ball) => Math.max(max, ball.seq || 0),
          cached.match.lastSeq || 0
        );
        matchIdRef.current = cached.match.id;
        cycleRef.current = cached.match.cycle;
        latestSeqRef.current = maxCachedSeq;
        needsResyncRef.current = true;
        reconnectAttemptsRef.current = 0;
        setMatch(cached.match);
        setBalls(cached.balls);
        setSummaryState(cached.match.summaries || []);
        setMatchId(cached.match.id);
        setError(null);
        setStatus('offline');
        setOnline(0);
      } else {
        setStatus('error');
        setError(loadError?.message || 'Could not load the match. Check your connection and try again.');
      }
    }
  }

  // Initial load + manual retry.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      // loadInitial uses setters; guard against unmount by checking after the main await.
      await loadInitial();
      if (cancelled) return;
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadTick]);

  // Load this fan's picks whenever the token or match changes.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!token) {
        setMyPredictions([]);
        return;
      }
      const id = matchIdRef.current || matchId || MATCH_ID;
      try {
        const response = await api(`/api/matches/${id}/predictions/me`, { token });
        if (cancelled) return;
        if (!cycleRef.current || response.cycle === cycleRef.current) {
          setMyPredictions(response.predictions || []);
        }
      } catch (requestError) {
        if (requestError?.status === 401) onAuthInvalidRef.current?.();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token, matchId]);

  // One WebSocket per match. Reconnects always include the last seq we saw.
  useEffect(() => {
    if (!matchId) return undefined;
    let disposed = false;
    reconnectAttemptsRef.current = 0;

    function wsUrl() {
      const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
      const since = latestSeqRef.current || 0;
      return `${protocol}://${window.location.host}/ws?matchId=${encodeURIComponent(
        matchId
      )}&since=${since}&presence=1`;
    }

    function scheduleReconnect() {
      if (disposed) return;
      reconnectAttemptsRef.current += 1;
      setStatus(navigator.onLine === false ? 'offline' : 'reconnecting');
      const base = Math.min(5000, 700 * 2 ** Math.min(reconnectAttemptsRef.current - 1, 3));
      const delay = base + Math.floor(Math.random() * 180);
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = setTimeout(connect, delay);
    }

    function connect() {
      if (disposed) return;
      let socket;
      try {
        socket = new WebSocket(wsUrl());
      } catch {
        scheduleReconnect();
        return;
      }
      wsRef.current = socket;

      socket.onopen = () => {
        if (disposed) return;
        const wasReconnect = reconnectAttemptsRef.current > 0;
        reconnectAttemptsRef.current = 0;
        setStatus('live');
        if (wasReconnect || needsResyncRef.current) {
          needsResyncRef.current = false;
          resyncRef.current?.();
        }
      };

      socket.onmessage = (event) => {
        if (disposed) return;
        let message;
        try {
          message = JSON.parse(event.data);
        } catch {
          return;
        }
        handleMessageRef.current?.(message);
      };

      socket.onclose = () => {
        if (wsRef.current === socket) wsRef.current = null;
        if (disposed) return;
        scheduleReconnect();
      };

      socket.onerror = () => {
        try {
          socket.close();
        } catch {
          // close will trigger reconnect
        }
      };
    }

    function handleOnline() {
      if (disposed) return;
      const socket = wsRef.current;
      // A socket can survive a brief network drop. If it is still open, clear the
      // offline banner and resync; never leave the UI stuck on "offline".
      if (socket && socket.readyState === WebSocket.OPEN) {
        setStatus('live');
        reconnectAttemptsRef.current = 0;
        resyncRef.current?.();
        return;
      }
      if (socket && socket.readyState === WebSocket.CONNECTING) {
        try {
          socket.close();
        } catch {
          // The close handler schedules a reconnect.
        }
        return;
      }
      clearTimeout(reconnectTimerRef.current);
      connect();
    }

    function handleOffline() {
      if (!disposed) setStatus('offline');
    }

    connect();
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      disposed = true;
      clearTimeout(reconnectTimerRef.current);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      const socket = wsRef.current;
      wsRef.current = null;
      if (socket) {
        try {
          socket.close();
        } catch {
          // ignore
        }
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matchId]);

  // Keep the last scorecard on the device for offline reading.
  useEffect(() => {
    if (match) writeCache(match, balls);
  }, [match, balls]);

  function addChatMessage(message) {
    if (!message) return;
    setChat((previous) =>
      previous.some((item) => item.id === message.id) ? previous : [...previous, message].slice(-140)
    );
    setChatStatus('ready');
  }

  function addPrediction(prediction) {
    if (!prediction) return;
    setMyPredictions((previous) => {
      const exists = previous.some((item) => item.id === prediction.id);
      const next = exists
        ? previous.map((item) => (item.id === prediction.id ? { ...item, ...prediction } : item))
        : [...previous, prediction];
      return next.sort((a, b) => a.innings - b.innings || a.over - b.over);
    });
  }

  function applyOverResult(result) {
    if (!result) return;
    setLastOverResult(result);
    setMyPredictions((previous) =>
      previous.map((item) => {
        const scored = result.scored?.find((entry) => entry.predictionId === item.id);
        return scored ? { ...item, points: scored.points, scored: true } : item;
      })
    );
    refreshLeaderboard();
    if (tokenRef.current) refreshMyPredictions();
  }

  function handleBallMessage(message) {
    const incoming = message.ball || message;
    const seq = Number(message.seq ?? incoming.seq);
    const incomingCycle = Number(message.cycle ?? incoming.cycle);
    if (!Number.isFinite(seq) || !Number.isFinite(incomingCycle)) return;

    const previousCycle = cycleRef.current;
    const cycleChanged = previousCycle !== 0 && incomingCycle !== previousCycle;

    if (seq > latestSeqRef.current) latestSeqRef.current = seq;
    cycleRef.current = incomingCycle;

    if (cycleChanged) {
      setBalls([incoming]);
      setMyPredictions([]);
      setLastOverResult(null);
      dismissedSummaryKeyRef.current = null;
      setSummaryState([]);
      setLeaderboard([]);
      window.setTimeout(() => {
        refreshMatchRef.current?.();
        refreshLeaderboardRef.current?.();
        refreshMyPredictionsRef.current?.();
      }, 350);
    } else {
      setBalls((previous) => {
        const without = previous.filter((ball) => ball.seq !== incoming.seq);
        return [...without, incoming].sort((a, b) => a.seq - b.seq).slice(-220);
      });
    }

    setMatch((previous) => {
      if (!previous) return previous;
      const next = {
        ...previous,
        lastSeq: Math.max(previous.lastSeq || 0, seq),
        cycle: incomingCycle,
        phase: message.phase ?? previous.phase,
        result: message.result ?? previous.result
      };
      if (message.scoreboard) {
        next.scoreboard = message.scoreboard;
        next.innings = message.scoreboard.innings;
      }
      if (message.nextPrediction !== undefined) next.nextPrediction = message.nextPrediction;
      return next;
    });

    if (message.overResult) applyOverResult(message.overResult);
    setLastLiveBall({ ...incoming, replay: Boolean(message.replay), receivedAt: Date.now() });
  }

  function handleMessage(message) {
    if (!message || typeof message !== 'object') return;
    switch (message.type) {
      case 'presence':
        setOnline(Number(message.online) || 0);
        break;
      case 'chat':
        addChatMessage(message.message);
        break;
      case 'ball':
        handleBallMessage(message);
        break;
      case 'over_result':
        applyOverResult(message);
        break;
      case 'commentary':
        setBalls((previous) =>
          previous.map((ball) =>
            ball.seq === message.seq
              ? { ...ball, commentary: message.commentary, commentarySource: message.source || 'ai' }
              : ball
          )
        );
        setLastLiveBall((previous) =>
          previous && previous.seq === message.seq
            ? { ...previous, commentary: message.commentary, commentarySource: message.source || 'ai' }
            : previous
        );
        break;
      case 'summary':
        if (message.summary && message.summary.cycle === cycleRef.current) {
          const next = [
            ...summariesRef.current.filter((item) => item.innings !== message.summary.innings),
            message.summary
          ].sort((a, b) => a.innings - b.innings);
          setSummaryState(next);
        }
        break;
      default:
        break;
    }
  }

  const handleMessageRef = useRef(null);
  const resyncRef = useRef(null);
  const refreshMatchRef = useRef(null);
  const refreshLeaderboardRef = useRef(null);
  const refreshMyPredictionsRef = useRef(null);
  handleMessageRef.current = handleMessage;
  resyncRef.current = resync;
  refreshMatchRef.current = refreshMatch;
  refreshLeaderboardRef.current = refreshLeaderboard;
  refreshMyPredictionsRef.current = refreshMyPredictions;

  function dismissSummary() {
    if (activeSummary) {
      dismissedSummaryKeyRef.current = `${activeSummary.cycle}:${activeSummary.innings}`;
    }
    setActiveSummary(null);
  }

  function openLatestSummary() {
    const latest = summariesRef.current[summariesRef.current.length - 1];
    if (latest) {
      dismissedSummaryKeyRef.current = null;
      setActiveSummary(latest);
    }
  }

  return {
    match,
    balls,
    chat,
    chatStatus,
    leaderboard,
    myPredictions,
    summaries,
    activeSummary,
    lastOverResult,
    lastLiveBall,
    online,
    status,
    error,
    reload: () => setReloadTick((tick) => tick + 1),
    refreshLeaderboard,
    refreshMyPredictions,
    addPrediction,
    addChatMessage,
    dismissSummary,
    openLatestSummary
  };
}
