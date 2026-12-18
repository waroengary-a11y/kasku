import { SelfOrderClient } from "@/components/SelfOrderClient";

// Halaman utama domain = menu Self Order publik (pickup), selalu,
// termasuk saat sesi owner/kasir aktif. Dashboard ada di /home,
// login lewat /login langsung (tanpa tombol di halaman publik).
export default function HomePage() {
  return <SelfOrderClient />;
}
