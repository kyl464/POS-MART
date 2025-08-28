package com.example.posapp

import android.os.Bundle
import android.content.res.Configuration
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ShoppingCart
import androidx.compose.material3.*
import androidx.compose.material3.ListItemDefaults
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import com.example.posapp.core.ServiceLocator
import com.example.posapp.data.JwtStore
import com.example.posapp.db.CartItemEntity
import com.example.posapp.db.ProductWithStock
import com.example.posapp.repo.Repository
import com.example.posapp.sync.SyncWorker
import kotlinx.coroutines.launch
import com.example.posapp.net.UserLiteDto
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.sp
import java.io.File
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.ui.Alignment




class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val repo = ServiceLocator.provideRepository(this)
        val jwtStore = JwtStore(applicationContext)
        setContent { App(repo = repo, jwtStore = jwtStore) }
    }
}

private fun formatRupiah(v: Long): String =
    "Rp %,d".format(v).replace(',', '.')

@Composable
private fun App(repo: Repository, jwtStore: JwtStore) {
    MaterialTheme {
        val snackbar = remember { SnackbarHostState() }
        val scope = rememberCoroutineScope()
        val ctx = LocalContext.current

        Scaffold(snackbarHost = { SnackbarHost(snackbar) }) { padding ->
            val token by jwtStore.tokenFlow.collectAsState(initial = null)
            val role  by jwtStore.roleFlow.collectAsState(initial = null)

            // data untuk kasir (hanya dipakai saat screen = CASHIER)
            val productsWS: List<ProductWithStock> by repo.productsWithStockFlow.collectAsState(initial = emptyList())
            val cartItems: List<CartItemEntity> by repo.cartFlow.collectAsState(initial = emptyList())
            val cartTotal: Long by repo.cartTotalFlow.collectAsState(initial = 0L)

            // screen state — reset ke HUB saat token berubah (login/logout)
            var screen by remember { mutableStateOf(Screen.HUB) }
            LaunchedEffect(token) { screen = Screen.HUB }


            Surface(Modifier.fillMaxSize().padding(padding)) {
                if (token == null) {
                    // --- LOGIN ---
                    LoginScreen(
                        onSubmit = { u, p -> runCatching { repo.signIn(u, p) }.isSuccess },
                        onPreCheck = { repo.healthCheck() },
                        loadUsers = { repo.listUsers() },
                        onOfflineAdmin = { username -> repo.continueOfflineAsAdmin(username) }
                    )
                } else {
                    when (screen) {
                        Screen.HUB -> {
                            RoleHub(
                                role = role ?: "CASHIER",
                                onOpenCashier = {
                                    scope.launch {
                                        // Guard: kasir hanya on-LAN (admin juga harus on-LAN saat pilih "Kasir")
                                        val ok = repo.healthCheck()
                                        if (!ok) {
                                            snackbar.showSnackbar("Mode kasir hanya bisa diakses saat terhubung ke LAN toko")
                                        } else {
                                            screen = Screen.CASHIER
                                        }
                                    }
                                },
                                onOpenWarehouse = { screen = Screen.WAREHOUSE },
                                onOpenLogs = { screen = Screen.LOGS },
                                onOpenStockCheck = { screen = Screen.STOCK },
                                onOpenUsers = { screen = Screen.USERS },
                                onLogout = {
                                    scope.launch {
                                        repo.logout()
                                        snackbar.showSnackbar("Logout berhasil")
                                    }
                                }
                            )
                        }

                        Screen.USERS -> {
                            AdminUsersScreen(
                                load = { repo.adminListUsers() }, // perlu on-LAN/JWT
                                createUser = { u, p, r ->
                                    if (!repo.healthCheck()) return@AdminUsersScreen false
                                    repo.createUser(u, p, r)
                                },
                                updateUser = { u, newPass, newRole ->
                                    if (!repo.healthCheck()) return@AdminUsersScreen false
                                    repo.updateUser(u, newPass, newRole)
                                },
                                deleteUser = { u ->
                                    if (!repo.healthCheck()) return@AdminUsersScreen false
                                    repo.deleteUser(u)
                                },
                                onBack = { screen = Screen.HUB },
                                notify = { msg -> scope.launch { snackbar.showSnackbar(msg) } }
                            )
                        }


                        Screen.CASHIER -> {
                            DashboardScreen(
                                products = productsWS,
                                onSyncNow = {
                                    SyncWorker.enqueue(ctx)
                                    scope.launch { snackbar.showSnackbar("Sinkronisasi dijalankan") }
                                },
                                onLogout = {
                                    scope.launch {
                                        repo.logout()
                                        snackbar.showSnackbar("Logout berhasil")
                                    }
                                },
                                onOpenHub = { screen = Screen.HUB },
                                onAddProduct = { pid ->
                                    scope.launch {
                                        val ok = repo.addProductToCart(pid)
                                        snackbar.showSnackbar(if (ok) "Ditambahkan ke keranjang" else "Stok tidak cukup")
                                    }
                                },
                                cartItems = cartItems,
                                cartTotal = cartTotal,
                                onChangeQty = { vid, newQty -> scope.launch { repo.changeCartQty(vid, newQty) } },
                                onRemove = { vid ->
                                    scope.launch {
                                        repo.removeFromCart(vid)
                                        snackbar.showSnackbar("Item dihapus")
                                    }
                                },
                                onCheckout = { method, discount, payAmount, ref, proofPath ->
                                    scope.launch {
                                        if (repo.checkout(discount, method, payAmount, ref, proofPath)) {
                                            SyncWorker.enqueue(ctx)
                                        }
                                    }
                                }
                            )
                        }

                        Screen.WAREHOUSE -> {
                            WarehouseStub(
                                onBack = { screen = Screen.HUB },
                                onLogout = {
                                    scope.launch {
                                        repo.logout()
                                        snackbar.showSnackbar("Logout berhasil")
                                    }
                                }
                            )
                        }

                        Screen.LOGS -> {
                            LogsStub(
                                onBack = { screen = Screen.HUB },
                                onLogout = {
                                    scope.launch {
                                        repo.logout()
                                        snackbar.showSnackbar("Logout berhasil")
                                    }
                                }
                            )
                        }

                        Screen.STOCK -> {
                            StockCheckScreen(
                                products = productsWS,
                                onBack = { screen = Screen.HUB }
                            )
                        }
                    }
                }
            }
        }
    }
}

