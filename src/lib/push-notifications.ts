// ============================================================
// Push notification realtime pesanan self order masuk (APK kasir)
// lewat FCM langsung (Firebase Cloud Messaging HTTP v1),
// TANPA akun Expo/EAS.
//
// APK mendaftarkan token perangkat FCM setelah login
// (POST /api/push-tokens, wajib sesi, kind "fcm", sound
// pilihan bunyi HP itu: "bro" | "offline"); token
// tersimpan per user+company di tabel runtime `push_tokens`
// (pola sama self_orders/fonte_settings: CREATE TABLE IF NOT
// EXISTS, tanpa migrasi manual). Saat pesanan self order baru
// dibuat, server mengirim push FCM ke token owner + user
// berizin pos perusahaan itu. Kegagalan push TIDAK
// menggagalkan pesanan; token yang dilaporkan UNREGISTERED
// dihapus. Polling/banner existing tetap cadangan.
//
// Kredensial: service account key Firebase diisi owner di
// Pengaturan (kartu Push Notification FCM), tersimpan
// server-side per company di tabel runtime `fcm_settings`,
// TIDAK pernah dikembalikan utuh ke klien. Server menukar
// JWT RS256 (ditandatangani WebCrypto, tanpa dependency)
// menjadi OAuth2 access token scope firebase.messaging,
// lalu POST fcm.googleapis.com/v1/projects/{project}/messages:send.
//
// Syarat di sisi APK supaya token FCM bisa didapat:
// google-services.json (Firebase, package com.kasku.kasir)
// ikut ter-build (app.json android.googleServicesFile).
// Tanpa itu APK melewatkan pendaftaran diam-diam dan
// notifikasi tetap jalan lewat polling/banner existing.
// ============================================================

import { prisma } from "@/lib/prisma";
import { hasPagePermission } from "@/lib/permissions";

export const PUSH_CHANNEL_ID = "pesanan-masuk-v2";
export const PUSH_CHANNEL_ID_OFFLINE = "pesanan-masuk-offline";

/**
 * Pilihan bunyi notifikasi pesanan masuk per HP (kontrak APK):
 * "bro"     -> channel pesanan-masuk-v2, sound pesanan_baru
 * "offline" -> channel pesanan-masuk-offline, sound pesanan_offline
 * Channel Android terikat sound saat dibuat, jadi tiap bunyi
 * wajib channel sendiri; APK membuat kedua channel itu.
 */
export type PushSound = "bro" | "offline";

export interface FcmRecipient {
  token: string;
  sound: PushSound;
}

const PUSH_SOUND_CHANNEL: Record<PushSound, { channelId: string; sound: string }> = {
  bro: { channelId: PUSH_CHANNEL_ID, sound: "pesanan_baru" },
  offline: { channelId: PUSH_CHANNEL_ID_OFFLINE, sound: "pesanan_offline" },
};

/** Hanya "offline" yang diakui; selain itu (termasuk kosong) "bro". */
export function normalizePushSound(value: unknown): PushSound {
  return value === "offline" ? "offline" : "bro";
}

