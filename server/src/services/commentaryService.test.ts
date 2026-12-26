import http from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocket, type WebSocketServer } from "ws";
import * as aiProvider from "../lib/aiProvider";
import { prisma } from "../lib/prisma";
import { attachWebSocketServer } from "../ws/wsServer";
import { recordAndBroadcastBall, type BallRecord } from "./ballService";
import { templateCommentary } from "./commentaryService";

function makeBallRecord(overrides: Partial<BallRecord> = {}): BallRecord {
  return {
    seq: 1,
    innings: 1,
    overNumber: 0,
    ballInOver: 1,
    batsman: "Test Batsman",
    bowler: "Test Bowler",
    runsBatter: 0,
    extrasType: "NONE",
    extrasRuns: 0,
    isLegal: true,
    isWicket: false,
    wicketType: null,
    commentary: null,
    ...overrides,
  };
}

describe("commentaryService", () => {
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const matchId = `test-comm-${suffix}`;
  let server: http.Server;
  let wss: WebSocketServer;
  let port: number;

  beforeAll(async () => {
    await prisma.match.create({
      data: {
        id: matchId,
        status: "LIVE",
        teamA: "India",
        teamB: "Australia",
        oversLimit: 20,
        currentInnings: 1,
        currentSeq: 0,
      },
    });

    server = http.createServer();
    wss = attachWebSocketServer(server);
    await new Promise<void>((resolve) => {
      server.listen(0, () => {
        port = (server.address() as AddressInfo).port;
        resolve();
      });
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    wss.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.ball.deleteMany({ where: { matchId } });
    await prisma.match.deleteMany({ where: { id: matchId } });
    await prisma.$disconnect();
  });

  it("1. templateCommentary() produces a non-empty string for every delivery type", () => {
    const cases: Array<{ label: string; ball: BallRecord }> = [
      { label: "wicket", ball: makeBallRecord({ isWicket: true, wicketType: "bowled" }) },
      { label: "six", ball: makeBallRecord({ runsBatter: 6 }) },
      { label: "four", ball: makeBallRecord({ runsBatter: 4 }) },
      { label: "dot", ball: makeBallRecord({ runsBatter: 0 }) },
      { label: "wide", ball: makeBallRecord({ extrasType: "WIDE", extrasRuns: 1, isLegal: false }) },
      { label: "noball", ball: makeBallRecord({ extrasType: "NOBALL", extrasRuns: 1, isLegal: false }) },
      { label: "bye", ball: makeBallRecord({ extrasType: "BYE", extrasRuns: 2 }) },
      { label: "legbye", ball: makeBallRecord({ extrasType: "LEGBYE", extrasRuns: 1 }) },
    ];

    for (const c of cases) {
      const text = templateCommentary(c.ball);
      expect(typeof text).toBe("string");
      expect(text.trim().length).toBeGreaterThan(5);
    }
  });

  it("2. templateCommentary() only references facts from the ball's own fields", () => {
    const ball = makeBallRecord({
      batsman: "Unique Batter",
      bowler: "Unique Bowler",
      runsBatter: 4,
    });
    const text = templateCommentary(ball);
    expect(text).toContain("Unique Batter");
    expect(text).toContain("Unique Bowler");
    expect(text).not.toContain("Aarav");
    expect(text).not.toContain("Kohli");
  });

  it("5. mocked AI success broadcasts 'commentary' WS patch and updates Ball.commentary in DB", async () => {
    jest.spyOn(console, "log").mockImplementation(() => {});
    jest
      .spyOn(aiProvider, "generateCommentary")
      .mockResolvedValue("AI: Cracking cover drive for four!");

    const matchRow = await prisma.match.findUniqueOrThrow({ where: { id: matchId } });
    const ws = new WebSocket(
      `ws://localhost:${port}/ws?matchId=${matchId}&since=${matchRow.currentSeq}`
    );
    await new Promise<void>((resolve, reject) => {
      ws.on("open", () => resolve());
      ws.on("error", reject);
    });
    await new Promise((r) => setTimeout(r, 80));

    const messages: Array<Record<string, unknown>> = [];
    const commentaryPromise = new Promise<Record<string, unknown>>((resolve) => {
      ws.on("message", (raw) => {
        const msg = JSON.parse(raw.toString()) as Record<string, unknown>;
        messages.push(msg);
        if (msg.type === "commentary") {
          resolve(msg);
        }
      });
    });

    const ball = await recordAndBroadcastBall(matchId, {
      batsman: "Aarav Kulkarni",
      bowler: "Liam Mercer",
      runsBatter: 4,
      extrasType: "NONE",
      extrasRuns: 0,
      isWicket: false,
    });

    const commentaryMsg = await commentaryPromise;
    expect(messages[0].type).toBe("ball");
    expect(commentaryMsg).toEqual({
      type: "commentary",
      seq: ball.seq,
      commentary: "AI: Cracking cover drive for four!",
    });

    const updated = await prisma.ball.findUniqueOrThrow({ where: { id: ball.id } });
    expect(updated.commentary).toBe("AI: Cracking cover drive for four!");
    ws.close();
  });

  it("6. mocked AI failure falls back to templateCommentary via WS patch and DB update", async () => {
    jest.spyOn(console, "log").mockImplementation(() => {});
    jest
      .spyOn(aiProvider, "generateCommentary")
      .mockRejectedValue(new Error("Gemini quota exceeded"));

    const matchRow = await prisma.match.findUniqueOrThrow({ where: { id: matchId } });
    const ws = new WebSocket(
      `ws://localhost:${port}/ws?matchId=${matchId}&since=${matchRow.currentSeq}`
    );
    await new Promise<void>((resolve, reject) => {
      ws.on("open", () => resolve());
      ws.on("error", reject);
    });
    await new Promise((r) => setTimeout(r, 80));

    const commentaryPromise = new Promise<Record<string, unknown>>((resolve) => {
      ws.on("message", (raw) => {
        const msg = JSON.parse(raw.toString()) as Record<string, unknown>;
        if (msg.type === "commentary") {
          resolve(msg);
        }
      });
    });

    const ball = await recordAndBroadcastBall(matchId, {
      batsman: "Rohan Deshmukh",
      bowler: "Ethan Brooks",
      runsBatter: 6,
      extrasType: "NONE",
      extrasRuns: 0,
      isWicket: false,
    });

    const commentaryMsg = await commentaryPromise;
    const expectedTemplate = templateCommentary({
      seq: ball.seq,
      innings: ball.innings,
      overNumber: ball.overNumber,
      ballInOver: ball.ballInOver,
      batsman: ball.batsman,
      bowler: ball.bowler,
      runsBatter: ball.runsBatter,
      extrasType: ball.extrasType,
      extrasRuns: ball.extrasRuns,
      isLegal: ball.isLegal,
      isWicket: ball.isWicket,
      wicketType: ball.wicketType,
      commentary: null,
    });

    expect(commentaryMsg).toEqual({
      type: "commentary",
      seq: ball.seq,
      commentary: expectedTemplate,
    });

    const updated = await prisma.ball.findUniqueOrThrow({ where: { id: ball.id } });
    expect(updated.commentary).toBe(expectedTemplate);
    ws.close();
  });

  it("7. TIMING TEST: recordAndBroadcastBall() resolves without waiting for slow AI commentary", async () => {
    jest.spyOn(console, "log").mockImplementation(() => {});
    const aiDelayMs = 600;
    let commentaryFinishedAt = 0;
    jest.spyOn(aiProvider, "generateCommentary").mockImplementation(
      () =>
        new Promise((resolve) => {
          setTimeout(() => {
            commentaryFinishedAt = Date.now();
            resolve("Delayed AI line");
          }, aiDelayMs);
        })
    );

    const startMs = Date.now();
    const ball = await recordAndBroadcastBall(matchId, {
      batsman: "Kabir Malhotra",
      bowler: "Noah Gallagher",
      runsBatter: 1,
      extrasType: "NONE",
      extrasRuns: 0,
      isWicket: false,
    });
    const recordElapsedMs = Date.now() - startMs;

    // Must return well before the 600ms AI delay
    expect(recordElapsedMs).toBeLessThan(300);
    expect(ball.commentary).toBeNull();

    // Wait for detached task to finish before afterAll cleans up
    await new Promise((r) => setTimeout(r, 750));
    const commentaryElapsedMs = commentaryFinishedAt - startMs;
    process.stdout.write(
      `[Test 7 Timing] recordAndBroadcastBall: ${recordElapsedMs}ms | generateCommentary: ${commentaryElapsedMs}ms (mocked delay: ${aiDelayMs}ms)\n`
    );

    const updated = await prisma.ball.findUniqueOrThrow({ where: { id: ball.id } });
    expect(updated.commentary).toBe("Delayed AI line");
  });
});
