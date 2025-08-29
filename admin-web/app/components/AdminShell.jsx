"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

const NAV = [
  { href: "/dashboard", label: "Dashboard", icon: DashIcon },
  { href: "/gudang", label: "Gudang", icon: BoxIcon },
  { href: "/logs", label: "Mutasi & Log", icon: ActivityIcon },
  { href: "/users", label: "Kelola User", icon: UsersIcon },
];

export default function AdminShell({ title = "POS Admin", children }) {
  const pathname = usePathname();
  const router = useRouter();

  const [collapsed, setCollapsed] = useState(false);
  const [username, setUsername] = useState("");
  const [online, setOnline] = useState(true);

  useEffect(() => {
    if (typeof window === "undefined") return;
    setCollapsed(localStorage.getItem("navCollapsed") === "1");
    setUsername(localStorage.getItem("username") || "");
  }, []);

  useEffect(() => {
    let alive = true;
    const ping = async () => {
      try {
        const r = await fetch("/api/health", { cache: "no-store" });
        if (alive) setOnline(r.ok);
      } catch {
        if (alive) setOnline(false);
      }
    };
    ping();
    const id = setInterval(ping, 10000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  const toggle = () => {
    setCollapsed((v) => {
      const nv = !v;
      if (typeof window !== "undefined")
        localStorage.setItem("navCollapsed", nv ? "1" : "0");
      return nv;
    });
  };

  const logout = () => {
    if (typeof window !== "undefined") {
      localStorage.removeItem("token");
      localStorage.removeItem("username");
      localStorage.removeItem("role");
      router.push("/login");
    }
  };

  const asideW = collapsed ? 64 : 240; // px

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Sidebar tetap di kiri layar */}
      <aside
        className="fixed inset-y-0 left-0 bg-white border-r border-slate-200 overflow-y-auto transition-all duration-200"
        style={{ width: asideW }}
      >
        <div className="p-3 flex items-center justify-between">
          {/* BRAND: expanded = teks, collapsed = kosong (tidak tampil apapun) */}
          {collapsed ? (
            <span aria-hidden="true" />
          ) : (
            <span className="font-bold">POS Admin</span>
          )}
          {/* TOGGLER: selalu burger; rotasi halus */}
          <button
            onClick={toggle}
            className={`w-8 h-8 grid place-items-center rounded-md border bg-white transition-transform duration-200 ${
              collapsed ? "rotate-0" : "rotate-180"
            }`}
            title="Collapse/Expand sidebar"
            aria-label="Toggle sidebar"
            aria-expanded={!collapsed}
          >
            <BurgerIcon className="w-4 h-4" />
          </button>
        </div>
        <nav className="px-2 pb-4">
          {NAV.map(({ href, label, icon: Icon }) => {
            const active =
              pathname === href || pathname?.startsWith(href + "/");
            return (
              <Link
                key={href}
                href={href}
                className={`flex items-center gap-3 px-3 py-2 rounded-lg text-sm hover:bg-slate-50
                 ${active ? "bg-slate-100 text-slate-900" : "text-slate-600"}`}
                title={label}
              >
                <Icon className="w-4 h-4 shrink-0" />
                {!collapsed && <span className="truncate">{label}</span>}
              </Link>
            );
          })}
        </nav>
      </aside>

      {/* Konten: diberi padding kiri sesuai lebar sidebar */}
      <div
        className="transition-all duration-200"
        style={{ paddingLeft: asideW }}
      >
        {/* Topbar */}
        <header className="sticky top-0 z-40 bg-white/80 backdrop-blur border-b border-slate-200">
          <div className="px-4 py-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="font-bold">{title}</div>
            </div>
            <div className="flex items-center gap-3">
              <span className="text-sm text-slate-700">
                Hello{username ? `, ${username}` : ""} 👋
              </span>
              <span
                className={`text-xs px-2 py-1 rounded-full border ${
                  online
                    ? "bg-green-50 text-green-700 border-green-200"
                    : "bg-red-50 text-red-700 border-red-200"
                }`}
                title={online ? "Server online" : "Server offline"}
              >
                {online ? "Online" : "Offline"}
              </span>
              <button
                onClick={logout}
                className="px-3 py-2 border rounded-md text-sm hover:bg-slate-50"
              >
                Logout
              </button>
            </div>
          </div>
        </header>

        {/* Content wrapper */}
        <main className="px-4 py-6">
          <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4">
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}

/* Icons */
function DashIcon(props) {
  return (
    <svg viewBox="0 0 24 24" fill="none" {...props}>
      <path
        d="M3 3h8v8H3V3Zm10 0h8v5h-8V3ZM3 13h5v8H3v-8Zm7 5h11v3H10v-3Z"
        stroke="currentColor"
        strokeWidth="1.5"
      />
    </svg>
  );
}

/* Tambahkan icon burger kecil */
function BurgerIcon(props) {
  return (
    <svg viewBox="0 0 24 24" fill="none" {...props}>
      <path
        d="M3 6h18M3 12h18M3 18h18"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}
function BoxIcon(props) {
  return (
    <svg viewBox="0 0 24 24" fill="none" {...props}>
      <path
        d="M3 7l9-4 9 4-9 4-9-4Zm0 0v10l9 4 9-4V7"
        stroke="currentColor"
        strokeWidth="1.5"
      />
    </svg>
  );
}
function ActivityIcon(props) {
  return (
    <svg viewBox="0 0 24 24" fill="none" {...props}>
      <path
        d="M3 12h4l2 7 4-14 2 7h4"
        stroke="currentColor"
        strokeWidth="1.5"
      />
    </svg>
  );
}
function UsersIcon(props) {
  return (
    <svg viewBox="0 0 24 24" fill="none" {...props}>
      <path
        d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Zm10 14v-2a4 4 0 0 0-3-3.87M17 3a4 4 0 0 1 0 8"
        stroke="currentColor"
        strokeWidth="1.5"
      />
    </svg>
  );
}
