import { BiayaDetailPagesClient } from "@/components/PagesAppClient";

// Biaya detail (shell /biaya/[id]) statis (migrasi Pages tahap 3): shell dari Pages, data awal
// dari GET /api/app/bootstrap di Worker (same-origin).
export default function ShellBiayaDetailPage() {
  return <BiayaDetailPagesClient />;
}