// Screen enum
private enum class Screen { HUB, CASHIER, WAREHOUSE, LOGS, STOCK, USERS }
@Composable
private fun WarehouseStub(onBack: () -> Unit, onLogout: () -> Unit) {
    Column(Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("Gudang (Admin)", style = MaterialTheme.typography.headlineSmall)
        Text("Placeholder: di sini nanti CRUD Produk/Variant/Harga/Stok.")
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton(onClick = onBack) { Text("Kembali") }
            Spacer(Modifier.width(8.dp))
            OutlinedButton(onClick = onLogout) { Text("Logout") }
        }
    }
}

@Composable
private fun LogsStub(onBack: () -> Unit, onLogout: () -> Unit) {
    Column(Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("Mutasi / Log (Admin)", style = MaterialTheme.typography.headlineSmall)
        Text("Placeholder: pilih jenis log (Transaksi / Masuk-Keluar barang) untuk ditampilkan.")
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton(onClick = onBack) { Text("Kembali") }
            Spacer(Modifier.width(8.dp))
            OutlinedButton(onClick = onLogout) { Text("Logout") }
        }
    }
}


@Composable
private fun StockCheckScreen(products: List<ProductWithStock>, onBack: () -> Unit) {
    var q by remember { mutableStateOf("") }
    Column(Modifier.fillMaxSize().padding(16.dp)) {
        Text("Cek Stok & Harga", style = MaterialTheme.typography.headlineSmall)
        Spacer(Modifier.height(8.dp))
        TextField(
            value = q,
            onValueChange = { q = it },
            placeholder = { Text("Cari produk...") },
            modifier = Modifier.fillMaxWidth()
        )
        Spacer(Modifier.height(8.dp))

        val filtered = remember(products, q) {
            products
                .filter { it.name.contains(q, ignoreCase = true) }
                .sortedWith(compareBy<ProductWithStock> { it.stock == 0L }.thenBy { it.name })
        }

        LazyColumn(Modifier.weight(1f)) {
            items(filtered) { p ->
                val isOut = p.stock == 0L
                val bg = if (isOut) MaterialTheme.colorScheme.errorContainer
                else MaterialTheme.colorScheme.surface
                val fg = if (isOut) MaterialTheme.colorScheme.onErrorContainer
                else MaterialTheme.colorScheme.onSurface

                ListItem(
                    headlineContent = { Text(p.name, color = fg) },
                    supportingContent = { Text("Stok: ${p.stock}", color = fg) },
                    colors = ListItemDefaults.colors(containerColor = bg)
                )
                Divider()
            }
        }

        OutlinedButton(onClick = onBack, modifier = Modifier.fillMaxWidth()) { Text("Kembali") }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LoginScreen(
    onSubmit: suspend (String, String) -> Boolean,
    onPreCheck: suspend () -> Boolean,
    loadUsers: suspend () -> List<UserLiteDto> = { emptyList() },
    onOfflineAdmin: suspend (String) -> Unit,
) {
    var user by remember { mutableStateOf("") }
    var pass by remember { mutableStateOf("") }
    var errorMsg by remember { mutableStateOf<String?>(null) }
    var loading by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    var expanded by remember { mutableStateOf(false) }
    var users by remember { mutableStateOf<List<UserLiteDto>>(emptyList()) }


    LaunchedEffect(Unit) {
        runCatching { loadUsers() }.onSuccess { users = it }
    }

    Column(Modifier.fillMaxSize().padding(16.dp)) {
        Text("Login", style = MaterialTheme.typography.headlineSmall)
        Spacer(Modifier.height(12.dp))


        ExposedDropdownMenuBox(expanded = expanded, onExpandedChange = { expanded = !expanded }) {
            OutlinedTextField(
                value = user,
                onValueChange = { user = it },
                label = { Text("Username") },
                modifier = Modifier.menuAnchor().fillMaxWidth(),
                readOnly = false,
                trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(expanded = expanded) }
            )
            ExposedDropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
                users.forEach { u ->
                    DropdownMenuItem(
                        text = { Text("${u.username} (${u.role})") },
                        onClick = {
                            user = u.username
                            expanded = false
                        }
                    )
                }
            }
        }
        if (users.isEmpty()) {
            Spacer(Modifier.height(6.dp))
            Text(
                "Daftar user tidak tersedia (offline). Ketik username secara manual.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }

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
                    val okNet = onPreCheck()


                    val selectedRole = users
                        .firstOrNull { it.username.equals(user, ignoreCase = true) }
                        ?.role
                        ?.uppercase()
                        ?: if (user.equals("admin", ignoreCase = true)) "ADMIN" else null


                    if (!okNet && selectedRole == "ADMIN") {
                        runCatching { onOfflineAdmin(user) }
                            .onSuccess {
                                loading = false
                                return@launch
                            }
                            .onFailure {
                                loading = false
                                errorMsg = it.message ?: "Gagal masuk offline"
                                return@launch
                            }
                    }


                    val ok = onSubmit(user, pass)
                    loading = false
                    if (!ok) errorMsg = "Username atau password salah"
                }
            }
        ) { Text(if (loading) "Signing in..." else "Sign in") }

        if (errorMsg != null) {
            Spacer(Modifier.height(8.dp))
            Text(errorMsg!!, color = MaterialTheme.colorScheme.error)
        }
    }
}


