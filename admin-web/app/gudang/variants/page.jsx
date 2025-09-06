// app/gudang/variants/page.jsx
"use client";
import { useEffect, useMemo, useState, useRef } from "react";
import { useSearchParams } from "next/navigation";
import AdminShell from "../../components/AdminShell";
import Btn from "../../components/Btn";

export default function VariantsPage() {
  const sp = useSearchParams();
  const productId = sp?.get("productId") || "";

  const [product, setProduct] = useState(null);
  const [items, setItems] = useState([]);
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [openCreate, setOpenCreate] = useState(false);
  const [form, setForm] = useState({
    color: "",
    storage: "",
    sku: "",
    barcode: "",
    isActive: true,
  });

  const [adjust, setAdjust] = useState({
    open: false,
    variantId: "",
    qty: 0,
    reason: "RECOUNT",
    note: "",
  });
  const [imeiDlg, setImeiDlg] = useState({
    open: false,
    variantId: "",
    raw: "",
  });

  // Modal list IMEI
  const [serials, setSerials] = useState({
    open: false,
    variantId: "",
    q: "",
    page: 1,
    pageSize: 50,
    total: 0,
    items: [],
    busy: false,
    err: "",
  });

  // token hydration-safe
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

  const loadProduct = async () => {
    if (!productId) return;
    try {
      const list = await authFetch(
        `/api/sync/admin/products?active=&query=&page=1&pageSize=200`
      );
      setProduct(
        list.items?.find?.((p) => p.id === productId) || { id: productId }
      );
    } catch {
      /* ignore */
    }
  };

  const load = async () => {
    if (!token || !productId) return;
    setBusy(true);
    setErr("");
    try {
      const u = `/api/sync/admin/variants?productId=${encodeURIComponent(
        productId
      )}&active=true&query=${encodeURIComponent(
        q
      )}&page=${page}&pageSize=${pageSize}`;
      const data = await authFetch(u);
      setItems(data.items || []);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  // INITIAL LOAD: begitu token & productId siap → langsung load varian + info produk
  useEffect(() => {
    if (!ready || !token || !productId) return;
    setPage(1);
    load();
    loadProduct();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, token, productId]);

  // reload saat ganti halaman (pastikan token sudah siap)
  useEffect(() => {
    if (!ready || !token || !productId) return;
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);

  // live search (debounce) — pastikan token siap
  useEffect(() => {
    if (!ready || !token || !productId) return;
    const t = setTimeout(() => {
      setPage(1);
      load();
    }, 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const onCreate = async (e) => {
    e.preventDefault();
    setErr("");
    setBusy(true);
    try {
      await authFetch("/api/sync/admin/variants", {
        method: "POST",
        body: JSON.stringify({
          productId,
          color: form.color || null,
          storage: form.storage || null,
          sku: form.sku || null,
          barcode: form.barcode || null,
          isActive: !!form.isActive,
        }),
      });
      setOpenCreate(false);
      setForm({ color: "", storage: "", sku: "", barcode: "", isActive: true });
      await load();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const onEdit = async (id, patch) => {
    setErr("");
    setBusy(true);
    try {
      await authFetch(`/api/sync/admin/variants/${id}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      await load();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  const onSetOverride = async (id, value) => {
    setErr("");
    setBusy(true);
    try {
      await authFetch(`/api/sync/admin/variants/${id}/price-override`, {
        method: "PATCH",
        body: JSON.stringify({ priceOverride: Number(value) }),
      });
      await load();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  const onClearOverride = async (id) => {
    setErr("");
    setBusy(true);
    try {
      await authFetch(`/api/sync/admin/variants/${id}/price-override`, {
        method: "PATCH",
        body: JSON.stringify({ priceOverride: null }),
      });
      await load();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const onDelete = async (id) => {
    if (!confirm("Nonaktifkan varian ini?")) return;
    setErr("");
    setBusy(true);
    try {
      await authFetch(`/api/sync/admin/variants/${id}`, { method: "DELETE" });
      await load();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const doAdjust = async (e) => {
    e.preventDefault();
    setErr("");
    setBusy(true);
    try {
      await authFetch(`/api/sync/admin/stock/adjust`, {
        method: "POST",
        body: JSON.stringify({
          variantId: adjust.variantId,
          qty: Number(adjust.qty),
          reason: adjust.reason,
          note: adjust.note || null,
        }),
      });
      setAdjust({
        open: false,
        variantId: "",
        qty: 0,
        reason: "RECOUNT",
        note: "",
      });
      await load();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  // ---------- IMEI LIST MODAL ----------
  const openSerials = async (variantId) => {
    setSerials((s) => ({
      ...s,
      open: true,
      variantId,
      q: "",
      page: 1,
      items: [],
      total: 0,
      err: "",
    }));
    await loadSerials(1, "", variantId);
  };

  const loadSerials = async (
    toPage = 1,
    qStr = serials.q,
    vId = serials.variantId
  ) => {
    if (!vId) return;
    setSerials((s) => ({ ...s, busy: true, err: "" }));
    try {
      const params = new URLSearchParams();
      params.set("variantId", vId);
      params.set("page", String(toPage));
      params.set("pageSize", String(serials.pageSize));
      if (qStr) params.set("imei", qStr);
      const data = await authFetch(
        `/api/sync/admin/serials?` + params.toString()
      );
      setSerials((s) => ({
        ...s,
        items: data.items || [],
        total: data.total || 0,
        page: toPage,
        q: qStr,
        variantId: vId,
      }));
    } catch (e) {
      setSerials((s) => ({ ...s, err: e.message }));
    } finally {
      setSerials((s) => ({ ...s, busy: false }));
    }
  };

  const deleteSerial = async (serialId) => {
    if (!confirm("Hapus IMEI ini?")) return;
    setSerials((s) => ({ ...s, err: "", busy: true }));
    try {
      await authFetch(`/api/sync/admin/serials/${serialId}`, {
        method: "DELETE",
      });
      await loadSerials(serials.page, serials.q, serials.variantId);
      await load();
    } catch (e) {
      setSerials((s) => ({ ...s, err: e.message }));
    } finally {
      setSerials((s) => ({ ...s, busy: false }));
    }
  };

  const serialPages = useMemo(
    () => Math.max(1, Math.ceil((serials.total || 0) / serials.pageSize)),
    [serials.total, serials.pageSize]
  );

  const doImportImei = async (e) => {
    e.preventDefault();
    setErr("");
    setBusy(true);
    try {
      const imeis = (imeiDlg.raw || "")
        .split(/[\s,;\n\r]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      await authFetch(`/api/sync/admin/serials/import`, {
        method: "POST",
        body: JSON.stringify({
          variantId: imeiDlg.variantId,
          imeis,
        }),
      });
      setImeiDlg({ open: false, variantId: "", raw: "" });
      await load();
      if (serials.open && serials.variantId === imeiDlg.variantId) {
        await loadSerials(serials.page, serials.q, imeiDlg.variantId);
      }
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const fmtID = (n) => {
    const num = Number(n ?? 0);
    if (!Number.isFinite(num)) return "0";
    return num.toLocaleString("id-ID");
  };

  return (
    <AdminShell title="Gudang — Variants">
      {!ready ? (
        <div className="p-6 text-sm text-slate-500">Checking session…</div>
      ) : !token ? (
        <div className="p-6">
          Belum login.{" "}
          <a className="underline text-blue-600" href="/login">
            Login
          </a>
        </div>
      ) : !productId ? (
        <div className="p-6 text-red-600">productId kosong.</div>
      ) : (
        <div className="max-w-7xl mx-auto space-y-6">
          <header className="flex items-center justify-between">
            <div>
              <h1 className="text-2xl font-bold">Variants</h1>
              <p className="text-sm text-slate-500">
                Product:{" "}
                <span className="font-medium">
                  {product?.name || productId}
                </span>
              </p>
            </div>
            <div className="flex items-center gap-2">
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Cari sku/barcode/warna/storage…"
                className="px-3 py-2 border rounded-md text-sm w-80"
              />
              <button
                onClick={() => setOpenCreate(true)}
                className="px-3 py-2 bg-black text-white rounded-md text-sm"
              >
                Tambah Variant
              </button>
            </div>
          </header>

          {err && <div className="text-sm text-red-600">{err}</div>}
          {busy && <div className="text-sm text-slate-500">Loading…</div>}

          <div className="bg-white rounded-xl shadow-sm overflow-hidden">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-100 text-slate-600">
                <tr>
                  <th className="text-left px-4 py-2">Color</th>
                  <th className="text-left px-4 py-2">Storage</th>
                  <th className="text-left px-4 py-2">SKU</th>
                  <th className="text-left px-4 py-2">Barcode</th>
                  <th className="text-right px-4 py-2">Price (override)</th>
                  <th className="text-center px-4 py-2">Stock</th>
                  <th className="text-center px-4 py-2">IMEI</th>
                  <th className="px-4 py-2">Actions</th>
                </tr>
              </thead>
              <tbody>
                {items.map((v) => (
                  <tr key={v.id} className="border-t">
                    <td className="px-4 py-2">
                      <InlineEdit
                        value={v.color || ""}
                        onSave={(val) => onEdit(v.id, { color: val || null })}
                      />
                    </td>
                    <td className="px-4 py-2">
                      <InlineEdit
                        value={v.storage || ""}
                        onSave={(val) => onEdit(v.id, { storage: val || null })}
                      />
                    </td>
                    <td className="px-4 py-2">
                      <InlineEdit
                        value={v.sku || ""}
                        onSave={(val) => onEdit(v.id, { sku: val || null })}
                      />
                    </td>
                    <td className="px-4 py-2">
                      <InlineEdit
                        value={v.barcode || ""}
                        onSave={(val) => onEdit(v.id, { barcode: val || null })}
                      />
                    </td>

                    <td className="px-4 py-2 text-right">
                      <InlinePriceOverride
                        value={v.effectivePrice ?? 0}
                        hasOverride={!!v.hasOverride}
                        onSave={(val) => onSetOverride(v.id, val)}
                        onClear={() => onClearOverride(v.id)}
                      />
                    </td>
                    <td className="px-4 py-2 text-center">{v.stockQty ?? 0}</td>
                    <td className="px-4 py-2 text-center">
                      {v.serialCount ?? 0}
                    </td>
                    <td className="px-4 py-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          onClick={() =>
                            setAdjust({
                              open: true,
                              variantId: v.id,
                              qty: 0,
                              reason: "RECOUNT",
                              note: "",
                            })
                          }
                          className="px-2 py-1 border rounded"
                        >
                          Adjust
                        </button>
                        <button
                          onClick={() =>
                            setImeiDlg({ open: true, variantId: v.id, raw: "" })
                          }
                          className="px-2 py-1 border rounded"
                        >
                          Import IMEI
                        </button>
                        <button
                          onClick={() => openSerials(v.id)}
                          className="px-2 py-1 border rounded"
                        >
                          Lihat IMEI
                        </button>
                        <button
                          onClick={() => onDelete(v.id)}
                          className="px-2 py-1 border rounded"
                        >
                          Deactivate
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {items.length === 0 && (
                  <tr>
                    <td
                      className="px-4 py-6 text-center text-slate-500"
                      colSpan={8}
                    >
                      Tidak ada data
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="flex items-center gap-3">
            <Btn href="/gudang" variant="outline">
              ← Kembali
            </Btn>
          </div>
        </div>
      )}

      {/* Create Variant */}
      {openCreate && (
        <Modal title="Tambah Variant" onClose={() => setOpenCreate(false)}>
          <form onSubmit={onCreate} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-600 mb-1">
                  Color
                </label>
                <input
                  value={form.color}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, color: e.target.value }))
                  }
                  className="w-full px-3 py-2 border rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-600 mb-1">
                  Storage
                </label>
                <input
                  value={form.storage}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, storage: e.target.value }))
                  }
                  className="w-full px-3 py-2 border rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-600 mb-1">SKU</label>
                <input
                  value={form.sku}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, sku: e.target.value }))
                  }
                  className="w-full px-3 py-2 border rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-600 mb-1">
                  Barcode
                </label>
                <input
                  value={form.barcode}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, barcode: e.target.value }))
                  }
                  className="w-full px-3 py-2 border rounded-md"
                />
              </div>
            </div>
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={form.isActive}
                onChange={(e) =>
                  setForm((f) => ({ ...f, isActive: e.target.checked }))
                }
              />
              <span className="text-sm">Active</span>
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setOpenCreate(false)}
                className="px-3 py-2 border rounded-md"
              >
                Batal
              </button>
              <button className="px-3 py-2 bg-black text-white rounded-md">
                Simpan
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Adjust Stock */}
      {adjust.open && (
        <Modal
          title="Adjust Stock"
          onClose={() =>
            setAdjust({
              open: false,
              variantId: "",
              qty: 0,
              reason: "RECOUNT",
              note: "",
            })
          }
        >
          <form onSubmit={doAdjust} className="space-y-3">
            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-1">
                <label className="block text-xs text-slate-600 mb-1">
                  Qty (+/-)
                </label>
                <input
                  type="number"
                  value={adjust.qty}
                  onChange={(e) =>
                    setAdjust((s) => ({ ...s, qty: e.target.value }))
                  }
                  className="w-full px-3 py-2 border rounded-md"
                />
              </div>
              <div className="col-span-1">
                <label className="block text-xs text-slate-600 mb-1">
                  Reason
                </label>
                <select
                  value={adjust.reason}
                  onChange={(e) =>
                    setAdjust((s) => ({ ...s, reason: e.target.value }))
                  }
                  className="w-full px-3 py-2 border rounded-md"
                >
                  <option value="RECOUNT">RECOUNT</option>
                  <option value="LOSS">LOSS</option>
                  <option value="DAMAGE">DAMAGE</option>
                  <option value="RETURN">RETURN</option>
                  <option value="CORRECTION">CORRECTION</option>
                </select>
              </div>
              <div className="col-span-1">
                <label className="block text-xs text-slate-600 mb-1">
                  Note
                </label>
                <input
                  value={adjust.note}
                  onChange={(e) =>
                    setAdjust((s) => ({ ...s, note: e.target.value }))
                  }
                  className="w-full px-3 py-2 border rounded-md"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() =>
                  setAdjust({
                    open: false,
                    variantId: "",
                    qty: 0,
                    reason: "RECOUNT",
                    note: "",
                  })
                }
                className="px-3 py-2 border rounded-md"
              >
                Batal
              </button>
              <button className="px-3 py-2 bg-black text-white rounded-md">
                Simpan
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Import IMEI */}
      {imeiDlg.open && (
        <Modal
          title="Import IMEI (paste/CSV)"
          onClose={() => setImeiDlg({ open: false, variantId: "", raw: "" })}
        >
          <form onSubmit={doImportImei} className="space-y-3">
            <textarea
              rows={10}
              value={imeiDlg.raw}
              onChange={(e) =>
                setImeiDlg((s) => ({ ...s, raw: e.target.value }))
              }
              placeholder="Satu IMEI per baris atau dipisah spasi/koma"
              className="w-full px-3 py-2 border rounded-md font-mono text-xs"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() =>
                  setImeiDlg({ open: false, variantId: "", raw: "" })
                }
                className="px-3 py-2 border rounded-md"
              >
                Batal
              </button>
              <button className="px-3 py-2 bg-black text-white rounded-md">
                Import
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* List IMEI */}
      {serials.open && (
        <Modal
          title="Daftar IMEI"
          onClose={() => setSerials((s) => ({ ...s, open: false }))}
        >
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <input
                value={serials.q}
                onChange={(e) =>
                  setSerials((s) => ({ ...s, q: e.target.value }))
                }
                placeholder="Cari IMEI…"
                className="px-3 py-2 border rounded-md text-sm w-80"
              />
              <button
                onClick={() => loadSerials(1, serials.q)}
                className="px-3 py-2 border rounded-md text-sm"
              >
                Cari
              </button>
              {serials.busy && (
                <span className="text-sm text-slate-500">Loading…</span>
              )}
              {serials.err && (
                <span className="text-sm text-red-600">{serials.err}</span>
              )}
            </div>

            <div className="border rounded-lg overflow-hidden">
              <table className="min-w-full text-sm">
                <thead className="bg-slate-100 text-slate-600">
                  <tr>
                    <th className="text-left px-4 py-2">IMEI</th>
                    <th className="text-left px-4 py-2">Status</th>
                    <th className="px-4 py-2">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {serials.items.map((s) => (
                    <tr key={s.id} className="border-t">
                      <td className="px-4 py-2 font-mono text-xs">{s.imei}</td>
                      <td className="px-4 py-2">{s.status}</td>
                      <td className="px-4 py-2">
                        <button
                          onClick={() => deleteSerial(s.id)}
                          className="px-2 py-1 border rounded"
                        >
                          Delete
                        </button>
                      </td>
                    </tr>
                  ))}
                  {serials.items.length === 0 && (
                    <tr>
                      <td
                        className="px-4 py-6 text-center text-slate-500"
                        colSpan={3}
                      >
                        Tidak ada data
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex items-center gap-3">
              <button
                disabled={serials.page <= 1}
                onClick={() => loadSerials(serials.page - 1, serials.q)}
                className="px-3 py-2 border rounded disabled:opacity-50"
              >
                Prev
              </button>
              <span className="text-sm">
                Page {serials.page} / {serialPages}
              </span>
              <button
                disabled={serials.page >= serialPages}
                onClick={() => loadSerials(serials.page + 1, serials.q)}
                className="px-3 py-2 border rounded disabled:opacity-50"
              >
                Next
              </button>
            </div>
          </div>
        </Modal>
      )}
    </AdminShell>
  );
}

function InlineEdit({ value, onSave }) {
  const [v, setV] = useState(value || "");
  const [edit, setEdit] = useState(false);
  useEffect(() => setV(value || ""), [value]);
  if (!edit)
    return (
      <span
        onDoubleClick={() => setEdit(true)}
        className="cursor-pointer hover:underline"
      >
        {value || "-"}
      </span>
    );
  return (
    <span className="inline-flex items-center gap-2">
      <input
        value={v}
        onChange={(e) => setV(e.target.value)}
        className="w-40 px-2 py-1 border rounded"
      />
      <button
        onClick={() => {
          setEdit(false);
          onSave(v);
        }}
        className="px-2 py-1 border rounded"
      >
        OK
      </button>
      <button
        onClick={() => {
          setEdit(false);
          setV(value || "");
        }}
        className="px-2 py-1 border rounded"
      >
        X
      </button>
    </span>
  );
}

function InlinePriceOverride({ value, hasOverride, onSave, onClear }) {
  const [v, setV] = useState(String(value ?? 0));
  const [edit, setEdit] = useState(false);
  useEffect(() => setV(String(value ?? 0)), [value]);
  const fmt = useMemo(() => new Intl.NumberFormat("id-ID"), []);
  if (!edit)
    return (
      <span className="inline-flex items-center gap-2">
        <span
          onDoubleClick={() => setEdit(true)}
          className="cursor-pointer hover:underline font-semibold"
          title="Double-click to edit"
        >
          {fmt.format(Number(value ?? 0))}
        </span>
        {hasOverride && (
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-200">
            override
          </span>
        )}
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
      <button
        className="px-2 py-1 border rounded"
        onClick={() => {
          setEdit(false);
          onSave(Number(v)); // biarin server yang validasi min 0
        }}
      >
        OK
      </button>
      <button
        className="px-2 py-1 border rounded"
        onClick={() => {
          setEdit(false);
          onClear();
        }}
        title="Clear override (use product base price)"
      >
        Clear
      </button>
      <button
        className="px-2 py-1 border rounded"
        onClick={() => {
          setEdit(false);
          setV(String(value ?? 0));
        }}
      >
        X
      </button>
    </span>
  );
}

function Modal({ title, onClose, children }) {
  return (
    <div className="fixed inset-0 bg-black/40 z-50 grid place-items-center p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-3xl p-6">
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
