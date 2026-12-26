import http from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocket, type WebSocketServer } from "ws";
import * as aiProvider from "../lib/aiProvider";
import { prisma } from "../lib/prisma";
import {
  recordAndBroadcastBall,
  recordBall,
  type BallRecord,
} from "../services/ballService";
import { chatRateLimiter, postChatMessage } from "../services/chatService";
import * as commentaryService from "../services/commentaryService";
import {
  isDemoSimulatorRunning,
  startDemoSimulator,
} from "../services/simulatorLoop";
import {
  attachWebSocketServer,
  broadcastBall,
  getSubscriberCount,
} from "./wsServer";

type WsBallMessage = BallRecord & { type: string };

function collectMessages(ws: WebSocket, expectedCount: number, timeoutMs = 2000): Promise<WsBallMessage[]> {
  return new Promise((resolve, reject) => {
    const messages: WsBallMessage[] = [];
    const timer = setTimeout(() => {
      resolve(messages);
    }, timeoutMs);

    ws.on("message", (raw) => {
      messages.push(JSON.parse(raw.toString()) as WsBallMessage);
      if (messages.length >= expectedCount) {
        clearTimeout(timer);
        resolve(messages);
      }
    });

    ws.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function waitForClose(ws: WebSocket): Promise<{ code: number; reason: string }> {
  return new Promise((resolve) => {
    ws.on("close", (code, reason) => {
      resolve({ code, reason: reason.toString() });
    });
  });
}

function waitForOpen(ws: WebSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    ws.on("open", () => resolve());
    ws.on("error", reject);
  });
}

describe("WebSocket server (/ws) subscribe-then-backfill", () => {
  const fiveBallMatchId = `test-ws-5-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const emptyMatchId = `test-ws-empty-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const raceMatchId = `test-ws-race-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  let chatUserId: string;

  let server: http.Server;
  let wss: WebSocketServer;
  let port: number;
  let beforeReplayHook: ((matchId: string) => Promise<void>) | null = null;

  beforeAll(async () => {
    await prisma.match.createMany({
      data: [
        { id: fiveBallMatchId, status: "LIVE", teamA: "India", teamB: "Australia", oversLimit: 20, currentInnings: 1, currentSeq: 0 },
        { id: emptyMatchId, status: "SCHEDULED", teamA: "India", teamB: "England", oversLimit: 20, currentInnings: 1, currentSeq: 0 },
        { id: raceMatchId, status: "LIVE", teamA: "India", teamB: "Australia", oversLimit: 20, currentInnings: 1, currentSeq: 0 },
      ],
    });

    for (let i = 0; i < 5; i++) {
      await recordBall(fiveBallMatchId, {
        batsman: "Aarav Kulkarni",
        bowler: "Liam Mercer",
        runsBatter: i % 4,
        extrasType: "NONE",
        extrasRuns: 0,
        isWicket: false,
      });
    }

    // Seed 2 initial balls for the race test
    for (let i = 0; i < 2; i++) {
      await recordBall(raceMatchId, {
        batsman: "Aarav Kulkarni",
        bowler: "Liam Mercer",
        runsBatter: 1,
        extrasType: "NONE",
        extrasRuns: 0,
        isWicket: false,
      });
    }

    const chatUser = await prisma.user.create({
      data: {
        email: `ws-chat-${Date.now()}@example.com`,
        passwordHash: "unused",
        name: "WS Chat Fan",
        role: "FAN",
      },
    });
    chatUserId = chatUser.id;

    server = http.createServer();
    wss = attachWebSocketServer(server, {
      onBeforeReplay: async (matchId) => {
        if (beforeReplayHook) {
          await beforeReplayHook(matchId);
        }
      },
    });

    await new Promise<void>((resolve) => {
      server.listen(0, () => {
        port = (server.address() as AddressInfo).port;
        resolve();
      });
    });
  });

  beforeEach(() => {
    jest
      .spyOn(commentaryService, "generateAndBroadcastCommentary")
      .mockResolvedValue();
  });

  afterEach(() => {
    beforeReplayHook = null;
    chatRateLimiter.reset();
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    wss.clients.forEach((client) => client.terminate());
    wss.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.chatMessage.deleteMany({
      where: { matchId: { in: [fiveBallMatchId, emptyMatchId, raceMatchId] } },
    });
    await prisma.ball.deleteMany({
      where: { matchId: { in: [fiveBallMatchId, emptyMatchId, raceMatchId] } },
    });
    await prisma.match.deleteMany({
      where: { id: { in: [fiveBallMatchId, emptyMatchId, raceMatchId] } },
    });
    if (chatUserId) {
      await prisma.user.deleteMany({ where: { id: chatUserId } });
    }
    await prisma.$disconnect();
  });

  it("1. since=0 on a 5-ball match replays exactly 5 ball messages in ascending seq order", async () => {
    const ws = new WebSocket(`ws://localhost:${port}/ws?matchId=${fiveBallMatchId}&since=0`);
    const messages = await collectMessages(ws, 5);
    expect(messages.map((m) => m.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(messages.every((m) => m.type === "ball")).toBe(true);
    ws.close();
  });

  it("2. since=3 on the 5-ball match replays only seq 4 and 5", async () => {
    const ws = new WebSocket(`ws://localhost:${port}/ws?matchId=${fiveBallMatchId}&since=3`);
    const messages = await collectMessages(ws, 2);
    expect(messages.map((m) => m.seq)).toEqual([4, 5]);
    ws.close();
  });

  it("3. since=0 on an empty match sends 0 messages and stays open", async () => {
    const ws = new WebSocket(`ws://localhost:${port}/ws?matchId=${emptyMatchId}&since=0`);
    await waitForOpen(ws);
    const messages = await collectMessages(ws, 1, 300);
    expect(messages).toEqual([]);
    expect(ws.readyState).toBe(WebSocket.OPEN);
    ws.close();
  });

  it("4. RACE TEST: ball broadcast during replay window is delivered exactly once (no gap, no duplicate)", async () => {
    /**
     * How this race is deterministically constructed:
     * `attachWebSocketServer` accepts an optional `onBeforeReplay` hook that runs
     * AFTER the client is registered in `subscribers` (with isLive = false) and
     * BEFORE `getBallsSince()` queries the database.
     *
     * Inside that hook we:
     *   1. Broadcast a duplicate of seq 2 (already in DB) via `broadcastBall()`.
     *      It enters `client.buffer`, and must be discarded during drain because
     *      the DB replay already sent seq 2.
     *   2. Insert & broadcast a brand-new seq 3 via `recordBall()` + `broadcastBall()`.
     *      It enters `client.buffer` AND is returned by the DB replay; drain must
     *      deduplicate it so the client receives seq 3 exactly once.
     *   3. Broadcast a synthetic seq 4 ONLY via `broadcastBall()` (simulating a
     *      concurrent write that committed after the DB snapshot). Drain must flush
     *      it to the socket right after seq 3 with no gap.
     */
    beforeReplayHook = async (matchId) => {
      if (matchId !== raceMatchId) return;

      // 1. Duplicate of existing seq 2
      broadcastBall(matchId, {
        seq: 2,
        innings: 1,
        overNumber: 0,
        ballInOver: 2,
        batsman: "Aarav Kulkarni",
        bowler: "Liam Mercer",
        runsBatter: 1,
        extrasType: "NONE",
        extrasRuns: 0,
        isLegal: true,
        isWicket: false,
        wicketType: null,
        commentary: null,
      });

      // 2. Real seq 3 inserted AND broadcast during the replay window
      const ball3 = await recordBall(matchId, {
        batsman: "Aarav Kulkarni",
        bowler: "Liam Mercer",
        runsBatter: 4,
        extrasType: "NONE",
        extrasRuns: 0,
        isWicket: false,
      });
      broadcastBall(matchId, {
        seq: ball3.seq,
        innings: ball3.innings,
        overNumber: ball3.overNumber,
        ballInOver: ball3.ballInOver,
        batsman: ball3.batsman,
        bowler: ball3.bowler,
        runsBatter: ball3.runsBatter,
        extrasType: ball3.extrasType,
        extrasRuns: ball3.extrasRuns,
        isLegal: ball3.isLegal,
        isWicket: ball3.isWicket,
        wicketType: ball3.wicketType,
        commentary: ball3.commentary,
      });

      // 3. Seq 4 broadcast only (not in DB query snapshot)
      broadcastBall(matchId, {
        seq: 4,
        innings: 1,
        overNumber: 0,
        ballInOver: 4,
        batsman: "Aarav Kulkarni",
        bowler: "Liam Mercer",
        runsBatter: 6,
        extrasType: "NONE",
        extrasRuns: 0,
        isLegal: true,
        isWicket: false,
        wicketType: null,
        commentary: null,
      });
    };

    const ws = new WebSocket(`ws://localhost:${port}/ws?matchId=${raceMatchId}&since=0`);
    const messages = await collectMessages(ws, 4, 800);
    // Exact sequence 1, 2, 3, 4 — no duplicates and no gaps!
    expect(messages.map((m) => m.seq)).toEqual([1, 2, 3, 4]);
    ws.close();
  });

  it("5. invalid since (e.g. since=abc) closes with non-1000 code and readable reason", async () => {
    const ws = new WebSocket(`ws://localhost:${port}/ws?matchId=${fiveBallMatchId}&since=abc`);
    const closeInfo = await waitForClose(ws);
    expect(closeInfo.code).not.toBe(1000);
    expect(closeInfo.reason.length).toBeGreaterThan(0);
  });

  it("6. missing matchId closes with non-1000 code and readable reason", async () => {
    const ws = new WebSocket(`ws://localhost:${port}/ws?since=0`);
    const closeInfo = await waitForClose(ws);
    expect(closeInfo.code).not.toBe(1000);
    expect(closeInfo.reason.length).toBeGreaterThan(0);
  });

  it("7. two simultaneous connections with different since values get independent replays", async () => {
    const wsA = new WebSocket(`ws://localhost:${port}/ws?matchId=${fiveBallMatchId}&since=0`);
    const wsB = new WebSocket(`ws://localhost:${port}/ws?matchId=${fiveBallMatchId}&since=2`);

    const [msgsA, msgsB] = await Promise.all([
      collectMessages(wsA, 5),
      collectMessages(wsB, 3),
    ]);

    expect(msgsA.map((m) => m.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(msgsB.map((m) => m.seq)).toEqual([3, 4, 5]);

    wsA.close();
    wsB.close();
  });

  it("8. disconnecting a client cleans up the subscriber Set and broadcastBall does not throw", async () => {
    const ws = new WebSocket(`ws://localhost:${port}/ws?matchId=${emptyMatchId}&since=0`);
    await waitForOpen(ws);
    expect(getSubscriberCount(emptyMatchId)).toBe(1);

    const closed = waitForClose(ws);
    ws.close();
    await closed;
    // Allow the server-side 'close' event a tick to run after client close completes
    await new Promise((r) => setTimeout(r, 50));
    expect(getSubscriberCount(emptyMatchId)).toBe(0);

    expect(() =>
      broadcastBall(emptyMatchId, {
        seq: 1,
        innings: 1,
        overNumber: 0,
        ballInOver: 1,
        batsman: "Aarav Kulkarni",
        bowler: "Liam Mercer",
        runsBatter: 1,
        extrasType: "NONE",
        extrasRuns: 0,
        isLegal: true,
        isWicket: false,
        wicketType: null,
        commentary: null,
      })
    ).not.toThrow();
  });

  it("9. live broadcast: connected client receives recordAndBroadcastBall() without reconnecting", async () => {
    const matchInfo = await prisma.match.findUniqueOrThrow({
      where: { id: fiveBallMatchId },
      select: { currentSeq: true },
    });
    const ws = new WebSocket(
      `ws://localhost:${port}/ws?matchId=${fiveBallMatchId}&since=${matchInfo.currentSeq}`
    );
    await waitForOpen(ws);
    // Give subscribe-then-backfill a moment to complete replay and enter live mode
    await new Promise((r) => setTimeout(r, 80));

    const msgPromise = collectMessages(ws, 1, 1500);
    const created = await recordAndBroadcastBall(fiveBallMatchId, {
      batsman: "Rohan Deshmukh",
      bowler: "Ethan Brooks",
      runsBatter: 6,
      extrasType: "NONE",
      extrasRuns: 0,
      isWicket: false,
    });

    const received = await msgPromise;
    expect(received).toHaveLength(1);
    expect(received[0]).toEqual({
      type: "ball",
      seq: created.seq,
      innings: created.innings,
      overNumber: created.overNumber,
      ballInOver: created.ballInOver,
      batsman: created.batsman,
      bowler: created.bowler,
      runsBatter: created.runsBatter,
      extrasType: created.extrasType,
      extrasRuns: created.extrasRuns,
      isLegal: created.isLegal,
      isWicket: created.isWicket,
      wicketType: created.wicketType,
      commentary: created.commentary,
    });

    ws.close();
  });

  it("10. live fan-out: two clients on the same match both receive recordAndBroadcastBall()", async () => {
    const matchInfo = await prisma.match.findUniqueOrThrow({
      where: { id: fiveBallMatchId },
      select: { currentSeq: true },
    });
    const ws1 = new WebSocket(
      `ws://localhost:${port}/ws?matchId=${fiveBallMatchId}&since=${matchInfo.currentSeq}`
    );
    const ws2 = new WebSocket(
      `ws://localhost:${port}/ws?matchId=${fiveBallMatchId}&since=${matchInfo.currentSeq}`
    );
    await Promise.all([waitForOpen(ws1), waitForOpen(ws2)]);
    await new Promise((r) => setTimeout(r, 80));

    const p1 = collectMessages(ws1, 1, 1500);
    const p2 = collectMessages(ws2, 1, 1500);

    const created = await recordAndBroadcastBall(fiveBallMatchId, {
      batsman: "Kabir Malhotra",
      bowler: "Noah Gallagher",
      runsBatter: 4,
      extrasType: "NONE",
      extrasRuns: 0,
      isWicket: false,
    });

    const [msgs1, msgs2] = await Promise.all([p1, p2]);
    expect(msgs1).toHaveLength(1);
    expect(msgs2).toHaveLength(1);
    expect(msgs1[0].seq).toBe(created.seq);
    expect(msgs2[0].seq).toBe(created.seq);

    ws1.close();
    ws2.close();
  });

  it("11. per-match isolation: broadcasting to match A delivers nothing to match B", async () => {
    const matchAInfo = await prisma.match.findUniqueOrThrow({
      where: { id: fiveBallMatchId },
      select: { currentSeq: true },
    });
    const wsA = new WebSocket(
      `ws://localhost:${port}/ws?matchId=${fiveBallMatchId}&since=${matchAInfo.currentSeq}`
    );
    const wsB = new WebSocket(
      `ws://localhost:${port}/ws?matchId=${emptyMatchId}&since=0`
    );
    await Promise.all([waitForOpen(wsA), waitForOpen(wsB)]);
    await new Promise((r) => setTimeout(r, 80));

    const pA = collectMessages(wsA, 1, 1000);
    const pB = collectMessages(wsB, 1, 300);

    const created = await recordAndBroadcastBall(fiveBallMatchId, {
      batsman: "Vikram Nair",
      bowler: "Caleb Thornton",
      runsBatter: 2,
      extrasType: "NONE",
      extrasRuns: 0,
      isWicket: false,
    });

    const [msgsA, msgsB] = await Promise.all([pA, pB]);
    expect(msgsA).toHaveLength(1);
    expect(msgsA[0].seq).toBe(created.seq);
    expect(msgsB).toEqual([]);

    wsA.close();
    wsB.close();
  });

  it("12. NODE_ENV=test prevents startDemoSimulator() from starting the 3s loop", () => {
    expect(process.env.NODE_ENV).toBe("test");
    startDemoSimulator();
    expect(isDemoSimulatorRunning()).toBe(false);
  });

  it("13. chat broadcast: connected client receives live 'chat' message after postChatMessage() with blocked: false", async () => {
    jest.spyOn(aiProvider, "moderateText").mockResolvedValue({ blocked: false });
    const ws = new WebSocket(`ws://localhost:${port}/ws?matchId=${emptyMatchId}&since=0`);
    await waitForOpen(ws);
    await new Promise((r) => setTimeout(r, 80));

    const msgPromise = collectMessages(ws, 1, 1500);
    const created = await postChatMessage({
      matchId: emptyMatchId,
      userId: chatUserId,
      text: "Great over!",
    });

    const received = (await msgPromise) as unknown as Array<Record<string, unknown>>;
    expect(received).toHaveLength(1);
    expect(received[0]).toEqual({
      type: "chat",
      id: created.id,
      matchId: emptyMatchId,
      userId: chatUserId,
      userName: "WS Chat Fan",
      text: "Great over!",
      createdAt: created.createdAt.toISOString(),
    });
    ws.close();
  });

  it("14. blocked chat: client receives NOTHING when postChatMessage() results in blocked: true", async () => {
    jest
      .spyOn(aiProvider, "moderateText")
      .mockResolvedValue({ blocked: true, reason: "harassment" });

    const ws = new WebSocket(`ws://localhost:${port}/ws?matchId=${emptyMatchId}&since=0`);
    await waitForOpen(ws);
    await new Promise((r) => setTimeout(r, 80));

    const msgPromise = collectMessages(ws, 1, 300);
    await expect(
      postChatMessage({
        matchId: emptyMatchId,
        userId: chatUserId,
        text: "Blocked message",
      })
    ).rejects.toThrow("Message blocked by moderation");

    const received = await msgPromise;
    expect(received).toEqual([]);
    ws.close();
  });

  it("15. chat fan-out: two clients on the same match both receive the same chat broadcast", async () => {
    jest.spyOn(aiProvider, "moderateText").mockResolvedValue({ blocked: false });
    const ws1 = new WebSocket(`ws://localhost:${port}/ws?matchId=${emptyMatchId}&since=0`);
    const ws2 = new WebSocket(`ws://localhost:${port}/ws?matchId=${emptyMatchId}&since=0`);
    await Promise.all([waitForOpen(ws1), waitForOpen(ws2)]);
    await new Promise((r) => setTimeout(r, 80));

    const p1 = collectMessages(ws1, 1, 1500);
    const p2 = collectMessages(ws2, 1, 1500);

    const created = await postChatMessage({
      matchId: emptyMatchId,
      userId: chatUserId,
      text: "Fan-out chat!",
    });

    const [msgs1, msgs2] = (await Promise.all([p1, p2])) as unknown as [
      Array<{ type: string; id: string; text: string }>,
      Array<{ type: string; id: string; text: string }>
    ];
    expect(msgs1).toHaveLength(1);
    expect(msgs2).toHaveLength(1);
    expect(msgs1[0].id).toBe(created.id);
    expect(msgs2[0].id).toBe(created.id);

    ws1.close();
    ws2.close();
  });

  it("16. chat isolation: client on a different match does not receive another match's chat", async () => {
    jest.spyOn(aiProvider, "moderateText").mockResolvedValue({ blocked: false });
    const info = await prisma.match.findUniqueOrThrow({
      where: { id: fiveBallMatchId },
      select: { currentSeq: true },
    });
    const wsA = new WebSocket(`ws://localhost:${port}/ws?matchId=${emptyMatchId}&since=0`);
    const wsB = new WebSocket(
      `ws://localhost:${port}/ws?matchId=${fiveBallMatchId}&since=${info.currentSeq}`
    );
    await Promise.all([waitForOpen(wsA), waitForOpen(wsB)]);
    await new Promise((r) => setTimeout(r, 80));

    const pA = collectMessages(wsA, 1, 1000);
    const pB = collectMessages(wsB, 1, 300);

    await postChatMessage({
      matchId: emptyMatchId,
      userId: chatUserId,
      text: "Match A only",
    });

    const [msgsA, msgsB] = await Promise.all([pA, pB]);
    expect(msgsA).toHaveLength(1);
    expect(msgsB).toEqual([]);

    wsA.close();
    wsB.close();
  });
});
