package com.example.posapp.db


import androidx.room.Entity
import androidx.room.PrimaryKey


@Entity(tableName = "products")
data class ProductEntity(
    @PrimaryKey val id: String,
    val name: String,
    val hasSerial: Boolean,
    val updatedAt: Long
)


@Entity(tableName = "variants")
data class VariantEntity(
    @PrimaryKey val id: String,
    val productId: String,
    val name: String
)


@Entity(tableName = "prices")
data class PriceEntity(
    @PrimaryKey val variantId: String,
    val price: Long // store in smallest currency unit (e.g. rupiah = 1)
)


@Entity(tableName = "stock")
data class StockEntity(
    @PrimaryKey val variantId: String,
    val qty: Long
)


@Entity(tableName = "outbox")
data class OutboxEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val mutationType: String, // e.g. SALE_CREATE
    val payloadJson: String,
    val clientMutationId: String,
    val status: String // PENDING / SENT / ERROR
)

@Entity(tableName = "cart")
data class CartItemEntity(
    @PrimaryKey val variantId: String,  // 1 baris/variant di cart
    val productId: String,
    val name: String,
    val price: Long,
    val qty: Int
)
