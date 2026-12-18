// ============================================================
// Notifikasi WhatsApp via Fonnte untuk pesanan self order.
//
// Token Fonnte disimpan server-side per company di tabel runtime
// `fonnte_settings` (CREATE TABLE IF NOT EXISTS, pola sama dengan
// self_orders) — TIDAK masuk channel-settings dan TIDAK pernah
// dikembalikan utuh ke klien (hanya status + 4 karakter terakhir).
//
// API Fonnte (docs.fonnte.com/api-send-message):
//   POST https://api.fonnte.com/send
//   Header: Authorization: TOKEN   (tanpa "Bearer")
//   Body form: target, message, countryCode=62
// Respons JSON { status: true|false, reason?, ... }.
// ============================================================

import { prisma } from "@/lib/prisma";
import {
  ensureSelfOrderTable,
  isValidIndonesianPhone,
  type SelfOrder,
} from "@/lib/self-order";

export const FONNTE_DEFAULT_TEMPLATE = [
  "Halo {nama}, pesanan kamu sudah kami terima.",
  "",
  "Nomor antrian: {antrian}",
  "{items}",
  "Total: {total}",
  "Pembayaran: {metode}",
  "",
  "Silakan ambil di kasir dengan menyebutkan nomor antrian {antrian}. Terima kasih!",
].join("\n");

export interface FonnteSettings {
  companyId: string;
  token: string;
  enabled: boolean;
  template: string;
}

interface FonnteRow {
  companyId: string;
  token: string | null;
  enabled: number;
  template: string | null;
}

let ensurePromise: Promise<void> | null = null;
export function ensureFonnteTable(): Promise<void> {
  if (!ensurePromise) {
    ensurePromise = (async () => {
      await prisma.$executeRawUnsafe(
        `CREATE TABLE IF NOT EXISTS "fonnte_settings" (
          "companyId" TEXT NOT NULL PRIMARY KEY,
          "token" TEXT,
          "enabled" INTEGER NOT NULL DEFAULT 0,
          "template" TEXT,
          "updatedAt" TEXT NOT NULL
        )`
      );
    })().catch((err: unknown) => {
      ensurePromise = null;
      throw err;
    });
  }
  return ensurePromise;
}

export async function getFonnteSettings(
  companyId: string
): Promise<FonnteSettings | null> {
  await ensureFonnteTable();
  const rows = await prisma.$queryRawUnsafe<FonnteRow[]>(
    `SELECT "companyId", "token", "enabled", "template" FROM "fonnte_settings" WHERE "companyId" = ?`,
    companyId
  );
  if (!rows[0]) return null;
  return {
    companyId: rows[0].companyId,
    token: rows[0].token ?? "",
    enabled: Number(rows[0].enabled) === 1,
    template: rows[0].template || FONNTE_DEFAULT_TEMPLATE,
  };
}

export async function saveFonnteSettings(input: {
  companyId: string;
  /** Undefined = token lama dipertahankan; string kosong = hapus token. */
  token?: string;
  enabled: boolean;
  template: string;
}): Promise<FonnteSettings> {
  await ensureFonnteTable();
  const existing = await getFonnteSettings(input.companyId);
  const token = input.token === undefined ? (existing?.token ?? "") : input.token.trim();
  const template = input.template.trim() || FONNTE_DEFAULT_TEMPLATE;
  await prisma.$executeRawUnsafe(
    `INSERT INTO "fonnte_settings" ("companyId", "token", "enabled", "template", "updatedAt")
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT("companyId") DO UPDATE SET
       "token" = excluded."token",
       "enabled" = excluded."enabled",
       "template" = excluded."template",
       "updatedAt" = excluded."updatedAt"`,
    input.companyId,
    token || null,
    input.enabled ? 1 : 0,
    template,
    new Date().toISOString()
  );
  return { companyId: input.companyId, token, enabled: input.enabled, template };
}

/** 0812… / +62812… / 62812… → 62812… ; null bila tidak valid. */
export function normalizeWhatsAppNumber(raw: string): string | null {
  if (!isValidIndonesianPhone(raw)) return null;
  const digits = raw.trim().replace(/[\s-]/g, "").replace(/^\+/, "");
  if (digits.startsWith("08")) return `62${digits.slice(1)}`;
  return digits; // sudah 628…
}

function formatRupiah(value: number): string {
  return `Rp ${Math.round(value || 0).toLocaleString("id-ID")}`;
}

