
### `server/README.md`
```md
# Server (Fastify + Prisma)

## Env
Salin `.env.example` → `.env` (JWT_SECRET, DATABASE_URL, PORT=4000)

## Run
- Dev: `npm i && npm run dev`
- Prod Windows:
  - Build exe (opsi): pakai `pkg`/`nexe` **atau**
  - Jalankan Node sebagai service: baca `../docs/RUNBOOK-windows-server.md`

## Endpoint
- `POST /auth/login` -> {token, role}
- `POST /sync/pull` (JWT)
- `POST /sync/push` (JWT)
- `GET /health` -> { ok: true }

## Notes
- Semua `/sync/**` butuh JWT (lihat `src/routes/sync.js`).