const FCM_SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
const FCM_TIMEOUT_MS = 8000;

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
          "kind" TEXT NOT NULL DEFAULT 'fcm',
          "sound" TEXT NOT NULL DEFAULT 'bro',
          "createdAt" TEXT NOT NULL,
          "updatedAt" TEXT NOT NULL
        )`
      );
      // Tabel lama (era token Expo) belum punya kolom kind/sound.
      // Cek PRAGMA dulu (pola self_orders/fonnte_settings): ALTER
      // buta yang gagal "duplicate column" di tiap isolate dingin
      // membuang 2 query D1 percuma.
      const cols = await prisma.$queryRawUnsafe<Array<{ name: string }>>(
        `PRAGMA table_info("push_tokens")`
      );
      const names = new Set(cols.map((c: { name: string }) => c.name));
      if (!names.has("kind")) {
        await prisma.$executeRawUnsafe(
          `ALTER TABLE "push_tokens" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'expo'`
        );
      }
      // Pilihan bunyi per HP; baris lama terisi default 'bro'
      // (bunyi yang selama ini dipakai).
      if (!names.has("sound")) {
        await prisma.$executeRawUnsafe(
          `ALTER TABLE "push_tokens" ADD COLUMN "sound" TEXT NOT NULL DEFAULT 'bro'`
        );
      }
      await prisma.$executeRawUnsafe(
        `CREATE UNIQUE INDEX IF NOT EXISTS "push_tokens_token_idx" ON "push_tokens"("token")`
      );
      await prisma.$executeRawUnsafe(
        `CREATE INDEX IF NOT EXISTS "push_tokens_companyId_idx" ON "push_tokens"("companyId")`
      );
      await prisma.$executeRawUnsafe(
        `CREATE TABLE IF NOT EXISTS "fcm_settings" (
          "companyId" TEXT NOT NULL PRIMARY KEY,
          "serviceAccountJson" TEXT NOT NULL DEFAULT '',
          "enabled" INTEGER NOT NULL DEFAULT 0,
          "updatedAt" TEXT NOT NULL
        )`
      );
    })().catch((err: unknown) => {
      // Cooldown 60 dtk: DDL yang gagal tidak diulang tiap request
      // (polling klien lama bisa jadi badai query). Promise gagal
      // tetap ter-cache selama cooldown, lalu dicoba lagi.
      setTimeout(() => { ensureTablePromise = null; }, 60_000);
      throw err;
    });
  }
  return ensureTablePromise;
}

/**
 * Token FCM perangkat: string panjang tanpa spasi, bukan bentuk
 * ExpoPushToken[...]. Validasi longgar — FCM sendiri yang
 * menolak token tidak dikenal saat pengiriman.
 */
export function isFcmToken(token: string): boolean {
  const t = token.trim();
  return t.length >= 20 && t.length <= 4096 && !/\s/.test(t) && !/^Expo(nent)?PushToken\[/.test(t);
}

export async function registerPushToken(input: {
  userId: string;
  companyId: string;
  token: string;
  platform?: string;
  kind?: string;
  sound?: string;
}): Promise<void> {
  await ensurePushTokenTable();
  const now = new Date().toISOString();
  // Satu token = satu perangkat: login user lain di HP yang sama
  // memindahkan kepemilikan token ke user/company terbaru,
  // termasuk pilihan bunyi HP itu.
  // WHERE bersyarat (hemat rows-written D1): pendaftaran ulang yang
  // isinya sama persis — pola APK tiap login/buka aplikasi/pindah
  // perusahaan — tidak menulis baris apa pun (0 rows written,
  // termasuk entri index companyId). updatedAt hanya bergerak bila
  // kepemilikan/platform/kind/bunyi benar-benar berubah; tidak ada
  // pembaca updatedAt push_tokens.
  await prisma.$executeRawUnsafe(
    `INSERT INTO "push_tokens" ("id", "userId", "companyId", "token", "platform", "kind", "sound", "createdAt", "updatedAt")
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT("token") DO UPDATE SET
       "userId" = excluded."userId",
       "companyId" = excluded."companyId",
       "platform" = excluded."platform",
       "kind" = excluded."kind",
       "sound" = excluded."sound",
       "updatedAt" = excluded."updatedAt"
     WHERE "push_tokens"."userId" IS NOT excluded."userId"
        OR "push_tokens"."companyId" IS NOT excluded."companyId"
        OR "push_tokens"."platform" IS NOT excluded."platform"
        OR "push_tokens"."kind" IS NOT excluded."kind"
        OR "push_tokens"."sound" IS NOT excluded."sound"`,
    crypto.randomUUID(),
    input.userId,
    input.companyId,
    input.token.trim(),
    input.platform?.trim() || "android",
    input.kind?.trim() || "fcm",
    normalizePushSound(input.sound),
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

// ------------------------------------------------------------
// Pengaturan FCM per company (service account key Firebase)
// ------------------------------------------------------------

export interface FcmServiceAccount {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

/** Parse + validasi isi file service account key Firebase. */
export function parseServiceAccountJson(raw: string): FcmServiceAccount | null {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const projectId = typeof parsed.project_id === "string" ? parsed.project_id.trim() : "";
    const clientEmail =
      typeof parsed.client_email === "string" ? parsed.client_email.trim() : "";
    const privateKey = typeof parsed.private_key === "string" ? parsed.private_key : "";
    if (!projectId || !clientEmail.includes("@") || !privateKey.includes("BEGIN PRIVATE KEY")) {
      return null;
    }
    return { projectId, clientEmail, privateKey };
  } catch {
    return null;
  }
}

export interface FcmSettings {
  companyId: string;
  enabled: boolean;
  serviceAccount: FcmServiceAccount | null;
}

export async function getFcmSettings(companyId: string): Promise<FcmSettings | null> {
  await ensurePushTokenTable();
  const rows: Array<{ serviceAccountJson: string; enabled: number }> =
    await prisma.$queryRawUnsafe(
      `SELECT "serviceAccountJson", "enabled" FROM "fcm_settings" WHERE "companyId" = ?`,
      companyId
    );
  if (rows.length === 0) return null;
  return {
    companyId,
    enabled: rows[0].enabled === 1,
    serviceAccount: rows[0].serviceAccountJson
      ? parseServiceAccountJson(rows[0].serviceAccountJson)
      : null,
  };
}

/**
 * Simpan pengaturan FCM. serviceAccountJson undefined = pertahankan
 * lama, "" = hapus key, string JSON valid = ganti.
 */
export async function saveFcmSettings(input: {
  companyId: string;
  enabled: boolean;
  serviceAccountJson?: string;
}): Promise<FcmSettings> {
  await ensurePushTokenTable();
  // Simpan ulang tanpa perubahan (tombol Simpan ditekan lagi /
  // toggle bolak-balik ke nilai sama) tidak menulis apa pun:
  // rows-written D1 hanya untuk perubahan nyata. Perbandingan key
  // pada hasil parse, jadi beda format JSON saja juga dilewati.
  const existing = await getFcmSettings(input.companyId);
  if (existing && existing.enabled === input.enabled) {
    if (input.serviceAccountJson === undefined) return existing;
    const nextAccount = input.serviceAccountJson
      ? parseServiceAccountJson(input.serviceAccountJson)
      : null;
    const prevAccount = existing.serviceAccount;
    const sameAccount =
      (nextAccount === null && prevAccount === null) ||
      (nextAccount !== null &&
        prevAccount !== null &&
        nextAccount.projectId === prevAccount.projectId &&
        nextAccount.clientEmail === prevAccount.clientEmail &&
        nextAccount.privateKey === prevAccount.privateKey);
    if (sameAccount) return existing;
  }
  const now = new Date().toISOString();
  if (input.serviceAccountJson === undefined) {
    await prisma.$executeRawUnsafe(
      `INSERT INTO "fcm_settings" ("companyId", "serviceAccountJson", "enabled", "updatedAt")
       VALUES (?, '', ?, ?)
       ON CONFLICT("companyId") DO UPDATE SET
         "enabled" = excluded."enabled",
         "updatedAt" = excluded."updatedAt"`,
      input.companyId,
      input.enabled ? 1 : 0,
      now
    );
  } else {
    await prisma.$executeRawUnsafe(
      `INSERT INTO "fcm_settings" ("companyId", "serviceAccountJson", "enabled", "updatedAt")
       VALUES (?, ?, ?, ?)
       ON CONFLICT("companyId") DO UPDATE SET
         "serviceAccountJson" = excluded."serviceAccountJson",
         "enabled" = excluded."enabled",
         "updatedAt" = excluded."updatedAt"`,
      input.companyId,
      input.serviceAccountJson,
      input.enabled ? 1 : 0,
      now
    );
  }
  const saved = await getFcmSettings(input.companyId);
  return saved ?? { companyId: input.companyId, enabled: input.enabled, serviceAccount: null };
}

// ------------------------------------------------------------
// OAuth2 service account -> access token (JWT RS256 WebCrypto)
// ------------------------------------------------------------

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function pemToPkcs8(pem: string): ArrayBuffer {
  const base64 = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/\s/g, "");
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

/** JWT bertanda tangan RS256 untuk ditukar access token Google. */
export async function createServiceAccountJwt(
  account: FcmServiceAccount,
  nowSeconds: number = Math.floor(Date.now() / 1000)
): Promise<string> {
  const header = { alg: "RS256", typ: "JWT" };
  const claims = {
    iss: account.clientEmail,
    scope: FCM_SCOPE,
    aud: "https://oauth2.googleapis.com/token",
    iat: nowSeconds,
    exp: nowSeconds + 3600,
  };
  const encoder = new TextEncoder();
  const signingInput = `${base64UrlEncode(encoder.encode(JSON.stringify(header)))}.${base64UrlEncode(
    encoder.encode(JSON.stringify(claims))
  )}`;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToPkcs8(account.privateKey),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    encoder.encode(signingInput)
  );
  return `${signingInput}.${base64UrlEncode(new Uint8Array(signature))}`;
}

const accessTokenCache = new Map<string, { token: string; expiresAt: number }>();

async function getAccessToken(account: FcmServiceAccount): Promise<string> {
  const cached = accessTokenCache.get(account.clientEmail);
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;
  const jwt = await createServiceAccountJwt(account);
  const res = await fetchWithTimeout("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt,
    }).toString(),
  });
  if (!res.ok) {
    throw new Error(`OAuth2 Google ${res.status}: ${await res.text().catch(() => "")}`);
  }
  const payload = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!payload.access_token) throw new Error("OAuth2 Google tidak mengembalikan access_token.");
  accessTokenCache.set(account.clientEmail, {
    token: payload.access_token,
    expiresAt: Date.now() + (payload.expires_in ?? 3600) * 1000,
  });
  return payload.access_token;
}

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FCM_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

// ------------------------------------------------------------
// Pengiriman FCM HTTP v1
// ------------------------------------------------------------

export interface FcmMessage {
  title: string;
  body: string;
  data?: Record<string, string>;
  // Data-only: tanpa blok notification, membangunkan background
  // task APK (headless) untuk bunyi berulang / penghentinya.
  dataOnly?: boolean;
  // true = notifikasi biasa tanpa channel/sound pesanan masuk
  // (Android memakai channel default aplikasi). Untuk setor kasir.
  defaultChannel?: boolean;
}

/**
 * Payload messages:send untuk satu perangkat. Channel + sound
 * mengikuti pilihan bunyi HP penerima; data-only tidak berubah
 * (tanpa blok notification, APK yang membunyikan sendiri).
 */
export function buildFcmPayload(recipient: FcmRecipient, message: FcmMessage) {
  const { token } = recipient;
  if (message.dataOnly) {
    return {
      message: {
        token,
        data: message.data ?? {},
        android: { priority: "HIGH" },
      },
    };
  }
  if (message.defaultChannel) {
    return {
      message: {
        token,
        notification: { title: message.title, body: message.body },
        data: message.data ?? {},
        android: {
          priority: "HIGH",
          notification: { visibility: "PUBLIC" },
        },
      },
    };
  }
  const channel = PUSH_SOUND_CHANNEL[normalizePushSound(recipient.sound)];
  return {
    message: {
      token,
      notification: { title: message.title, body: message.body },
      data: message.data ?? {},
      android: {
        priority: "HIGH",
        notification: {
          channel_id: channel.channelId,
          sound: channel.sound,
          visibility: "PUBLIC",
        },
      },
    },
  };
}

export interface FcmSendResult {
  sent: number;
  failed: number;
  errors: string[];
}


/** Ringkas error FCM Google jadi sebab yang bisa ditindaklanjuti (tanpa key/token). */
function describeFcmError(status: number, text: string): string {
  let googleStatus = "";
  let googleMessage = "";
  try {
    const parsed = JSON.parse(text) as { error?: { status?: string; message?: string } };
    googleStatus = parsed.error?.status ?? "";
    googleMessage = parsed.error?.message ?? "";
  } catch { /* badan bukan JSON */ }
  const code = googleStatus || `HTTP ${status}`;
  if (googleStatus === "UNREGISTERED" || text.includes("registration-token-not-registered")) {
    return `Token perangkat sudah tidak terdaftar di Google (${code}). Install APK terbaru, login owner, izinkan notifikasi, lalu tes lagi.`;
  }
  if (googleStatus === "INVALID_ARGUMENT") {
    return `Google menolak token/format pesan (${code})${googleMessage ? `: ${googleMessage.slice(0, 160)}` : ""}. Login ulang di APK terbaru agar token terdaftar ulang.`;
  }
  if (status === 401 || status === 403 || googleStatus === "PERMISSION_DENIED" || googleStatus === "UNAUTHENTICATED") {
    return `Google menolak kredensial service account (${code}). Pastikan key berasal dari project Firebase yang sama dan Firebase Cloud Messaging API aktif.`;
  }
  if (status === 404 || googleStatus === "NOT_FOUND") {
    return `Project Firebase tidak ditemukan Google (${code}). Periksa project pada service account key.`;
  }
  return `FCM menolak kiriman (${code})${googleMessage ? `: ${googleMessage.slice(0, 160)}` : ""}.`;
}

/**
 * Kirim ke daftar penerima {token, sound}; tiap HP dibunyikan
 * sesuai pilihannya. Token UNREGISTERED/invalid dibersihkan.
 * Melempar hanya bila kredensial/OAuth gagal total — pemanggil
 * pesanan menelan error itu, pemanggil tes menampilkannya.
 */
export async function sendFcmToTokens(
  account: FcmServiceAccount,
  recipients: FcmRecipient[],
  message: FcmMessage
): Promise<FcmSendResult> {
  const accessToken = await getAccessToken(account);
  const url = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(
    account.projectId
  )}/messages:send`;
  let sent = 0;
  const errors: string[] = [];
  const dead: string[] = [];
  for (const recipient of recipients) {
    try {
      const res = await fetchWithTimeout(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify(buildFcmPayload(recipient, message)),
      });
      if (res.ok) {
        sent++;
        continue;
      }
      const text = await res.text().catch(() => "");
      errors.push(describeFcmError(res.status, text));
      // Token mati: aplikasi di-uninstall / token berganti.
      if (
        text.includes("UNREGISTERED") ||
        text.includes("registration-token-not-registered") ||
        text.includes("INVALID_ARGUMENT") && text.includes("registration token")
      ) {
        dead.push(recipient.token);
      }
    } catch (err) {
      errors.push(`Jaringan ke FCM gagal: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (dead.length > 0) await deletePushTokens(dead).catch(() => undefined);
  return { sent, failed: recipients.length - sent, errors };
}

/** Baris push_tokens -> penerima unik per token, sound tervalidasi. */
function toRecipients(rows: Array<{ token: string; sound: string | null }>): FcmRecipient[] {
  const byToken = new Map<string, FcmRecipient>();
  for (const row of rows) {
    if (!isFcmToken(row.token) || byToken.has(row.token)) continue;
    byToken.set(row.token, { token: row.token, sound: normalizePushSound(row.sound) });
  }
  return [...byToken.values()];
}

/**
 * Token FCM penerima push satu perusahaan: owner + anggota aktif
 * berizin pos, lengkap dengan pilihan bunyi tiap HP. Izin dibaca
 * dari Role.permissions (JSON string), aturan sama dengan
 * GET /api/self-order/orders.
 */
async function recipientTokens(companyId: string): Promise<FcmRecipient[]> {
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
  const rows: Array<{ token: string; sound: string | null }> =
    await prisma.$queryRawUnsafe(
      `SELECT "token", "sound" FROM "push_tokens"
       WHERE "companyId" = ? AND "kind" = 'fcm' AND "userId" IN (${placeholders})`,
      companyId,
      ...userIds
    );
  return toRecipients(rows);
}

/**
 * Token FCM milik satu user + pilihan bunyi tiap HP-nya (untuk
 * tombol tes owner: tes berbunyi sesuai pilihan HP itu).
 */
export async function ownFcmTokens(
  companyId: string,
  userId: string
): Promise<FcmRecipient[]> {
  await ensurePushTokenTable();
  const rows: Array<{ token: string; sound: string | null }> =
    await prisma.$queryRawUnsafe(
      `SELECT "token", "sound" FROM "push_tokens"
       WHERE "companyId" = ? AND "userId" = ? AND "kind" = 'fcm'`,
      companyId,
      userId
    );
  return toRecipients(rows);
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
  orderId: string;
  queueNo: number;
  customerName: string;
  total: number;
  paymentMethod: "QRIS" | "KASIR";
}): Promise<void> {
  try {
    const settings = await getFcmSettings(order.companyId);
    if (!settings?.enabled || !settings.serviceAccount) return;
    const recipients = await recipientTokens(order.companyId);
    if (recipients.length === 0) return;
    const title = `Pesanan Masuk #${order.queueNo}`;
    const body = `${order.customerName} · ${formatRupiah(order.total)} · ${
      order.paymentMethod === "QRIS" ? "QRIS" : "Bayar di kasir"
    }`;
    // 1) Pesan notifikasi: sistem menampilkan + membunyikan sekali,
    // channel/sound per token mengikuti pilihan bunyi HP itu.
    const result = await sendFcmToTokens(settings.serviceAccount, recipients, {
      title,
      body,
      data: {
        route: "/pesanan-masuk",
        queueNo: String(order.queueNo),
        orderId: order.orderId,
      },
    });
    if (result.failed > 0) {
      console.error("[push] FCM sebagian gagal", result.errors);
    }
    // 2) Pesan data-only ring: APK menjadwalkan bunyi berulang
    // tiap 10 detik maks 5 menit sampai diterima/ditolak. Dikirim
    // per kelompok bunyi supaya data.sound = sound id pilihan HP
    // itu dan dering APK memakai bunyi yang sama.
    for (const sound of ["bro", "offline"] as const) {
      const group = recipients.filter((r) => r.sound === sound);
      if (group.length === 0) continue;
      await sendFcmToTokens(settings.serviceAccount, group, {
        title,
        body,
        dataOnly: true,
        data: {
          type: "ring",
          orderId: order.orderId,
          route: "/pesanan-masuk",
          title,
          body,
          sound,
        },
      }).catch((err) => console.error("[push] ring gagal", err));
    }
  } catch (err) {
    console.error("[push] gagal mengirim notifikasi pesanan masuk", err);
  }
}

