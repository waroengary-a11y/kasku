import { PemesananPagesClient } from "@/components/PagesAppClient";

// Pemesanan statis (Pages): shell dari Pages, data awal dari
// GET /api/app/bootstrap?screen=dokumen-pemesanan di Worker.
export default function PemesananPage() {
  return <PemesananPagesClient />;
}
