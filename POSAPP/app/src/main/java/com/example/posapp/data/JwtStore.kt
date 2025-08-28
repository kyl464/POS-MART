// data/JwtStore.kt

package com.example.posapp.data

import android.content.Context
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map

// DataStore instance (scoped ke Context)
private val Context.jwtDataStore by preferencesDataStore(name = "jwt_store")

class JwtStore(context: Context) {
    private val appContext = context.applicationContext

    // keys
    private companion object {
        val TOKEN = stringPreferencesKey("token")
        val ROLE  = stringPreferencesKey("role")
    }

    // observe token & role
    val tokenFlow: Flow<String?> = appContext.jwtDataStore.data.map { it[TOKEN] }
    val roleFlow:  Flow<String?> = appContext.jwtDataStore.data.map { it[ROLE] }

    // set/hapus token
    suspend fun setToken(token: String?) {
        appContext.jwtDataStore.edit { prefs ->
            if (token == null) prefs.remove(TOKEN) else prefs[TOKEN] = token
        }
    }

    // set/hapus role  <-- inilah yang sebelumnya “unresolved”
    suspend fun setRole(role: String?) {
        appContext.jwtDataStore.edit { prefs ->
            if (role == null) prefs.remove(ROLE) else prefs[ROLE] = role
        }
    }

    // optional helper
    suspend fun clear() {
        appContext.jwtDataStore.edit { it.clear() }
    }
}
