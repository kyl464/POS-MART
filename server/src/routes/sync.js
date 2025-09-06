// src/routes/sync.js
import { prisma } from "../prisma.js";
import fs from "node:fs/promises";
import path from "node:path";
import multipart from "@fastify/multipart";
import bcrypt from "bcryptjs";

export async function syncPlugin(app) {
  await app.register(multipart);
  // ---- helpers utk ChangeRequest ----
  const ensureCR = (reply) => {
    if (!prisma.changeRequest) {
      reply.code(500).send({
        ok: false,
        error: "CHANGE_REQUEST_MODEL_MISSING_RUN_MIGRATE_AND_GENERATE",
      });
      return false;
    }
    return true;
  };

  // helper: find ChangeRequest by id (mau String/Int) tanpa pecah karena tipe
  const findCRByIdFlexible = async (rawId) => {
    // 1) coba apa adanya (kalau sudah sesuai tipe schema)
    try {
      const cr = await prisma.changeRequest.findUnique({
        where: { id: rawId },
      });
      if (cr) return cr;
    } catch (_) {}

    // 2) kalau id kelihatan angka, coba Number
    const s = String(rawId);
    if (/^\d+$/.test(s)) {
      try {
        const cr2 = await prisma.changeRequest.findUnique({
          where: { id: Number(s) },
        });
        if (cr2) return cr2;
      } catch (_) {}
    }

    // 3) fallback pakai String
    try {
      const cr3 = await prisma.changeRequest.findUnique({
        where: { id: String(rawId) },
      });
      if (cr3) return cr3;
    } catch (_) {}

    return null;
  };

  // normalisasi field teks ("" -> null)
  const normText = (v) => {
    if (v === undefined) return undefined;
    const s = String(v).trim();
    return s.length ? s : null;
  };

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

  // --- Guards & utils ---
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
      const row = await client.auditLog.create({
        data: {
          userId: userId ?? null,
          action,
          entity,
          entityId: entityId ?? null,
          before: before ? JSON.stringify(before) : null,
          after: after ? JSON.stringify(after) : null,
        },
      });
      return row.id; // <— penting: kembalikan ID log
    } catch (_) {
      return null; // aman kalau gagal, caller bisa fallback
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
  // --- Helpers: username case-insensitive (SQLite safe) ----------------------
  const findUserByUsernameInsensitive = async (username) => {
    const s = String(username || "");
    if (!s) return null;
    // 1) coba exact (kalau ada unique index username)
    try {
      const exact = await prisma.user.findUnique({ where: { username: s } });
      if (exact) return exact;
    } catch (_) {
      /* ignore */
    }

    // 2) fallback: scan kecil lalu cocokan di JS (user table biasanya kecil)
    const all = await prisma.user.findMany({
      select: { id: true, username: true, role: true, passwordHash: true },
    });
    return (
      all.find((u) => (u.username || "").toLowerCase() === s.toLowerCase()) ||
      null
    );
  };

  const usernameExistsInsensitive = async (username) => {
    return !!(await findUserByUsernameInsensitive(username));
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
      include: {
        variants: {
          where: { isActive: true },
          select: {
            id: true,
            productId: true,
            sku: true,
            barcode: true,
            color: true,
            storage: true,
            priceOverride: true,
          },
        },
      },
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

    // effectivePrice: override → else product.basePrice
    const prices = prods.flatMap((p) =>
      p.variants.map((v) => ({
        variantId: v.id,
        price: Number.isInteger(v.priceOverride)
          ? Number(v.priceOverride)
          : p.basePrice ?? 0,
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
            const u = await findUserByUsernameInsensitive(p.cashierUsername);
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
        select: {
          id: true,
          productId: true,
          color: true,
          storage: true,
          sku: true,
          barcode: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
          priceOverride: true,
        },
      }),
      prisma.variant.count({ where }),
    ]);

    const ids = items.map((v) => v.id);
    if (!ids.length)
      return { items: [], total, page: Number(page), pageSize: take };

    const productIds = Array.from(new Set(items.map((i) => i.productId)));
    const products = await prisma.product.findMany({
      where: { id: { in: productIds } },
      select: { id: true, basePrice: true },
    });
    const basePriceMap = new Map(products.map((p) => [p.id, p.basePrice ?? 0]));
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

    const enriched = items.map((v) => {
      const base = Number(basePriceMap.get(v.productId) ?? 0);
      const hasOverride = Number.isInteger(v.priceOverride);
      const effectivePrice = hasOverride ? Number(v.priceOverride) : base;
      return {
        ...v,
        stockQty: Math.max(0, Number(stockMap.get(v.id) ?? 0)),
        serialCount: Number(serialMap.get(v.id) ?? 0),
        effectivePrice,
        hasOverride,
      };
    });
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
      "SOFT_DELETE",
      "Variant",
      String(id),
      before,
      updated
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
      ...(imei ? { imei: { contains: String(imei) } } : {}),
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

  // === ADMIN: Set/Clear Variant Price Override ===============================
  app.patch("/admin/variants/:id/price-override", async (req, reply) => {
    if (!requireAdmin(req, reply)) return;
    const { id } = req.params;
    const { priceOverride } = req.body ?? {};

    const before = await prisma.variant.findUnique({
      where: { id: String(id) },
      select: { id: true, productId: true, priceOverride: true },
    });
    if (!before) return reply.code(404).send({ ok: false, error: "NOT_FOUND" });

    if (priceOverride !== null && priceOverride !== undefined) {
      if (typeof priceOverride !== "number" || priceOverride < 0) {
        return reply.code(400).send({ ok: false, error: "VALIDATION_ERROR" });
      }
    }

    const updated = await prisma.variant.update({
      where: { id: String(id) },
      data: { priceOverride: priceOverride ?? null },
    });
    await logAudit(
      prisma,
      req.user?.sub,
      "UPDATE_PRICE_OVERRIDE",
      "Variant",
      String(id),
      before,
      updated
    );
    return { ok: true, variant: updated };
  });

  // === ADMIN: Users CRUD (JWT + ADMIN, tanpa LAN guard) =======================
  app.get("/admin/users", async (req, reply) => {
    if (!requireAdmin(req, reply)) return;
    const users = await prisma.user.findMany({
      select: { username: true, role: true },
      orderBy: { username: "asc" },
    });
    return users; // Android: List<UserLiteDto>
  });

  app.post("/admin/users", async (req, reply) => {
    if (!requireAdmin(req, reply)) return;
    const { username, password, role } = req.body ?? {};
    if (
      !username ||
      !password ||
      !role ||
      typeof username !== "string" ||
      typeof password !== "string" ||
      typeof role !== "string"
    ) {
      return reply.code(400).send({ ok: false, error: "VALIDATION_ERROR" });
    }
    const uname = username.trim();
    const r = role.trim().toUpperCase();
    if (!uname || !password.trim() || !["ADMIN", "CASHIER"].includes(r)) {
      return reply.code(400).send({ ok: false, error: "VALIDATION_ERROR" });
    }

    if (await usernameExistsInsensitive(uname)) {
      return reply.code(409).send({ ok: false, error: "USERNAME_TAKEN" });
    }

    const hash = await bcrypt.hash(password, 10);
    const created = await prisma.user.create({
      data: { username: uname, passwordHash: hash, role: r },
    });
    await logAudit(prisma, req.user?.sub, "CREATE", "User", created.id, null, {
      username: created.username,
      role: created.role,
    });
    return { ok: true };
  });

  app.patch("/admin/users/:username", async (req, reply) => {
    if (!requireAdmin(req, reply)) return;

    const rawUsername = String(req.params.username || "");
    const { password, role } = req.body ?? {};

    const before = await findUserByUsernameInsensitive(rawUsername);
    if (!before) {
      return reply.code(404).send({ ok: false, error: "NOT_FOUND" });
    }

    const data = {};
    if (typeof password === "string" && password.trim().length > 0) {
      data.passwordHash = await bcrypt.hash(password, 10);
    }
    if (typeof role === "string" && role.trim().length > 0) {
      const r = role.trim().toUpperCase();
      if (!["ADMIN", "CASHIER"].includes(r)) {
        return reply.code(400).send({ ok: false, error: "VALIDATION_ERROR" });
      }
      data.role = r;
    }
    if (Object.keys(data).length === 0) {
      return reply.code(400).send({ ok: false, error: "NOTHING_TO_UPDATE" });
    }

    try {
      const updated = await prisma.user.update({
        where: { id: before.id }, // ← pakai ID, aman dari beda casing
        data,
        select: { id: true, username: true, role: true },
      });

      await logAudit(
        prisma,
        req.user?.sub,
        "UPDATE",
        "User",
        updated.id,
        { username: before.username, role: before.role },
        { username: updated.username, role: updated.role }
      );

      return { ok: true };
    } catch (e) {
      if (e?.code === "P2025") {
        return reply.code(404).send({ ok: false, error: "NOT_FOUND" });
      }
      throw e;
    }
  });

  app.delete("/admin/users/:username", async (req, reply) => {
    if (!requireAdmin(req, reply)) return;
    const { username } = req.params;
    const uname = String(username);

    if (uname.toLowerCase() === "admin") {
      return reply.code(400).send({ ok: false, error: "CANNOT_DELETE_ADMIN" });
    }

    const u = await findUserByUsernameInsensitive(uname);
    if (!u) return reply.code(404).send({ ok: false, error: "NOT_FOUND" });

    const hasSales = await prisma.sale.count({ where: { cashierId: u.id } });
    if (hasSales > 0) {
      return reply.code(400).send({ ok: false, error: "HAS_SALES" });
    }

    await prisma.user.delete({ where: { id: u.id } });
    await logAudit(prisma, req.user?.sub, "DELETE", "User", u.id, u, null);
    return { ok: true };
  });

  // === ADMIN: Audit Logs (list + filter) ======================================
  {
    const auditHandler = async (req, reply) => {
      if (!requireAdmin(req, reply)) return;

      const {
        action = "", // "CREATE,UPDATE,STOCK_ADJUST"
        entity = "", // contains, case-insensitive
        username = "", // exact username
        start = "", // "yyyy-mm-dd"
        end = "", // "yyyy-mm-dd"
        page = "1",
        pageSize = "50",
      } = req.query ?? {};

      const where = {};

      if (action) {
        const acts = String(action)
          .split(",")
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean);
        if (acts.length) where.action = { in: acts };
      }
      // SQLite: JANGAN pakai mode:"insensitive"
      if (entity) {
        where.entity = { contains: String(entity) };
      }

      if (username) {
        const u = await findUserByUsernameInsensitive(username);
        if (!u) {
          return {
            items: [],
            total: 0,
            page: Number(page),
            pageSize: Number(pageSize),
          };
        }
        where.userId = u.id;
      }

      // date range
      const ts = {};
      if (start) {
        const d = new Date(start);
        if (!Number.isNaN(d.getTime())) ts.gte = d;
      }
      if (end) {
        const d = new Date(end);
        if (!Number.isNaN(d.getTime())) {
          d.setHours(23, 59, 59, 999); // inclusive end-of-day
          ts.lte = d;
        }
      }
      if (Object.keys(ts).length) where.ts = ts;

      const take = Math.min(200, Number(pageSize) || 50);
      const skip = (Math.max(1, Number(page) || 1) - 1) * take;

      const [rows, total] = await Promise.all([
        prisma.auditLog.findMany({
          where,
          orderBy: { ts: "desc" },
          skip,
          take,
        }),
        prisma.auditLog.count({ where }),
      ]);

      // enrich username
      const ids = Array.from(
        new Set(rows.map((r) => r.userId).filter(Boolean))
      );
      let nameMap = new Map();
      if (ids.length) {
        const users = await prisma.user.findMany({
          where: { id: { in: ids } },
          select: { id: true, username: true },
        });
        nameMap = new Map(users.map((u) => [u.id, u.username]));
      }

      const items = rows.map((r) => ({
        ...r,
        username: r.userId ? nameMap.get(r.userId) || null : null,
      }));

      return { items, total, page: Number(page), pageSize: take };
    };

    app.get("/admin/logs", auditHandler);
    app.get("/admin/audit", auditHandler); // alias agar /audit tetap berfungsi
  }

  app.get("/admin/dashboard", async (req, reply) => {
    if (!requireAdmin(req, reply)) return;

    const {
      range = "30d", // fallback lama
      tz = "Asia/Jakarta",
      lowStock = "3",
      dateFrom = "",
      dateTo = "",
      month = "",
      year = "",
    } = req.query ?? {};

    // --- Hitung window tanggal ---
    const parseYMD = (s) => {
      if (!s) return null;
      const d = new Date(String(s));
      return Number.isNaN(d.getTime()) ? null : d;
    };

    let from, to;

    // a) YMD langsung
    const df = parseYMD(dateFrom);
    const dt = parseYMD(dateTo);
    if (df || dt) {
      from = df || new Date("1970-01-01T00:00:00Z");
      to = dt || new Date(); // sekarang
      // end-of-day inklusif
      to = new Date(to);
      to.setHours(23, 59, 59, 999);
    } else if (month && year) {
      // b) month/year
      const m = Math.max(1, Math.min(12, parseInt(String(month), 10) || 1)) - 1;
      const y = parseInt(String(year), 10) || new Date().getFullYear();
      from = new Date(Date.UTC(y, m, 1, 0, 0, 0));
      // hari terakhir bulan
      const last = new Date(Date.UTC(y, m + 1, 0, 23, 59, 59, 999));
      to = last;
    } else {
      // c) fallback: range=N d
      const n = Math.max(
        1,
        parseInt(String(range).replace(/\D/g, "") || "30", 10)
      );
      to = new Date();
      from = new Date();
      from.setDate(to.getDate() - (n - 1)); // N hari inklusif
      to.setHours(23, 59, 59, 999);
    }

    const low = Math.max(0, parseInt(String(lowStock), 10) || 3);

    const toKey = (d) =>
      new Date(d).toLocaleDateString("en-CA", { timeZone: tz }); // YYYY-MM-DD

    // --- SALES & PAYMENTS -----------------------------------------------------
    const [sales, payments] = await Promise.all([
      prisma.sale.findMany({
        where: { date: { gte: from, lte: to }, status: "FINAL" },
        select: { id: true, date: true, total: true },
        orderBy: { date: "asc" },
      }),
      prisma.payment.findMany({
        where: { createdAt: { gte: from, lte: to } },
        select: { method: true, amount: true },
      }),
    ]);

    // bucket harian
    const days = [];
    const cursor = new Date(from);
    while (cursor <= to) {
      days.push(toKey(cursor));
      cursor.setDate(cursor.getDate() + 1);
    }
    const revByDay = new Map(days.map((k) => [k, 0]));
    for (const s of sales) {
      const k = toKey(s.date);
      if (revByDay.has(k)) {
        revByDay.set(k, (revByDay.get(k) || 0) + Number(s.total || 0));
      }
    }
    const revenueDaily = days.map((d) => ({
      date: d,
      total: revByDay.get(d) || 0,
    }));

    // payments by method
    const payByMethod = new Map();
    for (const p of payments) {
      const m = String(p.method || "OTHER");
      payByMethod.set(m, (payByMethod.get(m) || 0) + Number(p.amount || 0));
    }
    const paymentsByMethod = Array.from(payByMethod.entries()).map(
      ([method, amount]) => ({ method, amount })
    );

    // KPI ringkas
    const todayKey = toKey(new Date());
    const todaySales = sales.filter((s) => toKey(s.date) === todayKey);
    const kpi_totalRevenue = sales.reduce(
      (s, x) => s + Number(x.total || 0),
      0
    );
    const kpi_salesCount = sales.length;
    const kpi_avgTicket = kpi_salesCount
      ? Math.round(kpi_totalRevenue / kpi_salesCount)
      : 0;
    const kpi_todayRevenue = todaySales.reduce(
      (s, x) => s + Number(x.total || 0),
      0
    );
    const kpi_todayCount = todaySales.length;

    // --- TOPS & INVENTORY -----------------------------------------------------
    const saleIds = sales.map((s) => s.id);
    let items = [];
    if (saleIds.length) {
      items = await prisma.saleItem.findMany({
        where: { saleId: { in: saleIds } },
        select: {
          qty: true,
          price: true,
          variant: {
            select: {
              id: true,
              sku: true,
              color: true,
              storage: true,
              productId: true,
              product: { select: { id: true, name: true } },
            },
          },
        },
      });
    }

    const byProduct = new Map();
    const byVariant = new Map();
    for (const it of items) {
      const qty = Number(it.qty || 0);
      const rev = qty * Number(it.price || 0);
      const v = it.variant;
      if (!v) continue;
      const pname = v.product?.name || "Unknown";
      const vname =
        v.sku ||
        [v.color, v.storage].filter(Boolean).join(" ").trim() ||
        "Default";
      // product
      const bp = byProduct.get(v.productId) || {
        productId: v.productId,
        name: pname,
        qty: 0,
        revenue: 0,
      };
      bp.qty += qty;
      bp.revenue += rev;
      byProduct.set(v.productId, bp);
      // variant
      const bv = byVariant.get(v.id) || {
        variantId: v.id,
        name: vname,
        productName: pname,
        qty: 0,
        revenue: 0,
      };
      bv.qty += qty;
      bv.revenue += rev;
      byVariant.set(v.id, bv);
    }
    const topProducts = Array.from(byProduct.values())
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 10);
    const topVariants = Array.from(byVariant.values())
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 10);

    // === LOW STOCK: perbaikan filter — exclude product yang sudah dihapus ===
    const variants = await prisma.variant.findMany({
      where: { isActive: true, product: { isActive: true } }, // ← penting
      select: {
        id: true,
        sku: true,
        color: true,
        storage: true,
        productId: true,
        product: { select: { name: true } },
      },
    });
    const allVariantIds = variants.map((v) => v.id);

    let stockMap = new Map();
    if (allVariantIds.length) {
      const grouped = await prisma.stockLedger.groupBy({
        by: ["variantId"],
        where: { variantId: { in: allVariantIds } },
        _sum: { qty: true },
      });
      stockMap = new Map(
        grouped.map((g) => [g.variantId, Number(g._sum?.qty || 0)])
      );
    }
    const stockUnits = Array.from(stockMap.values()).reduce(
      (s, q) => s + Math.max(0, Number(q || 0)),
      0
    );

    const lowStockList = variants
      .map((v) => {
        const qty = Math.max(0, Number(stockMap.get(v.id) || 0));
        const name =
          v.sku ||
          [v.color, v.storage].filter(Boolean).join(" ").trim() ||
          "Default";
        return {
          variantId: v.id,
          name,
          productName: v.product?.name || "Unknown",
          stockQty: qty,
        };
      })
      .filter((x) => x.stockQty <= low)
      .sort((a, b) => a.stockQty - b.stockQty)
      .slice(0, 20);

    // adjustments terbaru
    const adjustments = await prisma.stockLedger.findMany({
      where: { type: "ADJUST" },
      orderBy: { ts: "desc" },
      take: 10,
      select: {
        id: true,
        ts: true,
        qty: true,
        variant: {
          select: {
            id: true,
            sku: true,
            color: true,
            storage: true,
            product: { select: { name: true } },
          },
        },
      },
    });
    const adj = adjustments.map((a) => {
      const v = a.variant;
      const name =
        v?.sku ||
        [v?.color, v?.storage].filter(Boolean).join(" ").trim() ||
        "Default";
      return {
        id: a.id,
        ts: a.ts,
        qty: a.qty,
        variantId: v?.id || null,
        variantName: name,
        productName: v?.product?.name || "Unknown",
      };
    });

    // counts
    const [productsCount, variantsCount, serialsInStock] = await Promise.all([
      prisma.product.count(),
      prisma.variant.count({ where: { isActive: true } }),
      prisma.serialNumber.count({ where: { status: "IN_STOCK" } }),
    ]);

    return {
      range: { from, to, tz },
      kpis: {
        totalRevenue: kpi_totalRevenue,
        salesCount: kpi_salesCount,
        avgTicket: kpi_avgTicket,
        todayRevenue: kpi_todayRevenue,
        todayCount: kpi_todayCount,
        products: productsCount,
        variants: variantsCount,
        stockUnits: stockUnits,
        serialsInStock,
      },
      revenueDaily,
      paymentsByMethod,
      topProducts,
      topVariants,
      lowStock: lowStockList,
      adjustments: adj,
    };
  });

  // Catat semua response error (>=400) sebagai ERROR
  app.addHook("onResponse", async (req, reply) => {
    try {
      const status = reply.statusCode ?? 0;
      if (status >= 400) {
        await prisma.auditLog.create({
          data: {
            userId: req.user?.sub ?? null,
            action: "ERROR",
            entity: "HTTP",
            entityId: `${req.method} ${req.url}`,
            before: req.body ? JSON.stringify(req.body).slice(0, 2000) : null,
            after: JSON.stringify({ status }),
          },
        });
      }
    } catch (_) {
      /* ignore */
    }
  });

  app.get("/admin/notifications", async (req, reply) => {
    if (!requireAdmin(req, reply)) return;
    const { limit = "30", since = "" } = req.query ?? {};

    const interesting = [
      "ERROR",
      "STOCK_ADJUST",
      "UPDATE_PRICE",
      "UPDATE_PRICE_OVERRIDE",
      "SERIAL_IMPORT",
      "SERIAL_DELETE",
      "SALE_CREATE",
      "CREATE",
      "UPDATE",
      "DELETE",
      "SOFT_DELETE",
      "CHANGE_REQUEST_CREATE",
      "CHANGE_REQUEST_APPROVE",
      "CHANGE_REQUEST_REJECT",
    ];

    const where = { action: { in: interesting } };
    if (since) {
      const d = new Date(String(since));
      if (!Number.isNaN(d.getTime())) where.ts = { gte: d };
    }

    const take = Math.min(100, Number(limit) || 30);
    const rows = await prisma.auditLog.findMany({
      where,
      orderBy: { ts: "desc" },
      take,
      select: {
        id: true,
        ts: true,
        userId: true,
        action: true,
        entity: true,
        entityId: true,
        before: true,
        after: true,
      },
    });

    // enrich username
    const ids = Array.from(new Set(rows.map((r) => r.userId).filter(Boolean)));
    const users = ids.length
      ? await prisma.user.findMany({
          where: { id: { in: ids } },
          select: { id: true, username: true },
        })
      : [];
    const uMap = new Map(users.map((u) => [u.id, u.username]));

    const items = rows.map((r) => ({
      ...r,
      username: r.userId ? uMap.get(r.userId) || null : null,
    }));
    return { items };
  });

  // === ADMIN: Ambil 1 audit log by id (untuk deep-link dari notifikasi) =======
  app.get("/admin/audit/by-id/:id", async (req, reply) => {
    if (!requireAdmin(req, reply)) return;
    const { id } = req.params;
    const row = await prisma.auditLog.findUnique({
      where: { id: String(id) },
      select: {
        id: true,
        ts: true,
        userId: true,
        action: true,
        entity: true,
        entityId: true,
        before: true,
        after: true,
      },
    });
    if (!row) return reply.code(404).send({ error: "NOT_FOUND" });

    let username = null;
    if (row.userId) {
      // coba as-is
      try {
        const u = await prisma.user.findUnique({
          where: { id: row.userId },
          select: { username: true },
        });
        if (u?.username) username = u.username;
      } catch (_) {}
      // fallback kalau schema pakai Int dan row.userId berupa string angka
      if (!username && /^\d+$/.test(String(row.userId))) {
        try {
          const u2 = await prisma.user.findUnique({
            where: { id: Number(row.userId) },
            select: { username: true },
          });
          if (u2?.username) username = u2.username;
        } catch (_) {}
      }
    }
    return { item: { ...row, username } };
  });

  // --- util: sanitasi patch agar hanya field aman yang boleh diubah
  const ALLOWED_PATCH = {
    Product: new Set([
      "name",
      "brand",
      "category",
      "basePrice",
      "hasSerial",
      "isActive",
    ]),
    Variant: new Set([
      "color",
      "storage",
      "sku",
      "barcode",
      "isActive",
      "priceOverride",
    ]),
  };
  const sanitizePatch = (entity, obj) => {
    const allow = ALLOWED_PATCH[entity] || new Set();
    const out = {};
    Object.entries(obj || {}).forEach(([k, v]) => {
      if (allow.has(k)) out[k] = v;
    });
    return out;
  };

  // CREATE request
  app.post("/requests", async (req, reply) => {
    if (!ensureCR(reply)) return;

    const { action, entity, entityId = null, payload = {} } = req.body ?? {};
    if (!action || !entity) {
      return reply.code(400).send({ ok: false, error: "VALIDATION_ERROR" });
    }

    let raw;
    try {
      raw = JSON.stringify(payload);
    } catch {
      return reply.code(400).send({ ok: false, error: "INVALID_PAYLOAD" });
    }

    const cr = await prisma.changeRequest.create({
      data: {
        action: String(action).toUpperCase(),
        entity: String(entity),
        entityId: entityId ? String(entityId) : null,
        payload: raw,
        status: "PENDING",
        createdBy: req.user?.sub ?? null,
      },
    });
    await logAudit(
      prisma,
      req.user?.sub,
      "CR_CREATE",
      String(entity),
      entityId ? String(entityId) : null,
      null,
      { id: cr.id, action: cr.action }
    );

    return { ok: true, id: cr.id };
  });

  app.get("/admin/requests", async (req, reply) => {
    if (!requireAdmin(req, reply)) return;

    try {
      const {
        status = "", // PENDING | APPROVED | REJECTED | ""
        entity = "", // optional
        action = "", // "A,B,C"
        username = "", // exact
        page = "1",
        pageSize = "50",
      } = req.query ?? {};

      const where = {};
      if (status) where.status = String(status).toUpperCase();
      if (entity) where.entity = String(entity);

      if (action) {
        const acts = String(action)
          .split(",")
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean);
        if (acts.length) where.action = { in: acts };
      }

      if (username) {
        // pakai helper yang sudah ada di file ini
        const u = await findUserByUsernameInsensitive(String(username).trim());
        if (!u) {
          return {
            items: [],
            total: 0,
            page: Number(page),
            pageSize: Number(pageSize) || 50,
          };
        }
        where.createdBy = u.id; // tipe id sesuai schema
      }

      const take = Math.min(200, Number(pageSize) || 50);
      const skip = (Math.max(1, Number(page) || 1) - 1) * take;

      // JANGAN pakai select, supaya aman kalau ada kolom yang belum dimigrasi
      const [rows, total] = await Promise.all([
        prisma.changeRequest.findMany({
          where,
          orderBy: { id: "desc" }, // aman di semua schema
          skip,
          take,
        }),
        prisma.changeRequest.count({ where }),
      ]);

      // map username/reviewer tanpa risk tipe id
      const allUsers = await prisma.user.findMany({
        select: { id: true, username: true },
      });
      const nameMap = new Map(allUsers.map((u) => [String(u.id), u.username]));

      const items = rows.map((r) => ({
        // kolom yang UI kamu butuhkan
        id: r.id,
        action: r.action ?? null,
        entity: r.entity ?? null,
        entityId: r.entityId ?? null,
        status: r.status ?? null,
        payload: r.payload ?? null,

        // waktu untuk kolom "Time" di UI
        ts: r.createdAt ?? r.reviewedAt ?? r.appliedAt ?? new Date(0),

        // display name
        username:
          r.createdBy != null ? nameMap.get(String(r.createdBy)) ?? null : null,
        reviewerName:
          r.reviewedBy != null
            ? nameMap.get(String(r.reviewedBy)) ?? null
            : null,

        // catatan keputusan (dukungan schema lama/baru)
        decisionNote: r.decisionNote ?? r.note ?? null,

        // tetap ikut kirimkan field waktu aslinya kalau ada
        createdAt: r.createdAt ?? null,
        reviewedAt: r.reviewedAt ?? null,
        appliedAt: r.appliedAt ?? null,
      }));

      return { items, total, page: Number(page), pageSize: take };
    } catch (e) {
      return reply.code(500).send({
        ok: false,
        error: "INTERNAL_ERROR",
        details: String(e?.message || e),
      });
    }
  });

  app.patch("/admin/requests/:id/approve", async (req, reply) => {
    if (!requireAdmin(req, reply)) return;
    if (!ensureCR(reply)) return;

    const { id } = req.params;
    const note = normText(req.body?.note);

    const cr = await prisma.changeRequest.findUnique({
      where: { id: String(id) },
    });
    if (!cr) return reply.code(404).send({ ok: false, error: "NOT_FOUND" });
    if (cr.status !== "PENDING") {
      return reply.code(400).send({ ok: false, error: "ALREADY_REVIEWED" });
    }

    let payload = {};
    try {
      payload = cr.payload ? JSON.parse(cr.payload) : {};
    } catch {
      return reply
        .code(400)
        .send({ ok: false, error: "INVALID_PAYLOAD_STORED" });
    }

    const entity = String(cr.entity);
    const actionRaw = String(cr.action || "").toUpperCase();

    // Normalisasi nama action supaya kompatibel dengan UI dan server lama
    const isProdUpdate =
      entity === "Product" &&
      (actionRaw === "PRODUCT_UPDATE" || actionRaw === "UPDATE");
    const isVarUpdate =
      entity === "Variant" &&
      (actionRaw === "VARIANT_UPDATE" || actionRaw === "UPDATE");
    const isStockAdjust = entity === "Variant" && actionRaw === "STOCK_ADJUST";
    const isPriceOverride =
      entity === "Variant" && actionRaw === "PRICE_OVERRIDE";

    const entityId = cr.entityId ? String(cr.entityId) : null;

    try {
      let lastAuditId = null;

      await prisma.$transaction(async (tx) => {
        let applied = false;

        if (isProdUpdate) {
          if (!entityId) throw new Error("MISSING_ENTITY_ID");
          const before = await tx.product.findUnique({
            where: { id: entityId },
          });
          if (!before) throw new Error("PRODUCT_NOT_FOUND");

          const allow = [
            "name",
            "brand",
            "category",
            "basePrice",
            "hasSerial",
            "isActive",
          ];
          const data = {};
          for (const k of allow) {
            if (payload[k] === undefined) continue;
            if (k === "basePrice") data[k] = Number(payload[k] ?? 0);
            else if (k === "hasSerial" || k === "isActive")
              data[k] = !!payload[k];
            else data[k] = normText(payload[k]);
          }
          if (!Object.keys(data).length) throw new Error("EMPTY_PATCH");

          const updated = await tx.product.update({
            where: { id: entityId },
            data,
          });
          lastAuditId =
            (await logAudit(
              tx,
              req.user?.sub,
              "UPDATE",
              "Product",
              entityId,
              before,
              updated
            )) || lastAuditId;
          applied = true;
        } else if (isVarUpdate) {
          if (!entityId) throw new Error("MISSING_ENTITY_ID");
          const before = await tx.variant.findUnique({
            where: { id: entityId },
          });
          if (!before) throw new Error("VARIANT_NOT_FOUND");

          const allow = [
            "color",
            "storage",
            "sku",
            "barcode",
            "priceOverride",
            "isActive",
          ];
          const data = {};
          for (const k of allow) {
            if (payload[k] === undefined) continue;
            if (k === "priceOverride") {
              data[k] =
                payload[k] === null || payload[k] === ""
                  ? null
                  : Number(payload[k]);
            } else if (k === "isActive") {
              data[k] = !!payload[k];
            } else {
              data[k] = normText(payload[k]);
            }
          }
          if (!Object.keys(data).length) throw new Error("EMPTY_PATCH");

          const updated = await tx.variant.update({
            where: { id: entityId },
            data,
          });
          lastAuditId =
            (await logAudit(
              tx,
              req.user?.sub,
              "UPDATE",
              "Variant",
              entityId,
              before,
              updated
            )) || lastAuditId;
          applied = true;
        } else if (isStockAdjust) {
          if (!entityId) throw new Error("MISSING_ENTITY_ID");
          const qty = Number(payload.qty);
          const reason = normText(payload.reason) ?? "CORRECTION";
          const noteAdj = normText(payload.note) ?? null;
          if (!Number.isFinite(qty) || qty === 0)
            throw new Error("INVALID_QTY");

          const agg = await tx.stockLedger.aggregate({
            where: { variantId: entityId },
            _sum: { qty: true },
          });
          const current = Number(agg._sum?.qty ?? 0);
          const next = current + qty;
          if (next < 0)
            throw Object.assign(new Error("STOCK_NEGATIVE"), { http: 400 });

          await tx.stockLedger.create({
            data: {
              variantId: entityId,
              qty,
              type: "ADJUST",
              refId: req.user?.sub ?? null,
              unitCost: null,
            },
          });
          lastAuditId =
            (await logAudit(
              tx,
              req.user?.sub,
              "STOCK_ADJUST",
              "Variant",
              entityId,
              { from: current },
              { to: next, reason, note: noteAdj, via: "REQUEST" }
            )) || lastAuditId;
          applied = true;
        } else if (isPriceOverride) {
          if (!entityId) throw new Error("MISSING_ENTITY_ID");
          const before = await tx.variant.findUnique({
            where: { id: entityId },
          });
          if (!before) throw new Error("VARIANT_NOT_FOUND");

          const priceOverride =
            payload.priceOverride === null ||
            payload.priceOverride === undefined ||
            payload.priceOverride === ""
              ? null
              : Number(payload.priceOverride);

          const updated = await tx.variant.update({
            where: { id: entityId },
            data: { priceOverride },
          });
          lastAuditId =
            (await logAudit(
              tx,
              req.user?.sub,
              "UPDATE_PRICE_OVERRIDE",
              "Variant",
              entityId,
              before,
              updated
            )) || lastAuditId;
          applied = true;
        } else {
          throw new Error(`UNSUPPORTED_${entity}_${actionRaw}`);
        }

        // Mark approved — field yang pasti ada
        await tx.changeRequest.update({
          where: { id: cr.id },
          data: {
            status: "APPROVED",
            reviewedBy: req.user?.sub ?? null,
            reviewedAt: new Date(),
          },
        });

        // Kolom opsional (abaikan kalau schema nggak punya)
        if (note != null) {
          try {
            await tx.changeRequest.update({
              where: { id: cr.id },
              data: { decisionNote: note },
            });
          } catch (_) {
            try {
              await tx.changeRequest.update({
                where: { id: cr.id },
                data: { note },
              });
            } catch (_) {}
          }
        }
        try {
          await tx.changeRequest.update({
            where: { id: cr.id },
            data: { appliedAt: new Date() },
          });
        } catch (_) {}

        if (!lastAuditId) {
          await logAudit(
            tx,
            req.user?.sub,
            "CR_APPROVE",
            "ChangeRequest",
            String(cr.id),
            { entity, entityId, action: actionRaw },
            { note }
          );
        }
      });

      return { ok: true };
    } catch (e) {
      const msg = String(e?.message || e);
      const known = new Set([
        "MISSING_ENTITY_ID",
        "PRODUCT_NOT_FOUND",
        "VARIANT_NOT_FOUND",
        "EMPTY_PATCH",
        "INVALID_QTY",
        "STOCK_NEGATIVE",
      ]);
      if (known.has(msg))
        return reply.code(400).send({ ok: false, error: msg });
      return reply
        .code(500)
        .send({ ok: false, error: "APPROVE_FAILED", details: msg });
    }
  });

  app.patch("/admin/requests/:id/reject", async (req, reply) => {
    if (!requireAdmin(req, reply)) return;

    const { id } = req.params;
    const { note = "" } = req.body ?? {};
    const reviewerId = req.user?.sub ?? null;

    // Cari CR by id — fleksibel (raw → Number → String)
    let cr = null;
    try {
      cr = await prisma.changeRequest.findUnique({ where: { id } });
    } catch {}
    if (!cr && /^\d+$/.test(String(id))) {
      try {
        cr = await prisma.changeRequest.findUnique({
          where: { id: Number(id) },
        });
      } catch {}
    }
    if (!cr) {
      try {
        cr = await prisma.changeRequest.findUnique({
          where: { id: String(id) },
        });
      } catch {}
    }
    if (!cr) return reply.code(404).send({ ok: false, error: "NOT_FOUND" });
    if (cr.status !== "PENDING")
      return reply.code(400).send({ ok: false, error: "ALREADY_REVIEWED" });

    const updated = await prisma.changeRequest.update({
      where: { id: cr.id },
      data: {
        status: "REJECTED",
        reviewedBy: reviewerId,
        reviewedAt: new Date(),
        decisionNote: String(note || ""),
      },
    });

    try {
      await prisma.auditLog.create({
        data: {
          userId: reviewerId,
          action: "REQUEST_REJECT",
          entity: cr.entity,
          entityId: cr.id,
          before: JSON.stringify({ action: cr.action, entityId: cr.entityId }),
          after: JSON.stringify({ note: updated.decisionNote }),
        },
      });
    } catch {}

    return { ok: true, request: updated };
  });
}