export function renderFonnteTemplate(template: string, order: SelfOrder): string {
  const items = order.items
    .map((it) => {
      const variant = it.variantsLabel ? ` (${it.variantsLabel})` : "";
      const note = it.note ? ` — ${it.note}` : "";
      return `- ${it.qty}x ${it.name}${variant}${note}`;
    })
    .join("\n");
  const values: Record<string, string> = {
    nama: order.customerName,
    antrian: `#${order.queueNo}`,
    total: formatRupiah(order.total),
    metode: order.paymentMethod === "QRIS" ? "QRIS (sudah dibayar)" : "Bayar di kasir",
    items,
  };
  return template.replace(/\{(nama|antrian|total|metode|items)\}/g, (_, key: string) =>
    values[key] ?? ""
  );
}

/** Kirim satu pesan via Fonnte. Melempar Error dengan pesan yang bisa ditampilkan. */
export async function sendFonnteMessage(
  token: string,
  targetPhone: string,
  message: string
): Promise<void> {
  const target = normalizeWhatsAppNumber(targetPhone);
  if (!target) throw new Error("Nomor telepon pelanggan tidak valid untuk WhatsApp.");
  if (!token.trim()) throw new Error("Token Fonnte belum diisi.");

  const form = new FormData();
  form.append("target", target);
  form.append("message", message);
  form.append("countryCode", "62");

  let res: Response;
  try {
    res = await fetch("https://api.fonnte.com/send", {
      method: "POST",
      headers: { Authorization: token.trim() },
      body: form,
    });
  } catch {
    throw new Error("Tidak bisa menghubungi server Fonnte.");
  }
  const data = (await res.json().catch(() => null)) as
    | { status?: boolean; reason?: string; detail?: string }
    | null;
  if (!res.ok || !data || data.status !== true) {
    const reason = data?.reason || data?.detail || `HTTP ${res.status}`;
    throw new Error(`Fonnte menolak kiriman: ${reason}`);
  }
}

/**
 * Kirim WA "pesanan diterima" untuk pesanan SELESAI. Idempoten:
 * klaim atomik waStatus NULL/GAGAL → "MENGIRIM" hanya bila
 * `force` (kirim ulang manual) atau belum pernah dicoba.
 * Kegagalan dicatat di waStatus/waError, tidak melempar.
 */
export async function sendSelfOrderWhatsApp(input: {
  companyId: string;
  order: SelfOrder;
  force?: boolean;
}): Promise<{ waStatus: string | null; waError: string | null }> {
  const { companyId, order } = input;
  await ensureSelfOrderTable();

  const settings = await getFonnteSettings(companyId).catch(() => null);
  if (!settings || !settings.enabled || !settings.token) {
    return { waStatus: order.waStatus, waError: order.waError };
  }
  if (order.status !== "SELESAI") {
    return { waStatus: order.waStatus, waError: order.waError };
  }

  // Klaim: cegah kirim ganda saat checkout diulang / dua kasir bersamaan.
  const claimable = input.force
    ? `("waStatus" IS NULL OR "waStatus" = 'GAGAL')`
    : `("waStatus" IS NULL)`;
  const claimed = await prisma.$executeRawUnsafe(
    `UPDATE "self_orders" SET "waStatus" = 'MENGIRIM', "waError" = NULL, "updatedAt" = ?
     WHERE "id" = ? AND "companyId" = ? AND "status" = 'SELESAI' AND ${claimable}`,
    new Date().toISOString(),
    order.id,
    companyId
  );
  if (claimed === 0) {
    const rows = await prisma.$queryRawUnsafe<
      Array<{ waStatus: string | null; waError: string | null }>
    >(
      `SELECT "waStatus", "waError" FROM "self_orders" WHERE "id" = ? AND "companyId" = ?`,
      order.id,
      companyId
    );
    return {
      waStatus: rows[0]?.waStatus ?? order.waStatus,
      waError: rows[0]?.waError ?? order.waError,
    };
  }

  try {
    const message = renderFonnteTemplate(settings.template, order);
    await sendFonnteMessage(settings.token, order.customerPhone, message);
    await prisma.$executeRawUnsafe(
      `UPDATE "self_orders" SET "waStatus" = 'TERKIRIM', "waError" = NULL, "updatedAt" = ?
       WHERE "id" = ? AND "companyId" = ?`,
      new Date().toISOString(),
      order.id,
      companyId
    );
    return { waStatus: "TERKIRIM", waError: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Gagal mengirim WhatsApp.";
    await prisma
      .$executeRawUnsafe(
        `UPDATE "self_orders" SET "waStatus" = 'GAGAL', "waError" = ?, "updatedAt" = ?
         WHERE "id" = ? AND "companyId" = ?`,
        message.slice(0, 300),
        new Date().toISOString(),
        order.id,
        companyId
      )
      .catch(() => undefined);
    return { waStatus: "GAGAL", waError: message };
  }
}
