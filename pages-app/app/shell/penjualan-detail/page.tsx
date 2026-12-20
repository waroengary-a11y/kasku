import { PenjualanDetailPagesClient } from "@/components/PagesAppClient";

// Penjualan detail (shell /penjualan/[id]) statis (migrasi Pages tahap 3): shell dari Pages, data awal
// dari GET /api/app/bootstrap di Worker (same-origin).
export default function ShellPenjualanDetailPage() {
  return <PenjualanDetailPagesClient />;
}
