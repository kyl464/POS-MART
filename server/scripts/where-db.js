import "dotenv/config";
import { prisma } from "../src/prisma.js";

try {
  const rows = await prisma.$queryRaw`PRAGMA database_list;`;
  console.log(rows);
} catch (e) {
  console.error(e);
} finally {
  await prisma.$disconnect();
}
