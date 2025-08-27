// src/routes/sync.js

// JWT hanya berlaku untuk /sync/**
export async function syncPlugin(app) {
  app.addHook("onRequest", async (req, reply) => {
    try {
      await req.jwtVerify();
    } catch {
      return reply.code(401).send({ error: "unauthorized" });
    }
  });

  // POST /sync/pull  (schema lengkap + cursor)
  app.post("/pull", async (req) => {
    const { cursor } = req.body ?? {};
    // TODO: gunakan cursor untuk delta di iterasi berikutnya
    return {
      cursor: new Date().toISOString(),
      products: [],
      variants: [],
      prices: [],
      stock: [],
      serialsDelta: [],
      config: { cogsMode: "FIFO" },
    };
  });

  // POST /sync/push  (kompatibel dgn client: results[])
  app.post("/push", async (req) => {
    const { mutations = [] } = req.body ?? {};
    const results = mutations.map((m) => ({
      clientMutationId: m?.clientMutationId ?? null,
      ok: true,
      error: null,
    }));
    return { results };
  });
}
