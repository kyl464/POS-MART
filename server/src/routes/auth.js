// src/routes/auth.js

import bcrypt from "bcryptjs";
import { prisma } from "../prisma.js";

export function registerAuth(app) {
  app.post("/auth/login", async (req, reply) => {
    const { username, password } = req.body ?? {};
    if (!username || !password)
      return reply.code(400).send({ error: "Missing creds" });

    const u = await prisma.user.findUnique({ where: { username } });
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
