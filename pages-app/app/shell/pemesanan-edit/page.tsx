import { PemesananEditPagesClient } from "@/components/PagesAppClient";

// Shell edit Pemesanan: disajikan _redirects untuk
// /penjualan/pemesanan/[id]/edit, id dibaca dari URL.
export default function ShellPemesananEditPage() {
  return <PemesananEditPagesClient />;
}
