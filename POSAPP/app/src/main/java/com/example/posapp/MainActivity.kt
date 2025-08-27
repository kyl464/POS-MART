package com.example.posapp

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import com.example.posapp.core.ServiceLocator
import com.example.posapp.data.JwtStore
import com.example.posapp.db.ProductEntity
import com.example.posapp.repo.Repository
import com.example.posapp.sync.SyncWorker
import kotlinx.coroutines.launch


class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val repo = ServiceLocator.provideRepository(this)
        val jwtStore = JwtStore(applicationContext)
        setContent { App(repo = repo, jwtStore = jwtStore) }
    }
}

@Composable
private fun App(repo: Repository, jwtStore: JwtStore) {
    MaterialTheme {
        Surface(Modifier.fillMaxSize()) {
            val token by jwtStore.tokenFlow.collectAsState(initial = null)
            val products: List<ProductEntity> by repo.productsFlow.collectAsState(initial = emptyList())
            val scope = rememberCoroutineScope()
            val ctx = LocalContext.current

            if (token == null) {
                // Hanya tampil login kalau belum ada token
                LoginScreen(
                    onSubmit = { u, p ->
                        // return true kalau sukses, false kalau gagal
                        runCatching { repo.login(u, p) }.isSuccess
                    }
                )
            } else {
                // Setelah login, tampil dashboard
                DashboardScreen(
                    products = products,
                    onSyncNow = { SyncWorker.enqueue(ctx) },
                    onLogout = { scope.launch { repo.logout() } }
                )
            }
        }
    }
}

@Composable
fun LoginScreen(onSubmit: suspend (String, String) -> Boolean) {
    var user by remember { mutableStateOf("") }
    var pass by remember { mutableStateOf("") }
    var errorMsg by remember { mutableStateOf<String?>(null) }
    var loading by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    Column(Modifier.fillMaxSize().padding(16.dp)) {
        Text("Login", style = MaterialTheme.typography.headlineSmall)
        Spacer(Modifier.height(12.dp))
        OutlinedTextField(
            value = user, onValueChange = { user = it },
            label = { Text("Username") }, modifier = Modifier.fillMaxWidth()
        )
        Spacer(Modifier.height(8.dp))
        OutlinedTextField(
            value = pass, onValueChange = { pass = it },
            label = { Text("Password") }, modifier = Modifier.fillMaxWidth(),
            visualTransformation = PasswordVisualTransformation()
        )
        Spacer(Modifier.height(12.dp))
        Button(
            enabled = !loading && user.isNotBlank() && pass.isNotBlank(),
            onClick = {
                errorMsg = null
                loading = true
                scope.launch {
                    val ok = onSubmit(user, pass)
                    loading = false
                    if (!ok) errorMsg = "Username atau password salah"
                    // kalau ok: App akan auto-beralih ke dashboard karena token berubah
                }
            }
        ) { Text(if (loading) "Signing in..." else "Sign in") }

        if (errorMsg != null) {
            Spacer(Modifier.height(8.dp))
            Text(errorMsg!!, color = MaterialTheme.colorScheme.error)
        }
    }
}

@Composable
fun DashboardScreen(
    products: List<ProductEntity>,
    onSyncNow: () -> Unit,
    onLogout: () -> Unit
) {
    Column(Modifier.fillMaxSize().padding(16.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text("POS App (Sprint 2)", style = MaterialTheme.typography.titleLarge)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = onSyncNow) { Text("Sync now") }
                OutlinedButton(onClick = onLogout) { Text("Logout") }
            }
        }
        Spacer(Modifier.height(12.dp))
        Divider()
        Spacer(Modifier.height(12.dp))
        Text("Products (cached)", style = MaterialTheme.typography.titleMedium)
        Spacer(Modifier.height(8.dp))
        LazyColumn(Modifier.fillMaxSize()) {
            items(products) { p ->
                ListItem(
                    headlineContent = { Text(p.name) },
                    supportingContent = { Text("hasSerial=${p.hasSerial} • updated=${p.updatedAt}") }
                )
                Divider()
            }
        }
    }
}
