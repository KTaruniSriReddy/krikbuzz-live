import { WebSocketServer, WebSocket } from 'ws';
import { randomUUID } from 'node:crypto';
import { createClient } from 'redis';

/**
 * One WebSocket hub for all fans of a match.
 *
 * Contract:
 *  - connect at /ws?matchId=<id>&since=<seq>
 *  - replay every stored ball with seq > since, in order, before live balls
 *  - fan out each live ball to every fan of that match
 *
 * `presence=1` is an optional flag used by the Krikbuzz UI. Contract clients
 * that omit it receive only ball/chat/score events, never presence chatter.
 */
export function createHub({ matchExists, getSnapshot, getBallsAfter, redisUrl = null }) {
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false });
  const rooms = new Map();
  const instanceId = process.env.INSTANCE_ID || randomUUID();
  const redisChannel = process.env.REDIS_CHANNEL || 'krikbuzz:events';
  let publisher = null;
  let subscriber = null;
  let redisConnecting = null;
  let lastRedisErrorAt = 0;

  function logRedisError(scope, error) {
    const now = Date.now();
    if (now - lastRedisErrorAt < 10000) return;
    lastRedisErrorAt = now;
    console.warn(`[hub] Redis ${scope} unavailable, using local fan-out:`, error?.message || error);
  }

  /**
   * Optional G1 scale-out: every instance publishes its realtime envelopes to
   * Redis and delivers envelopes published by the other instances to its own
   * local WebSocket rooms. Balls are still stored once in the shared DB, and
   * `lastSentSeq` prevents duplicates when replay and pub/sub overlap.
   */
  function connectRedis(url = redisUrl) {
    if (!url) return Promise.resolve(false);
    if (publisher?.isReady && subscriber?.isReady) return Promise.resolve(true);
    if (redisConnecting) return redisConnecting;

    redisConnecting = (async () => {
      const options = {
        url,
        socket: {
          connectTimeout: 3000,
          // Keep retrying so a late Redis start or a temporary drop self-heals.
          reconnectStrategy: (retries) => Math.min(250 * (retries + 1), 2000)
        }
      };
      const pub = createClient(options);
      const sub = pub.duplicate();
      pub.on('error', (error) => logRedisError('publisher', error));
      sub.on('error', (error) => logRedisError('subscriber', error));

      try {
        await Promise.all([pub.connect(), sub.connect()]);
        await sub.subscribe(redisChannel, (message) => {
          let envelope;
          try {
            envelope = JSON.parse(message);
          } catch {
            return;
          }
          if (!envelope || envelope.origin === instanceId) return;
          if (envelope.kind === 'ball' && envelope.payload) {
            broadcastBallLocal(envelope.payload);
          } else if (envelope.kind === 'event' && envelope.matchId && envelope.payload) {
            broadcastLocal(envelope.matchId, envelope.payload);
          }
        });
      } catch (error) {
        redisConnecting = null;
        pub.destroy?.();
        sub.destroy?.();
        throw error;
      }

      publisher = pub;
      subscriber = sub;
      redisConnecting = null;
      console.log(`[hub] Redis fan-out enabled on channel "${redisChannel}" (instance ${instanceId.slice(0, 8)})`);
      return true;
    })();

    return redisConnecting;
  }

  function publishRedis(envelope) {
    if (!publisher?.isReady) return;
    publisher.publish(redisChannel, JSON.stringify({ origin: instanceId, ...envelope })).catch((error) => {
      logRedisError('publish', error);
    });
  }

  function roomFor(matchId) {
    if (!rooms.has(matchId)) rooms.set(matchId, new Set());
    return rooms.get(matchId);
  }

  function send(ws, payload) {
    if (ws.readyState !== WebSocket.OPEN) return false;
    try {
      ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  function onlineFor(matchId) {
    return roomFor(matchId).size;
  }

  function broadcastPresence(matchId) {
    const room = roomFor(matchId);
    const payload = { type: 'presence', matchId, online: room.size };
    for (const client of room) {
      if (client.wantsPresence) send(client.ws, payload);
    }
  }

  wss.on('connection', (ws, request, url) => {
    const matchId = url.searchParams.get('matchId') || 'demo';

    if (!matchExists(matchId)) {
      ws.close(4404, 'Match not found');
      return;
    }

    const sinceRaw = url.searchParams.get('since');
    const sinceNumber = sinceRaw === null || sinceRaw === '' ? NaN : Number(sinceRaw);
    const since = Number.isFinite(sinceNumber) ? Math.max(0, Math.floor(sinceNumber)) : null;
    const snapshot = getSnapshot(matchId);
    const client = {
      ws,
      matchId,
      wantsPresence: url.searchParams.get('presence') === '1',
      lastSentSeq: since === null ? snapshot.lastSeq : since,
      alive: true
    };

    // Replay and room registration happen in the same synchronous turn.
    // No live ball can slip between the DB read and joining the room.
    if (since !== null) {
      const missed = getBallsAfter(matchId, since);
      for (const ball of missed) {
        if (ball.seq <= client.lastSentSeq) continue;
        send(ws, {
          type: 'ball',
          ...ball,
          ball,
          scoreboard: snapshot.scoreboard,
          nextPrediction: snapshot.nextPrediction,
          replay: true
        });
        client.lastSentSeq = ball.seq;
      }
    }
    // Never let a bad `since` value block future live balls.
    if (client.lastSentSeq > snapshot.lastSeq) client.lastSentSeq = snapshot.lastSeq;
    if (since !== null && client.lastSentSeq < snapshot.lastSeq && !getBallsAfter(matchId, client.lastSentSeq).length) {
      client.lastSentSeq = snapshot.lastSeq;
    }

    ws.on('pong', () => {
      client.alive = true;
    });
    ws.on('error', () => {
      // 'close' cleans up the room.
    });
    ws.on('close', () => {
      roomFor(matchId).delete(client);
      broadcastPresence(matchId);
    });

    roomFor(matchId).add(client);
    if (client.wantsPresence) {
      send(ws, { type: 'presence', matchId, online: onlineFor(matchId) });
    }
    if (client.wantsPresence) broadcastPresence(matchId);
  });

  function handleUpgrade(request, socket, head) {
    let url;
    try {
      url = new URL(request.url, 'http://localhost');
    } catch {
      return false;
    }
    if (url.pathname !== '/ws') return false;

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request, url);
    });
    return true;
  }

  function broadcastBallLocal(payload) {
    const matchId = payload.matchId;
    const room = roomFor(matchId);
    const serialized = JSON.stringify(payload);
    for (const client of room) {
      if (client.ws.readyState !== WebSocket.OPEN) continue;
      if (Number(payload.seq) <= client.lastSentSeq) continue;
      try {
        client.ws.send(serialized);
        client.lastSentSeq = Number(payload.seq);
      } catch {
        // The close handler removes broken clients.
      }
    }
  }

  function broadcastLocal(matchId, payload) {
    const room = roomFor(matchId);
    const serialized = JSON.stringify(payload);
    for (const client of room) {
      if (client.ws.readyState !== WebSocket.OPEN) continue;
      try {
        client.ws.send(serialized);
      } catch {
        // Ignore broken clients.
      }
    }
  }

  function broadcastBall(payload) {
    broadcastBallLocal(payload);
    publishRedis({ kind: 'ball', payload });
  }

  function broadcast(matchId, payload) {
    broadcastLocal(matchId, payload);
    publishRedis({ kind: 'event', matchId, payload });
  }

  const heartbeat = setInterval(() => {
    for (const room of rooms.values()) {
      for (const client of room) {
        if (!client.alive) {
          client.ws.terminate();
          continue;
        }
        client.alive = false;
        try {
          client.ws.ping();
        } catch {
          // close handler cleans up
        }
      }
    }
  }, 30000);
  heartbeat.unref?.();

  function close() {
    clearInterval(heartbeat);
    for (const room of rooms.values()) {
      for (const client of room) {
        try {
          client.ws.terminate();
        } catch {
          // ignore
        }
      }
    }
    wss.close();
    const clients = [subscriber, publisher].filter(Boolean);
    subscriber = null;
    publisher = null;
    for (const client of clients) {
      client.quit().catch(() => {
        try {
          client.destroy?.();
        } catch {
          // ignore
        }
      });
    }
  }

  return {
    wss,
    instanceId,
    handleUpgrade,
    broadcastBall,
    broadcast,
    connectRedis,
    redisEnabled: () => Boolean(publisher?.isReady && subscriber?.isReady),
    onlineFor,
    close
  };
}
