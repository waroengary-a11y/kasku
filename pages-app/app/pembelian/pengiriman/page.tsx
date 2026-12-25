import { PengirimanPembelianPagesClient } from "@/components/PagesAppClient";

// PengirimanPembelian statis (Pages): shell dari Pages, data awal dari
// GET /api/app/bootstrap?screen=dokumen-pengiriman-pembelian di Worker.
export default function PengirimanPembelianPage() {
  return <PengirimanPembelianPagesClient />;
}
