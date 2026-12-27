import { generateGroundedInningsSummary } from "../lib/aiProvider";
import { prisma } from "../lib/prisma";
import {
  getCurrentScoreboard,
  getTopScorer,
  getTopWicketTaker,
} from "./matchQueryService";

/**
 * Deterministic fallback summary built strictly from structured DB query results
 * when both AI providers are unavailable or fail.
 */
export async function buildTemplateInningsSummary(
  matchId: string,
  innings: number
): Promise<string> {
  const [scoreboardResult, topScorer, topWicketTaker] = await Promise.all([
    getCurrentScoreboard(matchId, innings),
    getTopScorer(matchId, innings),
    getTopWicketTaker(matchId, innings),
  ]);

  if (!scoreboardResult) {
    return `Innings ${innings} completed.`;
  }

  const battingTeam =
    innings % 2 === 1 ? scoreboardResult.teamA : scoreboardResult.teamB;
  const { totalRuns, wickets, oversDisplay } = scoreboardResult.scoreboard;

  const scorerPart = topScorer
    ? `Top scorer: ${topScorer.batsman} (${topScorer.runs}).`
    : "Top scorer: N/A.";
  const bowlerPart = topWicketTaker
    ? `Best bowling: ${topWicketTaker.bowler} (${topWicketTaker.wickets} ${
        topWicketTaker.wickets === 1 ? "wicket" : "wickets"
      }).`
    : "Best bowling: no wickets taken.";

  return `Innings ${innings}: ${battingTeam} scored ${totalRuns}/${wickets} in ${oversDisplay} overs. ${scorerPart} ${bowlerPart}`;
}

/**
 * Generates an innings summary via tool-grounded AI (`generateGroundedInningsSummary`),
 * falling back to `buildTemplateInningsSummary` if all AI providers fail.
 * Never returns an empty string.
 */
export async function generateInningsSummary(
  matchId: string,
  innings: number
): Promise<string> {
  try {
    const aiSummary = await generateGroundedInningsSummary(matchId, innings);
    if (aiSummary.trim().length > 0) {
      return aiSummary.trim();
    }
  } catch (err) {
    console.warn(
      `Innings ${innings} AI summary unavailable, using template fallback:`,
      err instanceof Error ? err.message : err
    );
  }

  return buildTemplateInningsSummary(matchId, innings);
}

/**
 * Generates and persists the summary for a completed innings idempotently.
 */
export async function generateAndSaveInningsSummary(
  matchId: string,
  innings: number
): Promise<string> {
  const existing = await prisma.inningsSummary.findUnique({
    where: { matchId_innings: { matchId, innings } },
    select: { summary: true },
  });
  if (existing) {
    return existing.summary;
  }

  const summary = await generateInningsSummary(matchId, innings);
  await prisma.inningsSummary.upsert({
    where: { matchId_innings: { matchId, innings } },
    update: { summary },
    create: {
      matchId,
      innings,
      summary,
    },
  });

  return summary;
}
