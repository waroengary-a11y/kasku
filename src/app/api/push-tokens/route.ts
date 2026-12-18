import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import {
  isExpoPushToken,
  registerPushToken,
  unregisterPushToken,
} from "@/lib/push-notifications";

// Pendaftaran Expo push token APK kasir — wajib sesi.
// POST   { token, platform? } -> daftarkan/perbarui token user sesi.
// DELETE { token }            -> hapus token (logout).
// Token terikat user+company sesi; satu token satu perangkat.

async function readToken(request: Request): Promise<{ token: string; platform: string } | null> {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body.token !== "string" || !isExpoPushToken(body.token)) return null;
  return {
    token: body.token.trim(),
    platform: typeof body.platform === "string" ? body.platform : "android",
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
