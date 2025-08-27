package com.example.posapp.net

import retrofit2.http.Body
import retrofit2.http.Header
import retrofit2.http.POST


// REQUEST: cursor opsional (null saat pertama kali). Moshi akan kirim {} jika null (itu oke).
data class SyncPullRequest(val cursor: String? = null)

// RESPONSE DTOs (samakan dengan backend)
data class ProductDto(val id: String, val name: String, val hasSerial: Boolean, val updatedAt: Long)
data class VariantDto(val id: String, val productId: String, val name: String)
data class PriceDto(val variantId: String, val price: Long)
data class StockDto(val variantId: String, val qty: Long)
data class ConfigDto(val cogsMode: String)

data class LoginRequest(val username: String, val password: String)
data class LoginResponse(val token: String, val role: String)

// kalau serialsDelta belum dipakai, buat generic biar fleksibel
typealias SerialDeltaDto = Map<String, Any?>

data class SyncPullResponse(
    val cursor: String,
    val products: List<ProductDto>,
    val variants: List<VariantDto>,
    val prices: List<PriceDto>,
    val stock: List<StockDto>,
    val serialsDelta: List<SerialDeltaDto>,
    val config: ConfigDto
)

// ============= PUSH (Outbox) =============
data class MutationEnvelope(
    val type: String,
    val clientMutationId: String,
    val payload: Map<String, Any?> // contoh: {"raw": "..."}; sesuaikan nanti dengan backend
)

data class SyncPushRequest(val mutations: List<MutationEnvelope>)
data class MutationResult(val clientMutationId: String, val ok: Boolean, val error: String?)
data class SyncPushResponse(val results: List<MutationResult>)

interface ApiService {
    @POST("/auth/login")
    suspend fun login(@Body body: LoginRequest): LoginResponse
    @POST("/sync/pull")
    suspend fun pull(
        @Header("Authorization") bearer: String?,   // <— TAMBAH
        @Body body: SyncPullRequest
    ): SyncPullResponse

    @POST("/sync/push")
    suspend fun push(
        @Header("Authorization") bearer: String?,
        @Body body: SyncPushRequest
    ): SyncPushResponse
}
