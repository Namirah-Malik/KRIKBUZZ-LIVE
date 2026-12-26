import { prisma } from "../lib/prisma";
import { recordBall } from "./ballService";
import {
  getBatsmanRuns,
  getBowlerFigures,
  getTopScorer,
} from "./matchQueryService";

describe("matchQueryService", () => {
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const matchId = `test-mq-${suffix}`;
  const emptyMatchId = `test-mq-empty-${suffix}`;

  beforeAll(async () => {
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

    // Known sequence:
    // Aarav: 4 + 6 = 10 runs; Liam: 4 + 1(wide) + 6 + 0(W) = 11 runs conceded, 1 wicket, 3 legal balls
    // Rohan: 2 runs; Ethan: 2 + 1(noball) + 2(bye) = 3 runs conceded (byes excluded), 0 wickets, 2 legal balls
    await recordBall(matchId, {
      batsman: "Aarav Kulkarni",
      bowler: "Liam Mercer",
      runsBatter: 4,
      extrasType: "NONE",
      extrasRuns: 0,
      isWicket: false,
    });
    await recordBall(matchId, {
      batsman: "Aarav Kulkarni",
      bowler: "Liam Mercer",
      runsBatter: 0,
      extrasType: "WIDE",
      extrasRuns: 1,
      isWicket: false,
    });
    await recordBall(matchId, {
      batsman: "Aarav Kulkarni",
      bowler: "Liam Mercer",
      runsBatter: 6,
      extrasType: "NONE",
      extrasRuns: 0,
      isWicket: false,
    });
    await recordBall(matchId, {
      batsman: "Aarav Kulkarni",
      bowler: "Liam Mercer",
      runsBatter: 0,
      extrasType: "NONE",
      extrasRuns: 0,
      isWicket: true,
      wicketType: "bowled",
    });
    await recordBall(matchId, {
      batsman: "Rohan Deshmukh",
      bowler: "Ethan Brooks",
      runsBatter: 2,
      extrasType: "NONE",
      extrasRuns: 0,
      isWicket: false,
    });
    await recordBall(matchId, {
      batsman: "Rohan Deshmukh",
      bowler: "Ethan Brooks",
      runsBatter: 0,
      extrasType: "NOBALL",
      extrasRuns: 1,
      isWicket: false,
    });
    await recordBall(matchId, {
      batsman: "Rohan Deshmukh",
      bowler: "Ethan Brooks",
      runsBatter: 0,
      extrasType: "BYE",
      extrasRuns: 2,
      isWicket: false,
    });
  });

  afterAll(async () => {
    await prisma.ball.deleteMany({
      where: { matchId: { in: [matchId, emptyMatchId] } },
    });
    await prisma.match.deleteMany({
      where: { id: { in: [matchId, emptyMatchId] } },
    });
    await prisma.$disconnect();
  });

  it("1. getTopScorer() returns correct batsman and total runs for known balls", async () => {
    const top = await getTopScorer(matchId);
    expect(top).toEqual({
      batsman: "Aarav Kulkarni",
      runs: 10,
    });
  });

  it("2. getTopScorer() on a match with zero balls returns null", async () => {
    const top = await getTopScorer(emptyMatchId);
    expect(top).toBeNull();
  });

  it("3. getBatsmanRuns() for a batsman who never batted returns null, NOT 0", async () => {
    const runs = await getBatsmanRuns(matchId, "Nonexistent Player");
    expect(runs).toBeNull();
  });

  it("4. getBowlerFigures() returns exact wickets, runsConceded, and legalBallsBowled across mixed deliveries", async () => {
    const liam = await getBowlerFigures(matchId, "Liam Mercer");
    expect(liam).toEqual({
      bowler: "Liam Mercer",
      wickets: 1,
      runsConceded: 11,
      legalBallsBowled: 3,
      oversDisplay: "0.3",
    });

    const ethan = await getBowlerFigures(matchId, "Ethan Brooks");
    expect(ethan).toEqual({
      bowler: "Ethan Brooks",
      wickets: 0,
      runsConceded: 3,
      legalBallsBowled: 2,
      oversDisplay: "0.2",
    });
  });
});
