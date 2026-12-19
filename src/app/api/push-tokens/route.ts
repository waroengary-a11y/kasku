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
    const session = await getSession();
    if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!session.isActive) {
      return NextResponse.json({ error: "Akun karyawan tidak aktif." }, { status: 403 });
    }
    const parsed = await readToken(request);
    if (!parsed) return NextResponse.json({ error: "Token tidak valid." }, { status: 400 });
    await registerPushToken({
      userId: session.userId,
      companyId: session.companyId,
      token: parsed.token,
      platform: parsed.platform,
      kind: parsed.kind,
      sound: parsed.sound,
    });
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
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[DELETE /api/push-tokens]", err);
    return NextResponse.json({ error: "Gagal menghapus token." }, { status: 500 });
  }
}
