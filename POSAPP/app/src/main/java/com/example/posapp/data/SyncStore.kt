package com.example.posapp.data

import android.content.Context
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map

private val Context.syncDS by preferencesDataStore(name = "sync_store")

class SyncStore(private val context: Context) {
    private val CURSOR = stringPreferencesKey("cursor")
    private val LAST_USER = stringPreferencesKey("last_user")
    val cursorFlow: Flow<String?> = context.syncDS.data.map { it[CURSOR] }
    val lastUserFlow: Flow<String?> = context.syncDS.data.map { it[LAST_USER] }

    suspend fun setCursor(cursor: String) {
        context.syncDS.edit { it[CURSOR] = cursor }
    }

    suspend fun setLastUser(username: String?) {
        context.syncDS.edit { prefs ->
            if (username == null) prefs.remove(LAST_USER) else prefs[LAST_USER] = username
        }
    }
}
