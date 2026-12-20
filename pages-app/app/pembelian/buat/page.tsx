import { PembelianBuatPagesClient } from "@/components/PagesAppClient";

// Pembelian buat statis (migrasi Pages tahap 3): shell dari Pages, data awal
// dari GET /api/app/bootstrap di Worker (same-origin).
export default function PembelianBuatPage() {
  return <PembelianBuatPagesClient />;
}
