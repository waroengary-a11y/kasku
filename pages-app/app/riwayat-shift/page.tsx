import { RiwayatShiftPagesClient } from "@/components/PagesAppClient";

// Riwayat Shift statis (migrasi Pages tahap 3): shell dari Pages, data awal
// dari GET /api/app/bootstrap di Worker (same-origin).
export default function RiwayatShiftPage() {
  return <RiwayatShiftPagesClient />;
}
