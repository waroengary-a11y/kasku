import { PesananPembelianBuatPagesClient } from "@/components/PagesAppClient";

// PesananPembelian statis (Pages): shell dari Pages, data awal dari
// GET /api/app/bootstrap?screen=dokumen-pesanan-pembelian di Worker.
export default function PesananPembelianBuatPage() {
  return <PesananPembelianBuatPagesClient />;
}
