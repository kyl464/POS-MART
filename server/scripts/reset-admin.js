import { prisma } from "../src/prisma.js";
import bcrypt from "bcryptjs";

try {
  const hash = await bcrypt.hash("admin123", 10);
  await prisma.user.upsert({
    where: { username: "admin" },
    update: { passwordHash: hash, role: "ADMIN" },
    create: { username: "admin", passwordHash: hash, role: "ADMIN" },
  });
  console.log("OK: admin/admin123 siap. (Ubah nanti di menu Pengaturan)");
} catch (e) {
  console.error(e);
  process.exit(1);
} finally {
  await prisma.$disconnect();
}
