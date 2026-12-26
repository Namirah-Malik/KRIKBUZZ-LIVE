import { prisma } from "../lib/prisma";
import { recordBall, type BallInput } from "./ballService";

function baseDelivery(overrides: Partial<BallInput> = {}): BallInput {
  return {
    batsman: "V Kohli",
    bowler: "M Starc",
    runsBatter: 0,
    extrasType: "NONE",
    extrasRuns: 0,
    isWicket: false,
    ...overrides,
  };
}

describe("ballService.recordBall", () => {
  const createdMatchIds: string[] = [];

  async function createTestMatch(label: string): Promise<string> {
    const id = `test-${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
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

  afterAll(async () => {
    if (createdMatchIds.length > 0) {
      await prisma.ball.deleteMany({
        where: { matchId: { in: createdMatchIds } },
      });
      await prisma.match.deleteMany({
        where: { id: { in: createdMatchIds } },
      });
    }
    await prisma.$disconnect();
  });

  it("1. NONE delivery sets isLegal true and increments ballInOver", async () => {
    const matchId = await createTestMatch("none");
    const ball1 = await recordBall(matchId, baseDelivery({ runsBatter: 4 }));
    const ball2 = await recordBall(matchId, baseDelivery({ runsBatter: 1 }));

    expect(ball1.isLegal).toBe(true);
    expect(ball1.overNumber).toBe(0);
    expect(ball1.ballInOver).toBe(1);
    expect(ball1.runsBatter).toBe(4);

    expect(ball2.isLegal).toBe(true);
    expect(ball2.overNumber).toBe(0);
    expect(ball2.ballInOver).toBe(2);
    expect(ball2.runsBatter).toBe(1);
  });

  it("2. six consecutive NONE deliveries roll the 7th delivery to overNumber+1, ballInOver 1", async () => {
    const matchId = await createTestMatch("over-rollover");
    for (let i = 0; i < 6; i++) {
      const b = await recordBall(matchId, baseDelivery({ runsBatter: 1 }));
      expect(b.overNumber).toBe(0);
      expect(b.ballInOver).toBe(i + 1);
    }

    const seventh = await recordBall(matchId, baseDelivery({ runsBatter: 2 }));
    expect(seventh.overNumber).toBe(1);
    expect(seventh.ballInOver).toBe(1);
  });

  it("3. WIDE delivery sets isLegal false and does not advance ballInOver for next legal ball", async () => {
    const matchId = await createTestMatch("wide");
    await recordBall(matchId, baseDelivery({ runsBatter: 1 })); // ball 1
    await recordBall(matchId, baseDelivery({ runsBatter: 0 })); // ball 2

    const wide = await recordBall(
      matchId,
      baseDelivery({ extrasType: "WIDE", extrasRuns: 1 })
    );
    expect(wide.isLegal).toBe(false);
    expect(wide.overNumber).toBe(0);
    expect(wide.ballInOver).toBe(3);

    const nextLegal = await recordBall(matchId, baseDelivery({ runsBatter: 4 }));
    expect(nextLegal.isLegal).toBe(true);
    expect(nextLegal.overNumber).toBe(0);
    expect(nextLegal.ballInOver).toBe(3);
  });

  it("4. NOBALL delivery sets isLegal false and does not advance ballInOver for next legal ball", async () => {
    const matchId = await createTestMatch("noball");
    await recordBall(matchId, baseDelivery({ runsBatter: 1 })); // ball 1

    const noball = await recordBall(
      matchId,
      baseDelivery({ extrasType: "NOBALL", extrasRuns: 1, runsBatter: 0 })
    );
    expect(noball.isLegal).toBe(false);
    expect(noball.overNumber).toBe(0);
    expect(noball.ballInOver).toBe(2);

    const nextLegal = await recordBall(matchId, baseDelivery({ runsBatter: 6 }));
    expect(nextLegal.isLegal).toBe(true);
    expect(nextLegal.overNumber).toBe(0);
    expect(nextLegal.ballInOver).toBe(2);
  });

  it("5. BYE delivery sets isLegal true, advances over, credits extrasRuns with runsBatter 0", async () => {
    const matchId = await createTestMatch("bye");
    const bye = await recordBall(
      matchId,
      baseDelivery({ extrasType: "BYE", extrasRuns: 2, runsBatter: 0 })
    );
    expect(bye.isLegal).toBe(true);
    expect(bye.extrasType).toBe("BYE");
    expect(bye.extrasRuns).toBe(2);
    expect(bye.runsBatter).toBe(0);
    expect(bye.ballInOver).toBe(1);

    const next = await recordBall(matchId, baseDelivery());
    expect(next.ballInOver).toBe(2);
  });

  it("6. LEGBYE delivery sets isLegal true, advances over, credits extrasRuns with runsBatter 0", async () => {
    const matchId = await createTestMatch("legbye");
    const legbye = await recordBall(
      matchId,
      baseDelivery({ extrasType: "LEGBYE", extrasRuns: 1, runsBatter: 0 })
    );
    expect(legbye.isLegal).toBe(true);
    expect(legbye.extrasType).toBe("LEGBYE");
    expect(legbye.extrasRuns).toBe(1);
    expect(legbye.runsBatter).toBe(0);
    expect(legbye.ballInOver).toBe(1);

    const next = await recordBall(matchId, baseDelivery());
    expect(next.ballInOver).toBe(2);
  });

  it("7. wicket on a WIDE stores wicketType while keeping isLegal false", async () => {
    const matchId = await createTestMatch("wicket-wide");
    const wicketWide = await recordBall(
      matchId,
      baseDelivery({
        extrasType: "WIDE",
        extrasRuns: 1,
        isWicket: true,
        wicketType: "stumped",
      })
    );

    expect(wicketWide.isWicket).toBe(true);
    expect(wicketWide.wicketType).toBe("stumped");
    expect(wicketWide.isLegal).toBe(false);
    expect(wicketWide.ballInOver).toBe(1);

    const next = await recordBall(matchId, baseDelivery());
    expect(next.ballInOver).toBe(1);
  });

  it("8. sequential 20 calls produce seq values exactly 1..20 with no gaps or duplicates", async () => {
    const matchId = await createTestMatch("seq-20");
    for (let i = 0; i < 20; i++) {
      await recordBall(matchId, baseDelivery({ runsBatter: i % 4 }));
    }

    const balls = await prisma.ball.findMany({
      where: { matchId },
      orderBy: { seq: "asc" },
    });
    expect(balls.map((b) => b.seq)).toEqual(
      Array.from({ length: 20 }, (_, i) => i + 1)
    );
  });

  it("9. concurrent 10 calls via Promise.all produce unique sequential seq values 1..10", async () => {
    const matchId = await createTestMatch("concurrency-10");
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        recordBall(matchId, baseDelivery({ runsBatter: i % 6 }))
      )
    );

    const returnedSeqs = results.map((b) => b.seq).sort((a, b) => a - b);
    expect(returnedSeqs).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

    const dbBalls = await prisma.ball.findMany({
      where: { matchId },
      orderBy: { seq: "asc" },
    });
    expect(dbBalls.map((b) => b.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it("10. seq counters for two different matches are completely independent", async () => {
    const matchA = await createTestMatch("indep-a");
    const matchB = await createTestMatch("indep-b");

    await recordBall(matchA, baseDelivery());
    await recordBall(matchA, baseDelivery());
    await recordBall(matchA, baseDelivery());

    const b1 = await recordBall(matchB, baseDelivery());
    expect(b1.seq).toBe(1);

    const rowA = await prisma.match.findUnique({ where: { id: matchA } });
    const rowB = await prisma.match.findUnique({ where: { id: matchB } });
    expect(rowA?.currentSeq).toBe(3);
    expect(rowB?.currentSeq).toBe(1);
  });
});
