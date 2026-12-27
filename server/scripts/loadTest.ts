/**
 * Standalone WebSocket Load & Reconnect Test for Krikbuzz Live (Production)
 *
 * WARNING: This script opens 50 concurrent WebSocket connections against the
 * REAL DEPLOYED production backend over the public internet.
 * Do NOT run this in automated CI or as part of `npm test`.
 * Do NOT point this at localhost.
 *
 * Usage:
 *   npx tsx scripts/loadTest.ts https://<your-render-host>.onrender.com
 *   (or set PROD_URL=https://<your-render-host>.onrender.com)
 */

import WebSocket from "ws";

const CLIENT_COUNT = 50;
const STAGGER_MS = 35;
const REPLAY_BUFFER = 5;
const TARGET_LIVE_BALLS = 6;
const RECONNECT_COUNT = 10;
const RECONNECT_WAIT_MS = 5000;
const POST_RECONNECT_WAIT_MS = 5000;
const CONNECT_TIMEOUT_MS = 20000;
const LIVE_OBSERVE_TIMEOUT_MS = 45000;

interface BallMessage {
  type: "ball";
  seq: number;
  innings?: number;
  overNumber?: number;
  ballInOver?: number;
  [key: string]: unknown;
}

interface ClientState {
  id: number;
  ws: WebSocket | null;
  connected: boolean;
  receivedSeqs: number[];
  lastSeq: number;
  errors: string[];
  closedUnexpectedly: boolean;
  reconnectedSeqs: number[];
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseBaseUrl(): { httpBase: string; wsBase: string } {
  const raw = process.argv[2] || process.env.PROD_URL;
  if (!raw) {
    console.error(
      "Error: Production URL is required.\nUsage: npx tsx scripts/loadTest.ts https://<render-host>"
    );
    process.exit(1);
  }

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    console.error(`Error: Invalid URL "${raw}"`);
    process.exit(1);
  }

  if (
    parsed.hostname === "localhost" ||
    parsed.hostname === "127.0.0.1" ||
    parsed.hostname === "::1"
  ) {
    console.error("Error: This load test must target production, not localhost.");
    process.exit(1);
  }

  const httpBase = parsed.origin;
  const wsProtocol = parsed.protocol === "https:" ? "wss:" : "ws:";
  const wsBase = `${wsProtocol}//${parsed.host}`;
  return { httpBase, wsBase };
}

async function fetchCurrentMaxSeq(httpBase: string): Promise<number> {
  const url = `${httpBase}/api/matches/demo/balls`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`GET ${url} failed with HTTP ${res.status} ${res.statusText}`);
  }
  const data = (await res.json()) as { balls?: Array<{ seq: number }> };
  const balls = data.balls ?? [];
  if (balls.length === 0) return 0;
  return balls[balls.length - 1].seq;
}

function connectClient(
  client: ClientState,
  wsUrl: string,
  onBall: (client: ClientState, seq: number, ts: number) => void,
  isReconnect = false
): Promise<void> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    client.ws = ws;
    client.closedUnexpectedly = false;

    const timeout = setTimeout(() => {
      reject(new Error(`Client ${client.id} timed out connecting to ${wsUrl}`));
    }, CONNECT_TIMEOUT_MS);

    ws.on("open", () => {
      clearTimeout(timeout);
      client.connected = true;
      resolve();
    });

    ws.on("message", (raw) => {
      const ts = performance.now();
      let msg: unknown;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        client.errors.push(`Invalid JSON: ${raw.toString().slice(0, 120)}`);
        return;
      }

      if (
        typeof msg === "object" &&
        msg !== null &&
        (msg as { type?: string }).type === "ball" &&
        typeof (msg as BallMessage).seq === "number"
      ) {
        const seq = (msg as BallMessage).seq;
        if (isReconnect) {
          client.reconnectedSeqs.push(seq);
        } else {
          client.receivedSeqs.push(seq);
        }
        if (seq > client.lastSeq) {
          client.lastSeq = seq;
        }
        onBall(client, seq, ts);
      }
    });

    ws.on("error", (err) => {
      clearTimeout(timeout);
      client.errors.push(err.message);
      if (!client.connected) {
        reject(err);
      }
    });

    ws.on("close", (code, reason) => {
      if (client.connected && code !== 1000) {
        client.closedUnexpectedly = true;
        client.errors.push(
          `Closed unexpectedly: code=${code} reason=${reason.toString()}`
        );
      }
      client.connected = false;
    });
  });
}

