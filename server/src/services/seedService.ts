import { MatchStatus, type Match, type PrismaClient } from "@prisma/client";
import { prisma as defaultPrisma } from "../lib/prisma";

export async function seedDemoMatch(
  client: PrismaClient = defaultPrisma
): Promise<Match> {
  return client.match.upsert({
    where: { id: "demo" },
    update: {},
    create: {
      id: "demo",
      status: MatchStatus.SCHEDULED,
      teamA: "India",
      teamB: "Australia",
      oversLimit: 20,
      currentInnings: 1,
      currentSeq: 0,
    },
  });
}
