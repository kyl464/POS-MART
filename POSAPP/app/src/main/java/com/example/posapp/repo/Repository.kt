package com.example.posapp.repo

import com.example.posapp.data.JwtStore
import com.example.posapp.data.SyncStore
import com.example.posapp.db.*
import com.example.posapp.net.*
import kotlinx.coroutines.flow.first
import com.example.posapp.net.LoginRequest
import androidx.room.withTransaction
import com.squareup.moshi.Moshi
import com.squareup.moshi.kotlin.reflect.KotlinJsonAdapterFactory
import java.util.UUID
import kotlinx.coroutines.flow.Flow
import okhttp3.MultipartBody
import okhttp3.RequestBody.Companion.asRequestBody
import java.io.File

class Repository(
    private val db: AppDatabase,
    private val api: ApiService,
    private val jwtStore: JwtStore,
    private val syncStore: SyncStore
) {
    val productsFlow = db.productDao().observeAll()
    val productsWithStockFlow: Flow<List<ProductWithStock>> =
        db.productDao().observeProductsWithStock()

    val cartFlow: Flow<List<CartItemEntity>> = db.cartDao().observeCart()
    val cartTotalFlow: Flow<Long> = db.cartDao().observeCartTotal()
    suspend fun initialPull() {
        // Ambil cursor terakhir (null saat pertama kali)
        val lastCursor = syncStore.cursorFlow.first()
        val token = jwtStore.tokenFlow.first()?.let { "Bearer $it" }


        val res = api.pull(token, SyncPullRequest(cursor = lastCursor))

        // Simpan ke Room
        db.productDao().upsertAll(res.products.map {
            ProductEntity(
                it.id,
                it.name,
                it.hasSerial,
                it.updatedAt
            )
        })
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

        val token = jwtStore.tokenFlow.first()?.let { "Bearer $it" }

        val mutations = pending.map {
            MutationEnvelope(
                type = it.mutationType,
                clientMutationId = it.clientMutationId,
                payload = mapOf("raw" to it.payloadJson)
            )
        }

        val res = api.push(token, SyncPushRequest(mutations))

        // MOSHI adaptor sekali saja
        val moshi = Moshi.Builder().add(KotlinJsonAdapterFactory()).build()
        val saleAdapter = moshi.adapter(SalePayload::class.java)

        res.results.forEach { r ->
            val row = pending.firstOrNull { it.clientMutationId == r.clientMutationId } ?: return@forEach
            if (!r.ok) {
                db.outboxDao().setStatus(row.id, "ERROR")
                return@forEach
            }

            // default: anggap sent
            var finalStatus = "SENT"

            // Jika server mengembalikan daftar paymentIds, upload bukti berdasarkan urutan payment
            val ids = r.data?.paymentIds.orEmpty()
            if (ids.isNotEmpty()) {
                val payload = runCatching { saleAdapter.fromJson(row.payloadJson) }.getOrNull()
                val payments = payload?.payments.orEmpty()

                payments.forEachIndexed { idx, p ->
                    val path = p.localProofPath
                    if (!path.isNullOrBlank()) {
                        val file = File(path)
                        if (file.exists()) {
                            val part = MultipartBody.Part.createFormData(
                                name = "file",
                                filename = file.name,
                                body = file.asRequestBody()
                            )
                            val pid = ids.getOrNull(idx)
                            if (pid != null) {
                                runCatching { api.uploadPaymentProof(token, pid, part) }
                                    .onFailure { finalStatus = "ERROR" }
                                    .onSuccess {
                                        // opsional: hapus file lokal setelah sukses
                                        runCatching { file.delete() }
                                    }
                            } else {
                                finalStatus = "ERROR"
                            }
                        } else {
                            finalStatus = "ERROR"
                        }
                    }
                }
            }

            db.outboxDao().setStatus(row.id, finalStatus)
        }
    }


    suspend fun healthCheck(): Boolean = try {
        api.health().ok
    } catch (_: Exception) {
        false
    }

    suspend fun signIn(username: String, password: String) {
        val res = api.login(LoginRequest(username, password))
        jwtStore.setToken(res.token)
        jwtStore.setRole(res.role)
        syncStore.setLastUser(username)
    }


    suspend fun logout() {
        jwtStore.setToken(null)
        // opsional: kalau mau bersihkan cache lokal saat logout, bisa truncate tabel di sini.
        // db.clearAllTables()
    }

    // GANTI fungsi addProductToCart jadi:
    suspend fun addProductToCart(productId: String): Boolean {
        val v = db.variantDao().firstForProduct(productId) ?: return false
        val price = db.priceDao().priceOf(v.id) ?: 0L

        // stok tersedia (DAO kamu sudah clamp minus -> 0)
        val available = (db.stockDao().getQty(v.id) ?: 0L).toInt()
        val inCart = db.cartDao().qtyOf(v.id) ?: 0

        if (available <= 0 || inCart >= available) return false

        // ⚠️ pakai nama produk agar tampil Indomie Goreng, bukan "P1-DEFAULT"
        val productName = db.productDao().nameOf(productId) ?: v.name

        if (inCart > 0) {
            db.cartDao().addQty(v.id, 1)
        } else {
            db.cartDao().upsert(
                CartItemEntity(
                    variantId = v.id,
                    productId = productId,
                    name = productName,   // <- di sini
                    price = price,
                    qty = 1
                )
            )
        }
        return true
    }


    suspend fun changeCartQty(variantId: String, newQty: Int) {
        // hapus kalau <= 0
        if (newQty <= 0) {
            db.cartDao().delete(variantId)
            return
        }

        val available = db.stockDao().getQty(variantId) ?: 0L
        if (available <= 0L) {
            db.cartDao().delete(variantId)
            return
        }

        // clamp ke stok maksimum
        val targetQty = newQty.coerceAtMost(available.toInt())

        val list = db.cartDao().all()
        val cur = list.firstOrNull { it.variantId == variantId } ?: return
        val delta = targetQty - cur.qty
        if (delta == 0) return

        if (targetQty <= 0) {
            db.cartDao().delete(variantId)
        } else {
            db.cartDao().addQty(variantId, delta)
        }
    }


    suspend fun removeFromCart(variantId: String) = db.cartDao().delete(variantId)

    data class SaleItem(val variantId: String, val qty: Int, val price: Long)
    data class Payment(
        val method: String,
        val amount: Long,
        val ref: String? = null,
        val localProofPath: String? = null
    )

    data class SalePayload(
        val saleId: String,
        val ts: Long,
        val cashierUsername: String?,
        val items: List<SaleItem>,
        val discount: Long = 0L,
        val payments: List<Payment> = emptyList()
    )

    suspend fun checkout(
        discount: Long,
        method: String,
        amount: Long,
        ref: String? = null,
        localProofPath: String? = null
    ): Boolean {
        val cart = db.cartDao().all()
        if (cart.isEmpty()) return false

        val subtotal = cart.sumOf { it.price * it.qty }
        val discountClamped = discount.coerceIn(0L, subtotal)
        val cashier = syncStore.lastUserFlow.first()

        val payload = SalePayload(
            saleId = UUID.randomUUID().toString(),
            ts = System.currentTimeMillis(),
            cashierUsername = cashier,
            items = cart.map { SaleItem(it.variantId, it.qty, it.price) },
            discount = discountClamped,
            payments = listOf(Payment(method = method, amount = amount, ref = ref,localProofPath = localProofPath))
        )

        val moshi = Moshi.Builder().add(KotlinJsonAdapterFactory()).build()
        val json = moshi.adapter(SalePayload::class.java).toJson(payload)
        val cmid = UUID.randomUUID().toString()

        db.withTransaction {
            db.outboxDao().upsert(
                OutboxEntity(
                    id = 0,
                    mutationType = "SALE_CREATE",
                    payloadJson = json,
                    clientMutationId = cmid,
                    status = "PENDING"
                )
            )
            // kurangi stok lokal (DAO sudah clamp ke ≥ 0)
            cart.forEach { item -> db.stockDao().decrement(item.variantId, item.qty.toLong()) }
            db.cartDao().clear()
        }
        runCatching { processOutbox() }
        return true
    }

    // --- Akhiri dengan helper yang lain ---
    suspend fun listUsers(): List<UserLiteDto> = api.listUsers()

    suspend fun continueOfflineAsAdmin(username: String) {
        jwtStore.setToken("OFFLINE:${System.currentTimeMillis()}") // token dummy
        jwtStore.setRole("ADMIN")
        syncStore.setLastUser(username)
    }

    // ==== Admin Users (CRUD) ====
    suspend fun adminListUsers(): List<UserLiteDto> {
        val token = jwtStore.tokenFlow.first()?.let { "Bearer $it" }
        return api.adminListUsers(token)
    }

    suspend fun createUser(username: String, password: String, role: String): Boolean {
        val token = jwtStore.tokenFlow.first()?.let { "Bearer $it" }
        return try {
            api.adminCreateUser(token, CreateUserRequest(username, password, role)).ok
        } catch (_: Exception) { false }
    }

    suspend fun updateUser(username: String, newPassword: String?, newRole: String?): Boolean {
        val token = jwtStore.tokenFlow.first()?.let { "Bearer $it" }
        val body = UpdateUserRequest(
            password = newPassword?.takeIf { it.isNotBlank() },
            role = newRole?.takeIf { it.isNotBlank() }
        )
        return try {
            api.adminUpdateUser(token, username, body).ok
        } catch (_: Exception) { false }
    }

    suspend fun deleteUser(username: String): Boolean {
        val token = jwtStore.tokenFlow.first()?.let { "Bearer $it" }
        return try {
            api.adminDeleteUser(token, username).ok
        } catch (_: Exception) { false }
    }

}
