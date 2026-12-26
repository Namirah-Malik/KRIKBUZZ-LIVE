import http from "node:http";
import type { AddressInfo } from "node:net";
import request from "supertest";
import { WebSocket } from "ws";
import { app } from "../index";
import * as aiProvider from "../lib/aiProvider";
import { signToken } from "../lib/jwt";
import { prisma } from "../lib/prisma";
import { recordBall } from "../services/ballService";
import { computeScoreboard } from "../services/scoreboardService";
import { attachWebSocketServer } from "../ws/wsServer";

process.env.JWT_SECRET = process.env.JWT_SECRET ?? "test-jwt-secret-key-for-jest";
process.env.JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN ?? "7d";

describe("Matches routes (/api/matches) & scoreboardService", () => {
  const testMatchId = `test-matches-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const emptyMatchId = `test-empty-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  beforeAll(async () => {
    await prisma.match.createMany({
      data: [
        {
          id: testMatchId,
          status: "LIVE",
          teamA: "India",
          teamB: "Australia",
          oversLimit: 20,
          currentInnings: 1,
          currentSeq: 0,
        },
        {
          id: emptyMatchId,
          status: "SCHEDULED",
          teamA: "India",
          teamB: "England",
          oversLimit: 20,
          currentInnings: 1,
          currentSeq: 0,
        },
      ],
    });

    // Record known sequence: 4 runs, 1 wide, 6 runs, 1 wicket, 1 legbye of 2 runs
    await recordBall(testMatchId, {
      batsman: "V Kohli",
      bowler: "M Starc",
      runsBatter: 4,
      extrasType: "NONE",
      extrasRuns: 0,
      isWicket: false,
    });
    await recordBall(testMatchId, {
      batsman: "V Kohli",
      bowler: "M Starc",
      runsBatter: 0,
      extrasType: "WIDE",
      extrasRuns: 1,
      isWicket: false,
    });
    await recordBall(testMatchId, {
      batsman: "V Kohli",
      bowler: "M Starc",
      runsBatter: 6,
      extrasType: "NONE",
      extrasRuns: 0,
      isWicket: false,
    });
    await recordBall(testMatchId, {
      batsman: "V Kohli",
      bowler: "M Starc",
      runsBatter: 0,
      extrasType: "NONE",
      extrasRuns: 0,
      isWicket: true,
      wicketType: "bowled",
    });
    await recordBall(testMatchId, {
      batsman: "R Sharma",
      bowler: "M Starc",
      runsBatter: 0,
      extrasType: "LEGBYE",
      extrasRuns: 2,
      isWicket: false,
    });
  });

  beforeEach(() => {
    jest
      .spyOn(aiProvider, "generateCommentary")
      .mockRejectedValue(new Error("mocked-in-matches-test"));
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await prisma.ball.deleteMany({
      where: { matchId: { in: [testMatchId, emptyMatchId] } },
    });
    await prisma.match.deleteMany({
      where: { id: { in: [testMatchId, emptyMatchId] } },
    });
    await prisma.$disconnect();
  });

  it("1. GET /api/matches returns 200 with an array containing the seeded demo match", async () => {
    const res = await request(app).get("/api/matches");
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.matches)).toBe(true);

    const demo = res.body.matches.find((m: { id: string }) => m.id === "demo");
    expect(demo).toBeDefined();
    expect(demo.scoreboard).toBeDefined();
    expect(typeof demo.scoreboard.totalRuns).toBe("number");
    expect(typeof demo.scoreboard.runRate).toBe("number");
  });

  it("2. GET /api/matches/:id/balls (no since param) returns balls ordered by seq ascending", async () => {
    const res = await request(app).get(`/api/matches/${testMatchId}/balls`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.balls)).toBe(true);

    const seqs = res.body.balls.map((b: { seq: number }) => b.seq);
    expect(seqs).toEqual([1, 2, 3, 4, 5]);
    expect(res.body.balls[0].commentary).toBeNull();
  });

  it("3. GET /api/matches/:id/balls?since=2 returns only balls with seq strictly greater than 2", async () => {
    const res = await request(app).get(`/api/matches/${testMatchId}/balls?since=2`);
    expect(res.status).toBe(200);

    const seqs = res.body.balls.map((b: { seq: number }) => b.seq);
    expect(seqs).toEqual([3, 4, 5]);
  });

  it("4. GET /api/matches/nonexistent-id/balls returns 404", async () => {
    const res = await request(app).get("/api/matches/nonexistent-id/balls");
    expect(res.status).toBe(404);
    expect(res.body.error).toBeDefined();
  });

  it("5. GET /api/matches/demo/balls?since=notanumber returns 400", async () => {
    const res = await request(app).get("/api/matches/demo/balls?since=notanumber");
    expect(res.status).toBe(400);
    expect(res.body.error).toBeDefined();
  });

  it("6. computeScoreboard returns exact hand-calculated values for known delivery sequence", async () => {
    // 4 + 1(wide) + 6 + 0(W) + 2(legbye) = 13 runs, 1 wicket, 4 legal balls => "0.4", runRate = 13/(4/6) = 19.5
    const scoreboard = await computeScoreboard(testMatchId, 1);
    expect(scoreboard).toEqual({
      totalRuns: 13,
      wickets: 1,
      legalBallsBowled: 4,
      oversDisplay: "0.4",
      runRate: 19.5,
    });
  });

  it("7. computeScoreboard with zero balls returns runRate 0 (not NaN or Infinity)", async () => {
    const scoreboard = await computeScoreboard(emptyMatchId, 1);
    expect(scoreboard).toEqual({
      totalRuns: 0,
      wickets: 0,
      legalBallsBowled: 0,
      oversDisplay: "0.0",
      runRate: 0,
    });
    expect(Number.isNaN(scoreboard.runRate)).toBe(false);
    expect(Number.isFinite(scoreboard.runRate)).toBe(true);
  });

  it("8. POST /api/matches/demo/simulate with no auth token returns 401", async () => {
    const res = await request(app).post("/api/matches/demo/simulate");
    expect(res.status).toBe(401);
  });

  it("9. POST /api/matches/demo/simulate with a valid FAN token returns 403", async () => {
    const fanToken = signToken({ userId: "fan-test-id", role: "FAN" });
    const res = await request(app)
      .post("/api/matches/demo/simulate")
      .set("Authorization", `Bearer ${fanToken}`);
    expect(res.status).toBe(403);
  });

  it("10. POST /api/matches/demo/simulate with a valid ADMIN token returns 200, broadcasts live over WS, and records one ball (then cleans up demo)", async () => {
    const adminToken = signToken({ userId: "admin-test-id", role: "ADMIN" });
    const beforeDemo = await prisma.match.findUnique({ where: { id: "demo" } });
    const beforeBalls = await request(app).get("/api/matches/demo/balls");
    const countBefore = beforeBalls.body.balls.length;

    const server = http.createServer(app);
    const wss = attachWebSocketServer(server);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const port = (server.address() as AddressInfo).port;

    const ws = new WebSocket(
      `ws://localhost:${port}/ws?matchId=demo&since=${beforeDemo?.currentSeq ?? 0}`
    );
    await new Promise<void>((resolve, reject) => {
      ws.on("open", () => resolve());
      ws.on("error", reject);
    });
    await new Promise((r) => setTimeout(r, 80));

    const wsMessagePromise = new Promise<{ type: string; seq: number }>((resolve) => {
      ws.on("message", (raw) => resolve(JSON.parse(raw.toString())));
    });

    const res = await request(server)
      .post("/api/matches/demo/simulate")
      .set("Authorization", `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.id).toBeDefined();
    expect(res.body.matchId).toBe("demo");

    const wsMsg = await wsMessagePromise;
    expect(wsMsg.type).toBe("ball");
    expect(wsMsg.seq).toBe(res.body.seq);

    ws.close();
    wss.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));

    const afterBalls = await request(app).get("/api/matches/demo/balls");
    expect(afterBalls.body.balls.length).toBe(countBefore + 1);

    // Clean up: delete the single test-created ball and restore demo's currentSeq & currentInnings.
    await prisma.ball.delete({ where: { id: res.body.id } });
    if (beforeDemo) {
      await prisma.match.update({
        where: { id: "demo" },
        data: {
          currentSeq: beforeDemo.currentSeq,
          currentInnings: beforeDemo.currentInnings,
        },
      });
    }
  });

  it("11. POST /api/matches/nonexistent-id/simulate with a valid ADMIN token returns 404", async () => {
    const adminToken = signToken({ userId: "admin-test-id", role: "ADMIN" });
    const res = await request(app)
      .post("/api/matches/nonexistent-id/simulate")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(res.status).toBe(404);
  });
});
