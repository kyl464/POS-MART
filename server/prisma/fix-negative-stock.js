// prisma/fix-negative-stock.js
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  console.log("Scanning negative stock…");
  // Ambil sum stok per variant
  const grouped = await prisma.stockLedger.groupBy({
    by: ["variantId"],
    _sum: { qty: true },
  });

  const negatives = grouped.filter((g) => (g._sum?.qty ?? 0) < 0);

  if (negatives.length === 0) {
    console.log("No negative stock. Nothing to do ✅");
    return;
  }

  console.log(`Found ${negatives.length} variant(s) with negative stock.`);

  const now = new Date();
  for (const g of negatives) {
    const variantId = g.variantId;
    const total = g._sum?.qty ?? 0; // negative
    const need = Math.abs(total); // jumlah penyesuaian jadi 0

    console.log(`Adjusting ${variantId}: total=${total} -> +${need}`);

    await prisma.stockLedger.create({
      data: {
        ts: now,
        variantId,
        qty: need, // tambah stok biar jadi 0
        type: "ADJUSTMENT",
        refId: "FIX_NEGATIVE",
        unitCost: null,
      },
    });
  }

  console.log("Done. All negatives bumped to zero ✅");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
