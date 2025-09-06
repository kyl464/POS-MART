"use client";

import { useEffect, useMemo, useState } from "react";
import AdminShell from "../components/AdminShell";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  BarChart,
  Bar,
  CartesianGrid,
  Legend,
  Cell,
} from "recharts";

/* ===== Palette ala TailAdmin (inspirasi indigo/sapphire) ===== */
const PALETTE = {
  primary: "#3C50E0",
  primarySoft: "#93A7FD",
  info: "#0EA5E9",
  success: "#10B981",
  warning: "#F59E0B",
  danger: "#EF4444",
  gray900: "#0F172A",
  gray700: "#334155",
  gray600: "#475569",
  gray500: "#64748B",
  gray400: "#94A3B8",
  grid: "#E2E8F0",
  gridSoft: "#F1F5F9",
  cardBorder: "#E2E8F0",
};

/* ===== Helpers ===== */
const nf = new Intl.NumberFormat("id-ID");
const fnum = (n) => nf.format(Math.max(0, Number(n || 0)));
const fRp = (n) => `Rp ${fnum(n)}`;
const shortDate = (s) => {
  const [y, m, d] = String(s).split("-");
  const dt = new Date(Number(y), Number(m) - 1, Number(d));
  return dt.toLocaleDateString("id-ID", { day: "2-digit", month: "short" });
};
const axisTick = { fill: PALETTE.gray400, fontSize: 12 };
const axisLine = { stroke: PALETTE.grid };
const gridStroke = PALETTE.gridSoft;
const tooltipStyle = {
  background: "#fff",
  border: `1px solid ${PALETTE.cardBorder}`,
  borderRadius: 8,
  boxShadow: "0 8px 24px rgba(2,6,23,0.08)",
};
const tooltipItem = { color: PALETTE.gray700 };
const tooltipLabel = { color: PALETTE.gray600 };

/* warna bar per metode pembayaran */
const methodColor = (m) => {
  const key = String(m || "").toUpperCase();
  if (key.includes("CASH")) return PALETTE.primary;
  if (key.includes("QR")) return PALETTE.info;
  if (key.includes("CARD")) return "#8B5CF6";
  if (key.includes("TF") || key.includes("TRANSFER")) return PALETTE.success;
  if (key.includes("DEBT") || key.includes("PIUTANG")) return PALETTE.warning;
  return PALETTE.gray400;
};

