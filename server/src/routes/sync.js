// src/routes/sync.js
import { prisma } from "../prisma.js";
import fs from "node:fs/promises";
import path from "node:path";
import multipart from "@fastify/multipart";
import bcrypt from "bcryptjs";

export async function syncPlugin(app) {
  await app.register(multipart);

  // Semua /sync/** butuh JWT
  app.addHook("onRequest", async (req, reply) => {
    try {
      await req.jwtVerify();
    } catch {
      return reply.code(401).send({ error: "unauthorized" });
    }
  });

  // --- Guards & utils --------------------------------------------------------
  const requireAdmin = (req, reply) => {
    if (!req.user || String(req.user.role).toUpperCase() !== "ADMIN") {
      reply.code(403).send({ ok: false, error: "forbidden" });
      return false;
    }
    return true;
  };

  const getClientIp = (req) =>
    (req.headers["x-forwarded-for"]?.toString().split(",")[0] ?? "").trim() ||
    req.ip ||
    "";

  const isPrivateIp = (ipRaw) => {
    const ip = (ipRaw || "").replace("::ffff:", "");
    if (!ip) return false;
    if (ip === "127.0.0.1" || ip === "::1") return true;
    if (ip.startsWith("10.")) return true;
    if (ip.startsWith("192.168.")) return true;
    if (ip.startsWith("172.")) {
      const n = Number(ip.split(".")[1] || "0");
      if (n >= 16 && n <= 31) return true;
    }
    return false;
  };

  const requireLan = (req, reply) => {
    if (process.env.ALLOW_NON_LAN === "1") return true; // dev override
    const ip = getClientIp(req);
    if (!isPrivateIp(ip)) {
      reply.code(403).send({ ok: false, error: "NOT_ON_LAN" });
      return false;
    }
    return true;
  };

  const logAudit = async (
    client,
    userId,
    action,
    entity,
    entityId,
    before,
    after
  ) => {
    try {
      await client.auditLog.create({
        data: {
          userId: userId ?? null,
          action,
          entity,
          entityId: entityId ?? null,
          before: before ? JSON.stringify(before) : null,
          after: after ? JSON.stringify(after) : null,
        },
      });
    } catch (_) {
      /* ignore audit failure */
    }
  };

  const mapUniqueErr = (e) => {
    if (e?.code === "P2002") {
      const t = (e.meta?.target || []).join(",");
      if (t.includes("sku")) return { status: 409, code: "SKU_DUPLICATE" };
      if (t.includes("barcode"))
        return { status: 409, code: "BARCODE_DUPLICATE" };
      if (t.includes("imei")) return { status: 409, code: "IMEI_DUPLICATE" };
    }
    return null;
  };

  // === PULL snapshot (tetap) =================================================
  app.post("/pull", async (req) => {
    const now = new Date().toISOString();

    // config
    let cogsMode = "FIFO";
    try {
      const cfg = await prisma.config.findUnique({ where: { id: 1 } });
      if (cfg?.cogsMode) cogsMode = cfg.cogsMode;
    } catch (_) {}

    // product + variant (hanya active)
    const prods = await prisma.product.findMany({
      where: { isActive: true },
      include: { variants: { where: { isActive: true } } },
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

    // clamp stok ke ≥ 0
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

  // === PUSH mutasi penjualan (tetap) ========================================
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

            // payments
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

          results.push({
            clientMutationId,
            ok: true,
            error: null,
            data: { saleId, paymentIds: createdPaymentIds },
          });
        } else {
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

  // === Upload bukti pembayaran (tetap) ======================================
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

    const url = `/uploads/payments/${paymentId}.jpg`;
    await prisma.payment.update({
      where: { id: paymentId },
      data: { proofUrl: url },
    });

    return { ok: true, url };
  });

  // === ADMIN: Stock Adjust (upgrade: blok minus + reason/note) ===============
  app.post("/admin/stock/adjust", async (req, reply) => {
    if (!requireAdmin(req, reply) || !requireLan(req, reply)) return;
    const {
      variantId,
      qty,
      reason = "CORRECTION",
      note = null,
    } = req.body ?? {};
    if (!variantId || typeof qty !== "number") {
      return reply.code(400).send({
        ok: false,
        error: "variantId (string) & qty (number) required",
      });
    }

    const result = await prisma.$transaction(
      async (tx) => {
        // hitung stok current DI DALAM transaksi (atomic)
        const agg = await tx.stockLedger.aggregate({
          where: { variantId: String(variantId) },
          _sum: { qty: true },
        });
        const current = Number(agg._sum?.qty ?? 0);
        const next = current + Number(qty);
        if (next < 0) {
          throw Object.assign(new Error("STOCK_NEGATIVE"), { http: 400 });
        }

        await tx.stockLedger.create({
          data: {
            variantId: String(variantId),
            qty: Number(qty),
            type: "ADJUST",
            refId: req.user?.sub ?? null,
            unitCost: null,
          },
        });
        await logAudit(
          tx, // ← pakai tx
          req.user?.sub,
          "STOCK_ADJUST",
          "Variant",
          String(variantId),
          { from: current },
          { to: next, reason, note }
        );
        return { next };
      },
      { timeout: 20000, maxWait: 5000 } // ↑ tambah timeout 20s
    );

    return { ok: true, variantId: String(variantId), qty: result.next };
  });

  // === ADMIN: Products CRUD ==================================================
  app.get("/admin/products", async (req, reply) => {
    if (!requireAdmin(req, reply)) return;
    const {
      query = "",
      brand,
      category,
      active = "true",
      page = "1",
      pageSize = "50",
      sort = "createdAt", // name | brand | category | basePrice | createdAt | updatedAt
      dir = "desc", // asc | desc
    } = req.query ?? {};

    const where = {
      ...(brand ? { brand } : {}),
      ...(category ? { category } : {}),
      ...(active !== "" ? { isActive: active !== "false" } : {}),
      ...(query
        ? {
            OR: [
              { name: { contains: query } },
              { brand: { contains: query } },
              { category: { contains: query } },
            ],
          }
        : {}),
    };

    const take = Math.min(200, Number(pageSize) || 50);
    const skip = (Math.max(1, Number(page) || 1) - 1) * take;

    const allowedSort = new Set([
      "name",
      "brand",
      "category",
      "basePrice",
      "createdAt",
      "updatedAt",
    ]);
    const sKey = allowedSort.has(String(sort)) ? String(sort) : "createdAt";
    const sDir = String(dir).toLowerCase() === "asc" ? "asc" : "desc";

    const [items, total] = await Promise.all([
      prisma.product.findMany({
        where,
        orderBy: { [sKey]: sDir },
        skip,
        take,
      }),
      prisma.product.count({ where }),
    ]);

    const productIds = items.map((p) => p.id);
    if (!productIds.length)
      return { items: [], total, page: Number(page), pageSize: take };

    const variants = await prisma.variant.findMany({
      where: { productId: { in: productIds }, isActive: true },
      select: { id: true, productId: true },
    });
    const variantsByProduct = new Map(productIds.map((id) => [id, []]));
    for (const v of variants) variantsByProduct.get(v.productId)?.push(v.id);

    const variantCountMap = new Map(productIds.map((id) => [id, 0]));
    for (const [pid, arr] of variantsByProduct.entries())
      variantCountMap.set(pid, arr.length);

    const allVariantIds = variants.map((v) => v.id);

    // stok sum per product
    let stockByVariant = new Map();
    if (allVariantIds.length) {
      const grouped = await prisma.stockLedger.groupBy({
        by: ["variantId"],
        where: { variantId: { in: allVariantIds } },
        _sum: { qty: true },
      });
      stockByVariant = new Map(
        grouped.map((g) => [g.variantId, g._sum?.qty ?? 0])
      );
    }
    const stockQtySumMap = new Map(productIds.map((id) => [id, 0]));
    for (const [pid, arr] of variantsByProduct.entries()) {
      let s = 0;
      for (const vid of arr) s += Number(stockByVariant.get(vid) ?? 0);
      stockQtySumMap.set(pid, Math.max(0, s));
    }

    // serial count
    let serialCountByVariant = new Map();
    if (allVariantIds.length) {
      const serialGrouped = await prisma.serialNumber.groupBy({
        by: ["variantId"],
        where: { variantId: { in: allVariantIds } },
        _count: { _all: true },
      });
      serialCountByVariant = new Map(
        serialGrouped.map((g) => [g.variantId, g._count?._all ?? 0])
      );
    }
    const serialCountMap = new Map(productIds.map((id) => [id, 0]));
    for (const [pid, arr] of variantsByProduct.entries()) {
      let c = 0;
      for (const vid of arr) c += Number(serialCountByVariant.get(vid) ?? 0);
      serialCountMap.set(pid, c);
    }

    const enriched = items.map((p) => ({
      ...p,
      variantCount: variantCountMap.get(p.id) ?? 0,
      stockQtySum: stockQtySumMap.get(p.id) ?? 0,
      serialCount: p.hasSerial ? serialCountMap.get(p.id) ?? 0 : 0,
    }));

    return { items: enriched, total, page: Number(page), pageSize: take };
  });

  app.post("/admin/products", async (req, reply) => {
    if (!requireAdmin(req, reply) || !requireLan(req, reply)) return;
    const {
      name,
      brand = null,
      category = null,
      basePrice,
      hasSerial = false,
    } = req.body ?? {};
    if (!name || typeof basePrice !== "number") {
      return reply.code(400).send({ ok: false, error: "VALIDATION_ERROR" });
    }
    const created = await prisma.product.create({
      data: {
        name: String(name),
        brand: brand ? String(brand) : null,
        category: category ? String(category) : null,
        basePrice: Number(basePrice),
        hasSerial: !!hasSerial,
      },
    });
    await logAudit(
      prisma,
      req.user?.sub,
      "CREATE",
      "Product",
      created.id,
      null,
      created
    );
    return { ok: true, product: created };
  });

  app.patch("/admin/products/:id", async (req, reply) => {
    if (!requireAdmin(req, reply) || !requireLan(req, reply)) return;
    const { id } = req.params;
    const before = await prisma.product.findUnique({
      where: { id: String(id) },
    });
    if (!before) return reply.code(404).send({ ok: false, error: "NOT_FOUND" });

    const { name, brand, category, basePrice, hasSerial, isActive } =
      req.body ?? {};
    const data = {};
    if (name !== undefined) data.name = String(name);
    if (brand !== undefined) data.brand = brand ? String(brand) : null;
    if (category !== undefined)
      data.category = category ? String(category) : null;
    if (basePrice !== undefined) data.basePrice = Number(basePrice);
    if (hasSerial !== undefined) data.hasSerial = !!hasSerial;
    if (isActive !== undefined) data.isActive = !!isActive;

    const updated = await prisma.product.update({
      where: { id: String(id) },
      data,
    });
    await logAudit(
      prisma,
      req.user?.sub,
      "UPDATE",
      "Product",
      String(id),
      before,
      updated
    );
    return { ok: true, product: updated };
  });

  app.patch("/admin/products/:id/price", async (req, reply) => {
    if (!requireAdmin(req, reply) || !requireLan(req, reply)) return;
    const { id } = req.params;
    const { basePrice } = req.body ?? {};
    if (typeof basePrice !== "number") {
      return reply.code(400).send({ ok: false, error: "VALIDATION_ERROR" });
    }
    const before = await prisma.product.findUnique({
      where: { id: String(id) },
    });
    if (!before) return reply.code(404).send({ ok: false, error: "NOT_FOUND" });

    const updated = await prisma.product.update({
      where: { id: String(id) },
      data: { basePrice: Number(basePrice) },
    });
    await logAudit(
      prisma,
      req.user?.sub,
      "UPDATE_PRICE",
      "Product",
      String(id),
      before,
      updated
    );
    return { ok: true, product: updated };
  });

  app.delete("/admin/products/:id", async (req, reply) => {
    if (!requireAdmin(req, reply) || !requireLan(req, reply)) return;
    const { id } = req.params;
    const before = await prisma.product.findUnique({
      where: { id: String(id) },
    });
    if (!before) return reply.code(404).send({ ok: false, error: "NOT_FOUND" });

    const updated = await prisma.product.update({
      where: { id: String(id) },
      data: { isActive: false },
    });
    await logAudit(
      prisma,
      req.user?.sub,
      "SOFT_DELETE",
      "Product",
      String(id),
      before,
      updated
    );
    return { ok: true };
  });

  // === ADMIN: Variants CRUD ==================================================
  app.get("/admin/variants", async (req, reply) => {
    if (!requireAdmin(req, reply)) return;
    const {
      productId,
      active = "true",
      query = "",
      page = "1",
      pageSize = "50",
    } = req.query ?? {};

    const where = {
      ...(productId ? { productId: String(productId) } : {}),
      ...(active !== "" ? { isActive: active !== "false" } : {}),
      ...(query
        ? {
            OR: [
              { sku: { contains: query } },
              { barcode: { contains: query } },
              { color: { contains: query } },
              { storage: { contains: query } },
            ],
          }
        : {}),
    };

    const take = Math.min(200, Number(pageSize) || 50);
    const skip = (Math.max(1, Number(page) || 1) - 1) * take;

    const [items, total] = await Promise.all([
      prisma.variant.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take,
      }),
      prisma.variant.count({ where }),
    ]);

    const ids = items.map((v) => v.id);
    if (!ids.length)
      return { items: [], total, page: Number(page), pageSize: take };

    // stok per variant
    let stockMap = new Map();
    const stock = await prisma.stockLedger.groupBy({
      by: ["variantId"],
      where: { variantId: { in: ids } },
      _sum: { qty: true },
    });
    stockMap = new Map(stock.map((g) => [g.variantId, g._sum?.qty ?? 0]));

    // serial per variant
    let serialMap = new Map();
    const serial = await prisma.serialNumber.groupBy({
      by: ["variantId"],
      where: { variantId: { in: ids } },
      _count: { _all: true },
    });
    serialMap = new Map(serial.map((g) => [g.variantId, g._count?._all ?? 0]));

    const enriched = items.map((v) => ({
      ...v,
      stockQty: Math.max(0, Number(stockMap.get(v.id) ?? 0)),
      serialCount: Number(serialMap.get(v.id) ?? 0),
    }));

    return { items: enriched, total, page: Number(page), pageSize: take };
  });

  app.post("/admin/variants", async (req, reply) => {
    if (!requireAdmin(req, reply) || !requireLan(req, reply)) return;
    const {
      productId,
      color = null,
      storage = null,
      sku = null,
      barcode = null,
      isActive = true,
    } = req.body ?? {};
    if (!productId) {
      return reply.code(400).send({ ok: false, error: "VALIDATION_ERROR" });
    }
    try {
      const created = await prisma.variant.create({
        data: {
          productId: String(productId),
          color: color ? String(color) : null,
          storage: storage ? String(storage) : null,
          sku: sku ? String(sku) : null,
          barcode: barcode ? String(barcode) : null,
          isActive: !!isActive,
        },
      });
      await logAudit(
        prisma,
        req.user?.sub,
        "CREATE",
        "Variant",
        created.id,
        null,
        created
      );
      return { ok: true, variant: created };
    } catch (e) {
      const m = mapUniqueErr(e);
      if (m) return reply.code(m.status).send({ ok: false, error: m.code });
      throw e;
    }
  });

  app.patch("/admin/variants/:id", async (req, reply) => {
    if (!requireAdmin(req, reply) || !requireLan(req, reply)) return;
    const { id } = req.params;
    const before = await prisma.variant.findUnique({
      where: { id: String(id) },
    });
    if (!before) return reply.code(404).send({ ok: false, error: "NOT_FOUND" });

    const { color, storage, sku, barcode, isActive } = req.body ?? {};
    const data = {};
    if (color !== undefined) data.color = color ? String(color) : null;
    if (storage !== undefined) data.storage = storage ? String(storage) : null;
    if (sku !== undefined) data.sku = sku ? String(sku) : null;
    if (barcode !== undefined) data.barcode = barcode ? String(barcode) : null;
    if (isActive !== undefined) data.isActive = !!isActive;

    try {
      const updated = await prisma.variant.update({
        where: { id: String(id) },
        data,
      });
      await logAudit(
        prisma,
        req.user?.sub,
        "UPDATE",
        "Variant",
        String(id),
        before,
        updated
      );
      return { ok: true, variant: updated };
    } catch (e) {
      const m = mapUniqueErr(e);
      if (m) return reply.code(m.status).send({ ok: false, error: m.code });
      throw e;
    }
  });

  app.delete("/admin/variants/:id", async (req, reply) => {
    if (!requireAdmin(req, reply) || !requireLan(req, reply)) return;
    const { id } = req.params;
    const before = await prisma.variant.findUnique({
      where: { id: String(id) },
    });
    if (!before) return reply.code(404).send({ ok: false, error: "NOT_FOUND" });

    const updated = await prisma.variant.update({
      where: { id: String(id) },
      data: { isActive: false },
    });
    await logAudit(
      prisma,
      req.user?.sub,
      "CREATE",
      "Product",
      created.id,
      null,
      created
    );
    return { ok: true };
  });

  // === ADMIN: Serial/IMEI import & delete (NO long transaction; with compensating rollback) ===
  app.post("/admin/serials/import", async (req, reply) => {
    if (!requireAdmin(req, reply) || !requireLan(req, reply)) return;
    const { variantId, imeis } = req.body ?? {};
    if (!variantId || !Array.isArray(imeis) || imeis.length === 0) {
      return reply.code(400).send({ ok: false, error: "VALIDATION_ERROR" });
    }

    // cek product.hasSerial
    const v = await prisma.variant.findUnique({
      where: { id: String(variantId) },
      include: { product: true },
    });
    if (!v) return reply.code(404).send({ ok: false, error: "NOT_FOUND" });
    if (!v.product.hasSerial)
      return reply
        .code(400)
        .send({ ok: false, error: "PRODUCT_NOT_SERIALIZED" });

    // normalisasi + cek duplikat di payload
    const list = imeis.map((s) => String(s).trim()).filter(Boolean);
    const dupInPayload = list.filter((x, i) => list.indexOf(x) !== i);
    if (dupInPayload.length) {
      return reply.code(409).send({
        ok: false,
        error: "IMEI_DUPLICATE_IN_PAYLOAD",
        details: dupInPayload,
      });
    }

    // pre-check duplikat di DB agar insert tidak pernah separuh jalan
    const exists = await prisma.serialNumber.findMany({
      where: { imei: { in: list } },
      select: { imei: true },
    });
    if (exists.length) {
      return reply.code(409).send({
        ok: false,
        error: "IMEI_DUPLICATE",
        details: exists.map((e) => e.imei),
      });
    }

    // INSERT per-chunk DI LUAR transaksi interaktif (hindari timeout 5s)
    const CHUNK = 300; // sesuaikan kalau masih lambat
    const inserted = new Set(); // catat untuk rollback kompensasi bila ada error

    try {
      for (let i = 0; i < list.length; i += CHUNK) {
        const chunk = list.slice(i, i + CHUNK);
        // catat dulu (untuk rollback jika step ini gagal selanjutnya)
        chunk.forEach((imei) => inserted.add(imei));

        // 1 call = 1 statement; jauh lebih cepat daripada loop satu-satu
        await prisma.serialNumber.createMany({
          data: chunk.map((imei) => ({ variantId: String(variantId), imei })),
        });
      }

      // audit di luar transaksi panjang (ringan, cepat)
      try {
        await prisma.auditLog.create({
          data: {
            userId: req.user?.sub ?? null,
            action: "SERIAL_IMPORT",
            entity: "Variant",
            entityId: String(variantId),
            before: null,
            after: JSON.stringify({ count: list.length }),
          },
        });
      } catch (_) {
        /* ignore */
      }

      return { ok: true, count: list.length };
    } catch (e) {
      // Rollback kompensasi: hapus semua IMEI yang mungkin sudah ter-insert
      try {
        if (inserted.size > 0) {
          await prisma.serialNumber.deleteMany({
            where: { imei: { in: Array.from(inserted) } },
          });
        }
      } catch (_) {
        /* ignore rollback failure */
      }

      // map error unik (kalau kebetulan ada race)
      if (e?.code === "P2002") {
        return reply.code(409).send({ ok: false, error: "IMEI_DUPLICATE" });
      }
      return reply.code(500).send({
        ok: false,
        error: "IMPORT_FAILED",
        details: String(e?.message || e),
      });
    }
  });

  // === ADMIN: Serials lookup & delete aliases =================================

  // List/lookup serials to retrieve serialId before delete
  app.get("/admin/serials", async (req, reply) => {
    if (!requireAdmin(req, reply)) return;
    const { variantId, imei, page = "1", pageSize = "50" } = req.query ?? {};

    const where = {
      ...(variantId ? { variantId: String(variantId) } : {}),
      ...(imei
        ? { imei: { contains: String(imei), mode: "insensitive" } }
        : {}),
    };

    const take = Math.min(200, Number(pageSize) || 50);
    const skip = (Math.max(1, Number(page) || 1) - 1) * take;

    const [items, total] = await Promise.all([
      prisma.serialNumber.findMany({
        where,
        orderBy: { id: "desc" },
        skip,
        take,
        select: {
          id: true,
          imei: true,
          variantId: true,
          status: true,
          saleItemId: true,
        },
      }),
      prisma.serialNumber.count({ where }),
    ]);

    return { items, total, page: Number(page), pageSize: take };
  });

  // Delete by serialId (path param) — main route
  app.delete("/admin/serials/:id", async (req, reply) => {
    if (!requireAdmin(req, reply) || !requireLan(req, reply)) return;
    const { id } = req.params;
    const sn = await prisma.serialNumber.findUnique({
      where: { id: String(id) },
    });
    if (!sn) return reply.code(404).send({ ok: false, error: "NOT_FOUND" });
    if (sn.saleItemId) {
      return reply.code(400).send({ ok: false, error: "SERIAL_ALREADY_USED" });
    }
    await prisma.serialNumber.delete({ where: { id: String(id) } });
    await logAudit(
      prisma,
      req.user?.sub,
      "SERIAL_DELETE",
      "SerialNumber",
      String(id),
      sn,
      null
    );
    return { ok: true };
  });

  // Delete alias: /admin/serials?id=SERIAL_ID (query)
  app.delete("/admin/serials", async (req, reply) => {
    if (!requireAdmin(req, reply) || !requireLan(req, reply)) return;
    const id = req.query?.id;
    if (!id)
      return reply.code(400).send({ ok: false, error: "VALIDATION_ERROR" });
    const sn = await prisma.serialNumber.findUnique({
      where: { id: String(id) },
    });
    if (!sn) return reply.code(404).send({ ok: false, error: "NOT_FOUND" });
    if (sn.saleItemId) {
      return reply.code(400).send({ ok: false, error: "SERIAL_ALREADY_USED" });
    }
    await prisma.serialNumber.delete({ where: { id: String(id) } });
    await logAudit(
      prisma,
      req.user?.sub,
      "SERIAL_DELETE",
      "SerialNumber",
      String(id),
      sn,
      null
    );
    return { ok: true };
  });

  // Delete by IMEI (sometimes easier from UI)
  app.delete("/admin/serials/by-imei/:imei", async (req, reply) => {
    if (!requireAdmin(req, reply) || !requireLan(req, reply)) return;
    const { imei } = req.params;
    const sn = await prisma.serialNumber.findUnique({
      where: { imei: String(imei) },
    });
    if (!sn) return reply.code(404).send({ ok: false, error: "NOT_FOUND" });
    if (sn.saleItemId) {
      return reply.code(400).send({ ok: false, error: "SERIAL_ALREADY_USED" });
    }
    await prisma.serialNumber.delete({ where: { id: sn.id } });
    await logAudit(
      prisma,
      req.user?.sub,
      "SERIAL_DELETE",
      "SerialNumber",
      sn.id,
      sn,
      null
    );
    return { ok: true };
  });

  // --- debug: list all registered /sync routes (GET) ---------------------------
  app.get("/__routes", async (_req, _reply) => {
    // minimalist list of routes under this plugin prefix
    const routes = [];
    app.routes.forEach?.(() => {}); // noop guard
    // fallback: print a static curated list (kept tiny for safety)
    return {
      hint: "This is a lightweight debug endpoint. If a route 404s, ensure this server instance is using the updated file.",
      examples: [
        "GET    /sync/admin/serials?variantId=...&page=1&pageSize=50",
        "DELETE /sync/admin/serials/:id",
        "DELETE /sync/admin/serials?id=SERIAL_ID",
        "DELETE /sync/admin/serials/by-imei/:imei",
      ],
    };
  });
}
