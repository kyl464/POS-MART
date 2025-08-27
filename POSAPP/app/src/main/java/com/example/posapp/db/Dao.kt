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
}


@Dao
interface VariantDao {
    @Upsert
    suspend fun upsertAll(items: List<VariantEntity>)
}


@Dao
interface PriceDao {
    @Upsert
    suspend fun upsertAll(items: List<PriceEntity>)
}


@Dao
interface StockDao {
    @Upsert
    suspend fun upsertAll(items: List<StockEntity>)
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