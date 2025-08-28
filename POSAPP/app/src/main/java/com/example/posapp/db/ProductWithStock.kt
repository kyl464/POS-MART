// db/ProductWithStock.kt
package com.example.posapp.db
import androidx.room.ColumnInfo
import androidx.room.Ignore

data class ProductWithStock(

    val hasSerial: Boolean,
    val updatedAt: Long,
    val id: String,
    val name: String,
    val stock: Long
)

