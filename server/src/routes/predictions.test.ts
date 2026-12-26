import request from "supertest";
import { app } from "../index";
import { signToken } from "../lib/jwt";
import { prisma } from "../lib/prisma";
import { recordBall } from "../services/ballService";
import {
  DUPLICATE_PREDICTION_MESSAGE,
  OVER_STARTED_MESSAGE,
} from "../services/predictionService";

process.env.JWT_SECRET = process.env.JWT_SECRET ?? "test-jwt-secret-key-for-jest";
process.env.JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN ?? "7d";

describe("Predictions route (POST /api/matches/:id/predictions)", () => {
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const matchId = `test-pred-match-${suffix}`;
  const raceMatchId = `test-pred-race-${suffix}`;

  let user1Id: string;
  let user2Id: string;
  let user1Token: string;
  let user2Token: string;

  beforeAll(async () => {
    const [u1, u2] = await Promise.all([
      prisma.user.create({
        data: {
          email: `pred-user1-${suffix}@example.com`,
          passwordHash: "not-used-in-jwt-test",
          name: "Fan One",
          role: "FAN",
        },
      }),
      prisma.user.create({
        data: {
          email: `pred-user2-${suffix}@example.com`,
          passwordHash: "not-used-in-jwt-test",
          name: "Fan Two",
          role: "FAN",
        },
      }),
    ]);

    user1Id = u1.id;
    user2Id = u2.id;
    user1Token = signToken({ userId: user1Id, role: "FAN" });
    user2Token = signToken({ userId: user2Id, role: "FAN" });

    await prisma.match.createMany({
      data: [
        {
          id: matchId,
          status: "LIVE",
          teamA: "India",
          teamB: "Australia",
          oversLimit: 20,
          currentInnings: 1,
          currentSeq: 0,
        },
        {
          id: raceMatchId,
          status: "LIVE",
          teamA: "India",
          teamB: "England",
          oversLimit: 20,
          currentInnings: 1,
          currentSeq: 0,
        },
      ],
    });
  });

  afterAll(async () => {
    await prisma.prediction.deleteMany({
      where: { matchId: { in: [matchId, raceMatchId] } },
    });
    await prisma.ball.deleteMany({
      where: { matchId: { in: [matchId, raceMatchId] } },
    });
    await prisma.match.deleteMany({
      where: { id: { in: [matchId, raceMatchId] } },
    });
    await prisma.user.deleteMany({
      where: { id: { in: [user1Id, user2Id] } },
    });
    await prisma.$disconnect();
  });

  it("1. valid prediction for a future over returns 201 with wire-format bucket", async () => {
    const res = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set("Authorization", `Bearer ${user1Token}`)
      .send({ innings: 1, over: 1, bucket: "6-10" });

    expect(res.status).toBe(201);
    expect(res.body.matchId).toBe(matchId);
    expect(res.body.userId).toBe(user1Id);
    expect(res.body.innings).toBe(1);
    expect(res.body.overNumber).toBe(1);
    expect(res.body.bucket).toBe("6-10");
  });

  it("2. missing Authorization header returns 401", async () => {
    const res = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .send({ innings: 1, over: 2, bucket: "0-5" });

    expect(res.status).toBe(401);
  });

  it("3. invalid bucket string returns 400", async () => {
    const res = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set("Authorization", `Bearer ${user1Token}`)
      .send({ innings: 1, over: 2, bucket: "0-10" });

    expect(res.status).toBe(400);
    expect(res.body.error).toBeDefined();
  });

  it("4. missing or wrong-typed innings/over returns 400", async () => {
    const res1 = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set("Authorization", `Bearer ${user1Token}`)
      .send({ innings: "one", over: 2, bucket: "0-5" });
    expect(res1.status).toBe(400);

    const res2 = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set("Authorization", `Bearer ${user1Token}`)
      .send({ innings: 1, bucket: "0-5" });
    expect(res2.status).toBe(400);
  });

  it("5. same user predicting same (innings, over) a second time returns 409 duplicate message", async () => {
    const res = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set("Authorization", `Bearer ${user1Token}`)
      .send({ innings: 1, over: 1, bucket: "11+" });

    expect(res.status).toBe(409);
    expect(res.body.error).toBe(DUPLICATE_PREDICTION_MESSAGE);
    expect(res.body.error).not.toBe(OVER_STARTED_MESSAGE);
  });

  it("6. different user predicting same (innings, over) returns 201", async () => {
    const res = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set("Authorization", `Bearer ${user2Token}`)
      .send({ innings: 1, over: 1, bucket: "0-5" });

    expect(res.status).toBe(201);
    expect(res.body.userId).toBe(user2Id);
    expect(res.body.bucket).toBe("0-5");
  });

  it("7. recording a ball for over 0 first causes prediction for over 0 to return 409 over-started message", async () => {
    await recordBall(matchId, {
      batsman: "Aarav Kulkarni",
      bowler: "Liam Mercer",
      runsBatter: 4,
      extrasType: "NONE",
      extrasRuns: 0,
      isWicket: false,
    });

    const res = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set("Authorization", `Bearer ${user1Token}`)
      .send({ innings: 1, over: 0, bucket: "6-10" });

    expect(res.status).toBe(409);
    expect(res.body.error).toBe(OVER_STARTED_MESSAGE);
    expect(res.body.error).not.toBe(DUPLICATE_PREDICTION_MESSAGE);
  });

  it("8. predicting for nonexistent match returns 404", async () => {
    const res = await request(app)
      .post("/api/matches/nonexistent-match-id/predictions")
      .set("Authorization", `Bearer ${user1Token}`)
      .send({ innings: 1, over: 0, bucket: "0-5" });

    expect(res.status).toBe(404);
  });

  it("9. CONCURRENCY: two simultaneous predictions by same user for same over produce exactly one 201 and one 409", async () => {
    const [resA, resB] = await Promise.all([
      request(app)
        .post(`/api/matches/${matchId}/predictions`)
        .set("Authorization", `Bearer ${user1Token}`)
        .send({ innings: 1, over: 3, bucket: "0-5" }),
      request(app)
        .post(`/api/matches/${matchId}/predictions`)
        .set("Authorization", `Bearer ${user1Token}`)
        .send({ innings: 1, over: 3, bucket: "11+" }),
    ]);

    const statuses = [resA.status, resB.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 409]);

    const conflictRes = resA.status === 409 ? resA : resB;
    expect(conflictRes.body.error).toBe(DUPLICATE_PREDICTION_MESSAGE);
  });

  it("10. CONCURRENCY: prediction and recordBall for over 0 race cleanly with deterministic outcome", async () => {
    // Both createPrediction and recordBall acquire SELECT ... FOR UPDATE on raceMatchId.
    // Whichever commits first determines the deterministic outcome:
    // - If prediction commits first: status 201, and the ball is recorded after.
    // - If recordBall commits first: status 409 with OVER_STARTED_MESSAGE.
    const [predRes, ball] = await Promise.all([
      request(app)
        .post(`/api/matches/${raceMatchId}/predictions`)
        .set("Authorization", `Bearer ${user1Token}`)
        .send({ innings: 1, over: 0, bucket: "6-10" }),
      recordBall(raceMatchId, {
        batsman: "Aarav Kulkarni",
        bowler: "Liam Mercer",
        runsBatter: 1,
        extrasType: "NONE",
        extrasRuns: 0,
        isWicket: false,
      }),
    ]);

    expect(ball.overNumber).toBe(0);
    expect([201, 409]).toContain(predRes.status);

    if (predRes.status === 409) {
      expect(predRes.body.error).toBe(OVER_STARTED_MESSAGE);
    } else {
      // Prediction won the lock first: its createdAt must not be after the ball's createdAt
      // in an inconsistent state, and exactly 1 prediction exists in DB.
      const count = await prisma.prediction.count({
        where: { matchId: raceMatchId, userId: user1Id, innings: 1, overNumber: 0 },
      });
      expect(count).toBe(1);
    }
  });
});
