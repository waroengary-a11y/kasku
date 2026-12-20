import { KasirPagesClient } from "@/components/PagesAppClient";

// Kasir statis (migrasi Pages tahap 2): shell dari Pages, data awal
// dari GET /api/app/bootstrap?screen=kasir di Worker (same-origin).
export default function KasirPage() {
  return <KasirPagesClient />;
}
