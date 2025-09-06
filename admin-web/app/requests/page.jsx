"use client";
import { useEffect, useMemo, useState } from "react";
import AdminShell from "../components/AdminShell";
import { createPortal } from "react-dom";

const ACTIONS = [
  "PRODUCT_UPDATE",
  "VARIANT_UPDATE",
  "STOCK_ADJUST",
  "PRICE_OVERRIDE",
];

export default function RequestsPage() {
  const [ready, setReady] = useState(false);
  const [token, setToken] = useState("");
  useEffect(() => {
    setToken(localStorage.getItem("token") || "");
    setReady(true);
  }, []);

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

  const [filters, setFilters] = useState({
    status: "PENDING",
    action: new Set([
      "PRODUCT_UPDATE",
      "VARIANT_UPDATE",
      "STOCK_ADJUST",
      "PRICE_OVERRIDE",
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

  const qs = useMemo(() => {
    const p = new URLSearchParams();
    if (filters.status) p.set("status", filters.status);
    if (filters.action.size)
      p.set("action", Array.from(filters.action).join(","));
    if (filters.entity) p.set("entity", filters.entity);
    if (filters.username) p.set("username", filters.username);
    if (filters.start) p.set("start", filters.start);
    if (filters.end) p.set("end", filters.end);
    p.set("page", String(page));
    p.set("pageSize", String(pageSize));
    return p.toString();
  }, [filters, page]);

  const load = async () => {
    if (!token) return;
    setState((s) => ({ ...s, busy: true, err: "" }));
    try {
      const data = await authFetch(`/api/sync/admin/requests?${qs}`);
      setState({
        items: data.items || [],
        total: data.total || 0,
        busy: false,
        err: "",
      });
    } catch (e) {
      setState({ items: [], total: 0, busy: false, err: e.message });
    }
  };

  useEffect(() => {
    if (ready && token) load(); // eslint-disable-next-line
  }, [ready, token, qs]);

  const approve = async (id) => {
    if (!confirm("Approve dan terapkan perubahan ini?")) return;
    setState((s) => ({ ...s, busy: true, err: "" }));
    try {
      await authFetch(
        `/api/sync/admin/requests/${encodeURIComponent(id)}/approve`,
        { method: "PATCH" }
      );
      await load();
    } catch (e) {
      setState((s) => ({ ...s, busy: false, err: e.message }));
    }
  };

  const reject = async (id) => {
    const note = prompt("Alasan reject (opsional):") || "";
    setState((s) => ({ ...s, busy: true, err: "" }));
    try {
      await authFetch(
        `/api/sync/admin/requests/${encodeURIComponent(id)}/reject`,
        {
          method: "PATCH",
          body: JSON.stringify({ note }),
        }
      );
      await load();
    } catch (e) {
      setState((s) => ({ ...s, busy: false, err: e.message }));
    }
  };

  const pages = Math.max(1, Math.ceil((state.total || 0) / pageSize));

  return (
    <AdminShell title="Change Requests">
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
            <h1 className="text-2xl font-bold">Change Requests</h1>
          </header>

          {/* Filters */}
          <div className="bg-white rounded-xl shadow-sm p-4 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs text-slate-600 mb-1">
                  Status
                </label>
                <select
                  value={filters.status}
                  onChange={(e) => {
                    setFilters((f) => ({ ...f, status: e.target.value }));
                    setPage(1);
                  }}
                  className="w-full px-3 py-2 border rounded-md text-sm"
                >
                  <option value="PENDING">PENDING</option>
                  <option value="APPROVED">APPROVED</option>
                  <option value="REJECTED">REJECTED</option>
                  <option value="">ALL</option>
                </select>
              </div>

              <div className="col-span-2">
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
                        checked={filters.action.has(a)}
                        onChange={(e) => {
                          const s = new Set(filters.action);
                          e.target.checked ? s.add(a) : s.delete(a);
                          setFilters((f) => ({ ...f, action: s }));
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
                  placeholder="Product / Variant / Stock …"
                  className="w-full px-3 py-2 border rounded-md text-sm"
                />
              </div>

              <div>
                <label className="block text-xs text-slate-600 mb-1">
                  Username (exact)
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

          {/* Table */}
          <div className="bg-white rounded-xl shadow-sm overflow-hidden">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-100 text-slate-600">
                <tr>
                  <th className="text-left px-4 py-2">Time</th>
                  <th className="text-left px-4 py-2">User</th>
                  <th className="text-left px-4 py-2">Action</th>
                  <th className="text-left px-4 py-2">Entity</th>
                  <th className="text-left px-4 py-2">Entity ID</th>
                  <th className="px-4 py-2">Payload</th>
                  <th className="text-left px-4 py-2">Status</th>
                  <th className="px-4 py-2">Review</th>
                </tr>
              </thead>
              <tbody>
                {state.items.map((r) => (
                  <Row
                    key={r.id}
                    it={r}
                    onApprove={() => approve(r.id)}
                    onReject={() => reject(r.id)}
                  />
                ))}
                {!state.items.length && (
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

          {/* Pagination */}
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
        </div>
      )}
    </AdminShell>
  );
}

function Row({ it, onApprove, onReject }) {
  const [open, setOpen] = useState(false);
  let pretty = "-";
  try {
    pretty = it.payload ? JSON.stringify(JSON.parse(it.payload), null, 2) : "-";
  } catch {
    pretty = it.payload || "-";
  }
  return (
    <>
      <tr className="border-t">
        <td className="px-4 py-2">{new Date(it.ts).toLocaleString()}</td>
        <td className="px-4 py-2">{it.username || "-"}</td>
        <td className="px-4 py-2">{it.action}</td>
        <td className="px-4 py-2">{it.entity}</td>
        <td className="px-4 py-2 font-mono text-xs">{it.entityId || "-"}</td>
        <td className="px-4 py-2 text-center">
          {it.payload ? (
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
        <td className="px-4 py-2">
          <span
            className={`px-2 py-0.5 text-xs rounded ${
              it.status === "PENDING"
                ? "bg-amber-100 text-amber-700"
                : it.status === "APPROVED"
                ? "bg-emerald-100 text-emerald-700"
                : "bg-rose-100 text-rose-700"
            }`}
          >
            {it.status}
          </span>
          {it.reviewerName && (
            <div className="text-xs text-slate-500 mt-1">
              by {it.reviewerName}{" "}
              {it.reviewedAt
                ? "· " + new Date(it.reviewedAt).toLocaleString()
                : ""}
            </div>
          )}
        </td>
        <td className="px-4 py-2">
          {it.status === "PENDING" ? (
            <div className="flex flex-wrap gap-2">
              <button onClick={onApprove} className="px-2 py-1 border rounded">
                Approve
              </button>
              <button onClick={onReject} className="px-2 py-1 border rounded">
                Reject
              </button>
            </div>
          ) : (
            <div className="text-xs text-slate-500">
              {it.decisionNote || "-"}
            </div>
          )}
        </td>
      </tr>
      {open && (
        <Modal title="Payload" onClose={() => setOpen(false)}>
          <pre className="text-xs max-h-[70vh] overflow-auto whitespace-pre-wrap">
            {pretty}
          </pre>
        </Modal>
      )}
    </>
  );
}

function Modal({ title, onClose, children }) {
  if (typeof document === "undefined") return null;
  return createPortal(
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
    </div>,
    document.body
  );
}
