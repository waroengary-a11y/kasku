import { PengirimanEditPagesClient } from "@/components/PagesAppClient";

// Shell edit Pengiriman: disajikan _redirects untuk
// /penjualan/pengiriman/[id]/edit, id dibaca dari URL.
export default function ShellPengirimanEditPage() {
  return <PengirimanEditPagesClient />;
}
