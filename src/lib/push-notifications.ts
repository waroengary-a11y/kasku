// ============================================================
// Push notification realtime pesanan self order masuk (APK kasir).
//
// APK mendaftarkan Expo push token setelah login
// (POST /api/push-tokens, wajib sesi); token tersimpan per
// user+company di tabel runtime `push_tokens` (pola sama
// self_orders/fonte_settings: CREATE TABLE IF NOT EXISTS,
// tanpa migrasi manual). Saat pesanan self order baru dibuat,
// server mengirim push lewat Expo Push API ke token owner +
// user berizin pos perusahaan itu. Kegagalan push TIDAK
// menggagalkan pesanan; token yang dilaporkan
// DeviceNotRegistered dihapus.
//
// Syarat di sisi APK supaya token bisa didapat & push sampai:
// EAS projectId (extra.eas.projectId) + kredensial FCM v1
// terdaftar di proyek Expo + google-services.json di build.
// Tanpa itu APK melewatkan pendaftaran dan notifikasi tetap
// jalan lewat polling/banner existing.
// ============================================================

import { prisma } from "@/lib/prisma";
import { hasPagePermission } from "@/lib/permissions";

export const PUSH_CHANNEL_ID = "pesanan-masuk";
const EXPO_PUSH_SEND_URL = "https://exp.host/--/api/v2/push/send";
const EXPO_PUSH_TIMEOUT_MS = 8000;

let ensureTablePromise: Promise<void> | null = null;

export function ensurePushTokenTable(): Promise<void> {
  if (!ensureTablePromise) {
    ensureTablePromise = (async () => {
      await prisma.$executeRawUnsafe(
        `CREATE TABLE IF NOT EXISTS "push_tokens" (
          "id" TEXT NOT NULL PRIMARY KEY,
          "userId" TEXT NOT NULL,
          "companyId" TEXT NOT NULL,
          "token" TEXT NOT NULL,
          "platform" TEXT NOT NULL DEFAULT 'android',
          "createdAt" TEXT NOT NULL,
          "updatedAt" TEXT NOT NULL
        )`
      );
      await prisma.$executeRawUnsafe(
        `CREATE UNIQUE INDEX IF NOT EXISTS "push_tokens_token_idx" ON "push_tokens"("token")`
      );
      await prisma.$executeRawUnsafe(
        `CREATE INDEX IF NOT EXISTS "push_tokens_companyId_idx" ON "push_tokens"("companyId")`
      );
    })().catch((err: unknown) => {
      ensureTablePromise = null;
      throw err;
    });
  }
  return ensureTablePromise;
}

/** Bentuk Expo push token: ExponentPushToken[...] / ExpoPushToken[...]. */
export function isExpoPushToken(token: string): boolean {
  return /^Expo(nent)?PushToken\[[^\]]+\]$/.test(token.trim());
}

export async function registerPushToken(input: {
  userId: string;
  companyId: string;
  token: string;
  platform?: string;
}): Promise<void> {
  await ensurePushTokenTable();
  const now = new Date().toISOString();
  // Satu token = satu perangkat: login user lain di HP yang sama
  // memindahkan kepemilikan token ke user/company terbaru.
  await prisma.$executeRawUnsafe(
    `INSERT INTO "push_tokens" ("id", "userId", "companyId", "token", "platform", "createdAt", "updatedAt")
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT("token") DO UPDATE SET
       "userId" = excluded."userId",
       "companyId" = excluded."companyId",
       "platform" = excluded."platform",
       "updatedAt" = excluded."updatedAt"`,
    crypto.randomUUID(),
    input.userId,
    input.companyId,
    input.token.trim(),
    input.platform?.trim() || "android",
    now,
    now
  );
}

export async function unregisterPushToken(input: {
  userId: string;
  token: string;
}): Promise<void> {
  await ensurePushTokenTable();
  await prisma.$executeRawUnsafe(
    `DELETE FROM "push_tokens" WHERE "token" = ? AND "userId" = ?`,
    input.token.trim(),
    input.userId
  );
}

async function deletePushTokens(tokens: string[]): Promise<void> {
  if (tokens.length === 0) return;
  await ensurePushTokenTable();
  const placeholders = tokens.map(() => "?").join(", ");
  await prisma.$executeRawUnsafe(
    `DELETE FROM "push_tokens" WHERE "token" IN (${placeholders})`,
    ...tokens
  );
}

/**
 * Token penerima push satu perusahaan: owner + anggota aktif
 * berizin pos. Izin dibaca dari Role.permissions (JSON string),
 * aturan sama dengan GET /api/self-order/orders.
 */
async function recipientTokens(companyId: string): Promise<string[]> {
  await ensurePushTokenTable();
  const members = await prisma.companyUser.findMany({
    where: { companyId, isActive: true },
    select: { userId: true, role: { select: { name: true, permissions: true } } },
  });
  const userIds = members
    .filter(
      (m: { role: { name: string; permissions: string } }) =>
        m.role.name === "Owner" || hasPagePermission(m.role.permissions, "pos")
    )
    .map((m: { userId: string }) => m.userId);
  if (userIds.length === 0) return [];
  const placeholders = userIds.map(() => "?").join(", ");
  const rows: Array<{ token: string }> = await prisma.$queryRawUnsafe(
    `SELECT "token" FROM "push_tokens"
     WHERE "companyId" = ? AND "userId" IN (${placeholders})`,
    companyId,
    ...userIds
  );
  return [...new Set(rows.map((r) => r.token).filter(isExpoPushToken))];
}

function formatRupiah(value: number): string {
  return `Rp${Math.round(value).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".")}`;
}

/**
 * Kirim push "Pesanan Masuk" ke kasir/owner perusahaan.
 * Tidak pernah melempar: semua kegagalan dicatat di log server
 * dan pesanan pelanggan tetap berhasil.
 */
export async function notifyNewSelfOrder(order: {
  companyId: string;
  queueNo: number;
  customerName: string;
  total: number;
  paymentMethod: "QRIS" | "KASIR";
}): Promise<void> {
  try {
    const tokens = await recipientTokens(order.companyId);
    if (tokens.length === 0) return;
    const messages = tokens.map((to) => ({
      to,
      title: `Pesanan Masuk #${order.queueNo}`,
      body: `${order.customerName} · ${formatRupiah(order.total)} · ${
        order.paymentMethod === "QRIS" ? "QRIS" : "Bayar di kasir"
      }`,
      sound: "default",
      priority: "high",
      channelId: PUSH_CHANNEL_ID,
      data: { route: "/pesanan-masuk", queueNo: order.queueNo },
    }));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), EXPO_PUSH_TIMEOUT_MS);
    let res: Response;
    try {
      res = await fetch(EXPO_PUSH_SEND_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(messages),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) {
      console.error("[push] Expo Push API", res.status, await res.text().catch(() => ""));
      return;
    }
    // Tiket per pesan seurutan dengan messages; token mati
    // (aplikasi di-uninstall / token berganti) dibersihkan.
    const payload = (await res.json().catch(() => null)) as {
      data?: Array<{ status?: string; details?: { error?: string } }>;
    } | null;
    const dead = (payload?.data ?? [])
      .map((ticket, i) => ({ ticket, token: tokens[i] }))
      .filter(({ ticket }) => ticket?.details?.error === "DeviceNotRegistered")
      .map(({ token }) => token);
    if (dead.length > 0) await deletePushTokens(dead).catch(() => undefined);
  } catch (err) {
    console.error("[push] gagal mengirim notifikasi pesanan masuk", err);
  }
}
