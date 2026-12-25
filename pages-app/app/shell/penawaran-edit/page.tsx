import { PenawaranEditPagesClient } from "@/components/PagesAppClient";

// Shell edit Penawaran: disajikan _redirects untuk
// /penjualan/penawaran/[id]/edit, id dibaca dari URL.
export default function ShellPenawaranEditPage() {
  return <PenawaranEditPagesClient />;
}
