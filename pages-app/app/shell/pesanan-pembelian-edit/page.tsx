import { PesananPembelianEditPagesClient } from "@/components/PagesAppClient";

// Shell edit PesananPembelian: disajikan _redirects untuk
// /pembelian/pesanan/[id]/edit, id dibaca dari URL.
export default function ShellPesananPembelianEditPage() {
  return <PesananPembelianEditPagesClient />;
}
