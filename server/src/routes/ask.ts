import { Router } from "express";
import { z } from "zod";
import { answerMatchQuestion } from "../lib/aiProvider";
import { prisma } from "../lib/prisma";
import { requireAuth } from "../middleware/requireAuth";

export const askRouter = Router();

const askSchema = z.object({
  question: z
    .string()
    .trim()
    .min(1, "Question cannot be empty")
    .max(300, "Question cannot exceed 300 characters"),
});

/**
 * POST /api/matches/:id/ask
 *
 * Returns HTTP 200 `{ answer: string }` even when the AI provider is unavailable
 * or cannot ground an answer, matching the contract's `{ answer }` response shape
 * rather than surfacing a 5xx error.
 */
askRouter.post("/:id/ask", requireAuth, async (req, res) => {
  const parsed = askSchema.safeParse(req.body);
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? "Invalid request body";
    res.status(400).json({ error: message });
    return;
  }

  const matchId = String(req.params.id);

  try {
    const match = await prisma.match.findUnique({
      where: { id: matchId },
      select: { id: true },
    });

    if (!match) {
      res.status(404).json({ error: "Match not found" });
      return;
    }

    const answer = await answerMatchQuestion(matchId, parsed.data.question);
    res.status(200).json({ answer });
  } catch (err) {
    console.error("Ask the Match route error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});
