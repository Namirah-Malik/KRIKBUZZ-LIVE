import request from "supertest";
import { app } from "../index";
import { prisma } from "../lib/prisma";
import { recordBall } from "./ballService";
import { simulateNextBall } from "./deliveryGenerator";
import { generateInningsSummary } from "./inningsSummaryService";

describe("Innings Summary (service, trigger hook, and GET endpoint)", () => {
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const unitMatchId = `test-summary-unit-${suffix}`;
  const triggerMatchId = `test-summary-trigger-${suffix}`;

  const originalFetch = globalThis.fetch;
  const originalGeminiKey = process.env.GEMINI_API_KEY;
  const originalGeminiAskKey = process.env.GEMINI_API_KEY_ASK;
  const originalGroqKey = process.env.GROQ_API_KEY;

  beforeAll(async () => {
    await prisma.match.createMany({
      data: [
        {
          id: unitMatchId,
          status: "LIVE",
          teamA: "India",
          teamB: "Australia",
          oversLimit: 1,
          currentInnings: 1,
          currentSeq: 0,
        },
        {
          id: triggerMatchId,
          status: "LIVE",
          teamA: "India",
          teamB: "Australia",
          oversLimit: 1,
          currentInnings: 1,
          currentSeq: 0,
        },
      ],
    });

    await recordBall(unitMatchId, {
      batsman: "Aarav Kulkarni",
      bowler: "Liam Mercer",
      runsBatter: 6,
      extrasType: "NONE",
      extrasRuns: 0,
      isWicket: false,
    });
    await recordBall(unitMatchId, {
      batsman: "Aarav Kulkarni",
      bowler: "Liam Mercer",
      runsBatter: 0,
      extrasType: "NONE",
      extrasRuns: 0,
      isWicket: true,
      wicketType: "bowled",
    });
  });

  beforeEach(() => {
    process.env.GEMINI_API_KEY = "mock-gemini-key";
    delete process.env.GEMINI_API_KEY_ASK;
    delete process.env.GROQ_API_KEY;
    jest.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalGeminiKey;
    if (originalGeminiAskKey === undefined) delete process.env.GEMINI_API_KEY_ASK;
    else process.env.GEMINI_API_KEY_ASK = originalGeminiAskKey;
    if (originalGroqKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = originalGroqKey;
  });

  afterAll(async () => {
    await prisma.inningsSummary.deleteMany({
      where: { matchId: { in: [unitMatchId, triggerMatchId] } },
    });
    await prisma.ball.deleteMany({
      where: { matchId: { in: [unitMatchId, triggerMatchId] } },
    });
    await prisma.match.deleteMany({
      where: { id: { in: [unitMatchId, triggerMatchId] } },
    });
  });

  it("1. generateInningsSummary() uses Gemini tool calling on success", async () => {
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
                      name: "getCurrentScoreboard",
                      args: { innings: 1 },
                    },
                  },
                ],
              },
            },
          ],
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          candidates: [
            {
              content: {
                role: "model",
                parts: [
                  {
                    text: "India finished innings 1 at 6/1 in 0.2 overs, led by Aarav Kulkarni.",
                  },
                ],
              },
            },
          ],
        }),
      });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const summary = await generateInningsSummary(unitMatchId, 1);
    expect(summary).toContain("6/1");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("2. generateInningsSummary() falls back to Groq tool calling when Gemini fails", async () => {
    process.env.GROQ_API_KEY = "mock-groq-key";
    jest.spyOn(console, "error").mockImplementation(() => {});

    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 429 })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                role: "assistant",
                content: null,
                tool_calls: [
                  {
                    id: "call_1",
                    type: "function",
                    function: { name: "getTopScorer", arguments: '{"innings":1}' },
                  },
                ],
              },
            },
          ],
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                role: "assistant",
                content: "Groq summary: Aarav Kulkarni top-scored with 6 runs.",
              },
            },
          ],
        }),
      });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const summary = await generateInningsSummary(unitMatchId, 1);
    expect(summary).toBe("Groq summary: Aarav Kulkarni top-scored with 6 runs.");
  });

  it("3. generateInningsSummary() rejects ungrounded AI response and falls back to template", async () => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    jest.spyOn(console, "warn").mockImplementation(() => {});

    // Gemini returns text directly WITHOUT calling any tool -> must be rejected!
    globalThis.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              role: "model",
              parts: [{ text: "Invented stats: India scored 220/3." }],
            },
          },
        ],
      }),
    }) as unknown as typeof fetch;

    const summary = await generateInningsSummary(unitMatchId, 1);
    expect(summary).not.toContain("220/3");
    expect(summary).toContain("Innings 1: India scored 6/1 in 0.2 overs.");
    expect(summary).toContain("Aarav Kulkarni (6)");
    expect(summary).toContain("Liam Mercer (1 wicket)");
  });

  it("4. generateInningsSummary() falls back to template when both Gemini and Groq fail", async () => {
    process.env.GROQ_API_KEY = "mock-groq-key";
    jest.spyOn(console, "error").mockImplementation(() => {});
    jest.spyOn(console, "warn").mockImplementation(() => {});

    globalThis.fetch = jest
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 500 })
      .mockResolvedValueOnce({ ok: false, status: 503 }) as unknown as typeof fetch;

    const summary = await generateInningsSummary(unitMatchId, 1);
    expect(summary).toContain("Innings 1: India scored 6/1 in 0.2 overs.");
  });

  it("5. GET summary returns 404 before innings completes and for nonexistent match", async () => {
    const res1 = await request(app).get(
      `/api/matches/${triggerMatchId}/innings/1/summary`
    );
    expect(res1.status).toBe(404);

    const res2 = await request(app).get(
      "/api/matches/nonexistent-match-xyz/innings/1/summary"
    );
    expect(res2.status).toBe(404);
  });

  it("6. Completing an innings via simulateNextBall() automatically triggers and persists summary, then GET returns 200", async () => {
    delete process.env.GEMINI_API_KEY;
    delete process.env.GROQ_API_KEY;
    jest.spyOn(console, "warn").mockImplementation(() => {});

    // Record 6 legal balls directly to complete oversLimit=1 for innings 1.
    for (let i = 0; i < 6; i++) {
      await recordBall(triggerMatchId, {
        batsman: "Aarav Kulkarni",
        bowler: "Liam Mercer",
        runsBatter: 1,
        extrasType: "NONE",
        extrasRuns: 0,
        isWicket: false,
      });
    }

    // Calling simulateNextBall() detects innings 1 ended, increments to 2, and fires summary hook.
    const nextBall = await simulateNextBall(triggerMatchId);
    expect(nextBall.innings).toBe(2);

    // Poll briefly for the fire-and-forget async summary write to complete.
    let saved: { summary: string } | null = null;
    for (let i = 0; i < 20; i++) {
      saved = await prisma.inningsSummary.findUnique({
        where: { matchId_innings: { matchId: triggerMatchId, innings: 1 } },
        select: { summary: true },
      });
      if (saved) break;
      await new Promise((r) => setTimeout(r, 50));
    }

    expect(saved).not.toBeNull();
    expect(saved!.summary).toContain("Innings 1: India scored 6/0 in 1.0 overs.");

    const getRes = await request(app).get(
      `/api/matches/${triggerMatchId}/innings/1/summary`
    );
    expect(getRes.status).toBe(200);
    expect(getRes.body.summary).toBe(saved!.summary);
  });
});
