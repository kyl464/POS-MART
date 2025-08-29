"use client";
import { useState } from "react";

export default function LoginPage() {
  const [username, setU] = useState("");
  const [password, setP] = useState("");
  const [err, setErr] = useState("");

  const submit = async (e) => {
    e.preventDefault();
    setErr("");
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data?.error || `Login failed (${res.status})`);
      }
      const data = await res.json();
      localStorage.setItem("token", data.token);
      localStorage.setItem("username", username);
      if (data?.role) localStorage.setItem("role", data.role);
      window.location.href = "/dashboard";
    } catch (e) {
      setErr(e.message);
    }
  };

  return (
    <main style={{ minHeight: "100vh", display: "grid", placeItems: "center" }}>
      <form onSubmit={submit} style={{ width: 340 }}>
        <h1 style={{ fontSize: 22, fontWeight: 700, marginBottom: 12 }}>
          Login Admin
        </h1>
        <input
          placeholder="Username"
          value={username}
          onChange={(e) => setU(e.target.value)}
          style={{
            width: "100%",
            padding: 10,
            border: "1px solid #ccc",
            borderRadius: 6,
            marginBottom: 8,
          }}
        />
        <input
          type="password"
          placeholder="Password"
          value={password}
          onChange={(e) => setP(e.target.value)}
          style={{
            width: "100%",
            padding: 10,
            border: "1px solid #ccc",
            borderRadius: 6,
            marginBottom: 8,
          }}
        />
        {err && (
          <p style={{ color: "crimson", fontSize: 13, marginBottom: 8 }}>
            {err}
          </p>
        )}
        <button
          style={{
            width: "100%",
            padding: 10,
            borderRadius: 6,
            background: "#111",
            color: "#fff",
          }}
        >
          Masuk
        </button>
      </form>
    </main>
  );
}
