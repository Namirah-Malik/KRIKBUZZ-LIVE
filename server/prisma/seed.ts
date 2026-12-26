import { PrismaClient } from "@prisma/client";
import { seedDemoMatch } from "../src/services/seedService";

const prisma = new PrismaClient();

async function main() {
  const match = await seedDemoMatch(prisma);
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