@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DashboardScreen(
    products: List<ProductWithStock>,
    onSyncNow: () -> Unit,
    onLogout: () -> Unit,
    onOpenHub: () -> Unit,
    onAddProduct: (String) -> Unit,
    cartItems: List<CartItemEntity>,
    cartTotal: Long,
    onChangeQty: (String, Int) -> Unit,
    onRemove: (String) -> Unit,
    onCheckout: (method: String, discount: Long, payAmount: Long, ref: String?, proofPath: String?) -> Unit
) {
    val cfg = LocalConfiguration.current
    val isLandscape = cfg.orientation == Configuration.ORIENTATION_LANDSCAPE

    var showCart by remember { mutableStateOf(false) }
    var showPay by remember { mutableStateOf(false) }

    if (isLandscape) {

        Row(
            Modifier.fillMaxSize().padding(16.dp),
            horizontalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            Column(Modifier.weight(0.6f)) {
                TopBar(onSyncNow, onLogout, title = "POS App (Tablet)", onOpenHub = onOpenHub)
                Spacer(Modifier.height(12.dp))
                ProductsList(
                    products = products,
                    onAddProduct = onAddProduct,
                    listModifier = Modifier.weight(1f)
                )
            }
            Column(Modifier.weight(0.4f)) {
                Text("Cart", style = MaterialTheme.typography.titleMedium)
                Spacer(Modifier.height(8.dp))
                CartPanel(
                    cartItems = cartItems,
                    cartTotal = cartTotal,
                    onChangeQty = onChangeQty,
                    onRemove = onRemove
                )
                Spacer(Modifier.height(8.dp))
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text("Total: ${formatRupiah(cartTotal)}")
                    Button(
                        enabled = cartItems.isNotEmpty(),
                        onClick = { showPay = true }
                    ) { Text("Bayar") }
                }
            }
        }
    } else {

        Scaffold(
            floatingActionButton = {
                FloatingActionButton(onClick = { showCart = true }) {
                    Icon(Icons.Filled.ShoppingCart, contentDescription = "Cart")
                }
            }
        ) { pad ->
            Column(Modifier.fillMaxSize().padding(16.dp).padding(pad)) {
                TopBar(onSyncNow, onLogout, title = "POS App", onOpenHub = onOpenHub)
                Spacer(Modifier.height(12.dp))
                ProductsList(
                    products = products,
                    onAddProduct = onAddProduct,
                    listModifier = Modifier.weight(1f)
                )
            }
        }

        if (showCart) {
            ModalBottomSheet(onDismissRequest = { showCart = false }) {
                Text(
                    "Cart",
                    style = MaterialTheme.typography.titleMedium,
                    modifier = Modifier.padding(16.dp)
                )
                CartPanel(
                    cartItems = cartItems,
                    cartTotal = cartTotal,
                    onChangeQty = onChangeQty,
                    onRemove = onRemove
                )
                Spacer(Modifier.height(12.dp))
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                    Button(
                        enabled = cartItems.isNotEmpty(),
                        onClick = { showPay = true }
                    ) { Text("Bayar") }
                }
                Spacer(Modifier.height(8.dp))
            }
        }
    }


    if (showPay) {
        CheckoutSheet(
            subtotal = cartTotal,
            onDismiss = { showPay = false },
            onConfirm = { method, discount, payAmount, ref, proofPath ->
                onCheckout(method, discount, payAmount, ref, proofPath)
                showPay = false
                showCart = false
            }
        )
    }
}

