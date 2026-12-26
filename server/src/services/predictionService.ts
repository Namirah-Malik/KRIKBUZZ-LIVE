import { Prisma } from "@prisma/client";
import {
  bucketToWire,
  wireToBucket,
  type WireBucket,
} from "../lib/bucketMapping";
import { prisma } from "../lib/prisma";

export const OVER_STARTED_MESSAGE =
  "This over has already started; predictions are locked.";
export const DUPLICATE_PREDICTION_MESSAGE =
  "You have already predicted for this over";

export class PredictionError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string
  ) {
    super(message);
    this.name = "PredictionError";
  }
}

export interface PredictionDto {
  id: string;
  matchId: string;
  userId: string;
  innings: number;
  overNumber: number;
  bucket: WireBucket;
  createdAt: Date;
}

/**
 * Creates a prediction inside a single Postgres transaction.
 *
 * Race-safety design:
 * - Acquires `SELECT id FROM "Match" WHERE id = $1 FOR UPDATE` — the exact same
 *   row lock used by `recordBall()`. Because both `createPrediction()` and
 *   `recordBall()` take this row lock on the Match row, a concurrent
 *   `recordBall()` cannot insert a ball for `(matchId, innings, overNumber)`
 *   between our "has over started?" check and our `Prediction` insert.
 * - Relies on the DB `UNIQUE(matchId, userId, innings, overNumber)` constraint
 *   (translating Prisma P2002 to 409) as the final authority against duplicate
 *   predictions from the same user.
 * - Honest residual tradeoff: serializing on the Match row means concurrent
 *   predictions for the same match briefly queue behind each other and behind
 *   `recordBall()`. Also, any future code that inserts `Ball` rows without
 *   locking the `Match` row `FOR UPDATE` would bypass this serialization.
 *
 * Convention: `over` is 0-indexed, matching `Ball.overNumber` from M1.1.
 */
export async function createPrediction(input: {
  matchId: string;
  userId: string;
  innings: number;
  over: number;
  bucket: WireBucket;
}): Promise<PredictionDto> {
  try {
    const created = await prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "Match" WHERE "id" = ${input.matchId} FOR UPDATE
      `;
      if (locked.length === 0) {
        throw new PredictionError(404, "Match not found");
      }

      const existingBall = await tx.ball.findFirst({
        where: {
          matchId: input.matchId,
          innings: input.innings,
          overNumber: input.over,
        },
        select: { id: true },
      });

      if (existingBall) {
        throw new PredictionError(409, OVER_STARTED_MESSAGE);
      }

      return tx.prediction.create({
        data: {
          matchId: input.matchId,
          userId: input.userId,
          innings: input.innings,
          overNumber: input.over,
          bucket: wireToBucket(input.bucket),
        },
      });
    });

    return {
      id: created.id,
      matchId: created.matchId,
      userId: created.userId,
      innings: created.innings,
      overNumber: created.overNumber,
      bucket: bucketToWire(created.bucket),
      createdAt: created.createdAt,
    };
  } catch (err) {
    if (err instanceof PredictionError) {
      throw err;
    }
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      throw new PredictionError(409, DUPLICATE_PREDICTION_MESSAGE);
    }
    throw err;
  }
}
