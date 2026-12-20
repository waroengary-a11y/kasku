import { HomePagesClient } from "@/components/PagesAppClient";

// Beranda statis (migrasi Pages tahap 2): beranda kasir + alur login
// utuh (kasir -> /kasir, owner -> /home). Angka dari /api/pos/home
// (kasir) / /api/dashboard (owner mobile).
export default function HomePage() {
  return <HomePagesClient />;
}