@Composable
private fun TopBar(
    onSyncNow: () -> Unit,
    onLogout: () -> Unit,
    title: String,
    onOpenHub: (() -> Unit)? = null
) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
        Text(title, style = MaterialTheme.typography.titleLarge)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (onOpenHub != null) {
                OutlinedButton(onClick = onOpenHub) { Text("Menu") }
            }
            Button(onClick = onSyncNow) { Text("Sync now") }
            OutlinedButton(onClick = onLogout) { Text("Logout") }
        }

    }
}

@Composable
private fun ProductsList(
    products: List<ProductWithStock>,
    onAddProduct: (String) -> Unit,
    listModifier: Modifier = Modifier
) {
    var q by remember { mutableStateOf("") }
    var showOnlyAvailable by remember { mutableStateOf(false) }

    TextField(
        value = q,
        onValueChange = { q = it },
        placeholder = { Text("Cari produk...") },
        modifier = Modifier.fillMaxWidth()
    )
    Spacer(Modifier.height(8.dp))
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        FilterChip(
            selected = showOnlyAvailable,
            onClick = { showOnlyAvailable = !showOnlyAvailable },
            label = { Text("Tersedia saja") }
        )
    }
    Spacer(Modifier.height(8.dp))

    val filtered: List<ProductWithStock> = remember(products, q, showOnlyAvailable) {
        products
            .filter { it.name.contains(q, ignoreCase = true) }
            .filter { if (showOnlyAvailable) it.stock > 0 else true }
            .sortedWith(compareBy<ProductWithStock> { it.stock == 0L }.thenBy { it.name })
    }

    LazyColumn(listModifier) {
        items(filtered) { p ->
            val isOut = p.stock == 0L
            val bg = if (isOut) MaterialTheme.colorScheme.errorContainer
            else MaterialTheme.colorScheme.surface
            val fg = if (isOut) MaterialTheme.colorScheme.onErrorContainer
            else MaterialTheme.colorScheme.onSurface

            ListItem(
                headlineContent = { Text(p.name, color = fg) },
                supportingContent = { Text("Stok: ${p.stock}", color = fg) },
                trailingContent = {
                    if (isOut) Text("Habis", color = fg)
                    else Button(onClick = { onAddProduct(p.id) }) { Text("Add") }
                },
                colors = ListItemDefaults.colors(containerColor = bg)
            )
            Divider()
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun CheckoutSheet(
    subtotal: Long,
    onDismiss: () -> Unit,
    onConfirm: (method: String, discount: Long, payAmount: Long, ref: String?, proofPath: String?) -> Unit
) {
    val ctx = LocalContext.current

    var method by remember { mutableStateOf("CASH") } // CASH, QRIS, TRANSFER, EDC
    var discountText by remember { mutableStateOf("") }
    var payText by remember { mutableStateOf("") }
    var ref by remember { mutableStateOf<String?>(null) }

    // foto bukti (untuk QRIS/TRANSFER)
    var proofUri by remember { mutableStateOf<Uri?>(null) }
    val pickImage = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.GetContent()
    ) { uri -> proofUri = uri }

    val discount = discountText.filter { it.isDigit() }.toLongOrNull() ?: 0L
    val total = (subtotal - discount).coerceAtLeast(0L)
    val payAmount = payText.filter { it.isDigit() }.toLongOrNull() ?: 0L
    val needsProof = method == "QRIS" || method == "TRANSFER"

    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState
    ) {
        Column(
            Modifier
                .fillMaxWidth()
                .fillMaxHeight(0.9f)
                .verticalScroll(rememberScrollState())
                .imePadding()
                .padding(16.dp)
        ) {
            Text("Pembayaran", style = MaterialTheme.typography.titleLarge)
            Spacer(Modifier.height(12.dp))

            Text("Subtotal: ${formatRupiah(subtotal)}")

            Spacer(Modifier.height(12.dp))
            Text("Diskon (Rp)")
            OutlinedTextField(
                value = discountText,
                onValueChange = { discountText = it },
                modifier = Modifier.fillMaxWidth(),
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number)
            )

            Spacer(Modifier.height(12.dp))
            Text("Metode")
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf("CASH", "QRIS", "TRANSFER", "EDC").forEach { m ->
                    FilterChip(
                        selected = method == m,
                        onClick = {
                            method = m
                            if (method == "CASH") proofUri = null
                        },
                        label = { Text(m) }
                    )
                }
            }

            if (method != "CASH") {
                Spacer(Modifier.height(12.dp))
                OutlinedTextField(
                    value = ref ?: "",
                    onValueChange = { ref = it },
                    label = { Text("Ref/No. Transaksi (opsional)") },
                    modifier = Modifier.fillMaxWidth(),
                    singleLine = true
                )

                Spacer(Modifier.height(12.dp))
                Text("Bukti transaksi (wajib untuk $method)")
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Button(onClick = { pickImage.launch("image/*") }) {
                        Text(if (proofUri == null) "Pilih Foto Bukti" else "Ganti Foto Bukti")
                    }
                    if (proofUri != null) {
                        AssistChip(onClick = {}, label = { Text("1 foto terpilih") })
                    }
                }
            }

            Spacer(Modifier.height(12.dp))
            Text("Total: ${formatRupiah(total)}")
            Spacer(Modifier.height(8.dp))
            Text("Bayar (Rp)")
            OutlinedTextField(
                value = payText,
                onValueChange = { payText = it },
                modifier = Modifier.fillMaxWidth(),
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number)
            )

            Spacer(Modifier.height(16.dp))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                TextButton(onClick = onDismiss) { Text("Batal") }
                Spacer(Modifier.width(8.dp))
                Button(
                    enabled = total > 0 && payAmount >= total && (!needsProof || proofUri != null),
                    onClick = {
                        val pu = proofUri // ⬅️ hindari smart-cast error
                        val proofPath = if (needsProof && pu != null) copyProofToAppFiles(ctx, pu) else null
                        onConfirm(method, discount, payAmount, ref, proofPath)
                    }
                ) { Text("Konfirmasi") }
            }
        }
    }
}



