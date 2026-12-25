import { PenawaranPagesClient } from "@/components/PagesAppClient";

// Penawaran statis (Pages): shell dari Pages, data awal dari
// GET /api/app/bootstrap?screen=dokumen-penawaran di Worker.
export default function PenawaranPage() {
  return <PenawaranPagesClient />;
}
