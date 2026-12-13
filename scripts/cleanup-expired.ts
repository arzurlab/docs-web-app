import { prisma } from "@ekasaar/database";
import { runExpiredResourcesCleanup } from "@ekasaar/processing";

runExpiredResourcesCleanup()
  .then(async (report) => {
    console.log("EKASAAR cleanup completed:", report);
    await prisma.$disconnect();
  })
  .catch(async (err) => {
    console.error("Cleanup failed:", err);
    await prisma.$disconnect();
    process.exit(1);
  });