@Composable
private fun CartPanel(
    cartItems: List<CartItemEntity>,
    cartTotal: Long,
    onChangeQty: (String, Int) -> Unit,
    onRemove: (String) -> Unit
) {
    LazyColumn(Modifier.heightIn(max = 320.dp)) {
        items(cartItems) { c ->
            ListItem(
                headlineContent = { Text(c.name) },
                supportingContent = { Text("x${c.qty} • ${formatRupiah(c.price)}") },
                trailingContent = {
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        OutlinedButton(onClick = { onChangeQty(c.variantId, c.qty - 1) }) { Text("-") }
                        OutlinedButton(onClick = { onChangeQty(c.variantId, c.qty + 1) }) { Text("+") }
                        TextButton(onClick = { onRemove(c.variantId) }) { Text("Hapus") }
                    }
                }
            )
            Divider()
        }
    }
}

private fun copyProofToAppFiles(ctx: android.content.Context, uri: Uri): String? {
    return try {
        val dir = java.io.File(ctx.filesDir, "proofs").apply { mkdirs() }
        val name = "proof_${System.currentTimeMillis()}.jpg"
        val dst = java.io.File(dir, name)
        ctx.contentResolver.openInputStream(uri)?.use { input ->
            dst.outputStream().use { output -> input.copyTo(output) }
        }
        dst.absolutePath
    } catch (_: Exception) { null }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun RoleHub(
    role: String,
    onOpenCashier: () -> Unit,
    onOpenWarehouse: () -> Unit,
    onOpenLogs: () -> Unit,
    onOpenStockCheck: () -> Unit,
    onOpenUsers: () -> Unit,
    onLogout: () -> Unit
) {
    val isAdmin = role.equals("ADMIN", ignoreCase = true)
    val cfg = LocalConfiguration.current
    val isLandscape = cfg.orientation == Configuration.ORIENTATION_LANDSCAPE
    val cols = if (isLandscape) 3 else 1   // 3 kolom di landscape, 1 kolom di portrait

    // susun item menu (admin dapat ekstra)
    data class Item(val label: String, val onClick: () -> Unit)
    val common = listOf(
        Item("Kasir", onOpenCashier),
        Item("Cek Stok & Harga", onOpenStockCheck),
    )
    val admin = listOf(
        Item("Gudang (CRUD)", onOpenWarehouse),
        Item("Mutasi / Log", onOpenLogs),
        Item("Kelola User", onOpenUsers),
    )

    Column(
        Modifier
            .fillMaxSize()
            .padding(16.dp)
    ) {
        Text("Pilih Mode", style = MaterialTheme.typography.headlineSmall)
        Spacer(Modifier.height(12.dp))

        val itemsAll = if (isAdmin) common + admin else common

        LazyVerticalGrid(
            columns = GridCells.Fixed(cols),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
            modifier = Modifier
                .weight(1f)         // area isi memenuhi ruang, tidak butuh scroll bila muat
                .fillMaxWidth()
        ) {
            items(itemsAll) { it ->
                MenuCard(text = it.label, onClick = it.onClick)
            }
        }

        // tombol logout nempel di bawah
        Spacer(Modifier.height(12.dp))
        OutlinedButton(onClick = onLogout, modifier = Modifier.fillMaxWidth()) {
            Text("Logout")
        }
    }
}

@Composable
private fun MenuCard(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    Card(
        onClick = onClick,
        modifier = modifier
            .fillMaxWidth()
            .height(80.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant)
    ) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.CenterStart) {
            Text(
                text,
                style = MaterialTheme.typography.titleMedium,
                modifier = Modifier.padding(horizontal = 16.dp)
            )
        }
    }
}





