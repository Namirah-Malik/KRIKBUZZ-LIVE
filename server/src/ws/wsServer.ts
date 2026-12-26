import type http from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import { getBallsSince, type BallRecord } from "../services/ballService";

export interface ChatBroadcastPayload {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  text: string;
  createdAt: string;
}

interface ClientState {
  ws: WebSocket;
  isLive: boolean;
  buffer: BallRecord[];
  lastSentSeq: number;
}

export interface WsServerOptions {
  /**
   * Optional test-only hook invoked after subscribing the client and before
   * sending the backfill replay, allowing deterministic race-condition tests.
   */
  onBeforeReplay?: (matchId: string) => Promise<void>;
}

const subscribers = new Map<string, Set<ClientState>>();

function sendJson(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function addSubscriber(matchId: string, client: ClientState): void {
  let set = subscribers.get(matchId);
  if (!set) {
    set = new Set();
    subscribers.set(matchId, set);
  }
  set.add(client);
}

function removeSubscriber(matchId: string, client: ClientState): void {
  client.buffer.length = 0;
  client.isLive = false;
  const set = subscribers.get(matchId);
  if (!set) return;
  set.delete(client);
  if (set.size === 0) {
    subscribers.delete(matchId);
  }
}

/**
 * Broadcasts a live ball to all subscribers of `matchId`.
 *
 * Known limitation: `ws.send()` writes asynchronously to each socket's buffer
 * so one slow client does not block others, but there is no hard `bufferedAmount`
 * eviction cap yet for a client that stops reading indefinitely.
 */
export function broadcastBall(matchId: string, ball: BallRecord): void {
  const set = subscribers.get(matchId);
  if (!set) return;

  for (const client of set) {
    if (client.ws.readyState !== WebSocket.OPEN) {
      continue;
    }
    if (client.isLive) {
      sendJson(client.ws, { type: "ball", ...ball });
      if (ball.seq > client.lastSentSeq) {
        client.lastSentSeq = ball.seq;
      }
    } else {
      client.buffer.push(ball);
    }
  }
}

/**
 * Broadcasts a non-blocked chat message to all live subscribers of `matchId`.
 *
 * Deliberate scope limit: unlike balls, chat messages have no `seq` number and
 * no reconnect history replay — clients receive live chat messages from the
 * moment they become live on the connection.
 */
export function broadcastChat(
  matchId: string,
  chat: ChatBroadcastPayload
): void {
  const set = subscribers.get(matchId);
  if (!set) return;

  for (const client of set) {
    if (client.isLive && client.ws.readyState === WebSocket.OPEN) {
      sendJson(client.ws, { type: "chat", ...chat });
    }
  }
}

export function broadcastCommentary(
  matchId: string,
  seq: number,
  commentary: string
): void {
  const set = subscribers.get(matchId);
  if (!set) return;

  for (const client of set) {
    if (client.isLive && client.ws.readyState === WebSocket.OPEN) {
      sendJson(client.ws, { type: "commentary", seq, commentary });
    }
  }
}

/**
 * Test-only accessor for verifying subscriber cleanup on disconnect.
 */
export function getSubscriberCount(matchId: string): number {
  return subscribers.get(matchId)?.size ?? 0;
}

export function attachWebSocketServer(
  httpServer: http.Server,
  options: WsServerOptions = {}
): WebSocketServer {
  const wss = new WebSocketServer({ server: httpServer, path: "/ws" });

  wss.on("connection", (ws, req) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const matchId = url.searchParams.get("matchId");
    const rawSince = url.searchParams.get("since");

    if (!matchId) {
      ws.close(4000, "Missing matchId query parameter");
      return;
    }

    let since = 0;
    if (rawSince !== null) {
      if (!/^\d+$/.test(rawSince)) {
        ws.close(4001, "Invalid since query parameter");
        return;
      }
      since = Number(rawSince);
    }

    // SUBSCRIBE-THEN-BACKFILL:
    // Register in the subscriber map BEFORE querying the DB so any live ball
    // broadcast during the replay window is captured in client.buffer.
    const client: ClientState = {
      ws,
      isLive: false,
      buffer: [],
      lastSentSeq: since,
    };
    addSubscriber(matchId, client);

    const cleanup = () => removeSubscriber(matchId, client);
    ws.on("close", cleanup);
    ws.on("error", cleanup);

    void (async () => {
      try {
        if (options.onBeforeReplay) {
          await options.onBeforeReplay(matchId);
        }

        const replayedBalls = await getBallsSince(matchId, since);
        if (ws.readyState !== WebSocket.OPEN) {
          return;
        }

        for (const ball of replayedBalls) {
          sendJson(ws, { type: "ball", ...ball });
          if (ball.seq > client.lastSentSeq) {
            client.lastSentSeq = ball.seq;
          }
        }

        // Drain buffered live events, discarding any already covered by DB replay.
        for (const bufferedBall of client.buffer) {
          if (bufferedBall.seq > client.lastSentSeq) {
            sendJson(ws, { type: "ball", ...bufferedBall });
            client.lastSentSeq = bufferedBall.seq;
          }
        }
        client.buffer.length = 0;
        client.isLive = true;
      } catch (err) {
        console.error("WebSocket replay failed:", err);
        cleanup();
        if (ws.readyState === WebSocket.OPEN) {
          ws.close(1011, "Internal replay error");
        }
      }
    })();
  });

  return wss;
}