/**
 * Hentikan bunyi berulang di semua HP perusahaan saat pesanan
 * diterima/ditolak (dari HP mana pun atau web). Tidak melempar.
 */
export async function notifyStopRinging(input: {
  companyId: string;
  orderId: string;
}): Promise<void> {
  try {
    const settings = await getFcmSettings(input.companyId);
    if (!settings?.enabled || !settings.serviceAccount) return;
    const recipients = await recipientTokens(input.companyId);
    if (recipients.length === 0) return;
    await sendFcmToTokens(settings.serviceAccount, recipients, {
      title: "",
      body: "",
      dataOnly: true,
      data: { type: "stop-ring", orderId: input.orderId },
    });
  } catch (err) {
    console.error("[push] stop-ring gagal", err);
  }
}

/**
 * Token FCM owner perusahaan saja (untuk setor kasir: kasir lain
 * tidak perlu tahu). Pola sama recipientTokens, filter role Owner.
 */
async function ownerRecipientTokens(companyId: string): Promise<FcmRecipient[]> {
  await ensurePushTokenTable();
  const members = await prisma.companyUser.findMany({
    where: { companyId, isActive: true },
    select: { userId: true, role: { select: { name: true } } },
  });
  const userIds = members
    .filter((m: { role: { name: string } }) => m.role.name === "Owner")
    .map((m: { userId: string }) => m.userId);
  if (userIds.length === 0) return [];
  const placeholders = userIds.map(() => "?").join(", ");
  const rows: Array<{ token: string; sound: string | null }> =
    await prisma.$queryRawUnsafe(
      `SELECT "token", "sound" FROM "push_tokens"
       WHERE "companyId" = ? AND "kind" = 'fcm' AND "userId" IN (${placeholders})`,
      companyId,
      ...userIds
    );
  return toRecipients(rows);
}