async function main() {
  const { httpBase, wsBase } = parseBaseUrl();
  console.log(`Target HTTP: ${httpBase}`);
  console.log(`Target WS:   ${wsBase}`);

  console.log("Fetching current max seq from /api/matches/demo/balls...");
  const initialMaxSeq = await fetchCurrentMaxSeq(httpBase);
  const initialSince = Math.max(0, initialMaxSeq - REPLAY_BUFFER);
  console.log(
    `Current max seq = ${initialMaxSeq}; connecting ${CLIENT_COUNT} clients with since=${initialSince}`
  );

  // Track receipt timestamps per seq for live balls (seq > liveThresholdSeq)
  let liveThresholdSeq = initialMaxSeq;
  const liveReceipts = new Map<number, Map<number, number>>();
  const clients: ClientState[] = Array.from({ length: CLIENT_COUNT }, (_, i) => ({
    id: i + 1,
    ws: null,
    connected: false,
    receivedSeqs: [],
    lastSeq: initialSince,
    errors: [],
    closedUnexpectedly: false,
    reconnectedSeqs: [],
  }));

  const handleBall = (client: ClientState, seq: number, ts: number) => {
    if (seq <= liveThresholdSeq) return;
    let map = liveReceipts.get(seq);
    if (!map) {
      map = new Map<number, number>();
      liveReceipts.set(seq, map);
    }
    if (!map.has(client.id)) {
      map.set(client.id, ts);
    }
  };

  // 1. Open 50 connections with stagger
  const wsUrl = `${wsBase}/ws?matchId=demo&since=${initialSince}`;
  const connectPromises: Promise<void>[] = [];
  for (const client of clients) {
    connectPromises.push(connectClient(client, wsUrl, handleBall, false));
    await sleep(STAGGER_MS);
  }
  await Promise.all(connectPromises);

  const connectedCount = clients.filter((c) => c.connected).length;
  console.log(`Connected ${connectedCount}/${CLIENT_COUNT} WebSocket clients.`);

  // Allow initial replay to settle and advance liveThresholdSeq past any balls
  // that arrived during the ~1.8s staggered connection window.
  await sleep(1500);
  const settledMaxSeq = Math.max(
    initialMaxSeq,
    ...clients.map((c) => c.lastSeq)
  );
  liveThresholdSeq = settledMaxSeq;
  liveReceipts.clear();
  console.log(
    `Initial replay settled (max seq=${settledMaxSeq}). Waiting for ${TARGET_LIVE_BALLS} live balls...`
  );

  // 2. Observe TARGET_LIVE_BALLS naturally-occurring live balls
  const observeStart = Date.now();
  while (Date.now() - observeStart < LIVE_OBSERVE_TIMEOUT_MS) {
    const completedSeqs = Array.from(liveReceipts.entries())
      .filter(([, map]) => map.size === CLIENT_COUNT)
      .map(([seq]) => seq);
    if (completedSeqs.length >= TARGET_LIVE_BALLS) {
      break;
    }
    await sleep(250);
  }

  // Give any trailing deliveries 1s to finish arriving
  await sleep(1000);

  const observedSeqs = Array.from(liveReceipts.keys()).sort((a, b) => a - b);
  console.log(`\nObserved ${observedSeqs.length} live ball(s): [${observedSeqs.join(", ")}]`);

  let maxSpreadMs = 0;
  let incompleteBalls = 0;
  for (const seq of observedSeqs) {
    const map = liveReceipts.get(seq)!;
    const times = Array.from(map.values());
    const minTs = Math.min(...times);
    const maxTs = Math.max(...times);
    const spread = maxTs - minTs;
    if (map.size === CLIENT_COUNT && spread > maxSpreadMs) {
      maxSpreadMs = spread;
    }
    if (map.size < CLIENT_COUNT) {
      incompleteBalls++;
    }
    console.log(
      `  seq=${seq}: received by ${map.size}/${CLIENT_COUNT} clients, spread=${spread.toFixed(1)} ms`
    );
  }

  // 3. Reconnect-replay test under concurrent load (40 stay connected, 10 disconnect/reconnect)
  const reconnectClients = clients.slice(0, RECONNECT_COUNT);
  const reconnectSnapshots = reconnectClients.map((c) => ({
    client: c,
    lastSeqBeforeDisconnect: c.lastSeq,
  }));

  console.log(
    `\nDisconnecting ${RECONNECT_COUNT} clients for ${RECONNECT_WAIT_MS}ms (40 clients remain connected)...`
  );
  for (const { client } of reconnectSnapshots) {
    client.ws?.close(1000, "load test reconnect");
    client.connected = false;
  }

  await sleep(RECONNECT_WAIT_MS);

  console.log("Reconnecting the 10 clients with since=<their last received seq>...");
  const reconnectPromises: Promise<void>[] = [];
  for (const { client, lastSeqBeforeDisconnect } of reconnectSnapshots) {
    client.reconnectedSeqs = [];
    const reconnectUrl = `${wsBase}/ws?matchId=demo&since=${lastSeqBeforeDisconnect}`;
    reconnectPromises.push(connectClient(client, reconnectUrl, () => {}, true));
    await sleep(STAGGER_MS);
  }
  await Promise.all(reconnectPromises);

  await sleep(POST_RECONNECT_WAIT_MS);

  const globalMaxSeqAfterReconnect = Math.max(...clients.map((c) => c.lastSeq));
  let reconnectPass = true;
  const reconnectDetails: string[] = [];

  for (const { client, lastSeqBeforeDisconnect } of reconnectSnapshots) {
    const seqs = client.reconnectedSeqs;
    const expectedStart = lastSeqBeforeDisconnect + 1;
    let hasGapOrDup = false;

    for (let i = 0; i < seqs.length; i++) {
      if (seqs[i] !== expectedStart + i) {
        hasGapOrDup = true;
        break;
      }
    }

    const missedCount = globalMaxSeqAfterReconnect - lastSeqBeforeDisconnect;
    if (missedCount <= 0 || seqs.length === 0 || hasGapOrDup) {
      reconnectPass = false;
    }

    reconnectDetails.push(
      `  client#${client.id}: since=${lastSeqBeforeDisconnect}, replayed/received=[${seqs.join(", ")}]${
        hasGapOrDup ? " (GAP/DUP!)" : ""
      }`
    );
  }

  console.log("\nReconnect-replay verification:");
  for (const line of reconnectDetails) {
    console.log(line);
  }

  // 4. Cleanly close all 50 connections
  for (const client of clients) {
    if (client.ws && client.ws.readyState === WebSocket.OPEN) {
      client.ws.close(1000, "load test complete");
    }
  }
  await sleep(300);

  const allErrors = clients.flatMap((c) =>
    c.errors.map((e) => `client#${c.id}: ${e}`)
  );

  console.log("\n================ LOAD TEST SUMMARY ================");
  console.log(`Clients connected:        ${connectedCount}/${CLIENT_COUNT}`);
  console.log(`Live balls observed:      ${observedSeqs.length}`);
  console.log(`Incomplete live balls:    ${incompleteBalls}`);
  console.log(`Max broadcast spread:     ${maxSpreadMs.toFixed(1)} ms (target < 1000 ms)`);
  console.log(
    `Broadcast latency SLA:    ${
      observedSeqs.length > 0 && incompleteBalls === 0 && maxSpreadMs < 1000
        ? "PASS"
        : "FAIL"
    }`
  );
  console.log(`Reconnect under load:     ${reconnectPass ? "PASS" : "FAIL"}`);
  console.log(`Client errors/anomalies:  ${allErrors.length}`);
  if (allErrors.length > 0) {
    for (const err of allErrors.slice(0, 10)) {
      console.log(`  - ${err}`);
    }
  }
  console.log("===================================================");
}

main().catch((err) => {
  console.error("Load test failed:", err);
  process.exit(1);
});
