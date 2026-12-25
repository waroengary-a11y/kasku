import { PengirimanPembelianEditPagesClient } from "@/components/PagesAppClient";

// Shell edit PengirimanPembelian: disajikan _redirects untuk
// /pembelian/pengiriman/[id]/edit, id dibaca dari URL.
export default function ShellPengirimanPembelianEditPage() {
  return <PengirimanPembelianEditPagesClient />;
}
