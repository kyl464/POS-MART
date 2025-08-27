import { prisma } from "../src/prisma.js";
import bcrypt from "bcryptjs";

const main = async () => {
  const hash = await bcrypt.hash("admin123", 10);
  await prisma.user.upsert({
    where: { username: "admin" },
    update: { passwordHash: hash, role: "ADMIN" },
    create: { username: "admin", passwordHash: hash, role: "ADMIN" },
  });
  console.log("OK: admin/admin123 siap");
};

main().finally(() => prisma.$disconnect());
