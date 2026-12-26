import { generateCommentary } from "../lib/aiProvider";
import { prisma } from "../lib/prisma";
import { broadcastCommentary } from "../ws/wsServer";
import type { BallRecord } from "./ballService";

/**
 * Deterministic, synchronous, data-only commentary fallback.
 * Uses ONLY fields present on `ball` — never invents scores, match context,
 * or player history.
 */
export function templateCommentary(ball: BallRecord): string {
  const variant = Math.abs(ball.seq) % 2;

  if (ball.isWicket) {
    const how = ball.wicketType ? ` (${ball.wicketType})` : "";
    return variant === 0
      ? `WICKET! ${ball.batsman} departs${how}, ${ball.bowler} strikes.`
      : `OUT! ${ball.bowler} gets ${ball.batsman}${how}.`;
  }

  if (ball.extrasType === "WIDE") {
    return variant === 0
      ? `Wide called, ${ball.bowler} strays off line (${ball.extrasRuns} extra).`
      : `Wide delivery from ${ball.bowler} to ${ball.batsman}.`;
  }

  if (ball.extrasType === "NOBALL") {
    return variant === 0
      ? `No-ball by ${ball.bowler}, ${ball.extrasRuns} extra added.`
      : `${ball.bowler} oversteps — no-ball called.`;
  }

  if (ball.extrasType === "BYE") {
    return `${ball.extrasRuns} bye${ball.extrasRuns === 1 ? "" : "s"} taken off ${ball.bowler}.`;
  }

  if (ball.extrasType === "LEGBYE") {
    return `${ball.extrasRuns} leg-bye${ball.extrasRuns === 1 ? "" : "s"} off ${ball.bowler} to ${ball.batsman}.`;
  }

  if (ball.runsBatter === 6) {
    return variant === 0
      ? `SIX! ${ball.batsman} launches ${ball.bowler} over the ropes.`
      : `MAXIMUM! ${ball.batsman} clears the boundary off ${ball.bowler}.`;
  }

  if (ball.runsBatter === 4) {
    return variant === 0
      ? `FOUR! ${ball.batsman} finds the fence off ${ball.bowler}.`
      : `CRACKING FOUR! ${ball.batsman} dispatches ${ball.bowler}.`;
  }

  if (ball.runsBatter === 0) {
    return variant === 0
      ? `Dot ball, tidy line from ${ball.bowler} to ${ball.batsman}.`
      : `No run, ${ball.batsman} defends ${ball.bowler}.`;
  }

  return `${ball.runsBatter} run${ball.runsBatter === 1 ? "" : "s"} for ${ball.batsman} off ${ball.bowler}.`;
}

/**
 * Detached async task: generates AI commentary (falling back to templateCommentary
 * on any failure), persists `Ball.commentary`, and broadcasts a `commentary` WS patch.
 */
export async function generateAndBroadcastCommentary(
  matchId: string,
  ballId: string,
  ballRecord: BallRecord
): Promise<void> {
  let commentary: string;
  try {
    commentary = await generateCommentary(ballRecord);
    console.log(`[commentary] match=${matchId} seq=${ballRecord.seq} source=ai`);
  } catch (err) {
    commentary = templateCommentary(ballRecord);
    console.log(
      `[commentary] match=${matchId} seq=${ballRecord.seq} source=template reason=${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }

  try {
    await prisma.ball.update({
      where: { id: ballId },
      data: { commentary },
    });
    broadcastCommentary(matchId, ballRecord.seq, commentary);
  } catch (err) {
    console.error(
      `[commentary] failed to persist/broadcast match=${matchId} seq=${ballRecord.seq}:`,
      err instanceof Error ? err.message : err
    );
  }
}
