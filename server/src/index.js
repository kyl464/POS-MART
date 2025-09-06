// src/index.js
import Fastify from "fastify";
import cors from "@fastify/cors";
import jwt from "@fastify/jwt";
import { registerAuth } from "./routes/auth.js";
import { syncPlugin } from "./routes/sync.js";
import fastifyStatic from "@fastify/static";
import path from "node:path";
import { prisma } from "./prisma.js";

const app = Fastify({ logger: true });

await app.register(cors, { origin: true });
await app.register(jwt, { secret: process.env.JWT_SECRET || "dev" });
await app.register(fastifyStatic, {
  root: path.join(process.cwd(), "uploads"),
  prefix: "/uploads/",
  decorateReply: false,
});
// route publik (tanpa token)
app.get("/health", async () => ({ ok: true }));

// auth publik
registerAuth(app);

// semua route /sync/** butuh token (diatur di plugin)
await app.register(syncPlugin, { prefix: "/sync" });

// --- Global error handler → catat ke AuditLog sebagai ERROR
app.setErrorHandler(async (err, req, reply) => {
  app.log.error(err);
  try {
    await prisma.auditLog.create({
      data: {
        userId: req.user?.sub ?? null,
        action: "ERROR",
        entity: "Server",
        entityId: `${req.method} ${req.url}`,
        before: req.body ? JSON.stringify(req.body).slice(0, 2000) : null,
        after: JSON.stringify({
          status: err.statusCode || 500,
          message: err.message,
        }),
      },
    });
  } catch (_) {
    /* ignore */
  }
  reply.code(err.statusCode || 500).send({ error: "Internal Server Error" });
});

const port = Number(process.env.PORT || 4000);
await app.listen({ port, host: "0.0.0.0" });