export default function DashboardPage() {
  const [ready, setReady] = useState(false);
  const [token, setToken] = useState("");
  useEffect(() => {
    setToken(localStorage.getItem("token") || "");
    setReady(true);
  }, []);

  // === Filter state ===
  const [filterMode, setFilterMode] = useState("range"); // 'range' | 'dates' | 'month'
  const [range, setRange] = useState("30d");
  const today = useMemo(() => new Date(), []);
  const yyyy = today.getFullYear();
  const mm = today.getMonth() + 1;

  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [month, setMonth] = useState(mm);
  const [year, setYear] = useState(yyyy);
  const [lowStock, setLowStock] = useState(3);

  const years = useMemo(() => {
    const arr = [];
    for (let y = yyyy - 4; y <= yyyy + 1; y++) arr.push(y);
    return arr;
  }, [yyyy]);

  const authFetch = async (url, init = {}) => {
    const headers = new Headers(init.headers || {});
    if (token) headers.set("Authorization", `Bearer ${token}`);
    const res = await fetch(url, { ...init, headers, cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
    return data;
  };

  const [state, setState] = useState({
    kpis: null,
    revenueDaily: [],
    paymentsByMethod: [],
    topProducts: [],
    topVariants: [],
    lowStock: [],
    adjustments: [],
    err: "",
    busy: false,
  });

  // Build querystring berdasarkan filter
  const qs = useMemo(() => {
    const p = new URLSearchParams();
    p.set("tz", "Asia/Jakarta");
    p.set("lowStock", String(lowStock));
    if (filterMode === "range") {
      p.set("range", range);
    } else if (filterMode === "dates") {
      if (dateFrom) p.set("dateFrom", dateFrom);
      if (dateTo) p.set("dateTo", dateTo);
    } else if (filterMode === "month") {
      p.set("month", String(month));
      p.set("year", String(year));
    }
    return p.toString();
  }, [filterMode, range, dateFrom, dateTo, month, year, lowStock]);

  const load = async () => {
    if (!token) return;
    setState((s) => ({ ...s, busy: true, err: "" }));
    try {
      const data = await authFetch(`/api/sync/admin/dashboard?${qs}`);
      setState((s) => ({
        ...s,
        kpis: data.kpis,
        revenueDaily: data.revenueDaily || [],
        paymentsByMethod: data.paymentsByMethod || [],
        topProducts: data.topProducts || [],
        topVariants: data.topVariants || [],
        lowStock: data.lowStock || [],
        adjustments: data.adjustments || [],
        err: "",
        busy: false,
      }));
    } catch (e) {
      setState((s) => ({ ...s, err: e.message, busy: false }));
    }
  };

  // auto load saat token siap & filter berubah
  useEffect(() => {
    if (ready && token) load(); // eslint-disable-next-line
  }, [ready, token, qs]);

  const paymentsData = useMemo(
    () =>
      state.paymentsByMethod?.length
        ? state.paymentsByMethod
        : [{ method: "N/A", amount: 0 }],
    [state.paymentsByMethod]
  );

  return (
    <AdminShell title="Dashboard">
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
          {/* Sticky toolbar */}
          <div className="sticky top-0 z-10 -mx-4 md:mx-0 px-4 md:px-0 py-2 bg-white/80 backdrop-blur border-b border-slate-200">
            <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-2">
              <div>
                <h1 className="text-xl md:text-2xl font-bold text-slate-800">
                  Dashboard
                </h1>
                <div className="mt-2 inline-flex rounded-md border border-slate-200 overflow-hidden">
                  {[
                    { k: "range", label: "Range" },
                    { k: "dates", label: "From–To" },
                    { k: "month", label: "Month/Year" },
                  ].map((o) => (
                    <button
                      key={o.k}
                      onClick={() => setFilterMode(o.k)}
                      className={`px-3 py-1.5 text-sm ${
                        filterMode === o.k
                          ? "bg-slate-900 text-white"
                          : "bg-white text-slate-700"
                      }`}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Controls */}
              <div className="flex flex-wrap items-center gap-2">
                {filterMode === "range" && (
                  <select
                    value={range}
                    onChange={(e) => setRange(e.target.value)}
                    className="px-3 py-2 border border-slate-200 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-indigo-200"
                  >
                    <option value="7d">7 hari</option>
                    <option value="14d">14 hari</option>
                    <option value="30d">30 hari</option>
                    <option value="90d">90 hari</option>
                  </select>
                )}

                {filterMode === "dates" && (
                  <>
                    <input
                      type="date"
                      value={dateFrom}
                      onChange={(e) => setDateFrom(e.target.value)}
                      className="px-3 py-2 border border-slate-200 rounded-md text-sm"
                      placeholder="From"
                    />
                    <input
                      type="date"
                      value={dateTo}
                      onChange={(e) => setDateTo(e.target.value)}
                      className="px-3 py-2 border border-slate-200 rounded-md text-sm"
                      placeholder="To"
                    />
                  </>
                )}

                {filterMode === "month" && (
                  <>
                    <select
                      value={month}
                      onChange={(e) => setMonth(Number(e.target.value))}
                      className="px-3 py-2 border border-slate-200 rounded-md text-sm"
                    >
                      {[
                        "Jan",
                        "Feb",
                        "Mar",
                        "Apr",
                        "Mei",
                        "Jun",
                        "Jul",
                        "Agu",
                        "Sep",
                        "Okt",
                        "Nov",
                        "Des",
                      ].map((m, i) => (
                        <option key={m} value={i + 1}>
                          {m}
                        </option>
                      ))}
                    </select>
                    <select
                      value={year}
                      onChange={(e) => setYear(Number(e.target.value))}
                      className="px-3 py-2 border border-slate-200 rounded-md text-sm"
                    >
                      {years.map((y) => (
                        <option key={y} value={y}>
                          {y}
                        </option>
                      ))}
                    </select>
                  </>
                )}

                <label className="inline-flex items-center gap-2 text-sm text-slate-600 ml-2">
                  <span>Low stock ≤</span>
                  <input
                    type="number"
                    min={0}
                    value={lowStock}
                    onChange={(e) =>
                      setLowStock(Math.max(0, Number(e.target.value || 0)))
                    }
                    className="w-16 px-2 py-1 border border-slate-200 rounded-md"
                  />
                </label>

                <button
                  onClick={load}
                  className="px-3 py-2 border border-slate-200 rounded-md text-sm hover:bg-slate-50"
                >
                  Refresh
                </button>
              </div>
            </div>
          </div>

          {state.err && <div className="text-sm text-red-600">{state.err}</div>}
          {state.busy && <SkeletonNote text="Loading data…" />}

          {/* KPIs */}
          {state.kpis && (
            <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-8 gap-3">
              <Kpi
                title="Pendapatan (range)"
                value={fRp(state.kpis.totalRevenue)}
              />
              <Kpi
                title="Transaksi (range)"
                value={fnum(state.kpis.salesCount)}
              />
              <Kpi title="Avg. Ticket" value={fRp(state.kpis.avgTicket)} />
              <Kpi
                title="Pendapatan (hari ini)"
                value={fRp(state.kpis.todayRevenue)}
              />
              <Kpi
                title="Transaksi (hari ini)"
                value={fnum(state.kpis.todayCount)}
              />
              <Kpi title="Produk" value={fnum(state.kpis.products)} />
              <Kpi title="Varian aktif" value={fnum(state.kpis.variants)} />
              <Kpi title="Stok (unit)" value={fnum(state.kpis.stockUnits)} />
            </div>
          )}

          {/* Main charts */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <Card
              className="lg:col-span-2"
              title="Pendapatan per Hari"
              subtitle="Total transaksi (Rp)"
            >
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={state.revenueDaily}>
                    <defs>
                      <linearGradient id="revFill" x1="0" y1="0" x2="0" y2="1">
                        <stop
                          offset="5%"
                          stopColor={PALETTE.primary}
                          stopOpacity={0.3}
                        />
                        <stop
                          offset="95%"
                          stopColor={PALETTE.primary}
                          stopOpacity={0}
                        />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                    <XAxis
                      dataKey="date"
                      tick={axisTick}
                      axisLine={axisLine}
                      tickLine={false}
                      tickFormatter={shortDate}
                    />
                    <YAxis
                      tick={axisTick}
                      axisLine={axisLine}
                      tickLine={false}
                      tickFormatter={fnum}
                    />
                    <Tooltip
                      contentStyle={tooltipStyle}
                      itemStyle={tooltipItem}
                      labelStyle={tooltipLabel}
                      formatter={(v) => fRp(v)}
                      labelFormatter={(l) => `Tanggal: ${shortDate(l)}`}
                    />
                    <Area
                      type="monotone"
                      dataKey="total"
                      stroke={PALETTE.primary}
                      strokeWidth={2}
                      fill="url(#revFill)"
                      activeDot={{ r: 4, stroke: "#fff", strokeWidth: 2 }}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </Card>

            <Card
              title="Pembayaran per Metode"
              subtitle="Akumulasi dalam rentang"
            >
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={paymentsData} barSize={26}>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                    <XAxis
                      dataKey="method"
                      tick={axisTick}
                      axisLine={axisLine}
                      tickLine={false}
                    />
                    <YAxis
                      tick={axisTick}
                      axisLine={axisLine}
                      tickLine={false}
                      tickFormatter={fnum}
                    />
                    <Tooltip
                      contentStyle={tooltipStyle}
                      itemStyle={tooltipItem}
                      labelStyle={tooltipLabel}
                      formatter={(v) => fRp(v)}
                    />
                    <Bar dataKey="amount" radius={[6, 6, 0, 0]}>
                      {paymentsData.map((d, i) => (
                        <Cell key={i} fill={methodColor(d.method)} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
          </div>

          {/* Secondary */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card title="Produk Teratas (Revenue)" subtitle="Top 10">
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={state.topProducts} barSize={22}>
                    <defs>
                      <linearGradient id="prodFill" x1="0" y1="0" x2="0" y2="1">
                        <stop
                          offset="0%"
                          stopColor={PALETTE.primary}
                          stopOpacity={0.9}
                        />
                        <stop
                          offset="100%"
                          stopColor={PALETTE.primarySoft}
                          stopOpacity={0.9}
                        />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                    <XAxis
                      dataKey="name"
                      tick={axisTick}
                      axisLine={axisLine}
                      tickLine={false}
                    />
                    <YAxis
                      tick={axisTick}
                      axisLine={axisLine}
                      tickLine={false}
                      tickFormatter={fnum}
                    />
                    <Tooltip
                      contentStyle={tooltipStyle}
                      itemStyle={tooltipItem}
                      labelStyle={tooltipLabel}
                      formatter={(v) => fRp(v)}
                    />
                    <Legend />
                    <Bar
                      dataKey="revenue"
                      name="Revenue"
                      fill="url(#prodFill)"
                      radius={[6, 6, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              {!state.topProducts?.length && (
                <EmptyState text="Belum ada data produk teratas." />
              )}
            </Card>

            <Card title={`Stok Rendah (≤ ${lowStock})`} subtitle="20 terendah">
              <div className="overflow-auto">
                <table className="min-w-full text-sm">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="text-left px-4 py-2">Produk</th>
                      <th className="text-left px-4 py-2">Varian</th>
                      <th className="text-right px-4 py-2">Stok</th>
                    </tr>
                  </thead>
                  <tbody className="[&>tr:nth-child(even)]:bg-slate-50">
                    {state.lowStock.map((x) => (
                      <tr
                        key={x.variantId}
                        className="border-t border-slate-100"
                      >
                        <td className="px-4 py-2">{x.productName}</td>
                        <td className="px-4 py-2">{x.name}</td>
                        <td className="px-4 py-2 text-right">
                          {fnum(x.stockQty)}
                        </td>
                      </tr>
                    ))}
                    {!state.lowStock.length && (
                      <tr>
                        <td
                          className="px-4 py-6 text-center text-slate-500"
                          colSpan={3}
                        >
                          Aman. Tidak ada stok rendah.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>

          {/* Adjustments */}
          <Card title="Penyesuaian Stok Terbaru" subtitle="10 terbaru">
            <div className="overflow-auto">
              <table className="min-w-full text-sm">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="text-left px-4 py-2">Waktu</th>
                    <th className="text-left px-4 py-2">Produk</th>
                    <th className="text-left px-4 py-2">Varian</th>
                    <th className="text-right px-4 py-2">Qty</th>
                  </tr>
                </thead>
                <tbody className="[&>tr:nth-child(even)]:bg-slate-50">
                  {state.adjustments.map((a) => (
                    <tr key={a.id} className="border-t border-slate-100">
                      <td className="px-4 py-2">
                        {new Date(a.ts).toLocaleString()}
                      </td>
                      <td className="px-4 py-2">{a.productName}</td>
                      <td className="px-4 py-2">{a.variantName}</td>
                      <td className="px-4 py-2 text-right">{fnum(a.qty)}</td>
                    </tr>
                  ))}
                  {!state.adjustments.length && (
                    <tr>
                      <td
                        className="px-4 py-6 text-center text-slate-500"
                        colSpan={4}
                      >
                        Belum ada data.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}
    </AdminShell>
  );
}

/* ===== UI Bits ===== */
function Kpi({ title, value }) {
  return (
    <div className="p-4 border border-slate-200 rounded-xl bg-white">
      <div className="text-xs text-slate-500">{title}</div>
      <div className="text-xl font-semibold mt-1 text-slate-800">{value}</div>
    </div>
  );
}

function Card({ title, subtitle, className = "", children }) {
  return (
    <div
      className={`bg-white rounded-xl shadow-sm border border-slate-200 ${className}`}
    >
      <div className="px-4 pt-4 pb-3 border-b border-slate-200">
        <div className="text-sm font-semibold text-slate-800">{title}</div>
        {subtitle && <div className="text-xs text-slate-500">{subtitle}</div>}
      </div>
      <div className="p-4 space-y-3">{children}</div>
    </div>
  );
}

function EmptyState({ text = "Tidak ada data" }) {
  return <div className="text-sm text-slate-500">{text}</div>;
}

function SkeletonNote({ text = "Loading…" }) {
  return (
    <div className="flex items-center gap-3 text-sm text-slate-500">
      <span className="inline-block h-2 w-2 rounded-full bg-slate-300 animate-pulse" />
      {text}
    </div>
  );
}
