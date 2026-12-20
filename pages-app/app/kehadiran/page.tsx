import { KehadiranPagesClient } from "@/components/PagesAppClient";

// Kehadiran statis (migrasi Pages tahap 3): shell dari Pages, data awal
// dari GET /api/app/bootstrap di Worker (same-origin).
export default function KehadiranPage() {
  return <KehadiranPagesClient />;
}
