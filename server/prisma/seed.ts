import { MatchStatus, PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const match = await prisma.match.upsert({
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

  console.log("Seeded match:", match);
}

main()
  .catch((error) => {
    console.error("Seed failed:", error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
