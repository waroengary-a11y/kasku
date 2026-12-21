"use client";

import Link from "next/link";
import { Lock } from "lucide-react";

// Akun kas shift aktif kasir: tampil terkunci, tanpa pemilih (sama seperti
// APK kasir). Owner tetap memakai <select> akun kas seperti sebelumnya.
export function LockedShiftCashAccount({
  name,
  balance,
}: {
  name: string;
  balance?: number;
}) {
  const money = (v: number) =>
    new Intl.NumberFormat("id-ID", {
      style: "currency",
      currency: "IDR",
      maximumFractionDigits: 0,
    }).format(v || 0);
  return (
    <div className="flex w-full items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
      <Lock className="h-3.5 w-3.5 shrink-0 text-slate-400" />
      <span className="truncate">
        {name}
        {typeof balance === "number" ? ` (${money(balance)})` : ""}
      </span>
      <span className="ml-auto shrink-0 text-[11px] font-medium text-slate-400">
        Kas shift aktif
      </span>
    </div>
  );
}

// Kasir belum membuka shift sendiri: pembayaran tunai diblokir sampai shift
// dibuka (akun kas pembayaran = akun kas shift aktif).
export function NoShiftCashNotice({ action = "membayar tunai" }: { action?: string }) {
  return (
    <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-800">
      Shift belum dibuka. Buka shift dulu di{" "}
      <Link prefetch={false} href="/kasir" className="font-semibold text-amber-900 underline">
        Kasir POS
      </Link>{" "}
      untuk {action} — pembayaran kasir otomatis memakai akun kas shift aktif dan tidak
      bisa memilih akun kas lain.
    </div>
  );
}
