import { PembelianDetailPagesClient } from "@/components/PagesAppClient";

// Pembelian detail (shell /pembelian/[id]) statis (migrasi Pages tahap 3): shell dari Pages, data awal
// dari GET /api/app/bootstrap di Worker (same-origin).
export default function ShellPembelianDetailPage() {
  return <PembelianDetailPagesClient />;
}
