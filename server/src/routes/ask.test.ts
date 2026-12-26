import request from "supertest";
import { app } from "../index";
import { UNABLE_TO_ANSWER_MESSAGE } from "../lib/aiProvider";
import { signToken } from "../lib/jwt";
import { prisma } from "../lib/prisma";
import { recordBall } from "../services/ballService";

process.env.JWT_SECRET = process.env.JWT_SECRET ?? "test-jwt-secret-key-for-jest";
process.env.JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN ?? "7d";

describe("Ask the Match route (POST /api/matches/:id/ask)", () => {
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const matchId = `test-ask-${suffix}`;
  const fanToken = signToken({ userId: "ask-fan-1", role: "FAN" });

  const originalFetch = globalThis.fetch;
  const originalGeminiKey = process.env.GEMINI_API_KEY;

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
      runsBatter: 4,
      extrasType: "NONE",
      extrasRuns: 0,
      isWicket: false,
    });
  });

  beforeEach(() => {
    process.env.GEMINI_API_KEY = "mock-gemini-key";
    jest.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalGeminiKey === undefined) {
      delete process.env.GEMINI_API_KEY;
    } else {
      process.env.GEMINI_API_KEY = originalGeminiKey;
    }
  });

  afterAll(async () => {
    await prisma.ball.deleteMany({ where: { matchId } });
    await prisma.match.deleteMany({ where: { id: matchId } });
    await prisma.$disconnect();
  });

  it("5. tool call retrieves real DB data and final answer reflects that exact data", async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          candidates: [
            {
              content: {
                role: "model",
                parts: [{ functionCall: { name: "getTopScorer", args: {} } }],
              },
            },
          ],
        }),
      })
      .mockImplementationOnce(async (_url: string, init: RequestInit) => {
        // Verify the real DB result (Aarav Kulkarni, 10 runs) was sent back to Gemini
        const body = JSON.parse(String(init.body)) as {
          contents: Array<{
            parts: Array<{ functionResponse?: { response?: { result?: { batsman: string; runs: number } } } }>;
          }>;
        };
        const toolResult = body.contents[2].parts[0].functionResponse?.response?.result;
        return {
          ok: true,
          json: async () => ({
            candidates: [
              {
                content: {
                  role: "model",
                  parts: [
                    {
                      text: `${toolResult?.batsman} is the top scorer with ${toolResult?.runs} runs.`,
                    },
                  ],
                },
              },
            ],
          }),
        };
      });

    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await request(app)
      .post(`/api/matches/${matchId}/ask`)
      .set("Authorization", `Bearer ${fanToken}`)
      .send({ question: "Who is the top scorer?" });

    expect(res.status).toBe(200);
    expect(res.body.answer).toContain("Aarav Kulkarni");
    expect(res.body.answer).toContain("10");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("6. tool returning null causes answer to report unavailable information", async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          candidates: [
            {
              content: {
                role: "model",
                parts: [
                  {
                    functionCall: {
                      name: "getBatsmanRuns",
                      args: { batsmanName: "Mystery Player" },
                    },
                  },
                ],
              },
            },
          ],
        }),
      })
      .mockImplementationOnce(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as {
          contents: Array<{
            parts: Array<{ functionResponse?: { response?: { result?: unknown } } }>;
          }>;
        };
        const toolResult = body.contents[2].parts[0].functionResponse?.response?.result;
        expect(toolResult).toBeNull();
        return {
          ok: true,
          json: async () => ({
            candidates: [
              {
                content: {
                  role: "model",
                  parts: [{ text: "No data is available for Mystery Player in this match." }],
                },
              },
            ],
          }),
        };
      });

    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await request(app)
      .post(`/api/matches/${matchId}/ask`)
      .set("Authorization", `Bearer ${fanToken}`)
      .send({ question: "How many runs did Mystery Player score?" });

    expect(res.status).toBe(200);
    expect(res.body.answer).toContain("No data is available");
  });

  it("7. CRITICAL: rejects ungrounded response when Gemini answers WITHOUT calling any tool", async () => {
    jest.spyOn(console, "warn").mockImplementation(() => {});
    globalThis.fetch = jest.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              role: "model",
              parts: [{ text: "Virat Kohli scored 82 runs off 53 balls." }],
            },
          },
        ],
      }),
    }) as unknown as typeof fetch;

    const res = await request(app)
      .post(`/api/matches/${matchId}/ask`)
      .set("Authorization", `Bearer ${fanToken}`)
      .send({ question: "Who is the top scorer?" });

    expect(res.status).toBe(200);
    expect(res.body.answer).toBe(UNABLE_TO_ANSWER_MESSAGE);
    expect(res.body.answer).not.toContain("Virat Kohli");
  });

  it("8. timeout/network failure returns 200 with unable-to-answer fallback", async () => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    const abortErr = new Error("The operation was aborted");
    abortErr.name = "AbortError";
    globalThis.fetch = jest.fn().mockRejectedValue(abortErr) as unknown as typeof fetch;

    const res = await request(app)
      .post(`/api/matches/${matchId}/ask`)
      .set("Authorization", `Bearer ${fanToken}`)
      .send({ question: "What is the score?" });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ answer: UNABLE_TO_ANSWER_MESSAGE });
  });

  it("9. no Authorization header returns 401", async () => {
    const res = await request(app)
      .post(`/api/matches/${matchId}/ask`)
      .send({ question: "Who is the top scorer?" });

    expect(res.status).toBe(401);
  });

  it("10. empty question body returns 400", async () => {
    const res = await request(app)
      .post(`/api/matches/${matchId}/ask`)
      .set("Authorization", `Bearer ${fanToken}`)
      .send({ question: "   " });

    expect(res.status).toBe(400);
  });

  it("11. question for nonexistent match returns 404", async () => {
    const res = await request(app)
      .post("/api/matches/nonexistent-ask-match/ask")
      .set("Authorization", `Bearer ${fanToken}`)
      .send({ question: "Who is the top scorer?" });

    expect(res.status).toBe(404);
  });
});
