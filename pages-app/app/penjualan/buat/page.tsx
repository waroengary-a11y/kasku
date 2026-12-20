import { PenjualanBuatPagesClient } from "@/components/PagesAppClient";

// Penjualan buat statis (migrasi Pages tahap 3): shell dari Pages, data awal
// dari GET /api/app/bootstrap di Worker (same-origin).
export default function PenjualanBuatPage() {
  return <PenjualanBuatPagesClient />;
}
