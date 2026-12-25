import { PengirimanBuatPagesClient } from "@/components/PagesAppClient";

// Pengiriman statis (Pages): shell dari Pages, data awal dari
// GET /api/app/bootstrap?screen=dokumen-pengiriman di Worker.
export default function PengirimanBuatPage() {
  return <PengirimanBuatPagesClient />;
}
