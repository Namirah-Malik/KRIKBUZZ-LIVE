import { generateCommentary, moderateText } from "./aiProvider";

describe("aiProvider.moderateText", () => {
  const originalFetch = globalThis.fetch;
  const originalGeminiKey = process.env.GEMINI_API_KEY;
  const originalGroqKey = process.env.GROQ_API_KEY;

  beforeEach(() => {
    process.env.GEMINI_API_KEY = "mock-gemini-key";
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
});
