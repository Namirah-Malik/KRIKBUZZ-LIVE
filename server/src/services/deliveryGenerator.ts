import type { Ball } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { recordAndBroadcastBall, type BallInput } from "./ballService";
import { generateAndSaveInningsSummary } from "./inningsSummaryService";

// Fictional rosters only (no real cricketers' names).
const TEAM_A_ROSTER = [
  "Aarav Kulkarni",
  "Rohan Deshmukh",
  "Kabir Malhotra",
  "Vikram Nair",
  "Siddharth Rao",
  "Dev Patel",
  "Nikhil Verma",
];

const TEAM_B_ROSTER = [
  "Liam Mercer",
  "Ethan Brooks",
  "Noah Gallagher",
  "Caleb Thornton",
  "Lucas Fletcher",
  "Owen Hargreaves",
  "Jack Whitaker",
];

const WICKET_TYPES = ["bowled", "caught", "lbw", "run out"] as const;

export class MatchNotFoundError extends Error {
  constructor(matchId: string) {
    super(`Match not found: ${matchId}`);
    this.name = "MatchNotFoundError";
  }
}

/**
 * Generates a plausible synthetic cricket delivery using cumulative probability bands:
 *   [0.00, 0.35) -> 35% dot ball (0 runs, NONE)
 *   [0.35, 0.75) -> 40% 1-3 runs (NONE)
 *   [0.75, 0.87) -> 12% boundary 4 or 6 (NONE)
 *   [0.87, 0.93) ->  6% WIDE (extrasRuns: 1, runsBatter: 0)
 *   [0.93, 0.95) ->  2% NOBALL (extrasRuns: 1, runsBatter: 0)
 *   [0.95, 0.98) ->  3% BYE or LEGBYE (extrasRuns: 1-4, runsBatter: 0)
 *   [0.98, 1.00) ->  2% wicket (runsBatter: 0 simplification, random wicketType)
 */
export function generateDelivery(context: {
  legalBallsSoFarThisOver: number;
  batsman?: string;
  bowler?: string;
}): BallInput {
  const batsman = context.batsman ?? TEAM_A_ROSTER[0];
  const bowler = context.bowler ?? TEAM_B_ROSTER[0];
  const roll = Math.random();

  if (roll < 0.35) {
    return {
      batsman,
      bowler,
      runsBatter: 0,
      extrasType: "NONE",
      extrasRuns: 0,
      isWicket: false,
    };
  }

  if (roll < 0.75) {
    const runsBatter = 1 + Math.floor(Math.random() * 3); // 1, 2, or 3
    return {
      batsman,
      bowler,
      runsBatter,
      extrasType: "NONE",
      extrasRuns: 0,
      isWicket: false,
    };
  }

  if (roll < 0.87) {
    const runsBatter = Math.random() < 0.7 ? 4 : 6;
    return {
      batsman,
      bowler,
      runsBatter,
      extrasType: "NONE",
      extrasRuns: 0,
      isWicket: false,
    };
  }

  if (roll < 0.93) {
    return {
      batsman,
      bowler,
      runsBatter: 0,
      extrasType: "WIDE",
      extrasRuns: 1,
      isWicket: false,
    };
  }

  if (roll < 0.95) {
    return {
      batsman,
      bowler,
      runsBatter: 0,
      extrasType: "NOBALL",
      extrasRuns: 1,
      isWicket: false,
    };
  }

  if (roll < 0.98) {
    const extrasType = Math.random() < 0.5 ? "BYE" : "LEGBYE";
    const extrasRuns = 1 + Math.floor(Math.random() * 4); // 1..4
    return {
      batsman,
      bowler,
      runsBatter: 0,
      extrasType,
      extrasRuns,
      isWicket: false,
    };
  }

  const wicketType =
    WICKET_TYPES[Math.floor(Math.random() * WICKET_TYPES.length)];
  return {
    batsman,
    bowler,
    runsBatter: 0, // Simplification: 0 runs credited on a wicket delivery.
    extrasType: "NONE",
    extrasRuns: 0,
    isWicket: true,
    wicketType,
  };
}

/**
 * Generates and records the next delivery for a match, deriving batsman/bowler
 * rotation entirely from persisted Ball rows (no in-memory rotation state).
 *
 * Deliberate simplification: this project does NOT implement a hard 2-innings
 * match end. For an always-running demo match, `currentInnings` increments
 * indefinitely (3, 4, 5...) whenever oversLimit or 10 wickets are reached.
 */
export async function simulateNextBall(matchId: string): Promise<Ball> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: {
      id: true,
      oversLimit: true,
      currentInnings: true,
    },
  });

  if (!match) {
    throw new MatchNotFoundError(matchId);
  }

  let innings = match.currentInnings;
  let balls = await prisma.ball.findMany({
    where: { matchId, innings },
    orderBy: { seq: "desc" },
    select: {
      batsman: true,
      bowler: true,
      runsBatter: true,
      isLegal: true,
      isWicket: true,
    },
  });

  let legalBallsBowled = 0;
  let wickets = 0;
  for (const b of balls) {
    if (b.isLegal) legalBallsBowled += 1;
    if (b.isWicket) wickets += 1;
  }

  if (legalBallsBowled >= match.oversLimit * 6 || wickets >= 10) {
    const completedInnings = innings;
    innings += 1;
    await prisma.match.update({
      where: { id: matchId },
      data: { currentInnings: innings },
    });
    // Fire-and-forget summary generation for the completed innings; never blocks ball simulation.
    void generateAndSaveInningsSummary(matchId, completedInnings).catch(
      (err) => {
        console.error(
          `Failed to generate summary for innings ${completedInnings}:`,
          err
        );
      }
    );
    balls = [];
    legalBallsBowled = 0;
    wickets = 0;
  }

  const battingRoster = innings % 2 === 1 ? TEAM_A_ROSTER : TEAM_B_ROSTER;
  const bowlingRoster = innings % 2 === 1 ? TEAM_B_ROSTER : TEAM_A_ROSTER;

  const legalBallsSoFarThisOver = legalBallsBowled % 6;
  const overIndex = Math.floor(legalBallsBowled / 6);
  const bowler = bowlingRoster[overIndex % bowlingRoster.length];

  let batsman = battingRoster[0];
  if (balls.length > 0) {
    const lastBall = balls[0];
    const lastIdx = battingRoster.indexOf(lastBall.batsman);
    const currentIdx = lastIdx >= 0 ? lastIdx : 0;

    if (lastBall.isWicket) {
      batsman = battingRoster[(currentIdx + 1) % battingRoster.length];
    } else if (lastBall.runsBatter % 2 === 1) {
      batsman = battingRoster[(currentIdx + 1) % battingRoster.length];
    } else {
      batsman = battingRoster[currentIdx];
    }
  }

  const delivery = generateDelivery({
    legalBallsSoFarThisOver,
    batsman,
    bowler,
  });

  return recordAndBroadcastBall(matchId, delivery);
}
