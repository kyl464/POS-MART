package com.example.posapp.repo

import com.example.posapp.data.JwtStore
import com.example.posapp.data.SyncStore
import com.example.posapp.db.*
import com.example.posapp.net.*
import kotlinx.coroutines.flow.first
import com.example.posapp.net.LoginRequest

class Repository(
    private val db: AppDatabase,
    private val api: ApiService,
    private val jwtStore: JwtStore,
    private val syncStore: SyncStore
) {
    val productsFlow = db.productDao().observeAll()

    suspend fun initialPull() {
        // Ambil cursor terakhir (null saat pertama kali)
        val lastCursor = syncStore.cursorFlow.first()
        val token = jwtStore.tokenFlow.first()?.let { "Bearer $it" }   // <— TAMBAH

        val res = api.pull(token, SyncPullRequest(cursor = lastCursor)) // <— UBAH panggilan

        // Simpan ke Room
        db.productDao().upsertAll(res.products.map { ProductEntity(it.id, it.name, it.hasSerial, it.updatedAt) })
        db.variantDao().upsertAll(res.variants.map { VariantEntity(it.id, it.productId, it.name) })
        db.priceDao().upsertAll(res.prices.map { PriceEntity(it.variantId, it.price) })
        db.stockDao().upsertAll(res.stock.map { StockEntity(it.variantId, it.qty) })

        // TODO: serialsDelta -> terapkan update IMEI kalau sudah siap
        // TODO: config.cogsMode -> bisa disimpan di DataStore jika diperlukan

        // Simpan cursor baru dari server
        syncStore.setCursor(res.cursor)
    }

    suspend fun processOutbox() {
        val pending = db.outboxDao().pending()
        if (pending.isEmpty()) return

        // siapkan header Bearer (opsional)
        val token = jwtStore.tokenFlow.first()?.let { "Bearer $it" }

        // bungkus pending jadi MutationEnvelope
        val mutations = pending.map {
            MutationEnvelope(
                type = it.mutationType,
                clientMutationId = it.clientMutationId,
                payload = mapOf("raw" to it.payloadJson) // sesuaikan format payload nanti
            )
        }

        // kirim ke server
        val res = api.push(token, SyncPushRequest(mutations))

        // tandai status berdasarkan hasil
        res.results.forEach { r ->
            val row = pending.firstOrNull { it.clientMutationId == r.clientMutationId } ?: return@forEach
            db.outboxDao().setStatus(row.id, if (r.ok) "SENT" else "ERROR")
        }
    }
    suspend fun login(username: String, password: String) {
        val res = api.login(LoginRequest(username, password))
        // simpan token supaya panggilan berikutnya otomatis pakai Bearer
        jwtStore.setToken(res.token)
    }

    suspend fun logout() {
        jwtStore.setToken(null)
        // opsional: kalau mau bersihkan cache lokal saat logout, bisa truncate tabel di sini.
        // db.clearAllTables()
    }
}
