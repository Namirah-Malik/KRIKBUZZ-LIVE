import request from "supertest";
import { app } from "../index";
import * as aiProvider from "../lib/aiProvider";
import { signToken } from "../lib/jwt";
import { prisma } from "../lib/prisma";
import { chatRateLimiter, MAX_CHAT_LENGTH } from "../services/chatService";

process.env.JWT_SECRET = process.env.JWT_SECRET ?? "test-jwt-secret-key-for-jest";
process.env.JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN ?? "7d";

describe("Chat route (POST /api/matches/:id/chat)", () => {
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const matchId = `test-chat-${suffix}`;

  let user1Id: string;
  let user2Id: string;
  let user1Token: string;
  let user2Token: string;

  beforeAll(async () => {
    const [u1, u2] = await Promise.all([
      prisma.user.create({
        data: {
          email: `chat-u1-${suffix}@example.com`,
          passwordHash: "unused",
          name: "Chat Fan 1",
          role: "FAN",
        },
      }),
      prisma.user.create({
        data: {
          email: `chat-u2-${suffix}@example.com`,
          passwordHash: "unused",
          name: "Chat Fan 2",
          role: "FAN",
        },
      }),
    ]);

    user1Id = u1.id;
    user2Id = u2.id;
    user1Token = signToken({ userId: user1Id, role: "FAN" });
    user2Token = signToken({ userId: user2Id, role: "FAN" });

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
  });

  beforeEach(() => {
    chatRateLimiter.reset();
    jest.restoreAllMocks();
    // Default mock so no real AI API calls ever happen in the test suite.
    jest.spyOn(aiProvider, "moderateText").mockResolvedValue({ blocked: false });
  });

  afterAll(async () => {
    await prisma.chatMessage.deleteMany({
      where: { matchId },
    });
    await prisma.match.deleteMany({
      where: { id: matchId },
    });
    await prisma.user.deleteMany({
      where: { id: { in: [user1Id, user2Id] } },
    });
    await prisma.$disconnect();
  });

  it("1. valid chat message from authenticated fan returns 201 with blocked: false", async () => {
    const res = await request(app)
      .post(`/api/matches/${matchId}/chat`)
      .set("Authorization", `Bearer ${user1Token}`)
      .send({ text: "What a shot!" });

    expect(res.status).toBe(201);
    expect(res.body.id).toBeDefined();
    expect(res.body.matchId).toBe(matchId);
    expect(res.body.userId).toBe(user1Id);
    expect(res.body.text).toBe("What a shot!");
    expect(res.body.blocked).toBe(false);
  });

  it("2. no Authorization header returns 401", async () => {
    const res = await request(app)
      .post(`/api/matches/${matchId}/chat`)
      .send({ text: "Hello" });

    expect(res.status).toBe(401);
  });

  it("3. empty or whitespace-only text returns 400", async () => {
    const resEmpty = await request(app)
      .post(`/api/matches/${matchId}/chat`)
      .set("Authorization", `Bearer ${user1Token}`)
      .send({ text: "" });
    expect(resEmpty.status).toBe(400);

    const resSpaces = await request(app)
      .post(`/api/matches/${matchId}/chat`)
      .set("Authorization", `Bearer ${user1Token}`)
      .send({ text: "   \t\n  " });
    expect(resSpaces.status).toBe(400);
  });

  it("4. text exceeding max length (500 chars) returns 400", async () => {
    const res = await request(app)
      .post(`/api/matches/${matchId}/chat`)
      .set("Authorization", `Bearer ${user1Token}`)
      .send({ text: "a".repeat(MAX_CHAT_LENGTH + 1) });

    expect(res.status).toBe(400);
    expect(res.body.error).toBeDefined();
  });

  it("5. posting to a nonexistent match returns 404", async () => {
    const res = await request(app)
      .post("/api/matches/nonexistent-chat-match/chat")
      .set("Authorization", `Bearer ${user1Token}`)
      .send({ text: "Anyone here?" });

    expect(res.status).toBe(404);
  });

  it("6. sending 5 messages from the same user within 10s all succeed with 201", async () => {
    for (let i = 1; i <= 5; i++) {
      const res = await request(app)
        .post(`/api/matches/${matchId}/chat`)
        .set("Authorization", `Bearer ${user1Token}`)
        .send({ text: `Message ${i}` });
      expect(res.status).toBe(201);
    }
  });

  it("7. sending a 6th message immediately after returns 429 (not 422)", async () => {
    for (let i = 1; i <= 5; i++) {
      const res = await request(app)
        .post(`/api/matches/${matchId}/chat`)
        .set("Authorization", `Bearer ${user1Token}`)
        .send({ text: `Burst ${i}` });
      expect(res.status).toBe(201);
    }

    const sixth = await request(app)
      .post(`/api/matches/${matchId}/chat`)
      .set("Authorization", `Bearer ${user1Token}`)
      .send({ text: "Sixth message" });

    expect(sixth.status).toBe(429);
    expect(sixth.body.error).toBeDefined();
  });

  it("8. advancing mock clock past 10-second window allows user to send again (and 429s didn't count)", async () => {
    let fakeNow = 1_700_000_000_000;
    jest.spyOn(Date, "now").mockImplementation(() => fakeNow);

    for (let i = 1; i <= 5; i++) {
      const res = await request(app)
        .post(`/api/matches/${matchId}/chat`)
        .set("Authorization", `Bearer ${user1Token}`)
        .send({ text: `Window1 ${i}` });
      expect(res.status).toBe(201);
    }

    // 6th and 7th rejected with 429
    const rejected = await request(app)
      .post(`/api/matches/${matchId}/chat`)
      .set("Authorization", `Bearer ${user1Token}`)
      .send({ text: "Rejected" });
    expect(rejected.status).toBe(429);

    // Advance mock clock by 10,001 ms (no real sleep)
    fakeNow += 10_001;

    const afterWindow = await request(app)
      .post(`/api/matches/${matchId}/chat`)
      .set("Authorization", `Bearer ${user1Token}`)
      .send({ text: "After window" });
    expect(afterWindow.status).toBe(201);
  });

  it("9. a different user is NOT affected by the first user's rate limit", async () => {
    for (let i = 1; i <= 5; i++) {
      await request(app)
        .post(`/api/matches/${matchId}/chat`)
        .set("Authorization", `Bearer ${user1Token}`)
        .send({ text: `U1 ${i}` });
    }
    const u1Blocked = await request(app)
      .post(`/api/matches/${matchId}/chat`)
      .set("Authorization", `Bearer ${user1Token}`)
      .send({ text: "U1 6" });
    expect(u1Blocked.status).toBe(429);

    // User 2 can still send 5 messages independently
    for (let i = 1; i <= 5; i++) {
      const u2Res = await request(app)
        .post(`/api/matches/${matchId}/chat`)
        .set("Authorization", `Bearer ${user2Token}`)
        .send({ text: `U2 ${i}` });
      expect(u2Res.status).toBe(201);
    }
  });

  it("10. CONCURRENCY: 7 simultaneous messages from same user yield exactly 5 x 201 and 2 x 429", async () => {
    const responses = await Promise.all(
      Array.from({ length: 7 }, (_, i) =>
        request(app)
          .post(`/api/matches/${matchId}/chat`)
          .set("Authorization", `Bearer ${user1Token}`)
          .send({ text: `Concurrent ${i + 1}` })
      )
    );

    const status201Count = responses.filter((r) => r.status === 201).length;
    const status429Count = responses.filter((r) => r.status === 429).length;

    expect(status201Count).toBe(5);
    expect(status429Count).toBe(2);
  });

  it("11. blocked message returns 422 and persists row with blocked: true for audit", async () => {
    jest
      .spyOn(aiProvider, "moderateText")
      .mockResolvedValueOnce({ blocked: true, reason: "harassment" });

    const blockedText = `Abusive test ${Date.now()}`;
    const res = await request(app)
      .post(`/api/matches/${matchId}/chat`)
      .set("Authorization", `Bearer ${user1Token}`)
      .send({ text: blockedText });

    expect(res.status).toBe(422);
    expect(res.body.error).toBeDefined();

    // Row is persisted with blocked: true (audit trail), excluded from visible (blocked: false) queries
    const stored = await prisma.chatMessage.findFirst({
      where: { matchId, userId: user1Id, text: blockedText },
    });
    expect(stored).not.toBeNull();
    expect(stored?.blocked).toBe(true);

    const visible = await prisma.chatMessage.findMany({
      where: { matchId, text: blockedText, blocked: false },
    });
    expect(visible).toHaveLength(0);
  });

  it("12. clean message allowed by moderateText() returns 201 with blocked: false", async () => {
    const cleanRes = await request(app)
      .post(`/api/matches/${matchId}/chat`)
      .set("Authorization", `Bearer ${user1Token}`)
      .send({ text: "Awesome bowling spell!" });

    expect(cleanRes.status).toBe(201);
    expect(cleanRes.body.blocked).toBe(false);
  });

  it("13. if moderateText() throws unexpectedly, postChatMessage fails open with 201 and blocked: false", async () => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    jest
      .spyOn(aiProvider, "moderateText")
      .mockRejectedValueOnce(new Error("Unexpected provider crash"));

    const res = await request(app)
      .post(`/api/matches/${matchId}/chat`)
      .set("Authorization", `Bearer ${user1Token}`)
      .send({ text: "Should fail open" });

    expect(res.status).toBe(201);
    expect(res.body.blocked).toBe(false);
  });

  it("14. rate limiter runs BEFORE moderateText() so 429 requests never call AI", async () => {
    const modSpy = jest
      .spyOn(aiProvider, "moderateText")
      .mockResolvedValue({ blocked: false });

    for (let i = 1; i <= 5; i++) {
      const ok = await request(app)
        .post(`/api/matches/${matchId}/chat`)
        .set("Authorization", `Bearer ${user1Token}`)
        .send({ text: `Order check ${i}` });
      expect(ok.status).toBe(201);
    }
    expect(modSpy).toHaveBeenCalledTimes(5);

    const rateLimited = await request(app)
      .post(`/api/matches/${matchId}/chat`)
      .set("Authorization", `Bearer ${user1Token}`)
      .send({ text: "Order check 6" });
    expect(rateLimited.status).toBe(429);
    // Still 5 — moderateText was NOT called for the 429 request
    expect(modSpy).toHaveBeenCalledTimes(5);
  });
});
