import { prisma } from "../lib/prisma";

export interface Scoreboard {
  totalRuns: number;
  wickets: number;
  legalBallsBowled: number;
  oversDisplay: string;
  runRate: number;
}

export function sumBallRuns(
  balls: Array<{ runsBatter: number; extrasRuns: number }>
): number {
  let total = 0;
  for (const ball of balls) {
    total += ball.runsBatter + ball.extrasRuns;
  }
  return total;
}

export async function computeScoreboard(
  matchId: string,
  innings: number
): Promise<Scoreboard> {
  const balls = await prisma.ball.findMany({
    where: { matchId, innings },
    select: {
      runsBatter: true,
      extrasRuns: true,
      isWicket: true,
      isLegal: true,
    },
  });

  const totalRuns = sumBallRuns(balls);
  let wickets = 0;
  let legalBallsBowled = 0;

  for (const ball of balls) {
    if (ball.isWicket) {
      wickets += 1;
    }
    if (ball.isLegal) {
      legalBallsBowled += 1;
    }
  }

  const completedOvers = Math.floor(legalBallsBowled / 6);
  const ballsIntoCurrentOver = legalBallsBowled % 6;
  const oversDisplay = `${completedOvers}.${ballsIntoCurrentOver}`;
  const runRate =
    legalBallsBowled === 0
      ? 0
      : Number((totalRuns / (legalBallsBowled / 6)).toFixed(2));

  return {
    totalRuns,
    wickets,
    legalBallsBowled,
    oversDisplay,
    runRate,
  };
}
