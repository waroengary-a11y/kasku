import { LaporanPembelianPerItemPagesClient } from "@/components/PagesAppClient";

// Statis Pages tahap 4: shell dari Pages, data awal dari
// GET /api/app/bootstrap di Worker (same-origin).
export default function LaporanPembelianPerItemPage() {
  return <LaporanPembelianPerItemPagesClient />;
}