@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AdminUsersScreen(
    load: suspend () -> List<UserLiteDto>,
    createUser: suspend (String, String, String) -> Boolean,
    updateUser: suspend (String, String?, String?) -> Boolean,
    deleteUser: suspend (String) -> Boolean,
    onBack: () -> Unit,
    notify: suspend (String) -> Unit
) {
    val scope = rememberCoroutineScope()
    var items by remember { mutableStateOf<List<UserLiteDto>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }

    // Dialog states
    var showCreate by remember { mutableStateOf(false) }
    var editUser by remember { mutableStateOf<UserLiteDto?>(null) }
    var confirmDelete by remember { mutableStateOf<String?>(null) }

    fun refresh() {
        loading = true
        error = null
        scope.launch {
            runCatching { load() }
                .onSuccess { items = it }
                .onFailure { error = it.message ?: "Gagal memuat"; items = emptyList() }
            loading = false
        }
    }

    LaunchedEffect(Unit) { refresh() }

    Column(Modifier.fillMaxSize().padding(16.dp)) {
        Text("Kelola User", style = MaterialTheme.typography.headlineSmall)
        Spacer(Modifier.height(8.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(onClick = { showCreate = true }) { Text("Tambah User") }
            OutlinedButton(onClick = onBack) { Text("Kembali") }
        }
        Spacer(Modifier.height(8.dp))

        if (loading) {
            LinearProgressIndicator(Modifier.fillMaxWidth())
        } else if (error != null) {
            Text(error!!, color = MaterialTheme.colorScheme.error)
        }

        LazyColumn(Modifier.weight(1f)) {
            items(items) { u ->
                ListItem(
                    headlineContent = { Text(u.username) },
                    supportingContent = { Text(u.role) },
                    trailingContent = {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            TextButton(onClick = { editUser = u }) { Text("Edit") }
                            TextButton(onClick = { confirmDelete = u.username }) { Text("Hapus") }
                        }
                    }
                )
                Divider()
            }
        }
    }

    if (showCreate) {
        UserEditorDialog(
            title = "Tambah User",
            initialUsername = "",
            initialRole = "CASHIER",
            allowEditUsername = true,
            onDismiss = { showCreate = false },
            onSubmit = { username, password, role ->
                scope.launch {
                    val okNet = runCatching { createUser(username, password, role) }.getOrNull() == true
                    if (okNet) {
                        notify("User dibuat")
                        showCreate = false
                        refresh()
                    } else notify("Gagal membuat user")
                }
            }
        )
    }

    editUser?.let { u ->
        UserEditorDialog(
            title = "Edit User",
            initialUsername = u.username,
            initialRole = u.role,
            allowEditUsername = false, // username tidak diubah
            onDismiss = { editUser = null },
            onSubmit = { _, newPassword, newRole ->
                scope.launch {
                    val okNet = runCatching { updateUser(u.username, newPassword.ifBlank { null }, newRole) }.getOrNull() == true
                    if (okNet) {
                        notify("User diperbarui")
                        editUser = null
                        refresh()
                    } else notify("Gagal memperbarui user")
                }
            }
        )
    }

    confirmDelete?.let { uname ->
        AlertDialog(
            onDismissRequest = { confirmDelete = null },
            title = { Text("Hapus User") },
            text = { Text("Yakin hapus user \"$uname\"? Tindakan ini tidak bisa dibatalkan.") },
            confirmButton = {
                TextButton(onClick = {
                    scope.launch {
                        val okNet = runCatching { deleteUser(uname) }.getOrNull() == true
                        if (okNet) {
                            notify("User dihapus")
                            confirmDelete = null
                            refresh()
                        } else notify("Gagal menghapus user")
                    }
                }) { Text("Hapus") }
            },
            dismissButton = {
                TextButton(onClick = { confirmDelete = null }) { Text("Batal") }
            }
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun UserEditorDialog(
    title: String,
    initialUsername: String,
    initialRole: String,
    allowEditUsername: Boolean,
    onDismiss: () -> Unit,
    onSubmit: (username: String, password: String, role: String) -> Unit
) {
    var username by remember { mutableStateOf(initialUsername) }
    var password by remember { mutableStateOf("") }
    var role by remember { mutableStateOf(initialRole) }

    var expanded by remember { mutableStateOf(false) }
    val roles = listOf("ADMIN", "CASHIER")

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = {
            Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(
                    value = username,
                    onValueChange = { username = it },
                    label = { Text("Username") },
                    enabled = allowEditUsername,
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = password,
                    onValueChange = { password = it },
                    label = { Text(if (allowEditUsername) "Password" else "Password (kosongkan jika tidak ganti)") },
                    singleLine = true,
                    visualTransformation = PasswordVisualTransformation(),
                    modifier = Modifier.fillMaxWidth()
                )

                // Role picker (ExposedDropdown)
                ExposedDropdownMenuBox(expanded = expanded, onExpandedChange = { expanded = !expanded }) {
                    OutlinedTextField(
                        value = role,
                        onValueChange = { /* no-op */ },
                        readOnly = true,
                        label = { Text("Role") },
                        trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(expanded) },
                        modifier = Modifier.menuAnchor().fillMaxWidth()
                    )
                    ExposedDropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
                        roles.forEach { r ->
                            DropdownMenuItem(
                                text = { Text(r) },
                                onClick = { role = r; expanded = false }
                            )
                        }
                    }
                }
            }
        },
        confirmButton = {
            val canSubmit = (allowEditUsername && username.isNotBlank() && password.isNotBlank()) ||
                    (!allowEditUsername && (password.isNotBlank() || role != initialRole))
            TextButton(enabled = canSubmit, onClick = { onSubmit(username, password, role) }) {
                Text("Simpan")
            }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Batal") } }
    )
}

