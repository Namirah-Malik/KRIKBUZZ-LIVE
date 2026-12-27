import { Router } from "express";
import { prisma } from "../lib/prisma";
import { requireAuth } from "../middleware/requireAuth";
import { requireRole } from "../middleware/requireRole";
import { getBallsSince } from "../services/ballService";
import { MatchNotFoundError, simulateNextBall } from "../services/deliveryGenerator";
import { computeScoreboard } from "../services/scoreboardService";

export const matchesRouter = Router();

matchesRouter.get("/", async (_req, res) => {
  try {
    const matches = await prisma.match.findMany({
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        status: true,
        teamA: true,
        teamB: true,
        oversLimit: true,
        currentInnings: true,
      },
    });

    const enriched = await Promise.all(
      matches.map(async (match) => ({
        ...match,
        scoreboard: await computeScoreboard(match.id, match.currentInnings),
      }))
    );

    res.status(200).json({ matches: enriched });
  } catch (err) {
    console.error("Error listing matches:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

matchesRouter.get("/:id/balls", async (req, res) => {
  const matchId = req.params.id;
  const rawSince = req.query.since;

  let since = 0;
  if (rawSince !== undefined) {
    if (typeof rawSince !== "string" || !/^\d+$/.test(rawSince)) {
      res.status(400).json({ error: "Invalid 'since' parameter: must be a non-negative integer" });
      return;
    }
    since = Number(rawSince);
  }

  try {
    const match = await prisma.match.findUnique({
      where: { id: matchId },
      select: { id: true },
    });

    if (!match) {
      res.status(404).json({ error: "Match not found" });
      return;
    }

    const balls = await getBallsSince(matchId, since);

    res.status(200).json({ balls });
  } catch (err) {
    console.error("Error fetching balls:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

matchesRouter.post(
  "/:id/simulate",
  requireAuth,
  requireRole("ADMIN"),
  async (req, res) => {
    const matchId = String(req.params.id);
    try {
      const ball = await simulateNextBall(matchId);
      res.status(200).json(ball);
    } catch (err) {
      if (err instanceof MatchNotFoundError) {
        res.status(404).json({ error: "Match not found" });
        return;
      }
      console.error("Error simulating ball:", err);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

matchesRouter.get("/:id/innings/:inningsNumber/summary", async (req, res) => {
  const matchId = String(req.params.id);
  const rawInnings = String(req.params.inningsNumber);

  if (!/^[1-9]\d*$/.test(rawInnings)) {
    res.status(400).json({ error: "Invalid innings number" });
    return;
  }
  const inningsNumber = Number(rawInnings);

  try {
    const row = await prisma.inningsSummary.findUnique({
      where: {
        matchId_innings: {
          matchId,
          innings: inningsNumber,
        },
      },
      select: {
        summary: true,
        innings: true,
        createdAt: true,
      },
    });

    if (!row) {
      res.status(404).json({ error: "Innings summary not found" });
      return;
    }

    res.status(200).json(row);
  } catch (err) {
    console.error("Error fetching innings summary:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});
