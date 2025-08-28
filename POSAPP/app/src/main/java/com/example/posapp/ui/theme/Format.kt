package com.example.posapp.ui

import java.text.NumberFormat
import java.util.Locale

fun Long.toRupiah(): String {
    val nf = NumberFormat.getCurrencyInstance(Locale("id","ID"))
    return nf.format(this).replace(",00","")
}
