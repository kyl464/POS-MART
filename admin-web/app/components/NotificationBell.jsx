"use client";
import { useEffect, useMemo, useRef, useState } from "react";

const COLOR = {
  ERROR: "bg-red-100 text-red-700 border-red-200",
  STOCK_ADJUST: "bg-amber-100 text-amber-800 border-amber-200",
  UPDATE_PRICE: "bg-blue-100 text-blue-800 border-blue-200",
  UPDATE_PRICE_OVERRIDE: "bg-blue-100 text-blue-800 border-blue-200",
  SERIAL_IMPORT: "bg-emerald-100 text-emerald-800 border-emerald-200",
  SERIAL_DELETE: "bg-rose-100 text-rose-800 border-rose-200",
  SALE_CREATE: "bg-indigo-100 text-indigo-800 border-indigo-200",
  DEFAULT: "bg-slate-100 text-slate-700 border-slate-200",
};

function cls(...a) {
  return a.filter(Boolean).join(" ");
}

function summarize(n) {
  const a = n.action;
  const ent = n.entity;
  const id = n.entityId || "";
  const suffix = id ? ` — ${id}` : "";
  if (a === "ERROR") {
    let msg = "";
    try {
      const aft = n.after ? JSON.parse(n.after) : null;
      msg = aft?.message || `HTTP ${aft?.status ?? ""}`.trim();
    } catch {}
    return [`${a} ${suffix}`, msg || `${ent}`];
  }
  if (a === "STOCK_ADJUST") {
    try {
      const aft = n.after ? JSON.parse(n.after) : null;
      const to = aft?.to ?? "?";
      const reason = aft?.reason || "";
      return [
        "Stock adjusted",
        `→ ${to} ${suffix}${reason ? ` (${reason})` : ""}`,
      ];
    } catch {
      return ["Stock adjusted", `${ent}${suffix}`];
    }
  }
  if (a === "UPDATE_PRICE_OVERRIDE") {
    try {
      const aft = n.after ? JSON.parse(n.after) : null;
      const po = aft?.priceOverride ?? "-";
      return ["Price override", `${po.toLocaleString("id-ID")} ${suffix}`];
    } catch {
      return ["Price override", `${ent}${suffix}`];
    }
  }
  if (a === "SERIAL_IMPORT") {
    try {
      const aft = n.after ? JSON.parse(n.after) : null;
      return ["Serials imported", `${aft?.count ?? 0} items ${suffix}`];
    } catch {
      return ["Serials imported", `${ent}${suffix}`];
    }
  }
  if (a === "SERIAL_DELETE") return ["Serial deleted", `${suffix}`];
  if (a === "UPDATE_PRICE") return ["Base price updated", `${suffix}`];
  if (a === "SALE_CREATE") return ["Sale created", `${suffix}`];
  if (a === "CREATE") return ["Created", `${ent}${suffix}`];
  if (a === "UPDATE") return ["Updated", `${ent}${suffix}`];
  if (a === "DELETE") return ["Deleted", `${ent}${suffix}`];
  if (a === "SOFT_DELETE") return ["Deactivated", `${ent}${suffix}`];
  return [a, `${ent}${suffix}`];
}

export default function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [token, setToken] = useState("");
  const [items, setItems] = useState([]);
  const [busy, setBusy] = useState(false);
  const lastSeenKey = "notifLastSeenTs";
  const [lastSeen, setLastSeen] = useState(0);
  const boxRef = useRef(null);

  useEffect(() => {
    if (typeof window !== "undefined") {
      try {
        const v = Number(localStorage.getItem(lastSeenKey) || 0);
        if (!Number.isNaN(v)) setLastSeen(v);
      } catch {
        /* ignore */
      }
    }
  }, []);

  useEffect(() => {
    if (typeof window !== "undefined") {
      setToken(localStorage.getItem("token") || "");
    }
  }, []);

  useEffect(() => {
    const onClick = (e) => {
      if (!boxRef.current) return;
      if (!boxRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);

  const load = async () => {
    if (!token) return;
    setBusy(true);
    try {
      const headers = new Headers();
      headers.set("Authorization", `Bearer ${token}`);
      const res = await fetch(`/api/sync/admin/notifications?limit=30`, {
        headers,
        cache: "no-store",
      });
      const data = await res.json().catch(() => ({ items: [] }));
      if (res.ok) setItems(Array.isArray(data.items) ? data.items : []);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    load();
    const t = setInterval(load, 1000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const unread = useMemo(
    () => items.filter((n) => new Date(n.ts).getTime() > lastSeen).length,
    [items, lastSeen]
  );

  const markAllRead = () => {
    const ts = Date.now();
    localStorage.setItem(lastSeenKey, String(ts));
    setLastSeen(ts);
  };

  return (
    <div className="relative" ref={boxRef}>
      <button
        onClick={() => setOpen((v) => !v)}
        className="relative inline-flex items-center justify-center w-10 h-10 rounded-full hover:bg-slate-100"
        title="Notifications"
      >
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          className="text-slate-700"
        >
          <path
            fill="currentColor"
            d="M12 22a2 2 0 0 0 2-2H10a2 2 0 0 0 2 2m6-6V11a6 6 0 0 0-5-5.91V4a1 1 0 0 0-2 0v1.09A6 6 0 0 0 6 11v5l-2 2v1h16v-1z"
          />
        </svg>
        {unread > 0 && (
          <span className="absolute -top-1 -right-1 text-[10px] leading-none px-1.5 py-0.5 rounded-full bg-red-600 text-white">
            {unread}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-[28rem] bg-white rounded-xl shadow-xl border border-slate-200 overflow-hidden z-50">
          <div className="px-3 py-2 bg-slate-50 flex items-center justify-between">
            <div className="text-xs text-slate-600">
              Notifications {busy ? "· syncing…" : ""}
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={markAllRead}
                className="text-xs underline text-slate-600"
              >
                Mark all as read
              </button>
              <a
                href="/logs"
                className="text-xs underline text-blue-600"
                onClick={() => setOpen(false)}
              >
                View all
              </a>
            </div>
          </div>

          <ul className="max-h-[26rem] overflow-auto divide-y">
            {items.map((n) => {
              const toYmd = (ts) => {
                const d = new Date(ts);
                const y = d.getFullYear();
                const m = String(d.getMonth() + 1).padStart(2, "0");
                const dd = String(d.getDate()).padStart(2, "0");
                return `${y}-${m}-${dd}`;
              };

              const params = new URLSearchParams({
                action: n.action || "",
                entity: n.entity || "",
                username: n.username || "",
                start: toYmd(n.ts),
                end: toYmd(n.ts),
                focusId: n.id, // supaya modal di /logs kebuka otomatis
              });

              const href = `/logs?${params.toString()}`;

              return (
                <li key={n.id} className="p-0 hover:bg-slate-50">
                  <a
                    href={href}
                    onClick={() => {
                      setOpen(false);
                      // optional: tandai sudah dibaca
                      if (typeof window !== "undefined") {
                        try {
                          localStorage.setItem(lastSeenKey, String(Date.now()));
                        } catch {}
                      }
                    }}
                    className="block p-3"
                  >
                    <div className="text-sm">
                      <span className="font-medium">{n.action}</span> ·{" "}
                      {n.entity}
                    </div>
                    <div className="text-xs text-slate-500">
                      {n.username || "system"} ·{" "}
                      {new Date(n.ts).toLocaleString()}
                    </div>
                  </a>
                </li>
              );
            })}

            {!items.length && (
              <li className="p-6 text-sm text-slate-500 text-center">
                Tidak ada notifikasi
              </li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
