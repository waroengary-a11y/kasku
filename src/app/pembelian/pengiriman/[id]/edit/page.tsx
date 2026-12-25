import { redirect } from "next/navigation";

// Dokumen sampingan dibatalkan user 2026-12-25: Pembelian hanya
// Overview + Tagihan Pembelian. URL lama diarahkan ke daftar.
export default function Page() {
  redirect("/pembelian");
}
