import request from "supertest";
import { app } from "../index";
import { prisma } from "../lib/prisma";

describe("Leaderboard route (GET /api/matches/:id/leaderboard)", () => {
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const matchId = `test-lb-${suffix}`;
  const tieMatchId = `test-lb-tie-${suffix}`;
  const emptyMatchId = `test-lb-empty-${suffix}`;
  const createdUserIds: string[] = [];
  let u1Id: string;
  let u2Id: string;
  let u3Id: string;

  async function createUser(label: string, name: string) {
    const u = await prisma.user.create({
      data: {
        email: `lb-${label}-${suffix}@example.com`,
        passwordHash: "unused",
        name,
        role: "FAN",
      },
    });
    createdUserIds.push(u.id);
    return u;
  }

  beforeAll(async () => {
    await prisma.match.createMany({
      data: [
        { id: matchId, status: "LIVE", teamA: "India", teamB: "Australia", oversLimit: 20, currentInnings: 1, currentSeq: 0 },
        { id: tieMatchId, status: "LIVE", teamA: "India", teamB: "England", oversLimit: 20, currentInnings: 1, currentSeq: 0 },
        { id: emptyMatchId, status: "SCHEDULED", teamA: "India", teamB: "New Zealand", oversLimit: 20, currentInnings: 1, currentSeq: 0 },
      ],
    });

    const [u1, u2, u3] = await Promise.all([
      createUser("u1", "Alice"),
      createUser("u2", "Bob"),
      createUser("u3", "Charlie"),
    ]);
    u1Id = u1.id;
    u2Id = u2.id;
    u3Id = u3.id;

    await prisma.leaderboard.createMany({
      data: [
        { matchId, userId: u1.id, totalPoints: 10 },
        { matchId, userId: u2.id, totalPoints: 23 },
        { matchId, userId: u3.id, totalPoints: 3 },
      ],
    });

    await prisma.leaderboard.createMany({
      data: [
        { matchId: tieMatchId, userId: u1.id, totalPoints: 20 },
        { matchId: tieMatchId, userId: u2.id, totalPoints: 20 },
        { matchId: tieMatchId, userId: u3.id, totalPoints: 10 },
      ],
    });
  });

  afterAll(async () => {
    await prisma.leaderboard.deleteMany({
      where: { matchId: { in: [matchId, tieMatchId, emptyMatchId] } },
    });
    await prisma.match.deleteMany({
      where: { id: { in: [matchId, tieMatchId, emptyMatchId] } },
    });
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({
        where: { id: { in: createdUserIds } },
      });
    }
    await prisma.$disconnect();
  });

  it("1. returns 3 scored users sorted descending with ranks 1, 2, 3", async () => {
    const res = await request(app).get(`/api/matches/${matchId}/leaderboard`);
    expect(res.status).toBe(200);
    expect(res.body.leaderboard).toEqual([
      { userId: u2Id, name: "Bob", totalPoints: 23, rank: 1 },
      { userId: u1Id, name: "Alice", totalPoints: 10, rank: 2 },
      { userId: u3Id, name: "Charlie", totalPoints: 3, rank: 3 },
    ]);
  });

  it("2. uses standard competition ranking (1, 1, 3) when two users tie for top score", async () => {
    const res = await request(app).get(`/api/matches/${tieMatchId}/leaderboard`);
    expect(res.status).toBe(200);
    expect(res.body.leaderboard).toHaveLength(3);
    expect(res.body.leaderboard.map((e: { rank: number }) => e.rank)).toEqual([1, 1, 3]);
    expect(res.body.leaderboard.map((e: { totalPoints: number }) => e.totalPoints)).toEqual([20, 20, 10]);
  });

  it("3. match with zero leaderboard rows returns 200 with empty array", async () => {
    const res = await request(app).get(`/api/matches/${emptyMatchId}/leaderboard`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ leaderboard: [] });
  });

  it("4. nonexistent match id returns 404", async () => {
    const res = await request(app).get("/api/matches/nonexistent-lb-match/leaderboard");
    expect(res.status).toBe(404);
  });

  it("5. response does not include user email anywhere in payload", async () => {
    const res = await request(app).get(`/api/matches/${matchId}/leaderboard`);
    expect(res.status).toBe(200);
    expect(res.text).not.toContain("@example.com");
    expect(res.text).not.toContain("email");
  });
});
