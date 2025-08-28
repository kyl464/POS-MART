// prisma/seed.js
import { prisma } from "../src/prisma.js";
import bcrypt from "bcryptjs";

async function main() {
  // 1) Admin user
  const adminPass = "admin123";
  const hash = await bcrypt.hash(adminPass, 10);
  await prisma.user.upsert({
    where: { username: "admin" },
    update: { passwordHash: hash, role: "ADMIN" },
    create: { username: "admin", passwordHash: hash, role: "ADMIN" },
  });

  // 2) Config (COGS mode)
  await prisma.config.upsert({
    where: { id: 1 },
    update: { cogsMode: "FIFO" },
    create: { id: 1, cogsMode: "FIFO" },
  });

  // 3) Produk
  await prisma.product.upsert({
    where: { id: "p1" },
    update: {
      name: "Indomie Goreng",
      basePrice: 3500,
      hasSerial: false,
      brand: "Indomie",
    },
    create: {
      id: "p1",
      name: "Indomie Goreng",
      basePrice: 3500,
      hasSerial: false,
      brand: "Indomie",
    },
  });

  await prisma.product.upsert({
    where: { id: "p2" },
    update: {
      name: "Indomie Soto",
      basePrice: 3500,
      hasSerial: false,
      brand: "Indomie",
    },
    create: {
      id: "p2",
      name: "Indomie Soto",
      basePrice: 3500,
      hasSerial: false,
      brand: "Indomie",
    },
  });

  await prisma.product.upsert({
    where: { id: "p3" },
    update: {
      name: "Indomie kuah",
      basePrice: 5000,
      hasSerial: false,
      brand: "Indomie",
    },
    create: {
      id: "p3",
      name: "Indomie kuah",
      basePrice: 5000,
      hasSerial: false,
      brand: "Indomie",
    },
  });

  // 4) Variant (pakai SKU unik supaya bisa upsert)
  await prisma.variant.upsert({
    where: { id: "v1" },
    update: {
      productId: "p1",
      sku: "P1-DEFAULT",
      color: null,
      storage: null,
      barcode: null,
    },
    create: { id: "v1", productId: "p1", sku: "P1-DEFAULT" },
  });

  await prisma.variant.upsert({
    where: { id: "v2" },
    update: {
      productId: "p2",
      sku: "P2-DEFAULT",
      color: null,
      storage: null,
      barcode: null,
    },
    create: { id: "v2", productId: "p2", sku: "P2-DEFAULT" },
  });

  await prisma.variant.upsert({
    where: { id: "v3" },
    update: {
      productId: "p3",
      sku: "P3-DEFAULT",
      color: null,
      storage: null,
      barcode: null,
    },
    create: { id: "v3", productId: "p3", sku: "P3-DEFAULT" },
  });

  // 5) Stok awal via StockLedger (INIT)
  await prisma.stockLedger.upsert({
    where: { id: "sl1" },
    update: {
      ts: new Date(),
      variantId: "v1",
      qty: 100,
      type: "INIT",
      refId: "seed",
      unitCost: 3500,
    },
    create: {
      id: "sl1",
      ts: new Date(),
      variantId: "v1",
      qty: 100,
      type: "INIT",
      refId: "seed",
      unitCost: 3500,
    },
  });

  await prisma.stockLedger.upsert({
    where: { id: "sl2" },
    update: {
      ts: new Date(),
      variantId: "v2",
      qty: 80,
      type: "INIT",
      refId: "seed",
      unitCost: 3500,
    },
    create: {
      id: "sl2",
      ts: new Date(),
      variantId: "v2",
      qty: 80,
      type: "INIT",
      refId: "seed",
      unitCost: 3500,
    },
  });

  await prisma.stockLedger.upsert({
    where: { id: "sl3" },
    update: {
      ts: new Date(),
      variantId: "v3",
      qty: 1,
      type: "INIT",
      refId: "seed",
      unitCost: 5000,
    },
    create: {
      id: "sl3",
      ts: new Date(),
      variantId: "v3",
      qty: 1,
      type: "INIT",
      refId: "seed",
      unitCost: 5000,
    },
  });


  console.log("✅ Seed OK — admin + produk/variant + stok siap");
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error("❌ Seed gagal:", e);
    process.exit(1);
  });
