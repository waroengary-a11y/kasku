import { PembelianEditPagesClient } from "@/components/PagesAppClient";

// Pembelian edit (shell /pembelian/[id]/edit) statis (migrasi Pages tahap 3): shell dari Pages, data awal
// dari GET /api/app/bootstrap di Worker (same-origin).
export default function ShellPembelianEditPage() {
  return <PembelianEditPagesClient />;
}
