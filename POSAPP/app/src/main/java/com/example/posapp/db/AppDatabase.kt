package com.example.posapp.db


import androidx.room.Database
import androidx.room.RoomDatabase


@Database(
    entities = [
        ProductEntity::class,
        VariantEntity::class,
        PriceEntity::class,
        StockEntity::class,
        OutboxEntity::class,
        CartItemEntity::class
    ],
    version = 3,
    exportSchema = false
)
abstract class AppDatabase : RoomDatabase() {
    abstract fun productDao(): ProductDao
    abstract fun variantDao(): VariantDao
    abstract fun priceDao(): PriceDao
    abstract fun stockDao(): StockDao
    abstract fun outboxDao(): OutboxDao
    abstract fun cartDao(): CartDao
}