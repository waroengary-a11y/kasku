import { PesananPembelianDetailPagesClient } from "@/components/PagesAppClient";

// Shell detail PesananPembelian: disajikan _redirects untuk
// /pembelian/pesanan/[id], id dibaca dari URL.
export default function ShellPesananPembelianDetailPage() {
  return <PesananPembelianDetailPagesClient />;
}
