# POS Offline-First (Monorepo)

Komponen:
- `server/` — Fastify + Prisma (JWT, /sync/pull, /sync/push)
- `admin-web/` — Next.js admin dashboard
- `POSAPP/` — Android (Kotlin + Compose + Room + WorkManager)
- `shared/` — `openapi.yaml`

## Quickstart (Dev)
1. `cd server && cp .env.example .env && npm i && npm run dev`
2. `cd admin-web && cp .env.example .env && npm i && npm run dev`
3. Set base URL di Android ke IP server LAN (dev emulator: `http://10.0.2.2:4000`)
4. Login di app (pakai user seed) → Sync Now.

Dok lengkap: lihat `docs/`.
