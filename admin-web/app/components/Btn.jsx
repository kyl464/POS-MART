"use client";
import Link from "next/link";

export default function Btn({
  href,
  children,
  variant = "solid", // solid | outline | ghost | danger
  size = "sm", // sm | md | lg
  className = "",
  ...rest
}) {
  const base =
    "inline-flex items-center justify-center rounded-md font-medium transition border focus:outline-none focus:ring-2 focus:ring-offset-1";
  const sizes = {
    sm: "px-3 py-1.5 text-sm",
    md: "px-4 py-2 text-sm",
    lg: "px-5 py-2.5",
  };
  const variants = {
    solid:
      "bg-black text-white border-black hover:bg-black/90 focus:ring-black/30",
    outline:
      "bg-white text-slate-900 border-slate-300 hover:bg-slate-50 focus:ring-slate-300/50",
    ghost:
      "bg-transparent text-slate-700 border-transparent hover:bg-slate-100",
    danger:
      "bg-red-600 text-white border-red-600 hover:bg-red-500 focus:ring-red-300/50",
  };
  const cn = [base, sizes[size], variants[variant], className].join(" ");
  if (href)
    return (
      <Link href={href} className={cn} {...rest}>
        {children}
      </Link>
    );
  return (
    <button className={cn} {...rest}>
      {children}
    </button>
  );
}
