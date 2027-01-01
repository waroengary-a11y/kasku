// Batas waktu mencakup pengunduhan isi respons. Jangan ulangi POST
// secara otomatis karena server bisa sudah menyimpan transaksi.
export async function requestPosJson(url: string, init: RequestInit = {}, timeoutMs = 20_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { cache: "no-store", ...init, signal: controller.signal });
    const data = await res.json().catch((error: unknown) => {
      if (res.ok || controller.signal.aborted) throw error;
      return {};
    });
    if (res.ok && (!data || typeof data !== "object" || Array.isArray(data))) {
      throw new Error("Respons server tidak lengkap. Periksa koneksi.");
    }
    return { res, data: data ?? {} };
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error(init.method === "POST"
        ? "Server belum mengonfirmasi. Periksa status terbaru sebelum mencoba lagi."
        : "Server belum merespons. Periksa koneksi dan coba lagi.");
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
