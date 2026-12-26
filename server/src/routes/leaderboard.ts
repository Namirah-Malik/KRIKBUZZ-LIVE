import { Router } from "express";
import { prisma } from "../lib/prisma";

export const leaderboardRouter = Router();

export interface LeaderboardEntry {
  userId: string;
  name: string;
  totalPoints: number;
  rank: number;
}

/**
 * Computes standard competition ranking ("1224"):
 * tied scores receive the same 1-indexed rank, and the next distinct score
 * skips ahead to `index + 1` (e.g. 20, 20, 10 -> ranks 1, 1, 3).
 * Ties are ordered stably by ascending `userId` (arbitrary, deterministic tiebreaker).
 */
leaderboardRouter.get("/:id/leaderboard", async (req, res) => {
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

    const rows = await prisma.leaderboard.findMany({
      where: { matchId },
      orderBy: [{ totalPoints: "desc" }, { userId: "asc" }],
      select: {
        userId: true,
        totalPoints: true,
        user: {
          select: {
            name: true,
          },
        },
      },
    });

    const leaderboard: LeaderboardEntry[] = [];
    let currentRank = 0;

    for (let i = 0; i < rows.length; i++) {
      if (i === 0 || rows[i].totalPoints !== rows[i - 1].totalPoints) {
        currentRank = i + 1;
      }
      leaderboard.push({
        userId: rows[i].userId,
        name: rows[i].user.name,
        totalPoints: rows[i].totalPoints,
        rank: currentRank,
      });
    }

    res.status(200).json({ leaderboard });
  } catch (err) {
    console.error("Error fetching leaderboard:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});
