// Twitch EventSub over WebSocket. Twitch pushes stream.online and stream.offline events
// as soon as they happen, so the app does not wait for its next poll.

export const EVENTSUB_WS_URL = 'wss://eventsub.wss.twitch.tv/ws';
const WATCHDOG_MS = 30_000;

/**
 * Keep one EventSub WebSocket session alive.
 * - getBroadcasterIds(): broadcaster ids to watch. Read again on refresh()/reconnect to add new ones.
 * - subscribe(sessionId, broadcasterId): create the stream.online and stream.offline subscriptions.
 * - onLiveChange(): called when Twitch reports a stream starting or ending.
 */
export function createEventSubClient({
  getBroadcasterIds,
  subscribe,
  onLiveChange,
  url = EVENTSUB_WS_URL,
  WebSocketImpl = globalThis.WebSocket,
  reconnectDelayMs = 5_000,
  watchdogMs = WATCHDOG_MS,
  log = console,
}) {
  let socket = null;
  let replacement = null;
  let stopped = true;
  let sessionId = null;
  let reconnectTimer = null;
  let watchdogTimer = null;
  const subscribed = new Set();
  const pending = new Set();

  function clearWatchdog() {
    if (watchdogTimer) clearTimeout(watchdogTimer);
    watchdogTimer = null;
  }

  function armWatchdog() {
    clearWatchdog();
    watchdogTimer = setTimeout(() => {
      // Twitch sends a keepalive every few seconds. No message means the link is stale.
      try {
        socket?.close();
      } catch {
        // The close handler reconnects.
      }
    }, watchdogMs);
    watchdogTimer.unref?.();
  }

  async function syncSubscriptions() {
    if (stopped || !sessionId) return;
    let ids = [];
    try {
      ids = await getBroadcasterIds();
    } catch (error) {
      log.warn?.('Could not read channels for live updates:', error?.message || error);
      return;
    }
    for (const id of ids || []) {
      if (!id || subscribed.has(id) || pending.has(id)) continue;
      pending.add(id);
      try {
        await subscribe(sessionId, id);
        subscribed.add(id);
      } catch (error) {
        log.warn?.(`Could not subscribe to live updates for ${id}:`, error?.message || error);
      } finally {
        pending.delete(id);
      }
    }
  }

  function scheduleReconnect() {
    if (stopped || reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, reconnectDelayMs);
    reconnectTimer.unref?.();
  }

  function handleMessage(raw, ws) {
    armWatchdog();
    let message;
    try {
      message = JSON.parse(typeof raw === 'string' ? raw : String(raw));
    } catch {
      return;
    }
    const type = message?.metadata?.message_type;
    const payload = message?.payload;
    if (type === 'session_welcome') {
      if (ws && ws !== socket) {
        // A reconnect replacement took over. Retire the old socket only now, as Twitch asks.
        const previous = socket;
        socket = ws;
        replacement = null;
        try {
          previous?.close();
        } catch {
          // Already closed.
        }
      }
      sessionId = payload?.session?.id || null;
      subscribed.clear();
      pending.clear();
      void syncSubscriptions();
    } else if (type === 'session_reconnect') {
      // Twitch keeps the old socket open until the new one is welcomed. Open the
      // replacement right away so no notifications are missed during the handover.
      const target = payload?.session?.reconnect_url || url;
      if (!replacement) replacement = openSocket(target);
    } else if (type === 'notification') {
      const subscriptionType = payload?.subscription?.type;
      if (typeof subscriptionType === 'string' && subscriptionType.startsWith('stream.')) {
        try {
          onLiveChange?.(payload?.event || null);
        } catch (error) {
          log.warn?.('Live update handler failed:', error?.message || error);
        }
      }
    } else if (type === 'revocation') {
      const id = payload?.subscription?.condition?.broadcaster_user_id;
      if (id) subscribed.delete(id);
    }
  }

  function openSocket(target) {
    if (stopped || typeof WebSocketImpl !== 'function') return null;
    let ws;
    try {
      ws = new WebSocketImpl(target);
    } catch (error) {
      log.warn?.('Live update connection failed:', error?.message || error);
      scheduleReconnect();
      return null;
    }
    ws.onopen = () => armWatchdog();
    ws.onmessage = (event) => handleMessage(event?.data ?? event, ws);
    ws.onerror = () => {
      try {
        ws.close();
      } catch {
        // The close handler reconnects.
      }
    };
    ws.onclose = () => {
      if (ws === socket) {
        socket = null;
        sessionId = null;
        clearWatchdog();
        // During a Twitch-requested reconnect, wait for the replacement socket instead.
        if (!stopped && !replacement) scheduleReconnect();
      } else if (ws === replacement) {
        replacement = null;
        if (!stopped && !socket) scheduleReconnect();
      }
    };
    return ws;
  }

  function connect() {
    if (stopped) return;
    if (!socket && !replacement) socket = openSocket(url);
  }

  return {
    start() {
      if (!stopped) return;
      stopped = false;
      connect();
    },
    refresh() {
      void syncSubscriptions();
    },
    stop() {
      stopped = true;
      clearWatchdog();
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectTimer = null;
      const current = socket;
      const spare = replacement;
      socket = null;
      replacement = null;
      sessionId = null;
      for (const ws of [current, spare]) {
        try {
          ws?.close();
        } catch {
          // Already closed.
        }
      }
    },
    get connected() {
      return Boolean(sessionId) && Boolean(socket);
    },
  };
}

/** Create the stream.online and stream.offline subscriptions for one channel on a WebSocket session. */
export async function subscribeToStreamEvents({ token, sessionId, broadcasterId, fetchImpl = fetch, baseUrl = 'https://api.twitch.tv/helix' }) {
  for (const type of ['stream.online', 'stream.offline']) {
    const response = await fetchImpl(`${baseUrl}/eventsub/subscriptions`, {
      method: 'POST',
      headers: {
        'Client-Id': process.env.TWITCH_CLIENT_ID,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        type,
        version: '1',
        condition: { broadcaster_user_id: broadcasterId },
        transport: { method: 'websocket', session_id: sessionId },
      }),
      signal: AbortSignal.timeout(12_000),
    });
    // 409 means the same subscription already exists on this session.
    if (response.ok || response.status === 409) continue;
    const body = await response.text();
    throw new Error(`Twitch live updates (${type}) failed with ${response.status}: ${body.slice(0, 160)}`);
  }
}
