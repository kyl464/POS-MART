"use client";
import { useEffect, useMemo, useState } from "react";
import AdminShell from "../components/AdminShell";
import { useSearchParams } from "next/navigation";
import { createPortal } from "react-dom";

const ACTIONS = [
  "CREATE",
  "UPDATE",
  "DELETE",
  "SOFT_DELETE",
  "STOCK_ADJUST",
  "SERIAL_IMPORT",
  "SERIAL_DELETE",
  "UPDATE_PRICE",
  "UPDATE_PRICE_OVERRIDE",
];

export default function LogsPage() {
  const sp = useSearchParams();

  // session
  const [ready, setReady] = useState(false);
  const [token, setToken] = useState("");
  useEffect(() => {
    // useEffect hanya jalan di client, aman akses localStorage
    setToken(localStorage.getItem("token") || "");
    setReady(true);
  }, []);

  // auth fetch helper
  const authFetch = async (url, init = {}) => {
    const headers = new Headers(init.headers || {});
    if (token) headers.set("Authorization", `Bearer ${token}`);
    const res = await fetch(url, { ...init, headers, cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
    return data;
  };

  // filters & pagination
  const [filters, setFilters] = useState({
    actions: new Set([
      "UPDATE_PRICE_OVERRIDE",
      "STOCK_ADJUST",
      "CREATE",
      "UPDATE",
      "DELETE",
      "SOFT_DELETE",
    ]),
    entity: "",
    username: "",
    start: "",
    end: "",
  });
  const [page, setPage] = useState(1);
  const pageSize = 50;

  const [state, setState] = useState({
    items: [],
    total: 0,
    busy: false,
    err: "",
  });

  // deep link: /dashboard/logs?focusId=...&action=...&entity=...&username=...
  const [prefApplied, setPrefApplied] = useState(false);
  const focusId = sp?.get("focusId") || "";
  const [focusFallback, setFocusFallback] = useState(null); // jika item tidak ada di halaman aktif

  const qs = useMemo(() => {
    const p = new URLSearchParams();
    if (filters.actions.size)
      p.set("action", Array.from(filters.actions).join(","));
    if (filters.entity) p.set("entity", filters.entity);
    if (filters.username) p.set("username", filters.username);
    if (filters.start) p.set("start", filters.start);
    if (filters.end) p.set("end", filters.end);
    p.set("page", String(page));
    p.set("pageSize", String(pageSize));
    return p.toString();
  }, [filters, page]);

  // Prefill filters dari URL sekali
  useEffect(() => {
    if (!ready || !token || prefApplied) return;
    const a = sp?.get("action");
    const e = sp?.get("entity");
    const u = sp?.get("username");
    const s = sp?.get("start");
    const ed = sp?.get("end");
    if (a || e || u || s || ed) {
      setFilters((f) => ({
        ...f,
        actions: a
          ? new Set(
              String(a)
                .split(",")
                .map((x) => x.trim().toUpperCase())
                .filter(Boolean)
            )
          : f.actions,
        entity: e || "",
        username: u || "",
        start: s || "",
        end: ed || "",
      }));
      setPage(1);
    }
    setPrefApplied(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, token, prefApplied]);

  const load = async () => {
    if (!token) return;
    setState((s) => ({ ...s, busy: true, err: "" }));
    try {
      const data = await authFetch(`/api/sync/admin/logs?${qs}`);
      setState({
        items: data.items || [],
        total: data.total || 0,
        busy: false,
        err: "",
      });

      // Deep link: kalau focusId tidak ada di page ini, fetch by-id (server alias /admin/audit/by-id/:id)
      if (focusId) {
        const found = (data.items || []).find((x) => x.id === focusId);
        if (!found) {
          try {
            const one = await authFetch(
              `/api/sync/admin/audit/by-id/${encodeURIComponent(focusId)}`
            );
            setFocusFallback(one.item || null);
          } catch {
            setFocusFallback(null);
          }
        } else {
          setFocusFallback(null);
        }
      }
    } catch (e) {
      setState({ items: [], total: 0, busy: false, err: e.message });
    }
  };

  // initial & whenever qs changes
  useEffect(() => {
    if (ready && token) load(); // eslint-disable-line react-hooks/exhaustive-deps
  }, [ready, token, qs]);

  const pages = Math.max(1, Math.ceil((state.total || 0) / pageSize));

  return (
    <AdminShell title="Audit Logs">
      {!ready ? (
        <div className="p-6 text-sm text-slate-500">Checking session…</div>
      ) : !token ? (
        <div className="p-6">
          Belum login.{" "}
          <a className="underline text-blue-600" href="/login">
            Login
          </a>
        </div>
      ) : (
        <div className="max-w-7xl mx-auto space-y-6">
          <header className="flex items-center justify-between">
            <h1 className="text-2xl font-bold">Audit Logs</h1>
          </header>

          <div className="bg-white rounded-xl shadow-sm p-4 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="col-span-1">
                <label className="block text-xs text-slate-600 mb-1">
                  Actions
                </label>
                <div className="flex flex-wrap gap-2">
                  {ACTIONS.map((a) => (
                    <label
                      key={a}
                      className="text-xs inline-flex items-center gap-1 border rounded px-2 py-1"
                    >
                      <input
                        type="checkbox"
                        checked={filters.actions.has(a)}
                        onChange={(e) => {
                          const s = new Set(filters.actions);
                          e.target.checked ? s.add(a) : s.delete(a);
                          setFilters((f) => ({ ...f, actions: s }));
                          setPage(1);
                        }}
                      />{" "}
                      {a}
                    </label>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs text-slate-600 mb-1">
                  Entity
                </label>
                <input
                  value={filters.entity}
                  onChange={(e) => {
                    setFilters((f) => ({ ...f, entity: e.target.value }));
                    setPage(1);
                  }}
                  placeholder="Product / Variant / User / SerialNumber …"
                  className="w-full px-3 py-2 border rounded-md text-sm"
                />
              </div>

              <div>
                <label className="block text-xs text-slate-600 mb-1">
                  Username
                </label>
                <input
                  value={filters.username}
                  onChange={(e) => {
                    setFilters((f) => ({ ...f, username: e.target.value }));
                    setPage(1);
                  }}
                  placeholder="username"
                  className="w-full px-3 py-2 border rounded-md text-sm"
                />
              </div>

              <div>
                <label className="block text-xs text-slate-600 mb-1">
                  Start
                </label>
                <input
                  type="date"
                  value={filters.start}
                  onChange={(e) => {
                    setFilters((f) => ({ ...f, start: e.target.value }));
                    setPage(1);
                  }}
                  className="w-full px-3 py-2 border rounded-md text-sm"
                />
              </div>

              <div>
                <label className="block text-xs text-slate-600 mb-1">End</label>
                <input
                  type="date"
                  value={filters.end}
                  onChange={(e) => {
                    setFilters((f) => ({ ...f, end: e.target.value }));
                    setPage(1);
                  }}
                  className="w-full px-3 py-2 border rounded-md text-sm"
                />
              </div>

              <div className="flex items-end">
                <button
                  onClick={() => load()}
                  className="px-3 py-2 border rounded-md"
                >
                  Refresh
                </button>
              </div>
            </div>
          </div>

          {state.err && <div className="text-sm text-red-600">{state.err}</div>}
          {state.busy && <div className="text-sm text-slate-500">Loading…</div>}

          <div className="bg-white rounded-xl shadow-sm overflow-hidden">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-100 text-slate-600">
                <tr>
                  <th className="text-left px-4 py-2">Time</th>
                  <th className="text-left px-4 py-2">User</th>
                  <th className="text-left px-4 py-2">Action</th>
                  <th className="text-left px-4 py-2">Entity</th>
                  <th className="text-left px-4 py-2">Entity ID</th>
                  <th className="px-4 py-2">Diff</th>
                </tr>
              </thead>
              <tbody>
                {state.items.map((it) => (
                  <Row key={it.id} it={it} forceOpen={focusId === it.id} />
                ))}
                {!state.items.length && (
                  <tr>
                    <td
                      className="px-4 py-6 text-center text-slate-500"
                      colSpan={6}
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
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-3 py-2 border rounded disabled:opacity-50"
            >
              Prev
            </button>
            <span className="text-sm">
              Page {page} / {pages}
            </span>
            <button
              disabled={page >= pages}
              onClick={() => setPage((p) => p + 1)}
              className="px-3 py-2 border rounded disabled:opacity-50"
            >
              Next
            </button>
          </div>

          {/* Fallback modal untuk focusId yang tidak ada di halaman aktif */}
          {focusFallback && (
            <Modal title="Audit Detail" onClose={() => setFocusFallback(null)}>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <div className="mb-2 text-sm">
                    <span className="font-medium">{focusFallback.action}</span>{" "}
                    · {focusFallback.entity} ·{" "}
                    <span className="font-mono text-xs">
                      {focusFallback.entityId || "-"}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 mb-3">
                    {new Date(focusFallback.ts).toLocaleString()} ·{" "}
                    {focusFallback.username || "system"}
                  </div>
                  <JsonBox title="Before" value={focusFallback.before} />
                </div>
                <div>
                  <JsonBox title="After" value={focusFallback.after} />
                </div>
              </div>
            </Modal>
          )}
        </div>
      )}
    </AdminShell>
  );
}

function Row({ it, forceOpen = false }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (forceOpen) setOpen(true);
  }, [forceOpen]);
  return (
    <>
      <tr className="border-t">
        <td className="px-4 py-2">{new Date(it.ts).toLocaleString()}</td>
        <td className="px-4 py-2">{it.username || "-"}</td>
        <td className="px-4 py-2">{it.action}</td>
        <td className="px-4 py-2">{it.entity}</td>
        <td className="px-4 py-2 font-mono text-xs">{it.entityId || "-"}</td>
        <td className="px-4 py-2 text-center">
          {it.before || it.after ? (
            <button
              onClick={() => setOpen(true)}
              className="px-2 py-1 border rounded"
            >
              View
            </button>
          ) : (
            "-"
          )}
        </td>
      </tr>
      {open && (
        <Modal title="Audit Detail" onClose={() => setOpen(false)}>
          <div className="grid grid-cols-2 gap-4">
            <JsonBox title="Before" value={it.before} />
            <JsonBox title="After" value={it.after} />
          </div>
        </Modal>
      )}
    </>
  );
}

function JsonBox({ title, value }) {
  let pretty = "-";
  try {
    pretty = value ? JSON.stringify(JSON.parse(value), null, 2) : "-";
  } catch {
    pretty = value || "-";
  }
  return (
    <div className="border rounded-lg overflow-hidden">
      <div className="bg-slate-50 px-3 py-2 text-xs text-slate-600 flex items-center justify-between">
        <span>{title}</span>
        {value && (
          <button
            className="text-blue-600 underline"
            onClick={() => navigator.clipboard.writeText(pretty)}
          >
            Copy
          </button>
        )}
      </div>
      <pre className="p-3 text-xs overflow-auto max-h-96">{pretty}</pre>
    </div>
  );
}

function Modal({ title, onClose, children }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null; // hindari SSR mismatch

  return createPortal(
    <div className="fixed inset-0 bg-black/40 z-50 grid place-items-center p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-5xl p-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-semibold">{title}</h3>
          <button onClick={onClose} className="text-slate-500 hover:text-black">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body
  );
}       
