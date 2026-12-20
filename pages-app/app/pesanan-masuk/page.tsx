import { PesananMasukPagesClient } from "@/components/PagesAppClient";

// Pesanan Masuk statis (migrasi Pages tahap 2): shell dari Pages,
// data awal dari GET /api/app/bootstrap?screen=pesanan-masuk.
export default function PesananMasukPage() {
  return <PesananMasukPagesClient />;
}