/**
 * Push "Setoran Kasir" ke owner saja, bunyi notifikasi biasa
 * (bukan channel pesanan masuk). Tidak pernah melempar: kegagalan
 * push tidak menggagalkan setoran yang sudah tersimpan.
 */
export async function notifyCashDeposit(deposit: {
  companyId: string;
  depositId: string;
  cashierName: string;
  amount: number;
  fromAccountName: string;
}): Promise<void> {
  try {
    const settings = await getFcmSettings(deposit.companyId);
    if (!settings?.enabled || !settings.serviceAccount) return;
    const recipients = await ownerRecipientTokens(deposit.companyId);
    if (recipients.length === 0) return;
    const result = await sendFcmToTokens(settings.serviceAccount, recipients, {
      title: "Setoran Kasir Menunggu Diterima",
      body: `${deposit.cashierName} setor ${formatRupiah(deposit.amount)} dari ${deposit.fromAccountName}`,
      defaultChannel: true,
      data: {
        type: "cash-deposit",
        route: "/kas-bank",
        depositId: deposit.depositId,
      },
    });
    if (result.failed > 0) {
      console.error("[push] FCM setor sebagian gagal", result.errors);
    }
  } catch (err) {
    console.error("[push] gagal mengirim notifikasi setoran kasir", err);
  }
}
