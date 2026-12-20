import { PenjualanPagesClient } from "@/components/PagesAppClient";

// Penjualan statis (migrasi Pages tahap 3): shell dari Pages, data awal
// dari GET /api/app/bootstrap di Worker (same-origin).
export default function PenjualanPage() {
  return <PenjualanPagesClient />;
}
