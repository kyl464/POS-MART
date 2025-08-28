package com.example.posapp.net

import retrofit2.http.Body
import retrofit2.http.Header
import retrofit2.http.POST
import retrofit2.http.GET
import okhttp3.MultipartBody
import retrofit2.http.Multipart
import retrofit2.http.Part
import retrofit2.http.Path
import retrofit2.http.DELETE
import retrofit2.http.PATCH


// REQUEST: cursor opsional (null saat pertama kali). Moshi akan kirim {} jika null (itu oke).
data class SyncPullRequest(val cursor: String? = null)
data class UserLiteDto(val username: String, val role: String)


// RESPONSE DTOs (samakan dengan backend)
data class ProductDto(val id: String, val name: String, val hasSerial: Boolean, val updatedAt: Long)
data class VariantDto(val id: String, val productId: String, val name: String)
data class PriceDto(val variantId: String, val price: Long)
data class StockDto(val variantId: String, val qty: Long)
data class ConfigDto(val cogsMode: String)

data class LoginRequest(val username: String, val password: String)
data class LoginResponse(val token: String, val role: String)
data class OkResp(val ok: Boolean)
data class CreateUserRequest(val username: String, val password: String, val role: String)
data class UpdateUserRequest(val password: String? = null, val role: String? = null)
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
    val payload: Map<String, Any?>
)

data class SyncPushRequest(val mutations: List<MutationEnvelope>)
data class MutationResult(
    val clientMutationId: String,
    val ok: Boolean,
    val error: String?,
    val data: MutationData? = null
)
data class SyncPushResponse(val results: List<MutationResult>)
data class MutationData(
    val saleId: String? = null,
    val paymentIds: List<String>? = null
)


data class HealthResp(val ok: Boolean)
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

    @GET("/health")
    suspend fun health(): HealthResp

    @GET("/auth/users")
    suspend fun listUsers(): List<UserLiteDto>

    @Multipart
    @POST("/sync/payments/{paymentId}/proof")
    suspend fun uploadPaymentProof(
        @Header("Authorization") bearer: String?,
        @Path("paymentId") paymentId: String,
        @Part file: MultipartBody.Part
    ): UploadProofResponse
    data class UploadProofResponse(val ok: Boolean, val url: String? = null)

    @GET("/sync/admin/users")
    suspend fun adminListUsers(
        @Header("Authorization") bearer: String?
    ): List<UserLiteDto>

    @POST("/sync/admin/users")
    suspend fun adminCreateUser(
        @Header("Authorization") bearer: String?,
        @Body body: CreateUserRequest
    ): OkResp

    @PATCH("/sync/admin/users/{username}")
    suspend fun adminUpdateUser(
        @Header("Authorization") bearer: String?,
        @Path("username") username: String,
        @Body body: UpdateUserRequest
    ): OkResp

    @DELETE("/sync/admin/users/{username}")
    suspend fun adminDeleteUser(
        @Header("Authorization") bearer: String?,
        @Path("username") username: String
    ): OkResp
}
