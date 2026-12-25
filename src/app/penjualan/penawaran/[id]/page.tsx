import { redirect } from "next/navigation";

// Dokumen sampingan dibatalkan user 2026-12-25: Penjualan hanya
// Overview + Tagihan. URL lama diarahkan ke daftar Tagihan.
export default function Page() {
  redirect("/penjualan");
}
