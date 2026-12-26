import type { Bucket } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { sumBallRuns } from "./scoreboardService";

const BUCKET_ORDER: readonly Bucket[] = [
  "ZERO_TO_FIVE",
  "SIX_TO_TEN",
  "ELEVEN_PLUS",
];

/**
 * Maps an over's total runs (batter runs + extras, since cricket over totals
 * include extras such as wides/no-balls/byes/leg-byes) to its Bucket enum.
 */
export function runsToBucket(totalRuns: number): Bucket {
  if (totalRuns <= 5) return "ZERO_TO_FIVE";
  if (totalRuns <= 10) return "SIX_TO_TEN";
  return "ELEVEN_PLUS";
}

/**
 * Awards prediction points using geometric bucket adjacency along
 * [ZERO_TO_FIVE, SIX_TO_TEN, ELEVEN_PLUS]:
 * - Exact match (distance 0): 10 points
 * - Adjacent neighbor (distance 1): 3 points
 *   - If actual is edge (0-5 or 11+), only 6-10 is adjacent (distance 1); the
 *     opposite edge has distance 2 and receives 0 points.
 *   - If actual is middle (6-10), BOTH 0-5 and 11+ have distance 1 and each
 *     receives 3 points.
 * - Far bucket (distance 2): 0 points
 */
export function scorePredictionPoints(
  predicted: Bucket,
  actual: Bucket
): number {
  const distance = Math.abs(
    BUCKET_ORDER.indexOf(predicted) - BUCKET_ORDER.indexOf(actual)
  );
  if (distance === 0) return 10;
  if (distance === 1) return 3;
  return 0;
}

/**
 * Atomically scores all unscored predictions for a completed over and updates
 * the Leaderboard table inside a single Prisma transaction.
 */
export async function scoreCompletedOver(
  matchId: string,
  innings: number,
  overNumber: number
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const overBalls = await tx.ball.findMany({
      where: { matchId, innings, overNumber },
      select: { runsBatter: true, extrasRuns: true },
    });

    const totalRuns = sumBallRuns(overBalls);
    const actualBucket = runsToBucket(totalRuns);

    // Only fetch predictions that do not yet have a PredictionResult,
    // guarding against double-scoring if called redundantly.
    const unscoredPredictions = await tx.prediction.findMany({
      where: {
        matchId,
        innings,
        overNumber,
        result: { is: null },
      },
      select: {
        id: true,
        userId: true,
        bucket: true,
      },
    });

    if (unscoredPredictions.length === 0) {
      return;
    }

    for (const prediction of unscoredPredictions) {
      const points = scorePredictionPoints(prediction.bucket, actualBucket);

      await tx.predictionResult.create({
        data: {
          predictionId: prediction.id,
          actualBucket,
          points,
        },
      });

      await tx.leaderboard.upsert({
        where: {
          matchId_userId: {
            matchId,
            userId: prediction.userId,
          },
        },
        create: {
          matchId,
          userId: prediction.userId,
          totalPoints: points,
        },
        update: {
          totalPoints: { increment: points },
        },
      });
    }
  });
}
