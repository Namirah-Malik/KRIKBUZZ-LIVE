import {
  answerMatchQuestion,
  generateCommentary,
  moderateText,
} from "./aiProvider";

describe("aiProvider.moderateText", () => {
  const originalFetch = globalThis.fetch;
  const originalGeminiKey = process.env.GEMINI_API_KEY;
  const originalGeminiAskKey = process.env.GEMINI_API_KEY_ASK;
  const originalGroqKey = process.env.GROQ_API_KEY;

  beforeEach(() => {
    process.env.GEMINI_API_KEY = "mock-gemini-key";
    delete process.env.GEMINI_API_KEY_ASK;
    delete process.env.GROQ_API_KEY;
    jest.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalGeminiKey === undefined) {
      delete process.env.GEMINI_API_KEY;
    } else {
      process.env.GEMINI_API_KEY = originalGeminiKey;
    }
    if (originalGeminiAskKey === undefined) {
      delete process.env.GEMINI_API_KEY_ASK;
    } else {
      process.env.GEMINI_API_KEY_ASK = originalGeminiAskKey;
    }
    if (originalGroqKey === undefined) {
      delete process.env.GROQ_API_KEY;
    } else {
      process.env.GROQ_API_KEY = originalGroqKey;
    }
  });

  it("1. returns { blocked: true, reason } when provider classifies text as abusive", async () => {
    globalThis.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    blocked: true,
                    reason: "harassment",
                  }),
                },
              ],
            },
          },
        ],
      }),
    }) as unknown as typeof fetch;

    const result = await moderateText("abusive test message");
    expect(result).toEqual({ blocked: true, reason: "harassment" });
  });

  it("2. returns { blocked: false } on a clean classification", async () => {
    globalThis.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    blocked: false,
                    reason: "clean",
                  }),
                },
              ],
            },
          },
        ],
      }),
    }) as unknown as typeof fetch;

    const result = await moderateText("Great six by Kohli!");
    expect(result).toEqual({ blocked: false });
  });

  it("3. fails open ({ blocked: false }) and logs error on network timeout/abort", async () => {
    const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    const abortErr = new Error("The operation was aborted");
    abortErr.name = "AbortError";

    globalThis.fetch = jest.fn().mockRejectedValue(abortErr) as unknown as typeof fetch;

    const result = await moderateText("hello");
    expect(result).toEqual({ blocked: false });
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });

  it("4. fails open ({ blocked: false }) on malformed/unparseable JSON response", async () => {
    const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});

    globalThis.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [{ text: "not valid json at all {" }],
            },
          },
        ],
      }),
    }) as unknown as typeof fetch;

    const result = await moderateText("hello");
    expect(result).toEqual({ blocked: false });
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });

  it("5. fails open ({ blocked: false }) on HTTP error status from provider", async () => {
    const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});

    globalThis.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 429,
    }) as unknown as typeof fetch;

    const result = await moderateText("hello");
    expect(result).toEqual({ blocked: false });
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });

  it("6. generateCommentary() returns generated line on mocked Gemini success", async () => {
    globalThis.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [{ text: "Crisp boundary through extra cover!" }],
            },
          },
        ],
      }),
    }) as unknown as typeof fetch;

    const line = await generateCommentary({
      seq: 1,
      innings: 1,
      overNumber: 0,
      ballInOver: 1,
      batsman: "Aarav Kulkarni",
      bowler: "Liam Mercer",
      runsBatter: 4,
      extrasType: "NONE",
      extrasRuns: 0,
      isLegal: true,
      isWicket: false,
      wicketType: null,
      commentary: null,
    });

    expect(line).toBe("Crisp boundary through extra cover!");
  });

  it("7. generateCommentary() rejects on timeout/error (caller handles fallback)", async () => {
    const abortErr = new Error("The operation was aborted");
    abortErr.name = "AbortError";
    globalThis.fetch = jest.fn().mockRejectedValue(abortErr) as unknown as typeof fetch;

    await expect(
      generateCommentary({
        seq: 2,
        innings: 1,
        overNumber: 0,
        ballInOver: 2,
        batsman: "Aarav Kulkarni",
        bowler: "Liam Mercer",
        runsBatter: 0,
        extrasType: "NONE",
        extrasRuns: 0,
        isLegal: true,
        isWicket: false,
        wicketType: null,
        commentary: null,
      })
    ).rejects.toThrow("The operation was aborted");
  });

  it("8. answerMatchQuestion() uses GEMINI_API_KEY_ASK when configured", async () => {
    process.env.GEMINI_API_KEY = "shared-commentary-key";
    process.env.GEMINI_API_KEY_ASK = "dedicated-ask-key";

    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          candidates: [
            {
              content: {
                role: "model",
                parts: [{ functionCall: { name: "getWicketCount", args: {} } }],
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
                parts: [{ text: "2 wickets have fallen." }],
              },
            },
          ],
        }),
      });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const answer = await answerMatchQuestion("nonexistent-match", "How many wickets?");
    expect(answer).toBe("2 wickets have fallen.");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const call of fetchMock.mock.calls) {
      expect(call[1]?.headers?.["x-goog-api-key"]).toBe("dedicated-ask-key");
    }
  });

  it("9. answerMatchQuestion() falls back to GEMINI_API_KEY when GEMINI_API_KEY_ASK is unset", async () => {
    process.env.GEMINI_API_KEY = "fallback-gemini-key";
    delete process.env.GEMINI_API_KEY_ASK;

    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          candidates: [
            {
              content: {
                role: "model",
                parts: [{ functionCall: { name: "getWicketCount", args: {} } }],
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
                parts: [{ text: "0 wickets so far." }],
              },
            },
          ],
        }),
      });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const answer = await answerMatchQuestion("nonexistent-match", "How many wickets?");
    expect(answer).toBe("0 wickets so far.");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const call of fetchMock.mock.calls) {
      expect(call[1]?.headers?.["x-goog-api-key"]).toBe("fallback-gemini-key");
    }
  });

  it("10. answerMatchQuestion() falls back to Groq tool calling when Gemini fails (e.g. 429 quota)", async () => {
    process.env.GEMINI_API_KEY = "exhausted-gemini-key";
    process.env.GROQ_API_KEY = "mock-groq-key";
    jest.spyOn(console, "error").mockImplementation(() => {});

    const fetchMock = jest
      .fn()
      // 1st call: Gemini returns 429 quota exceeded
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
      })
      // 2nd call: Groq responds with a tool call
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
                    id: "call_groq_1",
                    type: "function",
                    function: {
                      name: "getWicketCount",
                      arguments: "{}",
                    },
                  },
                ],
              },
            },
          ],
        }),
      })
      // 3rd call: Groq produces final grounded answer after tool result
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                role: "assistant",
                content: "Groq fallback: 0 wickets have fallen.",
              },
            },
          ],
        }),
      });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const answer = await answerMatchQuestion("nonexistent-match", "How many wickets?");
    expect(answer).toBe("Groq fallback: 0 wickets have fallen.");
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[0][0]).toContain("generativelanguage.googleapis.com");
    expect(fetchMock.mock.calls[1][0]).toBe(
      "https://api.groq.com/openai/v1/chat/completions"
    );
    expect(fetchMock.mock.calls[1][1]?.headers?.Authorization).toBe(
      "Bearer mock-groq-key"
    );
    const groqFollowupBody = JSON.parse(fetchMock.mock.calls[2][1]?.body as string);
    expect(groqFollowupBody.messages.some((m: { role: string }) => m.role === "tool")).toBe(
      true
    );
  });

  it("11. answerMatchQuestion() works with GROQ_API_KEY alone when Gemini keys are unset", async () => {
    delete process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY_ASK;
    process.env.GROQ_API_KEY = "only-groq-key";

    const fetchMock = jest
      .fn()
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
                    id: "call_groq_2",
                    type: "function",
                    function: {
                      name: "getWicketCount",
                      arguments: "{}",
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
          choices: [
            {
              message: {
                role: "assistant",
                content: "Groq only: 0 wickets.",
              },
            },
          ],
        }),
      });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const answer = await answerMatchQuestion("nonexistent-match", "How many wickets?");
    expect(answer).toBe("Groq only: 0 wickets.");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toBe(
      "https://api.groq.com/openai/v1/chat/completions"
    );
  });
});
