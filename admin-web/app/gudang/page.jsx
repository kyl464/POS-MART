"use client";
import { useEffect, useMemo, useState } from "react";
import AdminShell from "../components/AdminShell";
import Btn from "../components/Btn";

export default function GudangPage() {
  const nfID = useMemo(() => new Intl.NumberFormat("id-ID"), []);
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [openCreate, setOpenCreate] = useState(false);
  const [form, setForm] = useState({
    name: "",
    basePrice: 0,
    brand: "",
    category: "",
    hasSerial: false,
  });

  const [sort, setSort] = useState("createdAt");
  const [dir, setDir] = useState("desc");

  const [ready, setReady] = useState(false);
  const [token, setToken] = useState("");
  useEffect(() => {
    setToken(localStorage.getItem("token") || "");
    setReady(true);
  }, []);
  const pageSize = 50;

  const authFetch = async (url, init = {}) => {
    const headers = new Headers(init.headers || {});
    if (token) headers.set("Authorization", `Bearer ${token}`);
    if (init.body && !headers.has("Content-Type"))
      headers.set("Content-Type", "application/json");
    const res = await fetch(url, { ...init, headers, cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
    return data;
  };

  const load = async () => {
    if (!token) return;
    setBusy(true);
    setErr("");
    try {
      const params = new URLSearchParams({
        query: q,
        page: String(page),
        pageSize: String(pageSize),
        active: "true",
        sort,
        dir,
      });
      const data = await authFetch(
        `/api/sync/admin/products?` + params.toString()
      );
      setItems(data.items || []);
      setTotal(data.total || 0);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  // load on page, sort, dir changes
  useEffect(() => {
    load(); /* eslint-disable-next-line */
  }, [page, sort, dir]);

  useEffect(() => {
    if (ready && token) {
      setPage(1); // opsional
      load();
    }
  }, [ready, token]); // eslint-disable-line
  // live search (debounce)
  useEffect(() => {
    const t = setTimeout(() => {
      setPage(1);
      load();
    }, 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line
  }, [q]);

  const pages = useMemo(
    () => Math.max(1, Math.ceil(total / pageSize)),
    [total]
  );

  const onCreate = async (e) => {
    e.preventDefault();
    setErr("");
    setBusy(true);
    try {
      await authFetch("/api/sync/admin/products", {
        method: "POST",
        body: JSON.stringify({
          name: form.name,
          brand: form.brand || null,
          category: form.category || null,
          basePrice: Number(form.basePrice || 0),
          hasSerial: !!form.hasSerial,
        }),
      });
      setForm({
        name: "",
        basePrice: 0,
        brand: "",
        category: "",
        hasSerial: false,
      });
      setOpenCreate(false);
      await load();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const onEditPrice = async (id, newPrice) => {
    setErr("");
    setBusy(true);
    try {
      await authFetch(`/api/sync/admin/products/${id}/price`, {
        method: "PATCH",
        body: JSON.stringify({ basePrice: Number(newPrice) }),
      });
      await load();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const onDeactivate = async (id) => {
    if (!confirm("Nonaktifkan produk ini?")) return;
    setErr("");
    setBusy(true);
    try {
      await authFetch(`/api/sync/admin/products/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ isActive: false }),
      });
      await load();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const clickSort = (field) => {
    setPage(1);
    if (sort === field) {
      setDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSort(field);
      setDir("asc");
    }
  };

  const windowPages = (cur, max, win = 5) => {
    const half = Math.floor(win / 2);
    let start = Math.max(1, cur - half);
    let end = Math.min(max, start + win - 1);
    start = Math.max(1, end - win + 1);
    return Array.from({ length: end - start + 1 }, (_, i) => start + i);
  };

  return (
    <AdminShell title="Gudang — Produk">
      {!ready ? (
        <div className="p-6 text-sm text-slate-500">Checking session…</div>
      ) : !token ? (
        <div className="p-6">
          Belum login.{" "}
          <a className="underline" href="/login">
            Login
          </a>
        </div>
      ) : (
        // ⬇️ konten lama halaman produk
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <h1 className="text-xl font-bold">Gudang — Produk</h1>
            <Btn onClick={() => setOpenCreate(true)} variant="solid">
              Tambah Produk
            </Btn>
          </div>

          <div className="flex items-center gap-2">
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Cari (name/brand/category)…"
              className="px-3 py-2 border rounded-md text-sm w-80"
            />
            {busy && <span className="text-sm text-slate-500">Loading…</span>}
            {err && <span className="text-sm text-red-600">{err}</span>}
          </div>

          <div className="rounded-xl overflow-hidden border">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-100 text-slate-600">
                <tr>
                  <Th
                    onClick={() => clickSort("name")}
                    active={sort === "name"}
                    dir={dir}
                  >
                    Name
                  </Th>
                  <Th
                    onClick={() => clickSort("brand")}
                    active={sort === "brand"}
                    dir={dir}
                  >
                    Brand
                  </Th>
                  <Th
                    onClick={() => clickSort("category")}
                    active={sort === "category"}
                    dir={dir}
                  >
                    Category
                  </Th>
                  <Th
                    right
                    onClick={() => clickSort("basePrice")}
                    active={sort === "basePrice"}
                    dir={dir}
                  >
                    Base Price
                  </Th>
                  <th className="px-4 py-2 text-center">Has Serial</th>
                  <th className="px-4 py-2">Actions</th>
                </tr>
              </thead>
              <tbody>
                {items.map((p) => (
                  <tr key={p.id} className="border-t">
                    <td className="px-4 py-2">{p.name}</td>
                    <td className="px-4 py-2">{p.brand || "-"}</td>
                    <td className="px-4 py-2">{p.category || "-"}</td>
                    <td className="px-4 py-2 text-right">
                      <InlinePrice
                        value={nfID.format(Number(p.basePrice ?? 0))}
                        onSave={(v) => onEditPrice(p.id, v)}
                      />
                    </td>
                    <td className="px-4 py-2 text-center">
                      {p.hasSerial ? "Yes" : "No"}
                    </td>
                    <td className="px-4 py-2">
                      <div className="flex items-center gap-2">
                        <Btn
                          href={`/gudang/variants?productId=${p.id}`}
                          variant="outline"
                        >
                          Variants
                        </Btn>
                        <Btn
                          onClick={() => onDeactivate(p.id)}
                          variant="danger"
                        >
                          Deactivate
                        </Btn>
                      </div>
                    </td>
                  </tr>
                ))}
                {items.length === 0 && (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-4 py-8 text-center text-slate-500"
                    >
                      Tidak ada data
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          <div className="flex items-center gap-2">
            <Btn
              variant="outline"
              onClick={() => setPage(1)}
              disabled={page === 1}
            >
              First
            </Btn>
            <Btn
              variant="outline"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page === 1}
            >
              Prev
            </Btn>
            {windowPages(page, pages, 5).map((n) => (
              <Btn
                key={n}
                variant={n === page ? "solid" : "outline"}
                onClick={() => setPage(n)}
              >
                {n}
              </Btn>
            ))}
            <Btn
              variant="outline"
              onClick={() => setPage((p) => Math.min(pages, p + 1))}
              disabled={page === pages}
            >
              Next
            </Btn>
            <Btn
              variant="outline"
              onClick={() => setPage(pages)}
              disabled={page === pages}
            >
              Last
            </Btn>
            <span className="text-sm text-slate-500 ml-2">Total {total}</span>
          </div>
        </div>
      )}
      {/* Modal Tambah Produk */}
      {openCreate && (
        <Modal title="Tambah Produk" onClose={() => setOpenCreate(false)}>
          <form onSubmit={onCreate} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-600 mb-1">
                  Name
                </label>
                <input
                  required
                  value={form.name}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, name: e.target.value }))
                  }
                  className="w-full px-3 py-2 border rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-600 mb-1">
                  Base Price
                </label>
                <input
                  required
                  type="number"
                  min="0"
                  value={form.basePrice}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, basePrice: e.target.value }))
                  }
                  className="w-full px-3 py-2 border rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-600 mb-1">
                  Brand
                </label>
                <input
                  value={form.brand}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, brand: e.target.value }))
                  }
                  className="w-full px-3 py-2 border rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-600 mb-1">
                  Category
                </label>
                <input
                  value={form.category}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, category: e.target.value }))
                  }
                  className="w-full px-3 py-2 border rounded-md"
                />
              </div>
            </div>
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={form.hasSerial}
                onChange={(e) =>
                  setForm((f) => ({ ...f, hasSerial: e.target.checked }))
                }
              />
              <span className="text-sm">Has Serial</span>
            </label>
            <div className="flex justify-end gap-2">
              <Btn
                variant="outline"
                type="button"
                onClick={() => setOpenCreate(false)}
              >
                Batal
              </Btn>
              <Btn type="submit">Simpan</Btn>
            </div>
          </form>
        </Modal>
      )}
    </AdminShell>
  );
}

/* sub-komponen */
function Th({ children, right = false, active = false, dir = "asc", onClick }) {
  return (
    <th
      onClick={onClick}
      className={`px-4 py-2 select-none cursor-pointer ${
        right ? "text-right" : "text-left"
      }`}
      title="Click to sort"
    >
      <span className="inline-flex items-center gap-1">
        {children}
        <span className={`text-xs ${active ? "opacity-100" : "opacity-30"}`}>
          {dir === "asc" ? "▲" : "▼"}
        </span>
      </span>
    </th>
  );
}

function InlinePrice({ value, onSave }) {
  const [v, setV] = useState(value);
  const [edit, setEdit] = useState(false);
  useEffect(() => setV(value), [value]);
  if (!edit)
    return (
      <span
        onDoubleClick={() => setEdit(true)}
        className="cursor-pointer hover:underline"
      >
        {value}
      </span>
    );
  return (
    <span className="inline-flex items-center gap-2">
      <input
        type="number"
        value={v}
        onChange={(e) => setV(e.target.value)}
        className="w-28 px-2 py-1 border rounded"
      />
      <Btn
        variant="outline"
        onClick={() => {
          setEdit(false);
          onSave(v);
        }}
      >
        OK
      </Btn>
      <Btn
        variant="outline"
        onClick={() => {
          setEdit(false);
          setV(value);
        }}
      >
        X
      </Btn>
    </span>
  );
}

function Modal({ title, onClose, children }) {
  return (
    <div className="fixed inset-0 bg-black/40 z-50 grid place-items-center p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-2xl p-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-semibold">{title}</h3>
          <button onClick={onClose} className="text-slate-500 hover:text-black">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
