import { PembelianPagesClient } from "@/components/PagesAppClient";

// Belanja/Pembelian statis (migrasi Pages tahap 3): shell dari Pages, data awal
// dari GET /api/app/bootstrap di Worker (same-origin).
export default function PembelianPage() {
  return <PembelianPagesClient />;
}
