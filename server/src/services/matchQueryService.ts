import { prisma } from "../lib/prisma";
import { computeScoreboard, type Scoreboard } from "./scoreboardService";

export interface TopScorerResult {
  batsman: string;
  runs: number;
}

export interface TopWicketTakerResult {
  bowler: string;
  wickets: number;
}

export interface CurrentScoreboardResult {
  matchId: string;
  teamA: string;
  teamB: string;
  status: string;
  oversLimit: number;
  currentInnings: number;
  scoreboard: Scoreboard;
}

export interface BatsmanRunsResult {
  batsman: string;
  runs: number;
  ballsFaced: number;
}

export interface BowlerFiguresResult {
  bowler: string;
  wickets: number;
  runsConceded: number;
  legalBallsBowled: number;
  oversDisplay: string;
}

export async function getTopScorer(
  matchId: string,
  innings?: number
): Promise<TopScorerResult | null> {
  const grouped = await prisma.ball.groupBy({
    by: ["batsman"],
    where: {
      matchId,
      ...(innings !== undefined ? { innings } : {}),
    },
    _sum: {
      runsBatter: true,
    },
    orderBy: [
      { _sum: { runsBatter: "desc" } },
      { batsman: "asc" },
    ],
    take: 1,
  });

  if (grouped.length === 0) {
    return null;
  }

  return {
    batsman: grouped[0].batsman,
    runs: grouped[0]._sum.runsBatter ?? 0,
  };
}

export async function getTopWicketTaker(
  matchId: string,
  innings?: number
): Promise<TopWicketTakerResult | null> {
  const grouped = await prisma.ball.groupBy({
    by: ["bowler"],
    where: {
      matchId,
      isWicket: true,
      ...(innings !== undefined ? { innings } : {}),
    },
    _count: {
      _all: true,
    },
    orderBy: [
      { _count: { bowler: "desc" } },
      { bowler: "asc" },
    ],
    take: 1,
  });

  if (grouped.length === 0) {
    return null;
  }

  return {
    bowler: grouped[0].bowler,
    wickets: grouped[0]._count._all,
  };
}

export async function getCurrentScoreboard(
  matchId: string,
  innings?: number
): Promise<CurrentScoreboardResult | null> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: {
      id: true,
      teamA: true,
      teamB: true,
      status: true,
      oversLimit: true,
      currentInnings: true,
    },
  });

  if (!match) {
    return null;
  }

  const targetInnings = innings ?? match.currentInnings;
  const scoreboard = await computeScoreboard(match.id, targetInnings);

  return {
    matchId: match.id,
    teamA: match.teamA,
    teamB: match.teamB,
    status: match.status,
    oversLimit: match.oversLimit,
    currentInnings: targetInnings,
    scoreboard,
  };
}

export async function getWicketCount(
  matchId: string,
  innings?: number
): Promise<{ wickets: number; innings?: number }> {
  const wickets = await prisma.ball.count({
    where: {
      matchId,
      isWicket: true,
      ...(innings !== undefined ? { innings } : {}),
    },
  });

  return innings !== undefined ? { wickets, innings } : { wickets };
}

export async function getBatsmanRuns(
  matchId: string,
  batsmanName: string
): Promise<BatsmanRunsResult | null> {
  const balls = await prisma.ball.findMany({
    where: {
      matchId,
      batsman: { equals: batsmanName.trim(), mode: "insensitive" },
    },
    select: {
      batsman: true,
      runsBatter: true,
      extrasType: true,
    },
  });

  // Never return 0 for a batsman who has no Ball rows in this match.
  if (balls.length === 0) {
    return null;
  }

  let runs = 0;
  let ballsFaced = 0;
  for (const b of balls) {
    runs += b.runsBatter;
    if (b.extrasType !== "WIDE") {
      ballsFaced += 1;
    }
  }

  return {
    batsman: balls[0].batsman,
    runs,
    ballsFaced,
  };
}

/**
 * Computes bowling figures across mixed legal and illegal deliveries:
 * - `legalBallsBowled` counts only `isLegal = true` deliveries (matching M1.1/M1.2).
 * - `runsConceded` includes `runsBatter` plus `WIDE`/`NOBALL` extras (byes/leg-byes
 *   are not charged to the bowler).
 */
export async function getBowlerFigures(
  matchId: string,
  bowlerName: string
): Promise<BowlerFiguresResult | null> {
  const balls = await prisma.ball.findMany({
    where: {
      matchId,
      bowler: { equals: bowlerName.trim(), mode: "insensitive" },
    },
    select: {
      bowler: true,
      runsBatter: true,
      extrasType: true,
      extrasRuns: true,
      isLegal: true,
      isWicket: true,
    },
  });

  if (balls.length === 0) {
    return null;
  }

  let wickets = 0;
  let runsConceded = 0;
  let legalBallsBowled = 0;

  for (const b of balls) {
    if (b.isWicket) {
      wickets += 1;
    }
    runsConceded += b.runsBatter;
    if (b.extrasType === "WIDE" || b.extrasType === "NOBALL") {
      runsConceded += b.extrasRuns;
    }
    if (b.isLegal) {
      legalBallsBowled += 1;
    }
  }

  const oversDisplay = `${Math.floor(legalBallsBowled / 6)}.${legalBallsBowled % 6}`;

  return {
    bowler: balls[0].bowler,
    wickets,
    runsConceded,
    legalBallsBowled,
    oversDisplay,
  };
}
