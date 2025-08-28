package com.example.posapp.core


import android.content.Context
import androidx.room.Room
import com.example.posapp.data.JwtStore
import com.example.posapp.db.AppDatabase
import com.example.posapp.net.Network
import com.example.posapp.repo.Repository
import com.example.posapp.data.SyncStore



object ServiceLocator {
    @Volatile private var db: AppDatabase? = null
    @Volatile private var repo: Repository? = null
    @Volatile private var jwtStore: JwtStore? = null
    @Volatile private var syncStore: SyncStore? = null

    fun provideRepository(context: Context): Repository {
        val appDb = db ?: Room.databaseBuilder(context, AppDatabase::class.java, "pos.db").fallbackToDestructiveMigration().build().also { db = it }
        val api = Network.api(baseUrl = "http://10.0.2.2:4000") // emulator → localhost
        val jStore = jwtStore ?: JwtStore(context.applicationContext).also { jwtStore = it }
        val sStore = syncStore ?: SyncStore(context.applicationContext).also { syncStore = it }
        return repo ?: Repository(appDb, api, jStore, sStore).also { repo = it }
    }
}