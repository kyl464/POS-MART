# Menjalankan Server saat Startup Windows

## Opsi 1 — PM2 + pm2-windows-startup
1. Install Node.js LTS
2. `npm i -g pm2`
3. `pm2 start src/index.js --name pos-server`
4. `pm2 save`
5. `pm2-startup install` (atau `pm2-startup enable`) — otomatis jalan saat boot
6. Log: `pm2 logs pos-server`

## Opsi 2 — NSSM (Non-Sucking Service Manager)
1. Download NSSM
2. `nssm install pos-server`
   - Path: `node.exe`
   - Arguments: `--env-file=.env src/index.js`
   - Startup dir: folder `server/`
3. Start service di Services.msc

## Backup
- DB Prisma (SQLite): backup file `prisma/dev.db`
