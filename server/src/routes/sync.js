// src/routes/sync.js
import { prisma } from "../prisma.js";
import fs from "node:fs/promises";
import path from "node:path";
import multipart from "@fastify/multipart";
import bcrypt from "bcryptjs";

export async function syncPlugin(app) {
  await app.register(multipart);
  app.addHook("onRequest", async (req, reply) => {
    try {
      await req.jwtVerify();
    } catch {
      return reply.code(401).send({ error: "unauthorized" });
    }
  });

  const requireAdmin = (req, reply) => {
    if (!req.user || String(req.user.role).toUpperCase() !== "ADMIN") {
      reply.code(403).send({ ok: false, error: "forbidden" });
      return false;
    }
    return true;
  };

  // === PULL: kirim snapshot data + stok non-negatif ===
  app.post("/pull", async (req) => {
    const now = new Date().toISOString();

    // config
    let cogsMode = "FIFO";
    try {
      const cfg = await prisma.config.findUnique({ where: { id: 1 } });
      if (cfg?.cogsMode) cogsMode = cfg.cogsMode;
    } catch (_) {
      /* ignore */
    }

    // product + variant
    const prods = await prisma.product.findMany({
      include: { variants: true },
    });

    // aggregate stok per variant
    let stockAgg = [];
    try {
      stockAgg = await prisma.stockLedger.groupBy({
        by: ["variantId"],
        _sum: { qty: true },
      });
    } catch (_) {
      stockAgg = [];
    }
    const stockMap = new Map(
      stockAgg.map((s) => [s.variantId, s._sum?.qty ?? 0])
    );

    const products = prods.map((p) => ({
      id: p.id,
      name: p.name,
      hasSerial: p.hasSerial ?? false,
      updatedAt: new Date(p.updatedAt ?? p.createdAt ?? new Date()).getTime(),
    }));

    // nama variant: sku → barcode → "color storage" → "Default"
    const variants = prods.flatMap((p) =>
      p.variants.map((v) => {
        const colorStorage = [v.color, v.storage]
          .filter(Boolean)
          .join(" ")
          .trim();
        const name = v.sku ?? v.barcode ?? (colorStorage || "Default");
        return { id: v.id, productId: p.id, name };
      })
    );

    const prices = prods.flatMap((p) =>
      p.variants.map((v) => ({
        variantId: v.id,
        price: p.basePrice ?? 0,
      }))
    );

    // ⬇️ PENTING: clamp stok ke ≥ 0 supaya tidak pernah kirim nilai negatif
    const stock = prods.flatMap((p) =>
      p.variants.map((v) => ({
        variantId: v.id,
        qty: Math.max(0, Number(stockMap.get(v.id) ?? 0)),
      }))
    );

    return {
      cursor: now,
      products,
      variants,
      prices,
      stock,
      serialsDelta: [],
      config: { cogsMode },
    };
  });

  // === PUSH: terima mutasi, cegah oversell ===
  app.post("/push", async (req) => {
    const { mutations = [] } = req.body ?? {};
    const userIdFromJwt = req.user?.sub ?? null;

    const results = [];
    for (const m of mutations) {
      const clientMutationId = m?.clientMutationId ?? null;

      try {
        if (m?.type === "SALE_CREATE") {
          const p = JSON.parse(m?.payload?.raw ?? "{}");

          const items = Array.isArray(p.items) ? p.items : [];
          const subtotal = items.reduce(
            (s, it) => s + Number(it.qty) * Number(it.price),
            0
          );
          const discount = Math.max(0, Number(p.discount ?? 0));
          const total = Math.max(0, subtotal - discount);
          const payments = Array.isArray(p.payments) ? p.payments : [];

          // resolve cashier
          let cashierId = userIdFromJwt;
          if (!cashierId && p.cashierUsername) {
            const u = await prisma.user.findFirst({
              where: { username: p.cashierUsername },
              select: { id: true },
            });
            cashierId = u?.id ?? null;
          }
          if (!cashierId) throw new Error("cashier not found");

          // simpan hasil transaksi luar-scope agar bisa dipakai sesudah $transaction
          let saleId = null;
          const createdPaymentIds = [];

          await prisma.$transaction(async (tx) => {
            // validasi stok
            for (const it of items) {
              const variantId = String(it.variantId);
              const qty = Number(it.qty);
              const agg = await tx.stockLedger.aggregate({
                where: { variantId },
                _sum: { qty: true },
              });
              const serverStock = agg._sum?.qty ?? 0;
              if (serverStock < qty) {
                throw new Error(
                  `insufficient stock for variant ${variantId} (have ${serverStock}, need ${qty})`
                );
              }
            }

            // create sale
            const sale = await tx.sale.create({
              data: {
                number: `S${Date.now()}`,
                cashierId,
                subtotal,
                discount,
                tax: 0,
                total,
                status: "FINAL",
              },
            });
            saleId = sale.id;

            // items + ledger
            for (const it of items) {
              const variantId = String(it.variantId);
              const qty = Number(it.qty);
              const price = Number(it.price);

              const variant = await tx.variant.findUnique({
                where: { id: variantId },
              });
              if (!variant) throw new Error(`variant not found: ${variantId}`);

              await tx.saleItem.create({
                data: { saleId: saleId, variantId, qty, price },
              });
              await tx.stockLedger.create({
                data: {
                  variantId,
                  qty: -qty,
                  type: "SALE",
                  refId: saleId,
                  unitCost: null,
                },
              });
            }

            // payments (urut sesuai payload)
            for (const pay of payments) {
              const method = String(pay.method ?? "").toUpperCase();
              const amount = Number(pay.amount ?? 0);
              const ref = pay.ref ? String(pay.ref) : null;
              const payment = await tx.payment.create({
                data: { saleId: saleId, method, amount, ref },
              });
              createdPaymentIds.push(payment.id);
            }
          });

          // hasil untuk mutasi ini
          results.push({
            clientMutationId,
            ok: true,
            error: null,
            data: { saleId, paymentIds: createdPaymentIds },
          });
        } else {
          // mutasi lain — ACK sederhana
          results.push({ clientMutationId, ok: true, error: null, data: null });
        }
      } catch (e) {
        results.push({
          clientMutationId,
          ok: false,
          error: e?.message ?? String(e),
          data: null,
        });
      }
    }

    return { results, cursor: new Date().toISOString() };
  });

  // POST /payments/:id/proof  (multipart: field 'file')
  app.post("/payments/:id/proof", async (req, reply) => {
    try {
      await req.jwtVerify();
    } catch {
      return reply.code(401).send({ ok: false, error: "unauthorized" });
    }

    const data = await req.file(); // field 'file'
    if (!data) return reply.code(400).send({ ok: false, error: "no file" });

    const paymentId = String(req.params.id);
    const buf = await data.toBuffer();

    const dir = path.join(process.cwd(), "uploads", "payments");
    await fs.mkdir(dir, { recursive: true });
    const filePath = path.join(dir, `${paymentId}.jpg`);
    await fs.writeFile(filePath, buf);

    // simpan URL relatif sederhana (bisa ganti CDN nanti)
    const url = `/uploads/payments/${paymentId}.jpg`;
    await prisma.payment.update({
      where: { id: paymentId },
      data: { proofUrl: url },
    });

    return { ok: true, url };
  });

  // Tambah di bagian bawah syncPlugin, setelah /push
  app.post("/admin/stock/adjust", async (req, reply) => {
    const { variantId, qty } = req.body ?? {};
    if (!variantId || typeof qty !== "number") {
      return reply.code(400).send({
        ok: false,
        error: "variantId (string) & qty (number) required",
      });
    }

    // Catat penyesuaian di StockLedger (positif = tambah stok, negatif = kurangi)
    await prisma.stockLedger.create({
      data: {
        variantId: String(variantId),
        qty: Number(qty),
        type: "ADJUST",
        refId: req.user?.sub ?? null,
        unitCost: null,
      },
    });

    // Kembalikan stok terbaru (clamp ke >= 0)
    const agg = await prisma.stockLedger.aggregate({
      where: { variantId: String(variantId) },
      _sum: { qty: true },
    });
    const newQty = Math.max(0, agg._sum?.qty ?? 0);
    return { ok: true, variantId: String(variantId), qty: newQty };
  });

  // ADMIN: create user (JWT required, role=ADMIN only)
  app.post("/admin/users", async (req, reply) => {
    if (!requireAdmin(req, reply)) return;

    const { username, password, role = "CASHIER" } = req.body ?? {};
    if (!username || !password) {
      return reply
        .code(400)
        .send({ ok: false, error: "username & password required" });
    }

    const exists = await prisma.user.findUnique({ where: { username } });
    if (exists) {
      return reply
        .code(409)
        .send({ ok: false, error: "username already exists" });
    }

    const passwordHash = await bcrypt.hash(String(password), 10);
    const r = String(role).toUpperCase();

    await prisma.user.create({
      data: { username: String(username), passwordHash, role: r },
    });

    return { ok: true, username, role: r };
  });

  // ADMIN: list users
  app.get("/admin/users", async (req, reply) => {
    if (!requireAdmin(req, reply)) return;
    const users = await prisma.user.findMany({
      select: { username: true, role: true },
      orderBy: { username: "asc" },
    });
    return users; // sesuai ApiService: List<UserLiteDto>
  });

  // ADMIN: update user (password dan/atau role)
  app.patch("/admin/users/:username", async (req, reply) => {
    if (!requireAdmin(req, reply)) return;
    const { username } = req.params;
    const { password, role } = req.body ?? {};

    const data = {};
    if (password && String(password).length > 0) {
      data.passwordHash = await bcrypt.hash(String(password), 10);
    }
    if (role && String(role).length > 0) {
      data.role = String(role).toUpperCase();
    }
    if (Object.keys(data).length === 0) {
      return reply.code(400).send({ ok: false, error: "no changes" });
    }

    try {
      await prisma.user.update({ where: { username: String(username) }, data });
      return { ok: true };
    } catch (e) {
      return reply.code(404).send({ ok: false, error: "user not found" });
    }
  });

  // ADMIN: delete user (blok hapus diri sendiri)
  app.delete("/admin/users/:username", async (req, reply) => {
    if (!requireAdmin(req, reply)) return;
    const { username } = req.params;

    // Cegah menghapus akun sendiri
    const me = await prisma.user.findUnique({ where: { id: req.user.sub } });
    if (me?.username === String(username)) {
      return reply
        .code(400)
        .send({ ok: false, error: "cannot delete yourself" });
    }

    try {
      await prisma.user.delete({ where: { username: String(username) } });
      return { ok: true };
    } catch (e) {
      return reply.code(404).send({ ok: false, error: "user not found" });
    }
  });
}
