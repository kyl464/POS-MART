// com/example/posapp/net/Network.kt
package com.example.posapp.net

import okhttp3.OkHttpClient
import okhttp3.logging.HttpLoggingInterceptor
import retrofit2.Retrofit
import retrofit2.converter.moshi.MoshiConverterFactory
import com.squareup.moshi.Moshi
import com.squareup.moshi.kotlin.reflect.KotlinJsonAdapterFactory

object Network {
    fun api(baseUrl: String): ApiService {

        val log = HttpLoggingInterceptor().apply {
            level = HttpLoggingInterceptor.Level.BODY
            redactHeader("Authorization") // <— jangan bocorkan token di Logcat
        }

        val moshi = Moshi.Builder()
            .add(KotlinJsonAdapterFactory())   // <— ini yang bikin Moshi paham data class Kotlin
            .build()

        val client = OkHttpClient.Builder()
            .addInterceptor(log)
            .build()

        return Retrofit.Builder()
            .baseUrl(baseUrl)
            .client(client)
            .addConverterFactory(MoshiConverterFactory.create(moshi)) // <— pakai moshi yg di atas
            .build()
            .create(ApiService::class.java)
    }
}
