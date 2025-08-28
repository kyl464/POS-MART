package com.example.posapp.db


import androidx.room.Dao
import androidx.room.Query
import androidx.room.Upsert
import kotlinx.coroutines.flow.Flow


@Dao
interface ProductDao {
    @Upsert
    suspend fun upsertAll(products: List<ProductEntity>)

    @Query("SELECT * FROM products ORDER BY name")
    fun observeAll(): Flow<List<ProductEntity>>

    // dipakai add-to-cart agar label di cart = nama produk
    @Query("SELECT name FROM products WHERE id = :id LIMIT 1")
    suspend fun nameOf(id: String): String?

    // >>> baru: produk + total stok (sum stok semua varian)
    @Query("""
    SELECT 
        p.id   AS id,
        p.name AS name,
        COALESCE(
          SUM(CASE WHEN s.qty < 0 THEN 0 ELSE s.qty END), 0
        ) AS stock,
        COALESCE(p.hasSerial, 0) AS hasSerial,
        COALESCE(p.updatedAt, strftime('%s','now')*1000) AS updatedAt
    FROM products p
    LEFT JOIN variants v ON v.productId = p.id
    LEFT JOIN stock    s ON s.variantId = v.id
    GROUP BY p.id, p.name, p.hasSerial, p.updatedAt
    ORDER BY p.name
""")
    fun observeProductsWithStock(): Flow<List<ProductWithStock>>
}




@Dao
interface VariantDao {
    @Upsert
    suspend fun upsertAll(items: List<VariantEntity>)

    @Query("SELECT * FROM variants WHERE productId = :pid ORDER BY name LIMIT 1")
    suspend fun firstForProduct(pid: String): VariantEntity?
}

@Dao
interface PriceDao {
    @Upsert
    suspend fun upsertAll(items: List<PriceEntity>)

    @Query("SELECT price FROM prices WHERE variantId = :vid LIMIT 1")
    suspend fun priceOf(vid: String): Long?
}

// (opsional) kurangi stok lokal saat checkout
@Dao
interface StockDao {
    @Upsert
    suspend fun upsertAll(items: List<StockEntity>)

    // ⬇️ Pastikan tidak minus
    @Query("""
        UPDATE stock
        SET qty = CASE WHEN qty - :delta < 0 THEN 0 ELSE qty - :delta END
        WHERE variantId = :variantId
    """)
    suspend fun decrement(variantId: String, delta: Long)

    // ⬇️ Baca qty aman (kalau minus -> 0)
    @Query("""
        SELECT CASE WHEN qty < 0 THEN 0 ELSE qty END
        FROM stock
        WHERE variantId = :variantId
        LIMIT 1
    """)
    suspend fun getQty(variantId: String): Long?
}

@Dao
interface OutboxDao {
    @Upsert
    suspend fun upsert(item: OutboxEntity)


    @Query("SELECT * FROM outbox WHERE status='PENDING' ORDER BY id ASC")
    suspend fun pending(): List<OutboxEntity>


    @Query("UPDATE outbox SET status=:status WHERE id=:id")
    suspend fun setStatus(id: Long, status: String)
}

@Dao
interface CartDao {
    @Upsert
    suspend fun upsert(item: CartItemEntity)

    @Query("SELECT * FROM cart ORDER BY rowid ASC")
    suspend fun all(): List<CartItemEntity>

    @Query("UPDATE cart SET qty = qty + :delta WHERE variantId = :variantId")
    suspend fun addQty(variantId: String, delta: Int)

    @Query("DELETE FROM cart WHERE variantId = :variantId")
    suspend fun delete(variantId: String)

    @Query("DELETE FROM cart")
    suspend fun clear()

    @Query("SELECT * FROM cart")
    fun observeCart(): Flow<List<CartItemEntity>>

    @Query("SELECT COALESCE(SUM(qty * price), 0) FROM cart")
    fun observeCartTotal(): Flow<Long>

    @Query("SELECT qty FROM cart WHERE variantId = :variantId LIMIT 1")
    suspend fun qtyOf(variantId: String): Int?
}

// Bantu ambil variant/price utk add-to-cart
