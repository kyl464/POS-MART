package com.example.posapp.data


import android.content.Context
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map


private val Context.jwtDataStore by preferencesDataStore(name = "jwt_store")


class JwtStore(private val context: Context) {
    private val KEY = stringPreferencesKey("jwt")


    val tokenFlow: Flow<String?> = context.jwtDataStore.data.map { it[KEY] }


    suspend fun setToken(token: String?) {
        context.jwtDataStore.edit { prefs ->
            if (token == null) prefs.remove(KEY) else prefs[KEY] = token
        }
    }
}