// src/routes/auth.js

import bcrypt from "bcryptjs";
import { prisma } from "../prisma.js";

// Lookup username case-insensitive (works across DBs; SQLite via raw)
async function findUserByUsernameInsensitive(uname) {
  try {
    // Works on Postgres/MySQL; throws on SQLite (no 'mode' support)
    return await prisma.user.findFirst({
      where: { username: { equals: String(uname), mode: "insensitive" } },
    });
  } catch {
    // SQLite fallback: raw SQL dengan lower()
    const rows = await prisma.$queryRaw`
      SELECT id, username, passwordHash, role
      FROM "User"
      WHERE lower(username) = lower(${String(uname)})
      LIMIT 1
    `;
    return Array.isArray(rows) && rows.length ? rows[0] : null;
  }
}

export function registerAuth(app) {
  app.post("/auth/login", async (req, reply) => {
    const { username, password } = req.body ?? {};
    if (!username || !password)
      return reply.code(400).send({ error: "Missing creds" });

    const u = await findUserByUsernameInsensitive(username);
    if (!u) return reply.code(401).send({ error: "Invalid login (user)" });

    const ok = await bcrypt.compare(password, u.passwordHash);
    if (!ok) return reply.code(401).send({ error: "Invalid login (pass)" });

    const token = app.jwt.sign(
      { sub: u.id, role: u.role },
      { expiresIn: "12h" }
    );
    return reply.send({ token, role: u.role });
  });

  app.get("/auth/users", async (_req, reply) => {
    const users = await prisma.user.findMany({
      select: { username: true, role: true },
      orderBy: { username: "asc" },
    });
    return reply.send(users);
  });
}
