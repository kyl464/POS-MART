// src/index.js
import Fastify from "fastify";
import cors from "@fastify/cors";
import jwt from "@fastify/jwt";
import { registerAuth } from "./routes/auth.js";
import { syncPlugin } from "./routes/sync.js";
import fastifyStatic from "@fastify/static";
import path from "node:path";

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

// JANGAN definisikan route lain di sini untuk /sync/pull

const port = Number(process.env.PORT || 4000);
await app.listen({ port, host: "0.0.0.0" });
