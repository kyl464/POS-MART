// admin-web/app/users/page.jsx

"use client";
import { useEffect, useMemo, useState } from "react";
import AdminShell from "../components/AdminShell";

const ROLES = ["ADMIN", "CASHIER"];

export default function UsersPage() {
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

  const [items, setItems] = useState([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({
    username: "",
    password: "",
    role: "CASHIER",
  });

  const load = async () => {
    if (!token) return;
    setBusy(true);
    setErr("");
    try {
      const data = await authFetch("/api/sync/admin/users");
      setItems(data || []);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (ready && token) load();
  }, [ready, token]); // eslint-disable-line

  const createUser = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      await authFetch("/api/sync/admin/users", {
        method: "POST",
        body: JSON.stringify(form),
      });
      setCreateOpen(false);
      setForm({ username: "", password: "", role: "CASHIER" });
      await load();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const updateUser = async (username, patch) => {
    setBusy(true);
    setErr("");
    try {
      await authFetch(`/api/sync/admin/users/${encodeURIComponent(username)}`, {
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

  const deleteUser = async (username) => {
    if (!confirm(`Hapus user ${username}?`)) return;
    setBusy(true);
    setErr("");
    try {
      await authFetch(`/api/sync/admin/users/${encodeURIComponent(username)}`, {
        method: "DELETE",
      });
      await load();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AdminShell title="Users">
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
        <div className="max-w-5xl mx-auto space-y-6">
          <header className="flex items-center justify-between">
            <h1 className="text-2xl font-bold">Users</h1>
            <button
              onClick={() => setCreateOpen(true)}
              className="px-3 py-2 bg-black text-white rounded-md text-sm"
            >
              Tambah User
            </button>
          </header>

          {err && <div className="text-sm text-red-600">{err}</div>}
          {busy && <div className="text-sm text-slate-500">Loading…</div>}

          <div className="bg-white rounded-xl shadow-sm overflow-hidden">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-100 text-slate-600">
                <tr>
                  <th className="text-left px-4 py-2">Username</th>
                  <th className="text-left px-4 py-2">Role</th>
                  <th className="px-4 py-2">Actions</th>
                </tr>
              </thead>
              <tbody>
                {items.map((u) => (
                  <tr key={u.username} className="border-t">
                    <td className="px-4 py-2">{u.username}</td>
                    <td className="px-4 py-2">
                      <select
                        value={u.role}
                        onChange={(e) =>
                          updateUser(u.username, { role: e.target.value })
                        }
                        className="px-2 py-1 border rounded"
                      >
                        {ROLES.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-4 py-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          onClick={() => {
                            const p = prompt(
                              "Password baru (kosongkan untuk batal)"
                            );
                            if (p && p.trim())
                              updateUser(u.username, { password: p.trim() });
                          }}
                          className="px-2 py-1 border rounded"
                        >
                          Ganti Password
                        </button>
                        <button
                          onClick={() => deleteUser(u.username)}
                          className="px-2 py-1 border rounded"
                          disabled={u.username.toLowerCase() === "admin"}
                          title={
                            u.username.toLowerCase() === "admin"
                              ? "Tidak bisa hapus admin"
                              : ""
                          }
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {!items.length && (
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

          {createOpen && (
            <Modal title="Tambah User" onClose={() => setCreateOpen(false)}>
              <form onSubmit={createUser} className="space-y-3">
                <div className="grid grid-cols-3 gap-3">
                  <div className="col-span-1">
                    <label className="block text-xs text-slate-600 mb-1">
                      Username
                    </label>
                    <input
                      value={form.username}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, username: e.target.value }))
                      }
                      className="w-full px-3 py-2 border rounded-md"
                      required
                    />
                  </div>
                  <div className="col-span-1">
                    <label className="block text-xs text-slate-600 mb-1">
                      Password
                    </label>
                    <input
                      type="password"
                      value={form.password}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, password: e.target.value }))
                      }
                      className="w-full px-3 py-2 border rounded-md"
                      required
                    />
                  </div>
                  <div className="col-span-1">
                    <label className="block text-xs text-slate-600 mb-1">
                      Role
                    </label>
                    <select
                      value={form.role}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, role: e.target.value }))
                      }
                      className="w-full px-3 py-2 border rounded-md"
                    >
                      {ROLES.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setCreateOpen(false)}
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
        </div>
      )}
    </AdminShell>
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
