import { TrackingClient } from "@/components/TrackingClient";

// Halaman tracking pesanan pelanggan (publik, tanpa login, tanpa
// tombol masuk). Link-nya memakai token acak per pesanan yang
// dikirim lewat WhatsApp Fonnte ({tracking}) dan tombol Lacak
// Pesanan di layar sukses. Data diambil client dari
// GET /api/self-order/tracking/[token] (telepon tersamar) supaya
// halaman ini bisa statis di Cloudflare Pages; di Worker halaman
// ini tetap jalan sebagai pembungkus tipis.
export default async function TrackingPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return <TrackingClient token={token} />;
}
