import type { Ball, ExtrasType } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { broadcastBall } from "../ws/wsServer";
import { generateAndBroadcastCommentary } from "./commentaryService";
import { scoreCompletedOver } from "./scoringService";

export interface BallInput {
  batsman: string;
  bowler: string;
  runsBatter: number;
  extrasType: ExtrasType;
  extrasRuns: number;
  isWicket: boolean;
  wicketType?: string;
}

export interface BallRecord {
  seq: number;
  innings: number;
  overNumber: number;
  ballInOver: number;
  batsman: string;
  bowler: string;
  runsBatter: number;
  extrasType: ExtrasType;
  extrasRuns: number;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: string | null;
  commentary: string | null;
}

/**
 * Shared query used by both GET /api/matches/:id/balls and the WebSocket
 * subscribe-then-backfill handler so ordering and projected fields stay identical.
 */
export async function getBallsSince(
  matchId: string,
  since: number
): Promise<BallRecord[]> {
  return prisma.ball.findMany({
    where: {
      matchId,
      seq: { gt: since },
    },
    orderBy: { seq: "asc" },
    select: {
      seq: true,
      innings: true,
      overNumber: true,
      ballInOver: true,
      batsman: true,
      bowler: true,
      runsBatter: true,
      extrasType: true,
      extrasRuns: true,
      isLegal: true,
      isWicket: true,
      wicketType: true,
      commentary: true,
    },
  });
}

/**
 * Records a single cricket delivery atomically inside one Prisma transaction.
 *
 * Conventions (documented for API consumers and later milestones):
 * - `overNumber` is 0-indexed (balls 1..6 of the innings are over 0, balls 7..12 are over 1, etc.).
 * - `ballInOver` is 1-indexed (1..6). Illegal deliveries (WIDE, NOBALL) do not advance the
 *   legal ball count, so they share the same `ballInOver` as the next legal delivery.
 */
export async function recordBall(
  matchId: string,
  delivery: BallInput
): Promise<Ball> {
  return prisma.$transaction(async (tx) => {
    // Postgres's default READ COMMITTED isolation does not prevent concurrent transactions
    // from reading the same legal-ball count before either inserts. SELECT ... FOR UPDATE
    // acquires a row-level lock on the Match row so concurrent recordBall() calls for the
    // same match serialize cleanly on both legalCountBefore and currentSeq.
    const lockedMatches = await tx.$queryRaw<
      Array<{ id: string; currentInnings: number }>
    >`SELECT "id", "currentInnings" FROM "Match" WHERE "id" = ${matchId} FOR UPDATE`;

    const match = lockedMatches[0];
    if (!match) {
      throw new Error(`Match not found: ${matchId}`);
    }

    const isLegal =
      delivery.extrasType !== "WIDE" && delivery.extrasType !== "NOBALL";

    const legalCountBefore = await tx.ball.count({
      where: {
        matchId,
        innings: match.currentInnings,
        isLegal: true,
      },
    });

    const overNumber = Math.floor(legalCountBefore / 6);
    const ballInOver = (legalCountBefore % 6) + 1;

    // Single atomic increment-and-return of Match.currentSeq.
    const seqRows = await tx.$queryRaw<Array<{ currentSeq: number }>>`
      UPDATE "Match"
      SET "currentSeq" = "currentSeq" + 1
      WHERE "id" = ${matchId}
      RETURNING "currentSeq"
    `;
    const seq = seqRows[0].currentSeq;

    return tx.ball.create({
      data: {
        matchId,
        seq,
        innings: match.currentInnings,
        overNumber,
        ballInOver,
        batsman: delivery.batsman,
        bowler: delivery.bowler,
        runsBatter: delivery.runsBatter,
        extrasType: delivery.extrasType,
        extrasRuns: delivery.extrasRuns,
        isLegal,
        isWicket: delivery.isWicket,
        wicketType: delivery.wicketType,
      },
    });
  });
}

export function toBallRecord(ball: Ball): BallRecord {
  return {
    seq: ball.seq,
    innings: ball.innings,
    overNumber: ball.overNumber,
    ballInOver: ball.ballInOver,
    batsman: ball.batsman,
    bowler: ball.bowler,
    runsBatter: ball.runsBatter,
    extrasType: ball.extrasType,
    extrasRuns: ball.extrasRuns,
    isLegal: ball.isLegal,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType,
    commentary: ball.commentary,
  };
}

/**
 * Single source of truth for recording a ball and broadcasting it live
 * to all WebSocket subscribers of `matchId` using the canonical BallRecord shape.
 */
export async function recordAndBroadcastBall(
  matchId: string,
  delivery: BallInput
): Promise<Ball> {
  const ball = await recordBall(matchId, delivery);
  const ballRecord = toBallRecord(ball);
  broadcastBall(matchId, ballRecord);

  // Trigger over scoring only when a legal ball completes the 6th legal ball of its over.
  if (ball.isLegal) {
    const legalBallsInOver = await prisma.ball.count({
      where: {
        matchId,
        innings: ball.innings,
        overNumber: ball.overNumber,
        isLegal: true,
      },
    });
    if (legalBallsInOver === 6) {
      await scoreCompletedOver(matchId, ball.innings, ball.overNumber);
    }
  }

  // Fire-and-forget: commentary generation must never delay ball recording/broadcast.
  void generateAndBroadcastCommentary(matchId, ball.id, ballRecord);

  return ball;
}
