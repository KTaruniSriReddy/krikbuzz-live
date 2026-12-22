import { MATCH_ID, SIM_INTERVAL_MS } from './config.js';

/**
 * Always-live demo driver: starts with a delivery, then bowls one every
 * SIM_INTERVAL_MS (2.6s by default, never more than 3s) and loops forever as
 * matches finish and new cycles begin.
 * Admin calls to /simulate deliver a ball immediately and reset the timer.
 */
export function createSimulator({ deliver }) {
  let stopped = true;
  let timer = null;
  let delivered = 0;
  let failures = 0;
  let lastBallAt = null;

  function schedule(delay) {
    if (stopped) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      if (stopped) return;
      try {
        const result = deliver(MATCH_ID);
        if (result) {
          delivered += 1;
          lastBallAt = Date.now();
        }
      } catch (error) {
        failures += 1;
        console.error('[simulator] delivery failed:', error.message);
      }
      schedule(SIM_INTERVAL_MS);
    }, delay);
  }

  function start() {
    if (!stopped) return;
    stopped = false;
    // A match is never "almost live": open with a delivery straight away.
    try {
      const result = deliver(MATCH_ID);
      if (result) {
        delivered += 1;
        lastBallAt = Date.now();
      }
    } catch (error) {
      failures += 1;
      console.error('[simulator] opening delivery failed:', error.message);
    }
    schedule(SIM_INTERVAL_MS);
  }

  function stop() {
    stopped = true;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function triggerNow(matchId) {
    const result = deliver(matchId);
    if (!result) return null;
    if (matchId === MATCH_ID) {
      delivered += 1;
      lastBallAt = Date.now();
      if (!stopped) schedule(SIM_INTERVAL_MS);
    }
    return result;
  }

  function stats() {
    return { running: !stopped, delivered, failures, lastBallAt, intervalMs: SIM_INTERVAL_MS };
  }

  return { start, stop, triggerNow, stats };
}
