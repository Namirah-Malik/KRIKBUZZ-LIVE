import { prisma } from "../lib/prisma";
import { recordAndBroadcastBall, type BallInput } from "./ballService";
import * as commentaryService from "./commentaryService";
import { scoreCompletedOver } from "./scoringService";

function legalBall(runsBatter: number): BallInput {
  return {
    batsman: "Aarav Kulkarni",
    bowler: "Liam Mercer",
    runsBatter,
    extrasType: "NONE",
    extrasRuns: 0,
    isWicket: false,
  };
}

describe("scoringService", () => {
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const createdMatchIds: string[] = [];
  const createdUserIds: string[] = [];

  async function createTestUser(label: string): Promise<string> {
    const u = await prisma.user.create({
      data: {
        email: `scoring-${label}-${suffix}@example.com`,
        passwordHash: "unused",
        name: `User ${label}`,
        role: "FAN",
      },
    });
    createdUserIds.push(u.id);
    return u.id;
  }

  async function createTestMatch(label: string): Promise<string> {
    const id = `test-scoring-${label}-${suffix}`;
    await prisma.match.create({
      data: {
        id,
        status: "LIVE",
        teamA: "India",
        teamB: "Australia",
        oversLimit: 20,
        currentInnings: 1,
        currentSeq: 0,
      },
    });
    createdMatchIds.push(id);
    return id;
  }

  beforeEach(() => {
    jest
      .spyOn(commentaryService, "generateAndBroadcastCommentary")
      .mockResolvedValue();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    if (createdMatchIds.length > 0) {
      await prisma.predictionResult.deleteMany({
        where: { prediction: { matchId: { in: createdMatchIds } } },
      });
      await prisma.prediction.deleteMany({
        where: { matchId: { in: createdMatchIds } },
      });
      await prisma.leaderboard.deleteMany({
        where: { matchId: { in: createdMatchIds } },
      });
      await prisma.ball.deleteMany({
        where: { matchId: { in: createdMatchIds } },
      });
      await prisma.match.deleteMany({
        where: { id: { in: createdMatchIds } },
      });
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({
        where: { id: { in: createdUserIds } },
      });
    }
    await prisma.$disconnect();
  });

  it("1. automatically scores 10, 3, and 0 points via recordAndBroadcastBall() when 6th legal ball completes over", async () => {
    const matchId = await createTestMatch("auto-trigger");
    const [uExact, uAdj, uFar] = await Promise.all([
      createTestUser("t1-exact"),
      createTestUser("t1-adj"),
      createTestUser("t1-far"),
    ]);

    // Total runs in over 0 will be 12 (ELEVEN_PLUS)
    await prisma.prediction.createMany({
      data: [
        { matchId, userId: uExact, innings: 1, overNumber: 0, bucket: "ELEVEN_PLUS" },
        { matchId, userId: uAdj, innings: 1, overNumber: 0, bucket: "SIX_TO_TEN" },
        { matchId, userId: uFar, innings: 1, overNumber: 0, bucket: "ZERO_TO_FIVE" },
      ],
    });

    // Record 6 legal balls: 2+2+2+2+2+2 = 12 runs (do NOT call scoreCompletedOver directly)
    for (let i = 0; i < 6; i++) {
      await recordAndBroadcastBall(matchId, legalBall(2));
    }

    const lbRows = await prisma.leaderboard.findMany({
      where: { matchId },
    });
    const byUser = new Map(lbRows.map((r) => [r.userId, r.totalPoints]));
    expect(byUser.get(uExact)).toBe(10);
    expect(byUser.get(uAdj)).toBe(3);
    expect(byUser.get(uFar)).toBe(0);
  });

  it("2. MIDDLE-BUCKET ADJACENCY: when actual is 6-10, BOTH 0-5 and 11+ predictions receive 3 points", async () => {
    const matchId = await createTestMatch("mid-adj");
    const [uLow, uHigh] = await Promise.all([
      createTestUser("t2-low"),
      createTestUser("t2-high"),
    ]);

    await prisma.prediction.createMany({
      data: [
        { matchId, userId: uLow, innings: 1, overNumber: 0, bucket: "ZERO_TO_FIVE" },
        { matchId, userId: uHigh, innings: 1, overNumber: 0, bucket: "ELEVEN_PLUS" },
      ],
    });

    // 6 legal balls totaling 8 runs -> SIX_TO_TEN
    const runs = [2, 1, 2, 1, 1, 1];
    for (const r of runs) {
      await recordAndBroadcastBall(matchId, legalBall(r));
    }

    const results = await prisma.predictionResult.findMany({
      where: { prediction: { matchId } },
      include: { prediction: true },
    });
    expect(results).toHaveLength(2);
    for (const res of results) {
      expect(res.actualBucket).toBe("SIX_TO_TEN");
      expect(res.points).toBe(3);
    }
  });

  it("3. EDGE-BUCKET: when actual is 0-5, 11+ prediction gets 0 points (not 3)", async () => {
    const matchId = await createTestMatch("edge");
    const uFar = await createTestUser("t3-far");

    await prisma.prediction.create({
      data: { matchId, userId: uFar, innings: 1, overNumber: 0, bucket: "ELEVEN_PLUS" },
    });

    // 6 legal balls totaling 3 runs -> ZERO_TO_FIVE
    const runs = [1, 0, 1, 0, 1, 0];
    for (const r of runs) {
      await recordAndBroadcastBall(matchId, legalBall(r));
    }

    const res = await prisma.predictionResult.findFirstOrThrow({
      where: { prediction: { matchId, userId: uFar } },
    });
    expect(res.actualBucket).toBe("ZERO_TO_FIVE");
    expect(res.points).toBe(0);
  });

  it("4. over with wides/noballs mixed in triggers at 6th LEGAL ball (not 6th total delivery)", async () => {
    const matchId = await createTestMatch("extras-over");
    const u1 = await createTestUser("t4-u1");

    await prisma.prediction.create({
      data: { matchId, userId: u1, innings: 1, overNumber: 0, bucket: "SIX_TO_TEN" },
    });

    // 4 legal (1 each = 4) + 1 wide (1) + 1 noball (1) = 6 total deliveries, only 4 legal
    for (let i = 0; i < 4; i++) {
      await recordAndBroadcastBall(matchId, legalBall(1));
    }
    await recordAndBroadcastBall(matchId, {
      batsman: "Aarav Kulkarni",
      bowler: "Liam Mercer",
      runsBatter: 0,
      extrasType: "WIDE",
      extrasRuns: 1,
      isWicket: false,
    });
    await recordAndBroadcastBall(matchId, {
      batsman: "Aarav Kulkarni",
      bowler: "Liam Mercer",
      runsBatter: 0,
      extrasType: "NOBALL",
      extrasRuns: 1,
      isWicket: false,
    });

    // After 6 total deliveries (4 legal), must NOT have scored yet
    const earlyCount = await prisma.predictionResult.count({
      where: { prediction: { matchId } },
    });
    expect(earlyCount).toBe(0);

    // 5th legal ball (+1 = 7) -> still not scored
    await recordAndBroadcastBall(matchId, legalBall(1));
    expect(
      await prisma.predictionResult.count({ where: { prediction: { matchId } } })
    ).toBe(0);

    // 6th legal ball (+1 = 8 total including extras -> SIX_TO_TEN) -> now scored!
    await recordAndBroadcastBall(matchId, legalBall(1));
    const scored = await prisma.predictionResult.findFirstOrThrow({
      where: { prediction: { matchId, userId: u1 } },
    });
    expect(scored.actualBucket).toBe("SIX_TO_TEN");
    expect(scored.points).toBe(10);
  });

  it("5. calling scoreCompletedOver() a second time does NOT double-award points", async () => {
    const matchId = await createTestMatch("idempotent");
    const u1 = await createTestUser("t5-u1");

    await prisma.prediction.create({
      data: { matchId, userId: u1, innings: 1, overNumber: 0, bucket: "ZERO_TO_FIVE" },
    });

    for (let i = 0; i < 6; i++) {
      await recordAndBroadcastBall(matchId, legalBall(0));
    }

    const before = await prisma.leaderboard.findUniqueOrThrow({
      where: { matchId_userId: { matchId, userId: u1 } },
    });
    expect(before.totalPoints).toBe(10);

    // Redundant manual call
    await scoreCompletedOver(matchId, 1, 0);

    const after = await prisma.leaderboard.findUniqueOrThrow({
      where: { matchId_userId: { matchId, userId: u1 } },
    });
    expect(after.totalPoints).toBe(10);
  });

  it("6. user with no prediction gets no PredictionResult or Leaderboard row", async () => {
    const matchId = await createTestMatch("no-pred");
    const nonPredictor = await createTestUser("t6-none");

    for (let i = 0; i < 6; i++) {
      await recordAndBroadcastBall(matchId, legalBall(1));
    }

    const lb = await prisma.leaderboard.findUnique({
      where: { matchId_userId: { matchId, userId: nonPredictor } },
    });
    expect(lb).toBeNull();
  });

  it("7. leaderboard totals accumulate across multiple completed overs for multiple users", async () => {
    const matchId = await createTestMatch("multi-over");
    const [uA, uB] = await Promise.all([
      createTestUser("t7-a"),
      createTestUser("t7-b"),
    ]);

    // Over 0 will total 3 runs (ZERO_TO_FIVE); Over 1 will total 12 runs (ELEVEN_PLUS)
    await prisma.prediction.createMany({
      data: [
        { matchId, userId: uA, innings: 1, overNumber: 0, bucket: "ZERO_TO_FIVE" }, // 10 pts
        { matchId, userId: uB, innings: 1, overNumber: 0, bucket: "SIX_TO_TEN" },   // 3 pts
        { matchId, userId: uA, innings: 1, overNumber: 1, bucket: "SIX_TO_TEN" },   // 3 pts
        { matchId, userId: uB, innings: 1, overNumber: 1, bucket: "ELEVEN_PLUS" },  // 10 pts
      ],
    });

    // Complete over 0 (3 runs)
    for (const r of [1, 0, 1, 0, 1, 0]) {
      await recordAndBroadcastBall(matchId, legalBall(r));
    }
    // Complete over 1 (12 runs)
    for (let i = 0; i < 6; i++) {
      await recordAndBroadcastBall(matchId, legalBall(2));
    }

    const lbA = await prisma.leaderboard.findUniqueOrThrow({
      where: { matchId_userId: { matchId, userId: uA } },
    });
    const lbB = await prisma.leaderboard.findUniqueOrThrow({
      where: { matchId_userId: { matchId, userId: uB } },
    });

    expect(lbA.totalPoints).toBe(13); // 10 + 3
    expect(lbB.totalPoints).toBe(13); // 3 + 10
  });
});
