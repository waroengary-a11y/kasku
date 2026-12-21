import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import {
  isFcmToken,
  registerPushToken,
  unregisterPushToken,
} from "@/lib/push-notifications";

// Pendaftaran token FCM APK kasir — wajib sesi.
// POST   { token, platform?, kind: "fcm", sound? }
//        -> daftarkan/perbarui token user sesi; sound = pilihan
//           bunyi HP itu ("bro" | "offline", divalidasi di lib).
// DELETE { token }                         -> hapus token (logout).
// Token terikat user+company sesi; satu token satu perangkat.
//
// Pertahanan loop klien (insiden 2026-12-21: APK mendaftar
// dalam loop, 142 ribu POST sehari membakar kuota Workers):
// 1. Rate limit per IP+token di memori isolate, dicek SEBELUM
//    sesi/DB — loop dibalas 429 cepat tanpa query D1.
// 2. Pendaftaran identik (user+company+token+platform+sound
//    sama) dalam 10 menit dibalas dari memori, nol query/tulisan
//    D1. Catatan jujur: request-nya sendiri tetap dihitung
//    kuota Workers; yang menghentikan pembakaran adalah
//    perbaikan loop di APK, ini hanya menahan dampak D1-nya.

const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 20;
const IDENTICAL_TTL_MS = 10 * 60_000;

const rateHits = new Map<string, { count: number; resetAt: number }>();
const identicalSeen = new Map<string, number>();

function prune(now: number) {
  if (rateHits.size > 5000) {
    for (const [k, v] of rateHits) if (v.resetAt <= now) rateHits.delete(k);
  }
  if (identicalSeen.size > 5000) {
    for (const [k, v] of identicalSeen) {
      if (now - v > IDENTICAL_TTL_MS) identicalSeen.delete(k);
    }
  }
}

function rateLimited(key: string, now: number): boolean {
  prune(now);
  const hit = rateHits.get(key);
  if (!hit || hit.resetAt <= now) {
    rateHits.set(key, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return false;
  }
  hit.count += 1;
  return hit.count > RATE_MAX;
}

async function readToken(
  request: Request
): Promise<{ token: string; platform: string; kind: string; sound: string } | null> {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body.token !== "string" || !isFcmToken(body.token)) return null;
  return {
    token: body.token.trim(),
    platform: typeof body.platform === "string" ? body.platform : "android",
    kind: body.kind === "fcm" ? "fcm" : "fcm",
    sound: typeof body.sound === "string" ? body.sound : "bro",
  };
}

export async function POST(request: Request) {
  try {
    const parsed = await readToken(request);
    if (!parsed) return NextResponse.json({ error: "Token tidak valid." }, { status: 400 });
    const now = Date.now();
    const ip =
      request.headers.get("cf-connecting-ip") ||
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      "unknown";
    if (rateLimited(`${ip}:${parsed.token}`, now)) {
      return NextResponse.json(
        { error: "Terlalu banyak pendaftaran token. Tunggu sebentar." },
        { status: 429, headers: { "Retry-After": "60" } }
      );
    }
    const session = await getSession();
    if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!session.isActive) {
      return NextResponse.json({ error: "Akun karyawan tidak aktif." }, { status: 403 });
    }
    const identicalKey = [
      session.userId,
      session.companyId,
      parsed.token,
      parsed.platform,
      parsed.sound,
    ].join(":");
    const seenAt = identicalSeen.get(identicalKey);
    if (seenAt && now - seenAt < IDENTICAL_TTL_MS) {
      return NextResponse.json({ ok: true, deduped: true });
    }
    await registerPushToken({
      userId: session.userId,
      companyId: session.companyId,
      token: parsed.token,
      platform: parsed.platform,
      kind: parsed.kind,
      sound: parsed.sound,
    });
    identicalSeen.set(identicalKey, now);
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[POST /api/push-tokens]", err);
    return NextResponse.json({ error: "Gagal mendaftarkan token." }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const parsed = await readToken(request);
    if (!parsed) return NextResponse.json({ error: "Token tidak valid." }, { status: 400 });
    await unregisterPushToken({ userId: session.userId, token: parsed.token });
    // Pendaftaran berikutnya sesudah logout tidak boleh kena
    // dedupe identik dari sesi sebelumnya.
    for (const k of identicalSeen.keys()) {
      if (k.includes(`:${parsed.token}:`)) identicalSeen.delete(k);
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[DELETE /api/push-tokens]", err);
    return NextResponse.json({ error: "Gagal menghapus token." }, { status: 500 });
  }
}
