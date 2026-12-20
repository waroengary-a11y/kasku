import { PenjualanEditPagesClient } from "@/components/PagesAppClient";

// Penjualan edit (shell /penjualan/[id]/edit) statis (migrasi Pages tahap 3): shell dari Pages, data awal
// dari GET /api/app/bootstrap di Worker (same-origin).
export default function ShellPenjualanEditPage() {
  return <PenjualanEditPagesClient />;
}
