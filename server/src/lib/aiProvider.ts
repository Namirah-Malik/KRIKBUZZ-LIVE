import type { BallRecord } from "../services/ballService";
import {
  getBatsmanRuns,
  getBowlerFigures,
  getCurrentScoreboard,
  getTopScorer,
  getTopWicketTaker,
  getWicketCount,
} from "../services/matchQueryService";

export interface ModerationResult {
  blocked: boolean;
  reason?: string;
}

const MODERATION_TIMEOUT_MS = 10000;

const MODERATION_SYSTEM_PROMPT = [
  "You are a content moderation classifier for a live cricket fan chat.",
  "Classify whether the user's message contains abusive or harmful content",
  "(hate speech, harassment, threats, slurs, or severe profanity).",
  'Respond with ONLY a single JSON object: {"blocked": boolean, "reason": string}.',
  'If safe, respond {"blocked": false, "reason": "clean"}.',
].join(" ");

function isConfiguredKey(key: string | undefined): key is string {
  return Boolean(key && key.trim() !== "" && key !== "your_key_here");
}

function parseModerationJson(rawText: string): ModerationResult {
  const cleaned = rawText
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/, "");
  const parsed = JSON.parse(cleaned) as { blocked?: unknown; reason?: unknown };
  if (typeof parsed !== "object" || parsed === null || typeof parsed.blocked !== "boolean") {
    throw new Error("Malformed moderation JSON: missing boolean 'blocked'");
  }
  return parsed.blocked
    ? {
        blocked: true,
        reason: typeof parsed.reason === "string" && parsed.reason.trim()
          ? parsed.reason.trim()
          : "policy_violation",
      }
    : { blocked: false };
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = MODERATION_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function moderateWithGemini(
  text: string,
  apiKey: string
): Promise<ModerationResult> {
  const url =
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent";
  const res = await fetchWithTimeout(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: MODERATION_SYSTEM_PROMPT }] },
      contents: [{ role: "user", parts: [{ text }] }],
      generationConfig: {
        temperature: 0,
        responseMimeType: "application/json",
      },
    }),
  });

  if (!res.ok) {
    throw new Error(`Gemini HTTP ${res.status}`);
  }

  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const content = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (typeof content !== "string") {
    throw new Error("Gemini response missing candidate text");
  }
  return parseModerationJson(content);
}
async function moderateWithGroq(
  text: string,
  apiKey: string
): Promise<ModerationResult> {
  const res = await fetchWithTimeout(
    "https://api.groq.com/openai/v1/chat/completions",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: "llama-3.1-8b-instant",
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: MODERATION_SYSTEM_PROMPT },
          { role: "user", content: text },
        ],
      }),
    }
  );

  if (!res.ok) {
    throw new Error(`Groq HTTP ${res.status}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = data.choices?.[0]?.message?.content;
  if (typeof content !== "string") {
    throw new Error("Groq response missing message content");
  }
  return parseModerationJson(content);
}

/**
 * Moderates chat text using Gemini (primary) and Groq (fallback).
 * Always fails open (`{ blocked: false }`) on timeout, network/HTTP errors,
 * or malformed responses so AI outages never block core chat.
 */
export async function moderateText(text: string): Promise<ModerationResult> {
  const geminiKey = process.env.GEMINI_API_KEY;
  const groqKey = process.env.GROQ_API_KEY;

  if (isConfiguredKey(geminiKey)) {
    try {
      return await moderateWithGemini(text, geminiKey);
    } catch (err) {
      console.error("AI moderation primary provider (Gemini) failed:", err);
    }
  }

  if (isConfiguredKey(groqKey)) {
    try {
      return await moderateWithGroq(text, groqKey);
    } catch (err) {
      console.error(
        "AI moderation fallback provider (Groq) failed:",
        err instanceof Error ? err.message : err
      );
    }
  }

  return { blocked: false };
}

const COMMENTARY_SYSTEM_PROMPT = [
  "You are a concise cricket commentator.",
  "Write ONE short commentary line (under 20 words) describing ONLY the provided delivery facts.",
  "Do NOT invent match scores, targets, overs remaining, or player history not in the input.",
  "Return plain text only (no quotes or markdown).",
].join(" ");

/**
 * Generates one short line of AI commentary from `ball`'s own recorded fields.
 * Throws on missing key, timeout, HTTP error, or empty response so the caller
 * can decide when to fall back to `templateCommentary()`.
 */
export async function generateCommentary(ball: BallRecord): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!isConfiguredKey(apiKey)) {
    throw new Error("GEMINI_API_KEY is not configured");
  }

  const facts = [
    `Over ${ball.overNumber}.${ball.ballInOver}`,
    `Bowler: ${ball.bowler}`,
    `Batsman: ${ball.batsman}`,
    `Batter runs: ${ball.runsBatter}`,
    `Extras: ${ball.extrasType} (${ball.extrasRuns})`,
    `Legal: ${ball.isLegal}`,
    `Wicket: ${ball.isWicket}${ball.wicketType ? ` (${ball.wicketType})` : ""}`,
  ].join(", ");

  const url =
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent";
  const res = await fetchWithTimeout(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: COMMENTARY_SYSTEM_PROMPT }] },
      contents: [{ role: "user", parts: [{ text: facts }] }],
      generationConfig: {
        temperature: 0.4,
      },
    }),
  });

  if (!res.ok) {
    throw new Error(`Gemini HTTP ${res.status}`);
  }

  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
  if (!text) {
    throw new Error("Gemini commentary response missing text");
  }

  return text;
}

export const UNABLE_TO_ANSWER_MESSAGE =
  "I'm not able to answer that right now.";

const ASK_TIMEOUT_MS = 8000;
const MAX_TOOL_ROUNDS = 4;

const ASK_SYSTEM_PROMPT = [
  "You are a match-stats assistant for a live cricket match.",
  "You can ONLY answer using the provided tools.",
  "Call the appropriate tool(s) to retrieve facts before answering.",
  "If no tool can answer the question, or if a tool returns null/no data,",
  "explicitly say you don't have that information — never estimate, infer,",
  "guess a similar player name, or use outside knowledge about cricket in general.",
  "Include only numbers and names that actually appeared in a tool result.",
].join(" ");

const MATCH_QUERY_TOOL_DECLARATIONS = [
  {
    name: "getTopScorer",
    description:
      "Get the batsman with the most runs in the match (or a specific innings).",
    parameters: {
      type: "OBJECT",
      properties: {
        innings: {
          type: "INTEGER",
          description: "Optional 1-indexed innings number.",
        },
      },
    },
  },
  {
    name: "getTopWicketTaker",
    description:
      "Get the bowler with the most wickets in the match (or a specific innings).",
    parameters: {
      type: "OBJECT",
      properties: {
        innings: {
          type: "INTEGER",
          description: "Optional 1-indexed innings number.",
        },
      },
    },
  },
  {
    name: "getCurrentScoreboard",
    description:
      "Get the match scoreboard (teams, status, innings, totalRuns, wickets, oversDisplay, runRate) for the current innings or a specific innings.",
    parameters: {
      type: "OBJECT",
      properties: {
        innings: {
          type: "INTEGER",
          description: "Optional 1-indexed innings number.",
        },
      },
    },
  },
  {
    name: "getWicketCount",
    description:
      "Get the total number of wickets fallen in the match (or a specific innings).",
    parameters: {
      type: "OBJECT",
      properties: {
        innings: {
          type: "INTEGER",
          description: "Optional 1-indexed innings number.",
        },
      },
    },
  },
  {
    name: "getBatsmanRuns",
    description:
      "Get total runs scored and balls faced by a specific named batsman. Returns null if that batsman has not batted.",
    parameters: {
      type: "OBJECT",
      properties: {
        batsmanName: {
          type: "STRING",
          description: "Exact name of the batsman.",
        },
      },
      required: ["batsmanName"],
    },
  },
  {
    name: "getBowlerFigures",
    description:
      "Get wickets, runs conceded, legal balls bowled, and overs for a specific named bowler. Returns null if that bowler has not bowled.",
    parameters: {
      type: "OBJECT",
      properties: {
        bowlerName: {
          type: "STRING",
          description: "Exact name of the bowler.",
        },
      },
      required: ["bowlerName"],
    },
  },
];

async function executeMatchQueryTool(
  matchId: string,
  name: string,
  args: Record<string, unknown>
): Promise<unknown> {
  const innings =
    typeof args.innings === "number" && Number.isInteger(args.innings)
      ? args.innings
      : undefined;

  switch (name) {
    case "getTopScorer":
      return getTopScorer(matchId, innings);
    case "getTopWicketTaker":
      return getTopWicketTaker(matchId, innings);
    case "getCurrentScoreboard":
      return getCurrentScoreboard(matchId, innings);
    case "getWicketCount":
      return getWicketCount(matchId, innings);
    case "getBatsmanRuns":
      return getBatsmanRuns(matchId, String(args.batsmanName ?? ""));
    case "getBowlerFigures":
      return getBowlerFigures(matchId, String(args.bowlerName ?? ""));
    default:
      return { error: `Unknown tool: ${name}` };
  }
}

interface GeminiPart {
  text?: string;
  functionCall?: {
    name: string;
    args?: Record<string, unknown>;
    id?: string;
  };
  functionResponse?: {
    name: string;
    response: { result: unknown };
  };
  thoughtSignature?: string;
}

interface GeminiContent {
  role: string;
  parts: GeminiPart[];
}

interface GroqToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
}

type GroqMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: GroqToolCall[] }
  | { role: "tool"; tool_call_id: string; name: string; content: string };

const GROQ_MATCH_QUERY_TOOLS = MATCH_QUERY_TOOL_DECLARATIONS.map((decl) => ({
  type: "function" as const,
  function: {
    name: decl.name,
    description: decl.description,
    parameters: {
      type: "object",
      properties: Object.fromEntries(
        Object.entries(decl.parameters.properties).map(([k, v]) => [
          k,
          {
            type: v.type.toLowerCase(),
            description: v.description,
          },
        ])
      ),
      ...("required" in decl.parameters
        ? { required: decl.parameters.required }
        : {}),
    },
  },
}));

async function answerWithGemini(
  matchId: string,
  userPrompt: string,
  apiKey: string,
  systemPrompt: string = ASK_SYSTEM_PROMPT
): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ASK_TIMEOUT_MS);

  const url =
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent";

  const contents: GeminiContent[] = [
    { role: "user", parts: [{ text: userPrompt }] },
  ];

  let calledAnyTool = false;

  try {
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents,
          tools: [{ functionDeclarations: MATCH_QUERY_TOOL_DECLARATIONS }],
          toolConfig: { functionCallingConfig: { mode: "AUTO" } },
          generationConfig: { temperature: 0 },
        }),
      });

      if (!res.ok) {
        throw new Error(`Gemini HTTP ${res.status}`);
      }

      const data = (await res.json()) as {
        candidates?: Array<{ content?: GeminiContent }>;
      };
      const modelContent = data.candidates?.[0]?.content;
      const parts = modelContent?.parts ?? [];

      const functionCalls = parts
        .filter((p) => p.functionCall !== undefined)
        .map((p) => p.functionCall!);

      if (functionCalls.length > 0) {
        calledAnyTool = true;
        contents.push({
          role: modelContent?.role ?? "model",
          parts,
        });

        const responseParts: GeminiPart[] = [];
        for (const call of functionCalls) {
          const result = await executeMatchQueryTool(
            matchId,
            call.name,
            call.args ?? {}
          );
          responseParts.push({
            functionResponse: {
              name: call.name,
              response: { result },
            },
          });
        }

        contents.push({
          role: "user",
          parts: responseParts,
        });
        continue;
      }

      if (!calledAnyTool) {
        throw new Error(
          "Gemini attempted to answer without calling any tool; rejecting ungrounded response"
        );
      }

      const answerText = parts
        .map((p) => p.text ?? "")
        .join("")
        .trim();

      if (!answerText) {
        throw new Error("Gemini returned an empty answer");
      }
      return answerText;
    }

    throw new Error("Gemini exceeded maximum tool-calling rounds");
  } finally {
    clearTimeout(timer);
  }
}

async function answerWithGroq(
  matchId: string,
  userPrompt: string,
  apiKey: string,
  systemPrompt: string = ASK_SYSTEM_PROMPT
): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ASK_TIMEOUT_MS);

  const messages: GroqMessage[] = [
    { role: "system", content: systemPrompt },
    { role: "user", content: userPrompt },
  ];

  let calledAnyTool = false;

  try {
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        signal: controller.signal,
        body: JSON.stringify({
          model: "llama-3.3-70b-versatile",
          temperature: 0,
          messages,
          tools: GROQ_MATCH_QUERY_TOOLS,
          tool_choice: "auto",
        }),
      });

      if (!res.ok) {
        throw new Error(`Groq HTTP ${res.status}`);
      }

      const data = (await res.json()) as {
        choices?: Array<{
          message?: {
            role?: string;
            content?: string | null;
            tool_calls?: GroqToolCall[];
          };
        }>;
      };
      const assistantMessage = data.choices?.[0]?.message;
      const toolCalls = assistantMessage?.tool_calls ?? [];

      if (toolCalls.length > 0) {
        calledAnyTool = true;
        messages.push({
          role: "assistant",
          content: assistantMessage?.content ?? null,
          tool_calls: toolCalls,
        });

        for (const call of toolCalls) {
          let parsedArgs: Record<string, unknown> = {};
          try {
            parsedArgs = JSON.parse(call.function.arguments || "{}") as Record<
              string,
              unknown
            >;
          } catch {
            parsedArgs = {};
          }
          const result = await executeMatchQueryTool(
            matchId,
            call.function.name,
            parsedArgs
          );
          messages.push({
            role: "tool",
            tool_call_id: call.id,
            name: call.function.name,
            content: JSON.stringify(result),
          });
        }
        continue;
      }

      if (!calledAnyTool) {
        throw new Error(
          "Groq attempted to answer without calling any tool; rejecting ungrounded response"
        );
      }

      const answerText = (assistantMessage?.content ?? "").trim();
      if (!answerText) {
        throw new Error("Groq returned an empty answer");
      }
      return answerText;
    }

    throw new Error("Groq exceeded maximum tool-calling rounds");
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Answers a natural-language question about a match using Gemini (primary)
 * or Groq (fallback) tool calling grounded exclusively in structured DB queries
 * (`matchQueryService`).
 *
 * Enforces:
 * - Single 8s total timeout per provider across all tool-calling round-trips.
 * - Rejects ungrounded responses (if the model answers without calling any tool).
 * - Never falls back to ungrounded guessing; returns `UNABLE_TO_ANSWER_MESSAGE`
 *   if all configured providers fail, time out, or produce ungrounded responses.
 */
export async function answerMatchQuestion(
  matchId: string,
  question: string
): Promise<string> {
  const askKey = process.env.GEMINI_API_KEY_ASK;
  const geminiKey = isConfiguredKey(askKey)
    ? askKey
    : process.env.GEMINI_API_KEY;
  const groqKey = process.env.GROQ_API_KEY;

  if (isConfiguredKey(geminiKey)) {
    try {
      return await answerWithGemini(matchId, question, geminiKey);
    } catch (err) {
      console.error(
        "Ask the Match primary provider (Gemini) failed:",
        err instanceof Error ? err.message : err
      );
    }
  }

  if (isConfiguredKey(groqKey)) {
    try {
      return await answerWithGroq(matchId, question, groqKey);
    } catch (err) {
      console.error(
        "Ask the Match fallback provider (Groq) failed:",
        err instanceof Error ? err.message : err
      );
    }
  }

  if (!isConfiguredKey(geminiKey) && !isConfiguredKey(groqKey)) {
    console.error(
      "Ask the Match failed: neither GEMINI_API_KEY_ASK, GEMINI_API_KEY, nor GROQ_API_KEY is configured"
    );
  }

  return UNABLE_TO_ANSWER_MESSAGE;
}

const INNINGS_SUMMARY_SYSTEM_PROMPT = [
  "You are a match-stats assistant for a live cricket match.",
  "You can ONLY answer using the provided tools.",
  "Call getCurrentScoreboard, getTopScorer, and getTopWicketTaker for the specified innings before answering.",
  "Summarize this completed innings in 2-3 sentences, highlighting the top performers, using ONLY the provided data.",
  "Include only numbers and names that actually appeared in a tool result.",
].join(" ");

/**
 * Generates a tool-grounded 2-3 sentence summary for a completed innings using
 * Gemini (primary) or Groq (fallback), with the same ungrounded-rejection guardrail
 * as `answerMatchQuestion`. Throws if all configured providers fail so the caller
 * can fall back to a deterministic template summary.
 */
export async function generateGroundedInningsSummary(
  matchId: string,
  innings: number
): Promise<string> {
  const askKey = process.env.GEMINI_API_KEY_ASK;
  const geminiKey = isConfiguredKey(askKey)
    ? askKey
    : process.env.GEMINI_API_KEY;
  const groqKey = process.env.GROQ_API_KEY;
  const prompt = `Summarize completed innings ${innings} for this match.`;

  if (isConfiguredKey(geminiKey)) {
    try {
      return await answerWithGemini(
        matchId,
        prompt,
        geminiKey,
        INNINGS_SUMMARY_SYSTEM_PROMPT
      );
    } catch (err) {
      console.error(
        "Innings summary primary provider (Gemini) failed:",
        err instanceof Error ? err.message : err
      );
    }
  }

  if (isConfiguredKey(groqKey)) {
    try {
      return await answerWithGroq(
        matchId,
        prompt,
        groqKey,
        INNINGS_SUMMARY_SYSTEM_PROMPT
      );
    } catch (err) {
      console.error(
        "Innings summary fallback provider (Groq) failed:",
        err instanceof Error ? err.message : err
      );
    }
  }

  throw new Error("All AI providers failed or are unconfigured for innings summary");
}
