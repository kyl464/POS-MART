"use client";
import { useEffect, useState } from "react";

export default function DashboardPage() {
  const [health, setHealth] = useState(null);
  const [pull, setPull] = useState(null);
  const [err, setErr] = useState("");

  const token =
    typeof window !== "undefined" ? localStorage.getItem("token") : null;

  useEffect(() => {
    // cek health (tanpa token)
    fetch("/api/health")
      .then((r) => r.json())
      .then(setHealth)
      .catch(() => setHealth({ ok: false }));
  }, []);

  const doPull = async () => {
    setErr("");
    setPull(null);
    try {
      if (!token) throw new Error("Belum login, token kosong.");
      const res = await fetch("/api/sync/pull", {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data?.error || `Pull gagal (${res.status})`);
      }
      setPull(await res.json());
    } catch (e) {
      setErr(e.message);
    }
  };

  const logout = () => {
    localStorage.removeItem("token");
    window.location.href = "/login";
  };

  return (
    <main style={{ padding: 24 }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <h1 style={{ fontSize: 24, fontWeight: 700 }}>Dashboard</h1>
        <button
          onClick={logout}
          style={{
            padding: "8px 12px",
            borderRadius: 6,
            border: "1px solid #ccc",
          }}
        >
          Logout
        </button>
      </div>

      <section style={{ marginTop: 16 }}>
        <p>
          <b>Health:</b> {health ? JSON.stringify(health) : "..."}
        </p>
        <p>
          <b>Token:</b> {token ? "Ada" : "Kosong"}
        </p>
        <button
          onClick={doPull}
          style={{
            marginTop: 8,
            padding: "8px 12px",
            borderRadius: 6,
            border: "1px solid #ccc",
          }}
        >
          Test /sync/pull (protected)
        </button>
        {err && <p style={{ color: "crimson", marginTop: 8 }}>{err}</p>}
        {pull && (
          <pre
            style={{
              marginTop: 12,
              background: "#f6f6f6",
              padding: 12,
              borderRadius: 6,
              overflowX: "auto",
            }}
          >
            {JSON.stringify(pull, null, 2)}
          </pre>
        )}
      </section>
    </main>
  );
}
